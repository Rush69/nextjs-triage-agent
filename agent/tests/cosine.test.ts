/**
 * cosine.test.ts — cosine similarity tests (Slice C, function owned by
 * Slice B in agent/sie.ts). Identical vectors => 1, orthogonal => 0.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cosine } from '../sie';

function approx(actual: number, expected: number, eps = 1e-9): void {
  assert.ok(
    Math.abs(actual - expected) < eps,
    `expected ${actual} to be within ${eps} of ${expected}`,
  );
}

test('identical vectors => 1', () => {
  approx(cosine([1, 2, 3], [1, 2, 3]), 1);
  approx(cosine([0.5, -1, 0], [0.5, -1, 0]), 1);
});

test('orthogonal vectors => 0', () => {
  approx(cosine([1, 0], [0, 1]), 0);
  approx(cosine([1, 2, 0], [0, 0, 5]), 0);
});

test('opposite vectors => -1', () => {
  approx(cosine([1, 2], [-1, -2]), -1);
});

test('scaled vectors still => 1 (magnitude invariant)', () => {
  approx(cosine([1, 1], [5, 5]), 1);
});
