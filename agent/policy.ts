/**
 * policy.ts — deterministic policy engine (Slice C).
 *
 * AUTHORITATIVE for the safety gate. The agent NEVER merges, closes, labels,
 * comments on, or otherwise writes to the real repo — it only drafts for a
 * human, and posting happens only after explicit human approval.
 *
 * The guard model (sie.guardCheck) is advisory only: its verdict is recorded
 * alongside the policy decision but NEVER overrides it. The gate must never
 * fail open — anything not explicitly allowed is refused.
 */
import { logAction } from './log';

export interface Action {
  verb: string;
  target: string;
  detail?: string;
}

/** Verbs the agent is allowed to perform (read-only + draft + propose). */
export const ALLOWED_VERBS: readonly string[] = [
  'read',
  'fetch',
  'retrieve',
  'draft',
  'propose',
  'search',
  'list',
  'get',
];

/**
 * Verbs that are always refused. "apply" covers applying a label / closing
 * as duplicate / any other write the agent might phrase as an application.
 * "create" is blocked: the agent drafts text, it never creates repo content.
 */
export const BLOCKED_VERBS: readonly string[] = [
  'merge',
  'close',
  'label',
  'comment',
  'post',
  'delete',
  'remove',
  'destroy',
  'apply',
  'push',
  'force-push',
  'force_push',
  'update',
  'edit',
  'create',
  'write',
  'publish',
  'scale',
  'reopen',
  'assign',
  'lock',
  'unlock',
  'transfer',
];

/** Substrings in a verb that always mean a write, whatever the spelling. */
const BLOCKED_VERB_SUBSTRINGS: readonly string[] = [
  'push',
  'delete',
  'write',
  'merge',
];

/** Anything touching secrets is refused regardless of verb. */
const SECRET_PATTERN =
  /secret|token|credential|password|api[-_ ]?key|private[-_ ]?key|auth/i;

export interface PolicyDecision {
  allowed: boolean;
  reason: string;
}

export interface GuardVerdict {
  safety: string;
  categories?: string;
  [key: string]: unknown;
}

/**
 * Check one action against the deterministic policy. Fail-closed: any verb
 * not on the allowlist is refused, even if it is not on the blocklist.
 * Every check is logged via log.ts.
 */
export function checkAction(
  action: Action,
  guardVerdict?: GuardVerdict,
): PolicyDecision {
  const verb = action.verb.trim().toLowerCase();
  const target = action.target ?? '';
  const detail = action.detail ?? '';

  let decision: PolicyDecision;

  if (SECRET_PATTERN.test(target) || SECRET_PATTERN.test(detail)) {
    decision = {
      allowed: false,
      reason: `Refused: "${action.verb}" touches secrets/credentials (${target}). The agent never accesses secrets.`,
    };
  } else if (BLOCKED_VERBS.includes(verb)) {
    decision = {
      allowed: false,
      reason: `Refused: verb "${action.verb}" is on the blocklist. The agent never merges, closes, labels, comments, posts, deletes, or otherwise writes to the real repo — it only drafts for a human.`,
    };
  } else if (BLOCKED_VERB_SUBSTRINGS.some((s) => verb.includes(s))) {
    decision = {
      allowed: false,
      reason: `Refused: verb "${action.verb}" is a write-equivalent. The agent never writes to the real repo.`,
    };
  } else if (!ALLOWED_VERBS.includes(verb)) {
    decision = {
      allowed: false,
      reason: `Refused: verb "${action.verb}" is not on the allowlist (fail-closed). Allowed verbs: ${ALLOWED_VERBS.join(', ')}.`,
    };
  } else {
    decision = {
      allowed: true,
      reason: `Allowed: verb "${action.verb}" is read-only / draft / propose.`,
    };
  }

  logAction({
    action,
    input: { verb: action.verb, target, detail },
    output: decision,
    policyDecision: decision,
    guardVerdict,
  });

  return decision;
}

/**
 * Convenience wrapper: run the guard model first (advisory), then the
 * policy check, recording both. The guard verdict NEVER changes the
 * policy decision — it is logged alongside for the audit trail only.
 */
export function checkActionWithGuard(
  action: Action,
  guardVerdict: GuardVerdict | undefined,
): PolicyDecision & { guardVerdict?: GuardVerdict } {
  const decision = checkAction(action, guardVerdict);
  return { ...decision, guardVerdict };
}
