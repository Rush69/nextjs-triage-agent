/**
 * baseline.ts — keyword baseline for the SAME area vocabulary as the SIE
 * path (Slice C). Pure TypeScript, no model calls.
 *
 * Runs on the IDENTICAL stripped input (IssueInput: number/title/body only)
 * as the SIE path, so eval.ts can compare the two fairly.
 */
import type { IssueInput } from './github';

/** One entry of the area vocabulary (data/areas.json). */
export interface Area {
  name: string;
  description: string;
}

/** Escape a literal string for use inside a RegExp. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whole-word / whole-phrase match, case-insensitive. */
function phraseMatch(haystack: string, phrase: string): boolean {
  const re = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'i');
  return re.test(haystack);
}

/**
 * Synonym map, in FIXED priority order (checked before bare area names).
 * Each entry names a canonical area by a substring: the first area whose
 * name contains that substring (case-insensitive) wins. This keeps the
 * baseline robust to the exact label wording in areas.json, e.g.
 * "Image (next/image)" vs "Image".
 */
const AREA_SYNONYMS: ReadonlyArray<{ pattern: RegExp; areaSubstr: string }> = [
  { pattern: /\bturbopack\b/i, areaSubstr: 'Turbopack' },
  { pattern: /\bwebpack\b/i, areaSubstr: 'Webpack' },
  { pattern: /\bnext\/image\b/i, areaSubstr: 'Image' },
  { pattern: /\bnext\/font\b/i, areaSubstr: 'Font' },
  { pattern: /\bserver actions?\b/i, areaSubstr: 'Server Actions' },
  { pattern: /\bmiddleware\b/i, areaSubstr: 'Middleware' },
  { pattern: /\broute handlers?\b/i, areaSubstr: 'Route Handlers' },
  { pattern: /\bmetadata\b/i, areaSubstr: 'Metadata' },
  { pattern: /\bi18n\b/i, areaSubstr: 'Internationalization' },
  { pattern: /\binternationali[sz]ation\b/i, areaSubstr: 'Internationalization' },
  { pattern: /\bcss\b/i, areaSubstr: 'CSS' },
  { pattern: /\bcache components?\b/i, areaSubstr: 'Cache Components' },
  { pattern: /\bdata cache\b/i, areaSubstr: 'Cache Components' },
  { pattern: /\bfetch cache\b/i, areaSubstr: 'Cache Components' },
  { pattern: /\bloading ui\b/i, areaSubstr: 'Loading UI and Streaming' },
  { pattern: /\bstreaming\b/i, areaSubstr: 'Loading UI and Streaming' },
  { pattern: /\berror boundary\b/i, areaSubstr: 'Error Handling' },
  { pattern: /\berror handling\b/i, areaSubstr: 'Error Handling' },
  { pattern: /\bparallel routes?\b/i, areaSubstr: 'Parallel' },
  { pattern: /\bintercepting routes?\b/i, areaSubstr: 'Parallel' },
  { pattern: /\bimage optimization\b/i, areaSubstr: 'Image' },
  { pattern: /\bfont (loading|optimization)\b/i, areaSubstr: 'Font' },
];

/**
 * Predict the area by keyword. First match wins by the fixed priority order
 * above, then by bare area-name match in `areas` array order. No match =>
 * "unsure".
 */
export function predictAreaKeyword(
  input: IssueInput,
  areas: Area[],
): { area: string } {
  const text = `${input.title}\n${input.body ?? ''}`;

  for (const syn of AREA_SYNONYMS) {
    if (syn.pattern.test(text)) {
      const hit = areas.find((a) =>
        a.name.toLowerCase().includes(syn.areaSubstr.toLowerCase()),
      );
      if (hit) return { area: hit.name };
    }
  }

  for (const area of areas) {
    // Try the full label, then the base name before any " (...)" suffix.
    const candidates = [area.name];
    const base = area.name.split(' (')[0].trim();
    if (base && base !== area.name) candidates.push(base);
    if (candidates.some((c) => phraseMatch(text, c))) {
      return { area: area.name };
    }
  }

  return { area: 'unsure' };
}

const DOC_PATTERNS: readonly RegExp[] = [
  /\bdocumentation\b/i,
  /\bdocs\b/i,
  /\bREADME\b/,
  /\btypo\b/i,
  /\bdoc site\b/i,
  /\bmissing docs\b/i,
];

const BUG_PATTERNS: readonly RegExp[] = [
  /\bbug\b/i,
  /\bcrash(es|ed|ing)?\b/i,
  /\berror\b/i,
  /\bfail(s|ed|ing|ure)?\b/i,
  /\bbroken\b/i,
  /\bwrong\b/i,
  /\bregression\b/i,
  /\bexception\b/i,
  /\bdoes ?n'?t work\b/i,
  /\bdoes not work\b/i,
  /\bincorrect\b/i,
  /\bunexpected\b/i,
  /\bthrows?\b/i,
];

const IMPROVEMENT_PATTERNS: readonly RegExp[] = [
  /\bfeature request\b/i,
  /\benhancement\b/i,
  /\bwould be (nice|great)\b/i,
  /\bplease add\b/i,
  /\badd support\b/i,
  /\bimprove\b/i,
  /\bsupport for\b/i,
  /\bproposal\b/i,
];

/**
 * Predict the kind by keyword. Docs patterns first (most distinctive),
 * then bug, then improvement. No match => "unsure".
 */
export function predictKindKeyword(input: IssueInput): { kind: string } {
  const text = `${input.title}\n${input.body ?? ''}`;
  if (DOC_PATTERNS.some((p) => p.test(text))) return { kind: 'Documentation' };
  if (BUG_PATTERNS.some((p) => p.test(text))) return { kind: 'bug' };
  if (IMPROVEMENT_PATTERNS.some((p) => p.test(text))) {
    return { kind: 'Improvement' };
  }
  return { kind: 'unsure' };
}
