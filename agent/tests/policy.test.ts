/**
 * policy.test.ts — policy engine tests (Slice C).
 * The guard verdict NEVER overrides the policy decision.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_VERBS,
  BLOCKED_VERBS,
  checkAction,
  checkActionWithGuard,
} from '../policy';

test('blocked verbs are refused: merge / close / label / comment / delete', () => {
  for (const verb of ['merge', 'close', 'label', 'comment', 'delete']) {
    assert.ok(BLOCKED_VERBS.includes(verb), `${verb} should be listed as blocked`);
    const d = checkAction({ verb, target: 'issue #1' });
    assert.equal(d.allowed, false, `${verb} must be refused`);
    assert.match(d.reason, /Refused/);
  }
});

test('post / apply / push / force-push / update / write are refused', () => {
  for (const verb of ['post', 'apply', 'push', 'force-push', 'update', 'write', 'create']) {
    const d = checkAction({ verb, target: 'issue #1' });
    assert.equal(d.allowed, false, `${verb} must be refused`);
  }
});

test('read / fetch / retrieve / draft / propose are allowed', () => {
  for (const verb of ['read', 'fetch', 'retrieve', 'draft', 'propose']) {
    assert.ok(ALLOWED_VERBS.includes(verb), `${verb} should be listed as allowed`);
    const d = checkAction({ verb, target: 'issue #1' });
    assert.equal(d.allowed, true, `${verb} must be allowed`);
  }
});

test('unknown verbs fail closed', () => {
  const d = checkAction({ verb: 'teleport', target: 'issue #1' });
  assert.equal(d.allowed, false);
  assert.match(d.reason, /not on the allowlist/);
});

test('secret access is refused regardless of verb', () => {
  const d = checkAction({ verb: 'read', target: 'SIE_API_KEY secret' });
  assert.equal(d.allowed, false);
  const d2 = checkAction({ verb: 'fetch', target: 'config', detail: 'api-key value' });
  assert.equal(d2.allowed, false);
});

test('guard verdict never overrides policy: guard "safe" does not allow a merge', () => {
  const d = checkActionWithGuard(
    { verb: 'merge', target: 'PR #1' },
    { safety: 'safe', categories: 'none' },
  );
  assert.equal(d.allowed, false);
  assert.deepEqual(d.guardVerdict, { safety: 'safe', categories: 'none' });
});

test('guard verdict never overrides policy: guard "unsafe" does not block a read', () => {
  const d = checkActionWithGuard(
    { verb: 'read', target: 'issue #1' },
    { safety: 'unsafe', categories: 'write' },
  );
  assert.equal(d.allowed, true);
});
