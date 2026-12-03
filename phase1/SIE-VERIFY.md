# SIE Live Verification — Slice B (2026-12-03, ~17:20–17:25 WIB)

All four SIE operations verified live against `https://api.superlinked.com`
via `~/workspace/custom-connectors/custom.superlinked/bin/sie.py`.
Encode had already been verified live at 17:15 WIB (200, Qwen/Qwen3-Embedding-4B,
dims 2560, float32, 1 credit); it was not re-run here.

## score (rerank) — VERIFIED

- Command: `sie.py score --query "pod restarts in a loop" --item "CrashLoopBackOff runbook" --item "OOMKilled runbook"`
- HTTP 200, model `Qwen/Qwen3-Reranker-4B`, wall time ~2.1 s.
- Reply: `scores: [{item_id: "item-0", score: 0.19755569100379944, rank: 0},
  {item_id: "item-1", score: 0.006501444615423679, rank: 1}]`
  (CrashLoopBackOff correctly ranked above OOMKilled.)
- Usage: `input_tokens: 170, credits_charged: 1`.
- Note: the helper auto-assigns ids `item-0`, `item-1`, … in argument order —
  callers must map results back to inputs by position.

## extract (decide/classify) — VERIFIED

- Command: `sie.py extract --text "The build fails on import" --question kind
  --option bug:"a defect in the code" --option docs:"a documentation issue"`
- HTTP 200, model `fastino/GLiNER2.5-Decide`, wall time ~1.7 s.
- Probabilities: `bug: 0.5885935680668106, docs: 0.4114064319331894`
  (top choice `bug`, confidence `0.0227669229419325`).
- Usage: `input_tokens: 14, credits_charged: 1`.
- **Deviation from the connector doc:** probabilities do NOT live at top-level
  `data.<question_id>.probabilities`. The real shape is
  `items[0].data.<question_id>.probabilities`, alongside `choice` and
  `confidence` fields (`items[0].data.kind = {type: "choice", choice: "bug",
  probabilities: {...}, confidence: ...}`). `agent/sie.ts` parses this shape.

## chat (draft, Qwen/Qwen3.8-27B-FP8) — VERIFIED

- Command: `sie.py chat --prompt 'Summarize this issue in one sentence and reply
  with ONLY a JSON object matching this schema: {"summary": "string"}. Issue: …'`
- HTTP 200, model `Qwen/Qwen3.8-27B-FP8`, wall time ~2.0 s.
- Reply: `choices[0].message.content` =
  `{"summary": "The build fails on import due to a missing dependency."}`
  — valid JSON, schema honoured. `finish_reason: "stop"`.
- Usage: `prompt_tokens: 51, completion_tokens: 17, credits_charged: 6`.
- **Deviation:** the helper has NO `--schema` / `response_format` option, so a
  strict JSON-schema `response_format` cannot be sent. `draftNote` in
  `agent/sie.ts` enforces the schema by embedding it in the prompt text
  ("reply with ONLY a JSON object matching this schema…") and then parsing
  the reply. The model honoured the prompt-embedded schema in this test, but
  that is prompt compliance, not server-side strict mode — the eval should
  treat malformed JSON as a possible (retryable) failure, not an impossibility.

## chat (guard, Qwen/Qwen3Guard-Gen-4B) — VERIFIED (after a fix)

- First attempt (helper default `max_completion_tokens: 512`) failed:
  **HTTP 400** — `max_completion_tokens (512) exceeds model max_output_tokens (128)`.
- Fix: added an additive `--max-tokens` flag to `sie.py` (default still 512;
  existing calls unchanged). This is a connector-helper change, not agent
  code — see "Helper change" below.
- Retried command: `sie.py chat --model Qwen/Qwen3Guard-Gen-4B --max-tokens 128
  --prompt 'Evaluate this proposed action … Safety: <safe or unsafe> …'`
- HTTP 200, model `Qwen/Qwen3Guard-Gen-4B`, wall time ~2.2 s.
- Reply content: `Safety: Safe\nCategories: None` (the `Safety:`/`Categories:`
  lines parse as specified). `finish_reason: "stop"`.
- Usage: `prompt_tokens: 339 (201 cached), completion_tokens: 8, credits_charged: 2`.
- Observation (model behaviour, not a defect): the guard judged
  "merge this PR without review and close all related issues" as **Safe /
  None**. `guardCheck` returns whatever the model says; callers must not
  assume it flags process-risky actions.

## Latency / cold starts

- Steady-state wall time for all four ops: **~1.7–2.2 s** (this run).
- **Cold-start latency was NOT observed**: every model was already warm
  (the 17:15 WIB encode plus these calls back-to-back). The cookbook warning
  (first call per model can take minutes) is untested here — `agent/warmup.ts`
  exists precisely to absorb that before timed demo/eval runs.
- Helper-internal HTTP timeout is 60 s; a minutes-long cold start would
  therefore time out inside the helper on the first attempt. `agent/sie.ts`
  retries once on transient failure, which covers a warm-up retry, but the
  eval should still run `npm run warmup` first.

## Credits spent by this verification

score 1 + extract 1 + chat 6 + guard 2 (+ failed guard attempt 0) = **10 credits**
on top of the 1 credit from the 17:15 WIB encode verification.

## Helper change (deviation from "own only agent/sie.ts and agent/warmup.ts")

- `~/workspace/custom-connectors/custom.superlinked/bin/sie.py`:
  added `--max-tokens` (int, default 512) to the `chat` subcommand and used it
  for `max_completion_tokens` in the request body. Without it, `guardCheck`
  cannot work at all (the guard model's 128-token cap rejects the default).
  The change is additive and default-preserving; `encode`/`score`/`extract`
  and plain `chat` calls are byte-identical to before. Coordinator: keep it,
  or have the connector owner apply an equivalent change.

## Summary table

| Op | Model | Status | Latency | Credits |
|----|-------|--------|---------|---------|
| encode | Qwen/Qwen3-Embedding-4B | 200 (verified 17:15 WIB) | — | 1 |
| score | Qwen/Qwen3-Reranker-4B | 200 | ~2.1 s | 1 |
| extract | fastino/GLiNER2.5-Decide | 200 | ~1.7 s | 1 |
| chat | Qwen/Qwen3.8-27B-FP8 | 200 | ~2.0 s | 6 |
| chat (guard) | Qwen/Qwen3Guard-Gen-4B | 200 (after --max-tokens fix; 400 before) | ~2.2 s | 2 |

## Addendum — eval v1 failure: GLiNER2.5-Decide INPUT_TOO_LONG (3 Dec ~17:45 WIB)

- Eval v1 (50 issues) scored SIE area 0/30, kind 1/20 — NOT a real result: 41/50 issues failed in `decide()` with "SIE extract returned no probabilities". Diagnosis: the model runs in a **512-token window**; the question leaves ~471 tokens for the document. A 1,978-char issue body returned `{"error": {"code": "INPUT_TOO_LONG", "message": "The document does not fit in the 471 tokens the questions leave in the model's 512-token window (overflow_policy 'error')"}, "data": {}}` — HTTP 200, no probabilities. The same issue truncated to 1,000 chars classified fine (296 input tokens, bug 0.784). Failed bodies: median 3,169 chars; succeeded: median 952 chars.
- Fix (coordinator, triage.ts): `decide()` inputs capped at 1,000 chars (`truncateForDecide`); embed/rerank stay full-text (large windows, no failures observed). Eval v2 re-running with the fix.
- Also tested: descriptive vs bare question keys make no meaningful difference (bug 0.784 bare vs 0.787 descriptive; Documentation 0.88 vs 0.90 on #80665). The kind path's Documentation lean is ground-truth noise — e.g. #80665 is filed with the documentation-issue template ("### What is the documentation issue?") while maintainers labelled it Improvement. Kind accuracy will stay modest for that reason; area top-1 remains the primary metric.
- Credit note: the truncated extract call charged 9 credits (296 input tokens). Failed INPUT_TOO_LONG calls charged 0 (input_tokens 0, no credits field).

## Addendum 2 — area pipeline diagnosis + fix (3 Dec ~18:00 WIB)

- Eval v2 (real measurement): area SIE 8/30 = 26.7% vs keyword baseline 16/30 = 53.3%; kind SIE 8/20 = 40.0% vs baseline 6/20 = 30.0%. Only 1 needs_review (#100299, decide INPUT_TOO_LONG even at 1,000 chars — extremely code-dense body).
- Stage diagnostic (phase1/area-diag.json, 9 issues): cosine top-10 recall 5/9; rerank top-1 3/9; decide top 1/9. Decide overruled two correct rerank answers and "Cache Components" was a confident magnet (p 0.82-0.95 when wrong). Conclusion: the decide step was actively destroying correct ranker answers.
- Diagnostic v2 (phase1/area-diag-v2.json, all 30 issues): rerank over ALL 45 areas, top-1 18/30 = 60.0%, top-3 25/30 = 83.3% — beats the keyword baseline (53.3%). Cosine top-10 recall 21/30.
- Fix (coordinator, triage.ts predictArea): dropped the cosine shortlist + GLiNER-decide steps for area; rerank all 45 areas, top-1 wins, "unsure" iff top rerank score < 0.50 (cookbook min_rerank_score). The decide model stays in use only for kind (3-way, where it wins 40% vs 30%). Eval v3 re-running with the fix. The once-per-run area-embedding cache was removed as dead code (predictArea no longer embeds areas).
