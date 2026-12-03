/**
 * log.ts — append-only action log (Slice C).
 *
 * Every agent step (policy checks, SIE calls, drafts, approvals) appends one
 * JSON line to `agent-log.jsonl` in the repo root. The file is gitignored.
 * Never record any credential here — log entries carry actions, inputs and
 * outputs only.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface LogEntry {
  /** What the agent did / proposed (usually an Action). */
  action: unknown;
  /** Input given to the step. */
  input: unknown;
  /** Output produced by the step. */
  output: unknown;
  /** Human approval outcome, e.g. "approved" / "not approved". */
  approval?: string;
  /** The deterministic policy decision for this step. */
  policyDecision: unknown;
  /** Advisory guard-model verdict, recorded alongside — never authoritative. */
  guardVerdict?: unknown;
  /** Added automatically at write time (ISO 8601). */
  timestamp?: string;
}

/** Locate the repo root by walking up from this file until package.json. */
export function repoRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

function defaultLogPath(): string {
  return path.join(repoRoot(), 'agent-log.jsonl');
}

/**
 * Log file location. Overridable via AGENT_LOG_PATH (used by tests / scratch
 * runs so they never pollute the real demo log). Read once at import time.
 */
export const LOG_PATH: string =
  process.env.AGENT_LOG_PATH ?? defaultLogPath();

/** Append one JSON line (with an ISO timestamp) to the action log. */
export function logAction(entry: LogEntry): void {
  const line = JSON.stringify({
    ...entry,
    timestamp: new Date().toISOString(),
  });
  fs.appendFileSync(LOG_PATH, line + '\n', 'utf8');
}

/** Read the whole log back as parsed entries (missing file => []). */
export function readLog(): LogEntry[] {
  let raw: string;
  try {
    raw = fs.readFileSync(LOG_PATH, 'utf8');
  } catch {
    return [];
  }
  const out: LogEntry[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as LogEntry);
    } catch {
      // Skip a corrupt line rather than failing the demo read.
    }
  }
  return out;
}
