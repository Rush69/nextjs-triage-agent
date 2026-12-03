/**
 * GitHub data layer for the Infer-a-thon Track 2 (Option B) triage agent.
 *
 * Read-only. Every call shells out to the GitHub connector CLI
 * (`/opt/hatch/bin/github`, OAuth via the Muse GitHub connector) and parses
 * its JSON output. No credentials are handled here — the connector owns auth.
 * Do NOT point this at unauthenticated REST: the shared egress IP is rate
 * limited (verified 2026-12-03).
 *
 * No dependencies: Node builtins only. Compiles under the repo tsconfig
 * (strict, commonjs, ES2022).
 */

import { execFileSync } from "node:child_process";

/** Path to the GitHub connector CLI. Overridable for tests. */
export const GITHUB_CLI: string =
  process.env.GITHUB_CLI ?? "/opt/hatch/bin/github";

/** One GitHub issue, in the same shape as data/*.json. */
export interface Issue {
  number: number;
  title: string;
  body: string;
  /** Label names, exactly as assigned on the repo. */
  labels: string[];
  /** Lowercase: "open" | "closed". */
  state: string;
  createdAt: string;
  updatedAt: string;
  url: string;
  author: string | null;
  commentsCount: number;
}

/** The stripped shape the agent predicts from: labels are never included. */
export interface IssueInput {
  number: number;
  title: string;
  body: string;
}

/** One CI check run on a pull request's head commit. */
export interface CheckRun {
  name: string;
  /** "success" | "failure" | "skipped" | "cancelled" | "neutral" | null
   *  (null while the run is still in progress). */
  conclusion: string | null;
  url: string | null;
}

export interface ListIssuesOptions {
  /** Exact label names; the connector ANDs them. */
  labels?: string[];
  state?: "open" | "closed" | "all";
  /** ISO 8601 timestamp; filters by updated date server-side. */
  since?: string;
  perPage?: number;
  /** Cursor for pagination (endCursor from a previous call). */
  after?: string;
}

export interface ListIssuesResult {
  issues: Issue[];
  totalCount: number | null;
  endCursor: string | null;
  hasNextPage: boolean;
}

/** Strip an issue down to the shape the agent predicts from. */
export function toIssueInput(issue: Issue): IssueInput {
  return { number: issue.number, title: issue.title, body: issue.body };
}

/* ------------------------------------------------------------------ */
/* Connector plumbing                                                  */
/* ------------------------------------------------------------------ */

/**
 * Run one connector read tool and return the parsed inner JSON payload.
 * The CLI prints {"ok":true,"result":{"content":[{"text":"<json>"}]}}.
 */
function callReadTool(tool: string, args: Record<string, unknown>): unknown {
  let stdout: string;
  try {
    stdout = execFileSync(
      GITHUB_CLI,
      ["call-read-tool", "--name", tool, "--arguments-json", JSON.stringify(args)],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 180_000 },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`github connector call failed (${tool}): ${msg}`);
  }
  let envelope: unknown;
  try {
    envelope = JSON.parse(stdout);
  } catch {
    throw new Error(`github connector returned non-JSON for ${tool}`);
  }
  if (!isRecord(envelope) || envelope.ok !== true) {
    throw new Error(
      `github connector error for ${tool}: ${JSON.stringify(envelope).slice(0, 500)}`,
    );
  }
  const content = (envelope.result as { content?: unknown[] }).content;
  const text = Array.isArray(content) ? (content[0] as { text?: unknown }).text : undefined;
  if (typeof text !== "string") {
    throw new Error(`github connector returned no text payload for ${tool}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`github connector returned non-JSON payload for ${tool}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

/** Labels arrive as plain strings (issue_read/list_issues) or as objects
 *  with a `name` field (search results). Accept both. */
function labelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === "string") names.push(item);
    else if (isRecord(item) && typeof item.name === "string") names.push(item.name);
  }
  return names;
}

/**
 * Normalize one raw issue object (issue_read/get or list_issues shape)
 * into an Issue. list_issues does not return an html_url, so the URL is
 * derived from owner/repo/number when it is absent.
 */
function normalizeIssue(raw: unknown, owner: string, repo: string): Issue | null {
  if (!isRecord(raw)) return null;
  // Defensive: never treat a pull request as an issue if the payload says so.
  if (raw.pull_request !== undefined && raw.pull_request !== null) return null;
  const number = raw.number;
  if (typeof number !== "number") return null;
  const user = isRecord(raw.user) ? raw.user : null;
  return {
    number,
    title: asString(raw.title),
    body: asString(raw.body),
    labels: labelNames(raw.labels),
    state: asString(raw.state).toLowerCase(),
    createdAt: asString(raw.created_at),
    updatedAt: asString(raw.updated_at),
    url:
      asString(raw.html_url) ||
      `https://github.com/${owner}/${repo}/issues/${number}`,
    author: user && typeof user.login === "string" ? user.login : null,
    commentsCount:
      typeof raw.comments === "number" ? raw.comments : 0,
  };
}

/* ------------------------------------------------------------------ */
/* Public fetch helpers                                                */
/* ------------------------------------------------------------------ */

/** Fetch a single issue by number. Throws if the issue does not exist. */
export function fetchIssue(owner: string, repo: string, number: number): Issue {
  const raw = callReadTool("issue_read", {
    owner,
    repo,
    issue_number: number,
    method: "get",
  });
  const issue = normalizeIssue(raw, owner, repo);
  if (issue === null) {
    throw new Error(`issue #${number} not found in ${owner}/${repo}`);
  }
  return issue;
}

/**
 * List issues with label/state/since filters.
 *
 * Notes:
 * - `since` filters by updated date server-side; filter `createdAt`
 *   client-side when the window is about creation date.
 * - Results are NOT guaranteed sorted by the connector; sort client-side
 *   (e.g. by createdAt) when order matters.
 * - The underlying list endpoint can in principle return pull requests;
 *   any item carrying a `pull_request` marker is dropped here.
 */
export function listIssues(
  owner: string,
  repo: string,
  opts: ListIssuesOptions = {},
): ListIssuesResult {
  const args: Record<string, unknown> = { owner, repo };
  if (opts.labels && opts.labels.length > 0) args.labels = opts.labels;
  if (opts.state && opts.state !== "all") {
    args.state = opts.state === "open" ? "OPEN" : "CLOSED";
  }
  if (opts.since) args.since = opts.since;
  if (opts.perPage) args.perPage = opts.perPage;
  if (opts.after) args.after = opts.after;

  const raw = callReadTool("list_issues", args);
  if (!isRecord(raw) || !Array.isArray(raw.issues)) {
    throw new Error(`unexpected list_issues payload: ${JSON.stringify(raw).slice(0, 300)}`);
  }
  const issues: Issue[] = [];
  for (const item of raw.issues) {
    const issue = normalizeIssue(item, owner, repo);
    if (issue !== null) issues.push(issue);
  }
  const pageInfo = isRecord(raw.pageInfo) ? raw.pageInfo : {};
  return {
    issues,
    totalCount: typeof raw.totalCount === "number" ? raw.totalCount : null,
    endCursor: typeof pageInfo.endCursor === "string" ? pageInfo.endCursor : null,
    hasNextPage: pageInfo.hasNextPage === true,
  };
}

/**
 * Fetch the CI check runs for a pull request's head commit.
 *
 * @param ref the pull request number (the connector's get_check_runs
 *   method is addressed by PR number, not by commit SHA).
 * @returns check runs in connector order (up to 100 per call); an empty
 *   array means the PR has no check runs (or is not a PR).
 */
export function fetchCheckRuns(owner: string, repo: string, ref: number): CheckRun[] {
  const raw = callReadTool("pull_request_read", {
    owner,
    repo,
    pullNumber: ref,
    method: "get_check_runs",
    perPage: 100,
  });
  if (!isRecord(raw) || !Array.isArray(raw.check_runs)) {
    throw new Error(`unexpected get_check_runs payload: ${JSON.stringify(raw).slice(0, 300)}`);
  }
  const runs: CheckRun[] = [];
  for (const run of raw.check_runs) {
    if (!isRecord(run)) continue;
    runs.push({
      name: asString(run.name),
      conclusion:
        run.conclusion === null || typeof run.conclusion === "string"
          ? (run.conclusion as string | null)
          : null,
      url:
        (typeof run.html_url === "string" ? run.html_url : null) ??
        (typeof run.details_url === "string" ? run.details_url : null),
    });
  }
  return runs;
}
