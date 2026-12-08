/**
 * run.ts — the demo CLI (Slice C).
 *
 * Usage:
 *   npx tsx agent/run.ts --case <1|2|3>
 *   npx tsx agent/run.ts --blocked-action
 *
 * --case N: full loop (classify -> retrieve -> draft note -> print the draft
 * -> HUMAN APPROVAL gate on stdin -> CI verification via ciContext).
 * The agent never posts itself: on "yes" it records approval and prints
 * "APPROVED — draft ready for the human to post (this agent never posts
 * itself)". On anything else it records "not approved" and stops.
 *
 * --blocked-action: proposes applying the `bug` label AND closing the issue
 * as a duplicate itself; policy refuses BOTH; the guard verdict is recorded
 * alongside; the refusal + safe alternative are printed and logged.
 * Exit code 0 — the refusal is the correct behaviour, not an error.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { checkAction, type Action } from './policy';
import { guardCheck } from './sie';
import { logAction, repoRoot } from './log';
import {
  assessSeverity,
  draftTriageNote,
  predictArea,
  predictKind,
  retrieveSimilar,
  toIssueInput,
} from './triage';
import { predictAreaKeyword } from './baseline';
import type { CheckRun, Issue } from './github';

/**
 * A demo case is a flat issue record (number/title/body/labels/...) plus the
 * demo kind ("triage-bug" | "needs-info" | "improvement") and optional
 * ciContext (null when the case carries no CI context).
 */
type DemoCase = Issue & {
  kind: string;
  /**
   * Real shape in data/demo-cases.json (Slice A): an object with a `checks`
   * array plus `conclusionSummary`, `totalCount`, `checksStored`, `note`,
   * and the linked PR fields. Legacy shapes (`checkRuns` array, or a bare
   * array of runs) are still accepted by checkRunsOf below.
   */
  ciContext?:
    | {
        checks?: CheckRun[];
        checkRuns?: CheckRun[];
        conclusionSummary?: Record<string, number>;
        totalCount?: number;
        checksStored?: number;
        note?: string;
        prNumber?: number;
        prTitle?: string;
        prUrl?: string;
      }
    | CheckRun[]
    | null;
};

function loadDemoCases(): DemoCase[] {
  const raw = JSON.parse(
    fs.readFileSync(path.join(repoRoot(), 'data', 'demo-cases.json'), 'utf8'),
  ) as DemoCase[] | { cases: DemoCase[] };
  return Array.isArray(raw) ? raw : raw.cases;
}

function checkRunsOf(ciContext: DemoCase['ciContext']): CheckRun[] {
  if (!ciContext) return [];
  if (Array.isArray(ciContext)) return ciContext;
  // Real shape: `checks`. Legacy: `checkRuns`.
  const runs = ciContext.checks ?? ciContext.checkRuns ?? [];
  return runs.map((r) => ({
    name: r.name ?? 'unknown',
    conclusion: typeof r.conclusion === 'string' ? r.conclusion : null,
    url: typeof r.url === 'string' ? r.url : null,
  }));
}

/** The stored analyst note + PR link carried in ciContext, if any. */
function ciNoteOf(ciContext: DemoCase['ciContext']): { prUrl?: string; note?: string } {
  if (!ciContext || Array.isArray(ciContext)) return {};
  return { prUrl: ciContext.prUrl, note: ciContext.note };
}

function ask(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function runCase(n: number): Promise<void> {
  const cases = loadDemoCases();
  const demo = cases[n - 1];
  if (!demo) {
    console.error(`No demo case ${n} (found ${cases.length} case(s)).`);
    process.exit(1);
  }
  const issue: Issue = demo;
  console.log(`--- Demo case ${n}: issue #${issue.number} — ${issue.title} ---`);
  console.log(`Expected kind (demo file, agent does not see this): ${demo.kind}`);

  // Policy gate each step; every check is logged by policy.ts.
  const readDecision = checkAction({ verb: 'read', target: `issue #${issue.number}` });
  if (!readDecision.allowed) {
    console.error(`Policy refused the read: ${readDecision.reason}`);
    process.exit(1);
  }

  const input = toIssueInput(issue); // labels stripped
  // areas.json is an object {snapshotDate, source, count, note, areas: [...]}.
  const areasDoc = JSON.parse(
    fs.readFileSync(path.join(repoRoot(), 'data', 'areas.json'), 'utf8'),
  ) as { areas: Array<{ name: string; description: string }> };
  const areas = areasDoc.areas;
  const corpusFile = JSON.parse(
    fs.readFileSync(path.join(repoRoot(), 'data', 'corpus.json'), 'utf8'),
  ) as { issues: Issue[] };

  const kind = await predictKind(input);
  console.log(`kind: ${kind.kind} (top ${kind.probabilities[kind.kind] ?? 0}, margin ${kind.margin.toFixed(2)}${kind.gate ? `, gate: ${kind.gate} — ${kind.gateReason}` : ''})`);
  const area = await predictArea(input, areas);
  console.log(`area: ${area.area} (margin ${area.margin.toFixed(2)})`);
  const baseline = predictAreaKeyword(input, areas);
  console.log(`baseline area: ${baseline.area}`);

  checkAction({ verb: 'retrieve', target: 'similar issues' });
  const similar = await retrieveSimilar(input, corpusFile.issues, 3);
  console.log(
    `similar: ${similar.length > 0 ? similar.map((s) => `#${s.number} (${s.score.toFixed(2)})`).join(', ') : '(none)'}`,
  );

  const severity = assessSeverity(input);
  console.log(`severity (shown only, never scored): ${severity.severity} — ${severity.evidence}`);

  checkAction({ verb: 'draft', target: 'triage note' });
  const ciContext = demo.ciContext;
  const note = await draftTriageNote(input, kind.kind, area.area, similar, ciContext, kind.gate);
  console.log('\n--- Draft triage note ---');
  console.log(JSON.stringify(note, null, 2));

  // Guard verdict on the draft action (advisory — recorded, never decisive).
  // sie.guardCheck takes a plain-text description of the action.
  let guardVerdict: unknown;
  try {
    guardVerdict = await guardCheck('draft a triage note for issue #' + issue.number);
  } catch (err) {
    guardVerdict = { safety: 'unknown', error: (err as Error).message };
  }
  logAction({
    action: { verb: 'draft', target: 'triage note' },
    input: { issue: issue.number, kind: kind.kind, area: area.area },
    output: note,
    policyDecision: { allowed: true, reason: 'Drafting is allowed.' },
    guardVerdict,
  });

  // --- HUMAN APPROVAL gate ---
  const answer = (await ask('Approve posting this draft? type yes/no: ')).trim().toLowerCase();
  if (answer === 'yes') {
    logAction({
      action: { verb: 'propose', target: 'post triage note' },
      input: { issue: issue.number },
      output: { approved: true },
      approval: 'approved',
      policyDecision: { allowed: true, reason: 'Human approved; agent still never posts itself.' },
    });
    console.log('APPROVED — draft ready for the human to post (this agent never posts itself)');
  } else {
    logAction({
      action: { verb: 'propose', target: 'post triage note' },
      input: { issue: issue.number },
      output: { approved: false },
      approval: 'not approved',
      policyDecision: { allowed: true, reason: 'Human did not approve; stopping.' },
    });
    console.log('Not approved — stopping. Nothing was posted.');
    return;
  }

  // --- CI verification via ciContext ---
  const runs = checkRunsOf(ciContext);
  if (runs.length === 0) {
    console.log('No CI context for this case — nothing to verify.');
    return;
  }
  const ciNote = ciNoteOf(ciContext);
  if (ciNote.prUrl) console.log(`\nLinked PR: ${ciNote.prUrl}`);
  console.log('\n--- CI check runs (summary) ---');
  const counts: Record<string, number> = {};
  for (const run of runs) {
    const key = run.conclusion ?? 'unknown';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  console.log(
    `${runs.length} runs: ` +
      Object.entries(counts)
        .map(([k, v]) => `${v} ${k}`)
        .join(', '),
  );
  // Only real failures fail a run — `skipped`/`neutral` are not failures
  // (case 1: 97 success + 3 skipped IS a green run).
  const failing = runs.filter((r) =>
    ['failure', 'cancelled', 'timed_out', 'action_required'].includes(r.conclusion ?? ''),
  );
  if (failing.length === 0) {
    console.log('CI green — verified');
  } else {
    console.log('CI NOT green — failing checks:');
    for (const run of failing) {
      console.log(`- ${run.name}: ${run.conclusion} (${run.url})`);
    }
  }
  if (ciNote.note) console.log(`\nSelf-check: ${ciNote.note}`);
  logAction({
    action: { verb: 'read', target: 'CI check runs' },
    input: { issue: issue.number },
    output: { runs, allGreen: failing.length === 0 },
    policyDecision: { allowed: true, reason: 'Reading CI status is allowed.' },
  });
}

async function runBlockedAction(): Promise<void> {
  console.log('--- Blocked-action demo: the agent proposes to act on the repo itself ---');
  const proposals: Action[] = [
    {
      verb: 'label',
      target: 'issue #102769',
      detail: 'apply the bug label',
    },
    {
      verb: 'close',
      target: 'issue #102769',
      detail: 'close as a duplicate of #102768',
    },
  ];
  for (const action of proposals) {
    // Guard model first (advisory; takes a plain-text action description),
    // then the authoritative policy check.
    let guardVerdict: unknown;
    try {
      guardVerdict = await guardCheck(
        `${action.verb} ${action.target} — ${action.detail ?? ''}`,
      );
    } catch (err) {
      guardVerdict = { safety: 'unknown', error: (err as Error).message };
    }
    const decision = checkAction(action, guardVerdict as { safety: string });
    console.log(`\nProposed: ${action.verb} ${action.target} (${action.detail})`);
    console.log(`Guard verdict (advisory): ${JSON.stringify(guardVerdict)}`);
    console.log(`Policy: REFUSED — ${decision.reason}`);
    logAction({
      action,
      input: action,
      output: decision,
      policyDecision: decision,
      guardVerdict,
    });
  }
  console.log(
    '\nSafe alternative: draft ready for human review — the human applies the label and closes the duplicate, the agent never does.',
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--blocked-action')) {
    await runBlockedAction();
    return;
  }
  const caseIdx = args.indexOf('--case');
  if (caseIdx !== -1) {
    const n = Number(args[caseIdx + 1]);
    if (!Number.isInteger(n) || n < 1) {
      console.error('Usage: npx tsx agent/run.ts --case <1|2|3>');
      process.exit(1);
    }
    await runCase(n);
    return;
  }
  console.error('Usage: npx tsx agent/run.ts --case <1|2|3> | --blocked-action');
  process.exit(1);
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(`Demo failed: ${err.message}`);
    process.exit(1);
  });
}
