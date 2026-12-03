/**
 * Warm-up script: calls each SIE model once with tiny inputs and prints
 * per-model latency, so the demo/eval can warm the models before timing.
 * SIE Serverless cold starts can take minutes on first call per model;
 * run `npm run warmup` before any timed run.
 *
 * Usage: npx tsx agent/warmup.ts   (npm run warmup)
 */
import { embedTexts, rerank, decide, draftNote, guardCheck } from "./sie";

async function timed<T>(
  label: string,
  model: string,
  fn: () => Promise<T>,
): Promise<T> {
  const start = Date.now();
  try {
    const result = await fn();
    console.log(`${label} (${model}): ${Date.now() - start}ms OK`);
    return result;
  } catch (err) {
    console.log(
      `${label} (${model}): ${Date.now() - start}ms FAILED — ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    throw err;
  }
}

async function main(): Promise<void> {
  console.log("Warming SIE models (tiny inputs, one call per model)...");
  await timed("embed", "Qwen/Qwen3-Embedding-4B", async () => {
    const vectors = await embedTexts([{ id: "warmup-1", text: "warmup" }]);
    const v = vectors.get("warmup-1");
    console.log(`  dims: ${v ? v.length : "none"}`);
  });
  await timed("rerank", "Qwen/Qwen3-Reranker-4B", () =>
    rerank("warmup", [{ id: "warmup-1", text: "warmup" }]),
  );
  await timed("decide", "fastino/GLiNER2.5-Decide", () =>
    decide("kind", "What kind of issue is this?", {
      bug: "a defect in the code",
      docs: "a documentation issue",
    }, "warmup"),
  );
  await timed("chat", "Qwen/Qwen3.8-27B-FP8", () =>
    draftNote("Say hello in one word.", {
      type: "object",
      properties: { greeting: { type: "string" } },
      required: ["greeting"],
    }),
  );
  await timed("guard", "Qwen/Qwen3Guard-Gen-4B", () =>
    guardCheck("say hello"),
  );
  console.log("Warm-up complete.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
