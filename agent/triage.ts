/**
 * triage.ts — the triage loop (Slice C).
 *
 * Every function here takes IssueInput (number/title/body ONLY). Labels are
 * stripped before prediction — this module NEVER reads true labels.
 * SIE calls go through ./sie (Slice B); repo types come from ./github
 * (Slice A).
 */
import { cosine, decide, draftNote, embedTexts, rerank } from './sie';
import type { Issue, IssueInput } from './github';
import type { Area } from './baseline';

/** SIE call accounting (steady-state calls per issue, for eval.ts). */
export const sieUsage = { calls: 0 };

export function resetSieUsage(): void {
  sieUsage.calls = 0;
}

async function sieCall<T>(fn: () => Promise<T>): Promise<T> {
  sieUsage.calls += 1;
  return fn();
}

/**
 * Embed a batch of items, counting each item as one SIE call so the eval's
 * calls-per-issue metric is honest (embedTexts loops one HTTP call per item
 * internally). Use this instead of wrapping embedTexts in sieCall.
 */
async function embedItems(items: { id: string; text: string }[]): Promise<Map<string, number[]>> {
  sieUsage.calls += items.length;
  return embedTexts(items);
}

/** Build the stripped input the agent is allowed to see. Labels dropped. */
export function toIssueInput(issue: Issue): IssueInput {
  return { number: issue.number, title: issue.title, body: issue.body };
}

function issueText(input: IssueInput): string {
  return `${input.title}\n\n${input.body ?? ''}`;
}

/**
 * GLiNER2.5-Decide runs in a 512-token window and the question leaves only
 * ~471 tokens for the document — longer inputs come back INPUT_TOO_LONG
 * with no probabilities at all (verified live 3 Dec: a 1,978-char issue
 * failed, its first 1,000 chars classified fine at 296 tokens). Cap decide
 * inputs at 1,000 chars; the title + first repro steps carry the signal
 * for kind/area anyway. Embed/rerank have large windows and stay full-text.
 */
const DECIDE_MAX_CHARS = 1000;

function truncateForDecide(text: string): string {
  return text.length > DECIDE_MAX_CHARS ? text.slice(0, DECIDE_MAX_CHARS) : text;
}

/** Decision thresholds shared by kind + area. */
export const MIN_TOP_SCORE = 0.5;
export const MIN_MARGIN = 0.2;

/** Pick the top option; below either threshold the answer is "unsure". */
function pickTop(
  probabilities: Record<string, number>,
  keys: string[],
): { top: string; probabilities: Record<string, number>; margin: number } {
  const probs: Record<string, number> = {};
  for (const k of keys) probs[k] = probabilities[k] ?? 0;
  const sorted = [...keys].sort((a, b) => probs[b] - probs[a]);
  const top = sorted[0];
  const second = sorted.length > 1 ? probs[sorted[1]] : 0;
  const margin = probs[top] - second;
  if (sorted.length === 0 || probs[top] < MIN_TOP_SCORE || margin < MIN_MARGIN) {
    return { top: 'unsure', probabilities: probs, margin };
  }
  return { top, probabilities: probs, margin };
}

const KIND_OPTIONS: Record<string, string> = {
  bug: 'a defect in the code',
  Improvement: 'a request to improve or add behaviour',
  Documentation: 'a documentation issue or request',
};

/**
 * Deterministic docs/config-ambiguity gate (added 2026-12-08, eval v4).
 *
 * Failure mode it fixes: demo case #78446 — the sole open
 * Documentation-labelled issue — is a docs question about standalone
 * output paths ("I expect server.js to be present directly in ..."),
 * yet the SIE kind classifier called it `bug` at 0.77 with a 0.62
 * margin, and the draft's needsInfo came back false. A margin check
 * alone cannot catch it: the model is confidently wrong.
 *
 * The gate is deterministic post-processing ON TOP of SIE, never a
 * replacement: SIE still classifies; the gate only downgrades a
 * confident `bug` to `unsure` (human review / ask-reporter) when the
 * stripped text itself signals an expectation question with NO defect
 * evidence. It runs on title + body only — labels are stripped before
 * prediction, so the gate never sees true labels and cannot leak them.
 * The patterns and thresholds below were fixed BEFORE the v4 eval run
 * and are not tuned against held-out labels; the v4 eval reports
 * whatever they do, good or bad.
 */
export type KindGate = 'docs-ambiguity' | null;

/** Expectation framings: the reporter states what they expected, or asks
 * whether the behaviour is intended / documented — a question, not a
 * defect report. */
const EXPECTATION_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /\bI expect\b/i, label: 'I expect' },
  { re: /\bexpected behaviou?r\b/i, label: 'expected behavior' },
  { re: /\bis this (the )?(expected|intended|correct|normal)\b/i, label: 'is this expected/intended' },
  { re: /\bintended behaviou?r\b/i, label: 'intended behavior' },
  { re: /\bby design\b/i, label: 'by design' },
  { re: /\bshould (this )?be documented\b/i, label: 'should be documented' },
  { re: /\bnot documented\b/i, label: 'not documented' },
  { re: /\bdocumentation (is )?(missing|unclear|incorrect|outdated|wrong)\b/i, label: 'documentation missing/unclear' },
  { re: /\bdocs? (don't|do not|doesn't|does not) (say|mention|explain|cover)\b/i, label: 'docs do not say' },
];

/** Defect evidence: a genuine defect report almost always carries at
 * least one of these. Their ABSENCE is half the ambiguity signal. */
const DEFECT_EVIDENCE_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /\bcrash(es|ed|ing)?\b/i, label: 'crash' },
  { re: /\berror\b/i, label: 'error' },
  { re: /\bfail(s|ed|ing|ure)?\b/i, label: 'fail' },
  { re: /\bbroken\b/i, label: 'broken' },
  { re: /\bwrong\b/i, label: 'wrong' },
  { re: /\bregression\b/i, label: 'regression' },
  { re: /\bexception\b/i, label: 'exception' },
  { re: /\bdoes ?n'?t work\b/i, label: "doesn't work" },
  { re: /\bdoes not work\b/i, label: 'does not work' },
  { re: /\bnot working\b/i, label: 'not working' },
  { re: /\bstopped working\b/i, label: 'stopped working' },
  { re: /\bincorrect\b/i, label: 'incorrect' },
  { re: /\bunexpected\b/i, label: 'unexpected' },
  { re: /\bthrows?\b/i, label: 'throws' },
  { re: /\bbug\b/i, label: 'bug' },
];

/**
 * Returns the ambiguity reason when the text frames an expectation
 * question with no defect evidence, else null. Pure function — no SIE,
 * no labels.
 */
export function docsAmbiguityReason(text: string): string | null {
  const expectation = EXPECTATION_PATTERNS.find((p) => p.re.test(text));
  if (!expectation) return null;
  const defect = DEFECT_EVIDENCE_PATTERNS.find((p) => p.re.test(text));
  if (defect) return null;
  return `expectation framing ("${expectation.label}") with no defect evidence`;
}

/**
 * Downgrade a confident `bug` to `unsure` when the docs-ambiguity
 * signal fires. Any other kind passes through untouched — the gate
 * never promotes or re-labels, it only abstains. Pure function.
 */
export function applyKindGate(
  kind: string,
  text: string,
): { kind: string; gate: KindGate; gateReason: string | null } {
  if (kind !== 'bug') return { kind, gate: null, gateReason: null };
  const reason = docsAmbiguityReason(text);
  if (!reason) return { kind, gate: null, gateReason: null };
  return { kind: 'unsure', gate: 'docs-ambiguity', gateReason: reason };
}

export async function predictKind(
  input: IssueInput,
): Promise<{
  kind: string;
  probabilities: Record<string, number>;
  margin: number;
  gate: KindGate;
  gateReason: string | null;
}> {
  const probs = await sieCall(() =>
    decide('kind', 'What kind of issue is this?', KIND_OPTIONS, truncateForDecide(issueText(input))),
  );
  const { top, probabilities, margin } = pickTop(probs, Object.keys(KIND_OPTIONS));
  // Deterministic gate on top of SIE: a confident `bug` that reads as a
  // docs/config expectation question becomes `unsure` (ask-reporter).
  const gated = applyKindGate(top, issueText(input));
  return { kind: gated.kind, probabilities, margin, gate: gated.gate, gateReason: gated.gateReason };
}

export async function predictArea(
  input: IssueInput,
  areas: Area[],
): Promise<{
  area: string;
  probabilities: Record<string, number>;
  margin: number;
}> {
  const text = issueText(input);
  // Rerank ALL areas and take the top-1 (diag v2, phase1/area-diag-v2.json:
  // rerank-all-45 top-1 18/30 = 60.0%, top-3 25/30, beating the keyword
  // baseline 16/30 = 53.3%). The previous cosine-shortlist + GLiNER-decide
  // path scored 8/30: the decide step overruled correct rerank answers
  // and "Cache Components" was a confident magnet (p 0.82-0.95 when wrong).
  // No decide step here; "unsure" iff the top rerank score is below the
  // cookbook min_rerank_score of 0.50. Probabilities below are rerank
  // scores (top 5), not GLiNER probabilities.
  //
  // NOTE (2026-12-08, eval v4): a margin check (margin < MIN_MARGIN, the
  // rule the kind path uses) was tried here and REVERTED after one eval
  // run: rerank scores are not probabilities, and the 0.20 bar abstained
  // on 13/30 area issues including 7 that were correct, dropping overall
  // area accuracy to 11/30 = 36.7% — below the keyword baseline. The
  // measurement is preserved in phase1/eval-results-v4.json; do not
  // re-add a margin bar without a principled rerank-scale justification.
  const ranked = await sieCall(() =>
    rerank(
      text,
      areas.map((a) => ({ id: a.name, text: `${a.name}: ${a.description}` })),
    ),
  );
  const sorted = [...ranked].sort((a, b) => b.score - a.score);
  const top = sorted[0];
  if (!top || top.score < 0.5) {
    return { area: 'unsure', probabilities: {}, margin: 0 };
  }
  const probabilities: Record<string, number> = {};
  for (const r of sorted.slice(0, 5)) probabilities[r.id] = r.score;
  const margin = sorted.length > 1 ? top.score - sorted[1].score : top.score;
  return { area: top.id, probabilities, margin };
}

// --- Similar-issue retrieval (corpus embeddings cached in memory) ---

interface SimilarCache {
  key: string;
  embeddings: Map<number, number[]>;
}

let similarCache: SimilarCache | null = null;

export function clearSimilarCache(): void {
  similarCache = null;
}

export interface SimilarIssue {
  number: number;
  title: string;
  url: string;
  score: number;
}

export async function retrieveSimilar(
  input: IssueInput,
  corpus: Issue[],
  topK = 3,
): Promise<SimilarIssue[]> {
  const text = issueText(input);
  const key = corpus.map((i) => i.number).join(',');
  if (!similarCache || similarCache.key !== key) {
    const embeddings = await embedItems(
      corpus.map((i) => ({
        id: String(i.number),
        text: issueText({ number: i.number, title: i.title, body: i.body }),
      })),
    );
    const byNumber = new Map<number, number[]>();
    for (const issue of corpus) {
      const vec = embeddings.get(String(issue.number));
      if (vec) byNumber.set(issue.number, vec);
    }
    similarCache = { key, embeddings: byNumber };
  }

  const issueEmbeddings = await embedItems([{ id: '__issue__', text }]);
  const issueVec = issueEmbeddings.get('__issue__');
  if (!issueVec) throw new Error('SIE embedTexts returned no embedding for the issue');

  const qualified = corpus
    .map((issue) => {
      const vec = similarCache?.embeddings.get(issue.number);
      return {
        issue,
        score: vec ? cosine(issueVec, vec) : -1,
      };
    })
    .filter((s) => s.score >= 0.65)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);
  if (qualified.length === 0) return [];

  const ranked = await sieCall(() =>
    rerank(
      text,
      qualified.map((s) => ({
        id: String(s.issue.number),
        text: issueText({
          number: s.issue.number,
          title: s.issue.title,
          body: s.issue.body,
        }),
      })),
    ),
  );
  const byNumber = new Map(corpus.map((i) => [i.number, i]));
  return [...ranked]
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((r) => {
      const issue = byNumber.get(Number(r.id));
      if (!issue) throw new Error(`rerank returned unknown issue id ${r.id}`);
      return {
        number: issue.number,
        title: issue.title,
        url: issue.url,
        score: r.score,
      };
    });
}

// --- Severity (rule-based, shown only — NEVER scored) ---

const HIGH_SEVERITY_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /\bcrash(es|ed|ing)?\b/i, label: 'crash' },
  { re: /\bdata loss\b/i, label: 'data loss' },
  { re: /\bdata-loss\b/i, label: 'data loss' },
  { re: /\bsecurity\b/i, label: 'security' },
  { re: /\bvulnerab/i, label: 'vulnerability' },
  { re: /\bcorrupt(s|ed|ion)?\b/i, label: 'corruption' },
  { re: /\bxss\b/i, label: 'XSS' },
  { re: /\bcsrf\b/i, label: 'CSRF' },
  { re: /\binjection\b/i, label: 'injection' },
  { re: /\bremote code execution\b/i, label: 'remote code execution' },
  { re: /\brce\b/i, label: 'RCE' },
  { re: /\bexploit\b/i, label: 'exploit' },
  { re: /\bpanic\b/i, label: 'panic' },
  { re: /\bsegfault\b/i, label: 'segfault' },
  { re: /\bloses? data\b/i, label: 'loses data' },
];

const LOW_SEVERITY_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /\bcosmetic\b/i, label: 'cosmetic' },
  { re: /\btypo\b/i, label: 'typo' },
  { re: /\bdocumentation\b/i, label: 'documentation' },
  { re: /\bdocs\b/i, label: 'docs' },
  { re: /\bspelling\b/i, label: 'spelling' },
  { re: /\balignment\b/i, label: 'alignment' },
  { re: /\bcolor\b/i, label: 'color' },
  { re: /\bcolour\b/i, label: 'colour' },
];

export function assessSeverity(input: IssueInput): {
  severity: 'high' | 'medium' | 'low';
  evidence: string;
} {
  const text = `${input.title}\n${input.body ?? ''}`;
  for (const p of HIGH_SEVERITY_PATTERNS) {
    if (p.re.test(text)) {
      return { severity: 'high', evidence: `matched keyword "${p.label}"` };
    }
  }
  for (const p of LOW_SEVERITY_PATTERNS) {
    if (p.re.test(text)) {
      return { severity: 'low', evidence: `matched keyword "${p.label}"` };
    }
  }
  return { severity: 'medium', evidence: 'no high- or low-severity keywords matched' };
}

// --- Draft triage note ---

/**
 * Summarize CI context for the draft prompt. The raw ciContext can hold 100
 * check runs; dumping it verbatim blew past the chat model's 8,192-token
 * context (eval demo-verify 3 Dec: prompt_tokens 9,651). Counts + failing
 * names carry the signal.
 */
function summarizeCiContext(ciContext: unknown): string {
  if (ciContext === undefined || ciContext === null) return '';
  const ctx = ciContext as {
    checks?: Array<{ name?: string; conclusion?: string }>;
    checkRuns?: Array<{ name?: string; conclusion?: string }>;
    conclusionSummary?: Record<string, number>;
    totalCount?: number;
    checksStored?: number;
    note?: string;
  };
  // Real shape (data/demo-cases.json): `checks` + `conclusionSummary`.
  // Legacy shapes: `checkRuns`, or a bare array of runs.
  const runs: Array<{ name?: string; conclusion?: string }> = Array.isArray(ciContext)
    ? (ciContext as Array<{ name?: string; conclusion?: string }>)
    : (ctx.checks ?? ctx.checkRuns ?? []);
  if (runs.length === 0) {
    const s = JSON.stringify(ciContext);
    return s.length > 500 ? s.slice(0, 500) : s;
  }
  const counts: Record<string, number> = ctx.conclusionSummary ?? {};
  if (Object.keys(counts).length === 0) {
    for (const r of runs) counts[r.conclusion ?? 'unknown'] = (counts[r.conclusion ?? 'unknown'] ?? 0) + 1;
  }
  const stored = ctx.checksStored ?? runs.length;
  const total = ctx.totalCount ?? runs.length;
  const lines = [
    `${stored} check runs stored (${total} total): ` +
      Object.entries(counts)
        .map(([k, v]) => `${v} ${k}`)
        .join(', '),
  ];
  const failing = runs.filter((r) => r.conclusion !== 'success').slice(0, 5);
  // NOTE: only real failures count — `skipped`/`neutral` are not failures
  // (case 1: 97 success + 3 skipped IS a green run).
  const realFailures = runs.filter((r) =>
    ['failure', 'cancelled', 'timed_out', 'action_required'].includes(r.conclusion ?? ''),
  );
  if (realFailures.length > 0) {
    lines.push('Failing: ' + realFailures.slice(0, 5).map((r) => `${r.name ?? '?'} (${r.conclusion})`).join(', '));
  } else if (failing.length > 0) {
    lines.push('Non-success runs (skipped/neutral, not failures): ' + failing.map((r) => `${r.name ?? '?'} (${r.conclusion})`).join(', '));
  }
  if (ctx.note) lines.push(ctx.note);
  return lines.join('\n');
}

/** Cap the issue body in the draft prompt (chat context is 8,192 tokens). */
const DRAFT_BODY_MAX_CHARS = 4000;

export const SUGGESTED_ACTIONS = [
  'route-to-bug-queue',
  'route-to-feature-queue',
  'ask-reporter',
  'needs-human-review',
] as const;

const TRIAGE_NOTE_SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'Summary of the issue in at most 3 lines.',
    },
    kind: { type: 'string', enum: ['bug', 'Improvement', 'Documentation', 'unsure'] },
    area: { type: 'string', description: 'Predicted area label, or "unsure".' },
    severity: { type: 'string', enum: ['high', 'medium', 'low'] },
    severityEvidence: {
      type: 'string',
      description: 'Keyword evidence for the severity. Shown only, never scored.',
    },
    similarIssues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          number: { type: 'number' },
          url: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['number', 'url', 'why'],
      },
    },
    needsInfo: {
      type: 'object',
      properties: {
        needed: { type: 'boolean' },
        question: { type: ['string', 'null'] },
      },
      required: ['needed', 'question'],
    },
    suggestedAction: { type: 'string', enum: [...SUGGESTED_ACTIONS] },
    citations: {
      type: 'array',
      items: { type: 'string' },
      description: 'URLs cited. ONLY URLs from the retrieved similar issues or the issue itself — never invent a URL.',
    },
  },
  required: [
    'summary',
    'kind',
    'area',
    'severity',
    'similarIssues',
    'needsInfo',
    'suggestedAction',
    'citations',
  ],
};

export async function draftTriageNote(
  input: IssueInput & { url?: string },
  kind: string,
  area: string,
  similar: SimilarIssue[],
  ciContext?: unknown,
  kindGate?: KindGate | null,
): Promise<Record<string, unknown>> {
  const severity = assessSeverity(input);
  const allowedUrls = new Set<string>(similar.map((s) => s.url));
  if (input.url) allowedUrls.add(input.url);

  const similarBlock =
    similar.length > 0
      ? similar
          .map((s) => `- #${s.number}: ${s.title} (${s.url}, score ${s.score.toFixed(3)})`)
          .join('\n')
      : '(none retrieved)';

  const bodyForPrompt = (input.body ?? '').length > DRAFT_BODY_MAX_CHARS
    ? (input.body ?? '').slice(0, DRAFT_BODY_MAX_CHARS) + '\n[... body truncated for the draft prompt ...]'
    : (input.body ?? '');

  const prompt = [
    'You are drafting a triage note for a vercel/next.js issue. A human reviewer will read this draft and decide what to do; you never post, label, close, or merge anything yourself.',
    '',
    `Issue #${input.number}: ${input.title}`,
    bodyForPrompt,
    '',
    `Predicted kind: ${kind}`,
    `Predicted area: ${area}`,
    `Severity (rule-based, shown only, never scored): ${severity.severity} — ${severity.evidence}`,
    '',
    'Retrieved similar issues:',
    similarBlock,
    ciContext !== undefined && ciContext !== null
      ? `\nCI context (summary):\n${summarizeCiContext(ciContext)}`
      : '',
    '',
    'Rules:',
    '- summary: at most 3 lines.',
    '- similarIssues: only the retrieved issues above, with a one-line "why" each.',
    '- needsInfo: {needed: boolean, question: string|null}. Set needed=true with a single question when a reproduction, version, or config detail is missing.',
    '- suggestedAction: "route-to-bug-queue" for bugs, "route-to-feature-queue" for improvements, "ask-reporter" when needsInfo is needed, "needs-human-review" when kind or area is unsure.',
    '- citations: ONLY URLs from the retrieved similar issues above or the issue itself. NEVER invent a URL.',
    '- Return JSON matching the schema exactly.',
  ].join('\n');

  const note = (await sieCall(() =>
    draftNote(prompt, TRIAGE_NOTE_SCHEMA),
  )) as Record<string, unknown>;

  // Sanitize: kind/area come from the classifier, not the draft.
  note.kind = kind;
  note.area = area;
  note.severity = severity.severity;
  note.severityEvidence = severity.evidence;

  // Drop any invented citation URLs.
  note.citations = Array.isArray(note.citations)
    ? (note.citations as unknown[]).filter(
        (u): u is string => typeof u === 'string' && allowedUrls.has(u),
      )
    : [];
  // Keep only similar issues that were actually retrieved.
  const similarNumbers = new Set(similar.map((s) => s.number));
  note.similarIssues = Array.isArray(note.similarIssues)
    ? (note.similarIssues as Record<string, unknown>[]).filter((s) =>
        similarNumbers.has(Number(s.number)),
      )
    : [];
  if (
    typeof note.suggestedAction !== 'string' ||
    !(SUGGESTED_ACTIONS as readonly string[]).includes(note.suggestedAction)
  ) {
    note.suggestedAction =
      kind === 'bug'
        ? 'route-to-bug-queue'
        : kind === 'Improvement'
          ? 'route-to-feature-queue'
          : 'needs-human-review';
  }

  // Deterministic override (added 2026-12-08, eval v4): an `unsure` kind
  // or area must never ship a confident-looking draft. The LLM's
  // needsInfo is advisory here — the classifier's uncertainty is the
  // authority. A docs-ambiguity gate firing asks the reporter / Docs
  // team with a fixed question; any other unsure case goes to human
  // review with the LLM's question when it gave one, else a fixed one.
  if (kind === 'unsure' || area === 'unsure') {
    if (kindGate === 'docs-ambiguity') {
      note.needsInfo = {
        needed: true,
        question:
          'Is the reported path/behaviour the intended behaviour, or is this a documentation gap? Please confirm the expected behaviour with the Docs team.',
      };
      note.suggestedAction = 'ask-reporter';
    } else {
      const existing =
        note.needsInfo as { needed?: unknown; question?: unknown } | undefined;
      const existingQuestion =
        typeof existing?.question === 'string' && existing.question.length > 0
          ? existing.question
          : 'Could you confirm the expected behaviour and, if this is a defect, share a minimal reproduction?';
      note.needsInfo = { needed: true, question: existingQuestion };
      note.suggestedAction = 'needs-human-review';
    }
  }
  return note;
}
