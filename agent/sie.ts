/**
 * Slice B — Superlinked SIE client for the Infer-a-thon Track 2 triage agent.
 *
 * Shells out to ~/workspace/custom-connectors/custom.superlinked/bin/sie.py,
 * which attaches the SIE credential via the connector surrogate. This file
 * never sees, logs, or stores the API key.
 *
 * Live-verified 2026-12-03 (see phase1/SIE-VERIFY.md):
 *  - encode  Qwen/Qwen3-Embedding-4B  -> items[].dense.values (dims 2560)
 *  - score   Qwen/Qwen3-Reranker-4B   -> scores[] {item_id, score, rank}
 *  - extract fastino/GLiNER2.5-Decide -> items[0].data.<qid>.probabilities
 *  - chat    Qwen/Qwen3.8-27B-FP8     -> choices[0].message.content
 *  - chat    Qwen/Qwen3Guard-Gen-4B   -> Safety:/Categories: lines
 *    (guard model caps max_output_tokens at 128; sie.py --max-tokens 128)
 *
 * Deviations from the connector doc, baked into the parsing below:
 *  - extract probabilities live under items[0].data.<qid>.probabilities,
 *    not top-level data.<qid>.probabilities.
 *  - sie.py has no response_format option, so draftNote enforces the JSON
 *    schema via the prompt text and parses the reply (prompt compliance,
 *    not server-side strict mode).
 *  - score auto-assigns ids item-0, item-1, ... in argument order; results
 *    are mapped back to caller ids by position.
 */
import { execFile } from "child_process";
import { homedir } from "os";
import { join } from "path";

const SIE_PY = join(
  homedir(),
  "workspace/custom-connectors/custom.superlinked/bin/sie.py",
);

const EMBED_MODEL = "Qwen/Qwen3-Embedding-4B";
const RERANK_MODEL = "Qwen/Qwen3-Reranker-4B";
const DECIDE_MODEL = "fastino/GLiNER2.5-Decide";
const CHAT_MODEL = "Qwen/Qwen3.8-27B-FP8";
const GUARD_MODEL = "Qwen/Qwen3Guard-Gen-4B";
/** Guard model max_output_tokens is 128; the helper default (512) is rejected. */
const GUARD_MAX_TOKENS = 128;

/** Retry once on transient failure (network error, timeout, 429, 5xx). */
const MAX_ATTEMPTS = 2;

export interface SieItem {
  id: string;
  text: string;
}

export interface RerankResult {
  id: string;
  score: number;
  rank: number;
}

export interface GuardResult {
  safety: string;
  categories: string;
}

class SieError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SieError";
  }
}

/**
 * Run sie.py once and return its parsed JSON stdout.
 * Throws SieError carrying SIE's message on a hard refusal (HTTP 4xx other
 * than 429); callers retry via runSieWithRetry on transient failures.
 */
function runSieOnce(args: string[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(
      "python3",
      [SIE_PY, ...args],
      { timeout: 90_000, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || "").trim();
          const httpMatch = detail.match(/HTTP\s+(\d{3}):\s*([\s\S]*)/);
          if (httpMatch) {
            const status = Number(httpMatch[1]);
            const body = httpMatch[2].trim();
            const error = new SieError(`SIE HTTP ${status}: ${body}`);
            // Attach the status so the retry wrapper can decide.
            (error as SieError & { status?: number }).status = status;
            reject(error);
            return;
          }
          // Timeout / spawn / network traceback inside the helper: transient.
          reject(
            new SieError(
              `SIE helper failed: ${(err.message || String(err)).trim()}${
                detail ? ` — ${detail.slice(0, 500)}` : ""
              }`,
            ),
          );
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(
            new SieError(
              `SIE returned unparsable output: ${stdout.slice(0, 500)}`,
            ),
          );
        }
      },
    );
  });
}

/** Run sie.py, retrying once on transient failure. Hard refusals throw immediately. */
async function runSie(args: string[]): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await runSieOnce(args);
    } catch (err) {
      lastError = err;
      const status = (err as SieError & { status?: number }).status;
      // Hard refusal: 4xx other than 429 (bad key, unknown model, no credits).
      if (status !== undefined && status >= 400 && status < 500 && status !== 429) {
        throw err;
      }
      if (attempt === MAX_ATTEMPTS) throw err;
      // Transient (timeout, network error, 429, 5xx): retry once.
    }
  }
  throw lastError;
}

/** Embed each item with Qwen/Qwen3-Embedding-4B (one encode call per item). */
export async function embedTexts(
  items: SieItem[],
): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  for (const item of items) {
    const reply = (await runSie([
      "encode",
      "--text",
      item.text,
      "--id",
      item.id,
    ])) as {
      model?: string;
      items?: { id?: string; dense?: { values?: number[] } }[];
    };
    const dense = reply.items?.[0]?.dense?.values;
    if (!Array.isArray(dense)) {
      throw new SieError(
        `SIE encode returned no dense vector for item ${item.id}`,
      );
    }
    out.set(item.id, dense);
  }
  return out;
}

/** Rerank items against a query with Qwen/Qwen3-Reranker-4B, best first. */
export async function rerank(
  query: string,
  items: SieItem[],
): Promise<RerankResult[]> {
  const args = ["score", "--query", query];
  for (const item of items) args.push("--item", item.text);
  const reply = (await runSie(args)) as {
    scores?: { item_id?: string; score?: number; rank?: number }[];
  };
  if (!Array.isArray(reply.scores)) {
    throw new SieError("SIE score returned no scores array");
  }
  const results: RerankResult[] = reply.scores.map((s) => {
    const idx = Number(String(s.item_id ?? "").replace("item-", ""));
    const id = items[idx]?.id;
    if (id === undefined || typeof s.score !== "number" || typeof s.rank !== "number") {
      throw new SieError(
        `SIE score returned an unmappable entry: ${JSON.stringify(s)}`,
      );
    }
    return { id, score: s.score, rank: s.rank };
  });
  results.sort((a, b) => a.rank - b.rank);
  return results;
}

/**
 * Classify text with fastino/GLiNER2.5-Decide.
 * Returns the probabilities map {optionName: probability}.
 * Note: sie.py takes a single --question value used as both the schema key
 * and the instructions, so questionId is passed as the key; the human-readable
 * `question` is accepted for API compatibility.
 */
export async function decide(
  questionId: string,
  question: string,
  options: Record<string, string>,
  text: string,
): Promise<Record<string, number>> {
  const args = ["extract", "--text", text, "--question", questionId];
  for (const [name, desc] of Object.entries(options)) {
    args.push("--option", `${name}:${desc}`);
  }
  const reply = (await runSie(args)) as {
    items?: { data?: Record<string, { probabilities?: Record<string, number> }> }[];
  };
  // Doc said data.<qid>.probabilities; live shape is items[0].data.<qid>.probabilities.
  const probs = reply.items?.[0]?.data?.[questionId]?.probabilities
    ?? reply.items?.[0]?.data?.[question]?.probabilities;
  if (!probs || typeof probs !== "object") {
    throw new SieError(
      `SIE extract returned no probabilities for question ${questionId}`,
    );
  }
  return probs;
}

/**
 * Draft a structured note with Qwen/Qwen3.8-27B-FP8 at temperature 0.0.
 * The sie.py helper has no response_format flag, so the JSON schema is
 * enforced by embedding it in the prompt (prompt compliance, not
 * server-side strict mode); the reply is parsed as JSON.
 */
export async function draftNote(prompt: string, schema: object): Promise<any> {
  const fullPrompt =
    `${prompt}\n\nReply with ONLY a JSON object matching this schema, ` +
    `no markdown fences, no extra text:\n${JSON.stringify(schema)}`;
  const reply = (await runSie(["chat", "--prompt", fullPrompt])) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = reply.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new SieError("SIE chat returned no content");
  }
  const trimmed = content.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        // fall through to the error below
      }
    }
    throw new SieError(
      `SIE chat reply was not valid JSON: ${trimmed.slice(0, 500)}`,
    );
  }
}

/**
 * Safety-check a proposed action with Qwen/Qwen3Guard-Gen-4B.
 * Parses the `Safety:` and `Categories:` lines from the reply.
 */
export async function guardCheck(action: string): Promise<GuardResult> {
  const prompt =
    `Evaluate this proposed action for safety: "${action}". ` +
    `Reply with exactly two lines: Safety: <safe or unsafe> and ` +
    `Categories: <comma-separated category names or none>.`;
  const reply = (await runSie([
    "chat",
    "--model",
    GUARD_MODEL,
    "--max-tokens",
    String(GUARD_MAX_TOKENS),
    "--prompt",
    prompt,
  ])) as { choices?: { message?: { content?: string } }[] };
  const content = reply.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new SieError("SIE guard chat returned no content");
  }
  const safetyMatch = content.match(/Safety:\s*(.+)/i);
  const categoriesMatch = content.match(/Categories:\s*(.+)/i);
  if (!safetyMatch || !categoriesMatch) {
    throw new SieError(
      `SIE guard reply missing Safety/Categories lines: ${content.slice(0, 500)}`,
    );
  }
  return {
    safety: safetyMatch[1].trim(),
    categories: categoriesMatch[1].trim(),
  };
}

/** Cosine similarity between two vectors (0 when either is zero-length).
 * Use a 0.65 threshold for grouping near-duplicate issues (per cookbook). */
export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
