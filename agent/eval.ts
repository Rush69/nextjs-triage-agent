/**
 * eval.ts — the eval runner (Slice C).
 *
 * Usage: `npx tsx agent/eval.ts` (also `npm run eval`).
 *
 * Loads heldout-area-30.json + heldout-kind-20.json + areas.json + corpus.json,
 * runs the SIE path and the keyword baseline on the IDENTICAL stripped input,
 * and writes phase1/eval-results.json.
 *
 * Anti-leakage (enforced in code):
 *  - held-out issue numbers never enter the corpus (asserted);
 *  - labels are stripped before prediction (toIssueInput);
 *  - the scorer reads true labels from the file the agent never sees;
 *  - bot-only labels (created-by:*, linear:*, type:*, process labels) never
 *    count as ground truth.
 *
 * On a hard SIE refusal: stop the run with SIE's message, write nothing.
 * On a transient per-issue failure: mark the issue `needs_review`, continue,
 * and count it as a miss (never silently drop it).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { predictAreaKeyword, predictKindKeyword, type Area } from './baseline';
import {
  predictArea,
  predictKind,
  resetSieUsage,
  retrieveSimilar,
  sieUsage,
  toIssueInput,
} from './triage';
import type { Issue } from './github';
import { logAction, repoRoot } from './log';

/** Labels that are process/bot noise, never ground truth. */
const NON_GROUND_TRUTH_LABELS = new Set([
  'stale',
  'locked',
  'resolved',
  'good first issue',
  'invalid link',
  'please add a complete reproduction',
  'please simplify reproduction',
  'please verify canary',
]);

function isBotOnlyLabel(label: string): boolean {
  const l = label.toLowerCase();
  return (
    l.startsWith('created-by:') ||
    l.startsWith('linear:') ||
    l.startsWith('type:') ||
    NON_GROUND_TRUTH_LABELS.has(l)
  );
}

/** The single true area label of an issue, or null if it has none. */
export function trueAreaOf(issue: Issue, areas: Area[]): string | null {
  for (const label of issue.labels ?? []) {
    if (isBotOnlyLabel(label)) continue;
    const match = areas.find(
      (a) => a.name.toLowerCase() === label.toLowerCase(),
    );
    if (match) return match.name;
  }
  return null;
}

/** The true kind label of an issue, or null if it has none. */
export function trueKindOf(issue: Issue): string | null {
  for (const label of issue.labels ?? []) {
    if (isBotOnlyLabel(label)) continue;
    const l = label.toLowerCase();
    if (l === 'bug') return 'bug';
    if (l === 'improvement') return 'Improvement';
    if (l === 'documentation') return 'Documentation';
  }
  return null;
}

function isSieRefusal(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { message?: unknown; code?: unknown };
  if (typeof rec.code === 'string' && /refus/i.test(rec.code)) return true;
  return typeof rec.message === 'string' && /refus/i.test(rec.message);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

interface HeldoutFile {
  snapshotDate: string;
  source: string;
  issues: Issue[];
}

interface PerIssueResult {
  number: number;
  trueArea: string | null;
  sieArea: string | null;
  baselineArea: string | null;
  trueKind: string | null;
  sieKind: string | null;
  baselineKind: string | null;
  seconds: number;
  needsReview?: boolean;
}

function loadJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

async function main(): Promise<void> {
  const root = repoRoot();
  const dataDir = path.join(root, 'data');
  // areas.json is an object {snapshotDate, source, count, note, areas: [...]}.
  const areasDoc = loadJson<{ areas: Area[] }>(path.join(dataDir, 'areas.json'));
  const areas = areasDoc.areas;
  const areaSet = loadJson<HeldoutFile>(path.join(dataDir, 'heldout-area-30.json'));
  const kindSet = loadJson<HeldoutFile>(path.join(dataDir, 'heldout-kind-20.json'));
  const corpusFile = loadJson<HeldoutFile>(path.join(dataDir, 'corpus.json'));
  const corpus = corpusFile.issues;

  // --- Anti-leakage: held-out numbers must never be in the corpus. ---
  const corpusNumbers = new Set(corpus.map((i) => i.number));
  const heldoutNumbers = [
    ...areaSet.issues.map((i) => i.number),
    ...kindSet.issues.map((i) => i.number),
  ];
  const leaked = heldoutNumbers.filter((n) => corpusNumbers.has(n));
  if (leaked.length > 0) {
    throw new Error(
      `Anti-leakage failure: held-out issue(s) present in corpus: ${leaked.join(', ')}`,
    );
  }

  const perIssue: PerIssueResult[] = [];
  const sieSeconds: number[] = [];
  const sieCallsPerIssue: number[] = [];
  let nArea = 0;
  let nKind = 0;
  let sieAreaCorrect = 0;
  let baselineAreaCorrect = 0;
  let sieKindCorrect = 0;
  let baselineKindCorrect = 0;
  let skippedNoGroundTruth = 0;

  const allIssues = [
    ...areaSet.issues.map((i) => ({ issue: i, scoreArea: true, scoreKind: false })),
    ...kindSet.issues.map((i) => ({ issue: i, scoreArea: false, scoreKind: true })),
  ];

  for (const { issue, scoreArea, scoreKind } of allIssues) {
    const trueArea = scoreArea ? trueAreaOf(issue, areas) : null;
    const trueKind = scoreKind ? trueKindOf(issue) : null;
    if (scoreArea && trueArea === null) {
      skippedNoGroundTruth += 1;
      console.warn(
        `Issue #${issue.number}: no true area label found — excluded from area scoring (not silently dropped; see skippedNoGroundTruth).`,
      );
    }
    if (scoreKind && trueKind === null) {
      skippedNoGroundTruth += 1;
      console.warn(
        `Issue #${issue.number}: no true kind label found — excluded from kind scoring (not silently dropped; see skippedNoGroundTruth).`,
      );
    }

    // Labels stripped BEFORE any prediction (the agent never sees them).
    const input = toIssueInput(issue);

    // Keyword baseline (never throws on plain text, but guard anyway).
    let baselineArea = 'unsure';
    let baselineKind = 'unsure';
    try {
      baselineArea = predictAreaKeyword(input, areas).area;
      baselineKind = predictKindKeyword(input).kind;
    } catch (err) {
      console.warn(
        `Issue #${issue.number}: baseline failed (${(err as Error).message}) — counted as unsure.`,
      );
    }

    // SIE path, timed.
    const started = Date.now();
    resetSieUsage();
    let sieArea: string | null = null;
    let sieKind: string | null = null;
    let needsReview = false;
    try {
      const kind = await predictKind(input);
      const area = await predictArea(input, areas);
      await retrieveSimilar(input, corpus, 3);
      sieKind = kind.kind;
      sieArea = area.area;
    } catch (err) {
      if (isSieRefusal(err)) throw err; // hard refusal: stop the whole run
      needsReview = true;
      sieKind = 'needs_review';
      sieArea = 'needs_review';
      console.warn(
        `Issue #${issue.number}: transient SIE failure (${(err as Error).message}) — marked needs_review, counted as a miss.`,
      );
    }
    const seconds = (Date.now() - started) / 1000;
    sieSeconds.push(seconds);
    sieCallsPerIssue.push(sieUsage.calls);

    if (scoreArea && trueArea !== null) {
      nArea += 1;
      if (sieArea === trueArea) sieAreaCorrect += 1;
      if (baselineArea === trueArea) baselineAreaCorrect += 1;
    }
    if (scoreKind && trueKind !== null) {
      nKind += 1;
      if (sieKind === trueKind) sieKindCorrect += 1;
      if (baselineKind === trueKind) baselineKindCorrect += 1;
    }

    perIssue.push({
      number: issue.number,
      trueArea,
      sieArea,
      baselineArea,
      trueKind,
      sieKind,
      baselineKind,
      seconds: Math.round(seconds * 1000) / 1000,
      ...(needsReview ? { needsReview: true } : {}),
    });
  }

  const results = {
    snapshotDate: areaSet.snapshotDate,
    nArea,
    nKind,
    sieAreaAccuracy: nArea > 0 ? sieAreaCorrect / nArea : 0,
    baselineAreaAccuracy: nArea > 0 ? baselineAreaCorrect / nArea : 0,
    sieKindAccuracy: nKind > 0 ? sieKindCorrect / nKind : 0,
    baselineKindAccuracy: nKind > 0 ? baselineKindCorrect / nKind : 0,
    medianSecondsPerIssue: Math.round(median(sieSeconds) * 1000) / 1000,
    sieCallsPerIssue:
      sieCallsPerIssue.length > 0
        ? Math.round(
            (sieCallsPerIssue.reduce((a, b) => a + b, 0) /
              sieCallsPerIssue.length) *
              100,
          ) / 100
        : 0,
    skippedNoGroundTruth,
    perIssue,
  };

  const outDir = path.join(root, 'phase1');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'eval-results.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n', 'utf8');

  logAction({
    action: { verb: 'eval', target: 'held-out sets' },
    input: { nArea: allIssues.length, corpusSize: corpus.length },
    output: results,
    policyDecision: { allowed: true, reason: 'Eval is read-only.' },
  });

  console.log('--- Eval results ---');
  console.log(`Area:  SIE ${sieAreaCorrect}/${nArea} = ${(results.sieAreaAccuracy * 100).toFixed(1)}%   baseline ${baselineAreaCorrect}/${nArea} = ${(results.baselineAreaAccuracy * 100).toFixed(1)}%`);
  console.log(`Kind:  SIE ${sieKindCorrect}/${nKind} = ${(results.sieKindAccuracy * 100).toFixed(1)}%   baseline ${baselineKindCorrect}/${nKind} = ${(results.baselineKindAccuracy * 100).toFixed(1)}%`);
  console.log(`Median SIE seconds/issue: ${results.medianSecondsPerIssue}`);
  console.log(`Mean SIE calls/issue: ${results.sieCallsPerIssue}`);
  console.log(`Skipped (no ground-truth label): ${skippedNoGroundTruth}`);
  console.log(`Needs review (transient failure, counted as miss): ${perIssue.filter((p) => p.needsReview).length}`);
  console.log(`Wrote ${outPath}`);
}

if (require.main === module) {
  main().catch((err: Error) => {
    if (isSieRefusal(err)) {
      console.error(`SIE refused the run — stopping, nothing written.\n${err.message}`);
    } else {
      console.error(`Eval failed — nothing written.\n${err.message}`);
    }
    process.exit(1);
  });
}
