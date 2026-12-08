/**
 * gate.test.ts — deterministic docs/config-ambiguity gate tests (eval v4).
 * Pure functions only — no SIE calls. The gate must fire on the #78446
 * shape (expectation question, no defect evidence) and stay silent on
 * genuine defect reports, even ones that say "I expect".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyKindGate,
  docsAmbiguityReason,
} from '../triage';

// #78446 shape, shortened (title + the expectation framing, no defect words).
const DOCS_QUESTION =
  'With a `standalone` output, build inside Turborepo monorepo generates a deep path to `server.js`\n\n' +
  '### Current vs. Expected behavior\n\n' +
  'I expect `server.js` to be present directly in `apps/www/.next/standalone`, but I see this (it replicates the path to the Next.js app).';

test('docs-ambiguity fires on the #78446 shape: expectation framing, no defect evidence', () => {
  const reason = docsAmbiguityReason(DOCS_QUESTION);
  assert.ok(reason !== null, 'gate should fire on the docs-question shape');
  assert.match(reason, /I expect/);
});

test('docs-ambiguity fires on an explicit intended-behaviour question', () => {
  const text =
    'Is this the intended behaviour? The docs do not say where the output file should be placed.';
  assert.ok(docsAmbiguityReason(text) !== null);
});

test('docs-ambiguity fires on a documentation-gap report', () => {
  const text =
    'The documentation is missing any mention of this option. Should this be documented?';
  assert.ok(docsAmbiguityReason(text) !== null);
});

test('docs-ambiguity stays silent on a genuine crash report', () => {
  const text =
    'App crashes on startup\n\nIt throws an error: Cannot read properties of undefined. I expect the page to load but it crashes every time.';
  assert.equal(docsAmbiguityReason(text), null);
});

test('docs-ambiguity stays silent when the reporter asserts a defect', () => {
  const text =
    'The button should be blue but it is red. This is a bug in the styling — the wrong color is applied.';
  assert.equal(docsAmbiguityReason(text), null);
});

test('docs-ambiguity stays silent on a plain feature request', () => {
  const text =
    'Feature request: add support for running cached functions in proxy.ts. It would be nice to have this.';
  assert.equal(docsAmbiguityReason(text), null);
});

test('applyKindGate downgrades a confident bug to unsure only on the docs signal', () => {
  const gated = applyKindGate('bug', DOCS_QUESTION);
  assert.equal(gated.kind, 'unsure');
  assert.equal(gated.gate, 'docs-ambiguity');
  assert.ok(gated.gateReason !== null);

  const crash = applyKindGate(
    'bug',
    'App crashes on startup. It throws an error every time.',
  );
  assert.equal(crash.kind, 'bug');
  assert.equal(crash.gate, null);
});

test('applyKindGate never touches non-bug kinds', () => {
  for (const kind of ['Improvement', 'Documentation', 'unsure']) {
    const r = applyKindGate(kind, DOCS_QUESTION);
    assert.equal(r.kind, kind);
    assert.equal(r.gate, null);
  }
});
