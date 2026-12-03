/**
 * stripping.test.ts — label-stripping tests (Slice C).
 * Eval must never pass labels into the predict functions: toIssueInput
 * returns ONLY number/title/body, while the scorer reads true labels from
 * the full issue the agent never sees.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { toIssueInput } from '../triage';
import { trueAreaOf, trueKindOf } from '../eval';
import type { Issue } from '../github';
import type { Area } from '../baseline';

const AREAS: Area[] = [
  { name: 'Turbopack', description: 'The Turbopack bundler.' },
  { name: 'Webpack', description: 'The Webpack bundler.' },
];

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    number: 102769,
    title: 'Webpack HMR reloads the wrong client',
    body: 'Joining a client reloads an existing App Router client.',
    labels: ['bug', 'Webpack', 'created-by: vercelbot'],
    state: 'open',
    createdAt: '2026-12-03T00:00:00Z',
    updatedAt: '2026-12-03T00:00:00Z',
    url: 'https://github.com/vercel/next.js/issues/102769',
    author: 'someone',
    commentsCount: 2,
    ...overrides,
  };
}

test('toIssueInput strips labels and all other fields', () => {
  const stripped = toIssueInput(makeIssue());
  assert.deepEqual(Object.keys(stripped).sort(), ['body', 'number', 'title']);
  assert.deepEqual(stripped, {
    number: 102769,
    title: 'Webpack HMR reloads the wrong client',
    body: 'Joining a client reloads an existing App Router client.',
  });
  assert.ok(!('labels' in stripped), 'labels must not survive stripping');
});

test('trueAreaOf reads the area label the agent never sees', () => {
  assert.equal(trueAreaOf(makeIssue(), AREAS), 'Webpack');
});

test('trueAreaOf ignores bot-only labels', () => {
  const issue = makeIssue({ labels: ['created-by: vercelbot', 'type: next', 'Turbopack'] });
  assert.equal(trueAreaOf(issue, AREAS), 'Turbopack');
  const botOnly = makeIssue({ labels: ['created-by: vercelbot', 'type: next', 'stale'] });
  assert.equal(trueAreaOf(botOnly, AREAS), null);
});

test('trueKindOf reads the kind label; bot-only labels never count', () => {
  assert.equal(trueKindOf(makeIssue()), 'bug');
  assert.equal(
    trueKindOf(makeIssue({ labels: ['created-by: vercelbot', 'Improvement'] })),
    'Improvement',
  );
  assert.equal(trueKindOf(makeIssue({ labels: ['created-by: vercelbot'] })), null);
});
