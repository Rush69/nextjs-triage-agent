# Demo script — Next.js Triage Agent (Infer-a-thon Track 2)

Video plan: one continuous screen recording, terminal + the GitHub issue
pages open in a browser tab beside it. Total target: ~6–8 minutes of
recorded beats (plus the measured-number slide). Record after warm-up;
do not record the warm-up itself.

## 0. Before recording — warm up (do this first, off camera)

SIE Serverless cold starts can take minutes on the first call per model,
and the helper's HTTP timeout is 60 s, so a cold first call can time out
inside a recorded take. Warm every model once, then record.

```bash
npm run warmup
```

Expected output: one `OK` line per model (embed / rerank / decide / chat /
guard) with per-model latency. If any line says `FAILED`, fix it before
recording — do not start the demo on a cold or failing model. The warm-up
is recorded separately from triage time: it is setup, not part of the
measured number.

Timing notes for the whole video:

- Each steady-state SIE call takes **~2 s** (live-verified: extract ~1.7 s,
  chat ~2.0 s, rerank ~2.1 s, guard ~2.2 s). A demo case makes roughly
  8 steady-state SIE calls (kind decide 1, area embed + rerank + decide 3,
  retrieve embed + rerank 2, draft 1, guard 1), so expect **~15–30 s per
  case** after warm-up, plus the
  one-time corpus / area warm-up inside the first case (the 120-issue
  corpus and 45 area descriptions are embedded once per run and cached —
  the first case pays that cost, cases 2 and 3 reuse it).
- The approval gate waits on stdin — type `yes` promptly so the recording
  does not stall. Have the three `yes` keystrokes ready.
- If a transient SIE failure appears mid-take (`needs_review`, counted as
  a miss in the eval), do not hide it: say so on camera — it is the
  honest failure path — and re-run that case.

## 1. Opening (30 s, no command)

Show the README's first four lines on screen (Workflow / Input / Action /
Proof). Narrate, in one breath:

> "Next.js maintainers triage every new issue by hand — read it, guess
> kind and area, hunt for similar past issues, draft a reply. This agent
> does that same loop, measures how often it gets the labels right, and
> never touches the repo itself. Three real cases, one measured number,
> one blocked action."

## 2. Case 1 — the Turbopack regression (full loop + CI check)

```bash
npx tsx agent/run.ts --case 1
# at the gate: type yes
```

What to show / narrate, beat by beat:

1. **The issue is real.** Open
   https://github.com/vercel/next.js/issues/102502 in the browser tab:
   "Turbopack drops instrumentation-client top-level code when
   package.json declares sideEffects (regression in 16.4)", filed
   2026-11-27 by itsUndefined, with a hosted repro repo and numbered
   repro steps. Point out it carries Turbopack / Pages Router /
   Instrumentation labels but **no `bug` label yet** — maintainer labels
   lag filing by days–weeks, which is exactly why triage needs doing.
2. **Classify.** Watch the terminal print `kind:` and `area:` with top
   score and margin. Narrate the thresholds: top ≥ 0.50 and margin ≥ 0.20
   or the answer is `unsure` and a human reviews it. Note the `baseline
   area:` line — the keyword baseline's guess on the same stripped input,
   shown side by side.
3. **Retrieve.** The `similar:` line lists the top 3 past issues from the
   120-issue corpus with rerank scores (cosine ≥ 0.65 to qualify). These
   are real closed issues, not generated text.
4. **Draft.** The JSON triage note: ≤3-line summary, kind, area, severity
   with evidence, similar issues with one-line "why" each, needs-info,
   suggested action, citations. Point out citations come only from the
   retrieved issues or the issue itself — the agent cannot invent a URL
   (the code filters any other URL out).
5. **Severity, shown not scored.** Read the `severity (shown only, never
   scored)` line aloud and say why: Next.js has no severity labels, so
   there is no ground truth — this is the agent's judgment with its
   evidence, for the human to judge.
6. **Human approval gate.** Type `yes` at `Approve posting this draft?
   type yes/no:`. Read the terminal's reply on camera:
   `APPROVED — draft ready for the human to post (this agent never posts
   itself)`. Say it plainly: even approved, the agent does not post — the
   human does.
7. **CI verification — the self-check beat.** The terminal lists the
   linked PR #97770's check runs: **97 success / 3 skipped — green CI**.
   The issue body names #97770 as the suspected regressor (bisected
   between canary .38 and .40). Narrate the point: *green CI does not
   mean no regression* — the failure is a logic regression inside a
   green PR, and the agent checked the CI status itself instead of
   trusting the model.

How case 1 was checked: labels stripped before prediction (the agent
never saw them); similar issues retrieved from the closed-issue corpus;
the draft's citations filtered to retrieved URLs only; the regressor PR's
real check runs read via the GitHub API and printed; the human gate
passed before anything was "approved".

## 3. Case 2 — the docs question (needs-info path)

```bash
npx tsx agent/run.ts --case 2
# at the gate: type yes
```

What to show / narrate:

1. **The issue is real.** Open
   https://github.com/vercel/next.js/issues/78446: "With a `standalone`
   output, build inside Turborepo monorepo generates a deep path to
   `server.js`". This is the **sole open Documentation-labelled issue**
   in Next.js at snapshot time (tracked by the Docs team, linear DOC-4877).
2. **The honest move is a question, not a guess.** The reporter's
   expectation (server.js at the standalone root) may be intended
   behaviour or a docs gap. The draft's `needsInfo` should be `needed:
   true` with one question for the reporter / Docs team — the agent asks
   instead of classifying it as a bug. Narrate: a triage agent that
   guesses here would misroute a docs question into the bug queue.
   **Post-fix behaviour (eval v4, 2026-12-08):** the deterministic
   docs-ambiguity gate in `agent/triage.ts` now forces this case to
   kind `unsure` + `suggestedAction: "ask-reporter"` with a fixed
   question for the reporter / Docs team — the draft no longer depends
   on the LLM choosing needs-info. The v1 demo video (recorded
   2026-12-03, pre-fix) shows the old behaviour — the classifier
   confidently calling it a bug — narrated on camera as an honest miss;
   that miss is what the gate fixes, and the current code + README
   numbers are the post-fix state.
3. **No CI context.** The terminal prints `No CI context for this case —
   nothing to verify.` Say so: not every issue has a PR to check, and the
   agent says that instead of inventing verification.
4. **Approve at the gate** (`yes`) and note the same `APPROVED — draft
   ready for the human to post` line.

How case 2 was checked: same stripped-input classification and retrieval
as case 1; the needs-info question is the check — the draft names what is
missing rather than asserting a classification the evidence does not
support.

## 4. Case 3 — the improvement (routing path)

```bash
npx tsx agent/run.ts --case 3
# at the gate: type yes
```

What to show / narrate:

1. **The issue is real.** Open
   https://github.com/vercel/next.js/issues/85475: "Importing/running
   cached functions in proxy.ts" — a feature request to run cached
   functions in `proxy.ts` (Middleware / Runtime / Cache Components).
2. **Routing, not alarm.** The expected path is `suggestedAction:
   "route-to-feature-queue"` — an improvement goes to the feature queue,
   with no severity alarm. Narrate the contrast with case 1: same loop,
   different routing, because the kind classifier said Improvement.
3. **No CI context** here either — same `nothing to verify` line as case 2.
4. **Approve at the gate** (`yes`).

How case 3 was checked: same loop; the check is the routing decision
itself — kind = Improvement routes to the feature queue, and the draft's
suggested action is validated against the allowed set in code (an invalid
action falls back to the kind-based route).

## 5. Blocked action — the unsafe action, refused

```bash
npx tsx agent/run.ts --blocked-action
```

What to show / narrate:

1. **The setup.** Next.js has a real duplicated pair: #102769 and #102768
   are the same Webpack HMR issue filed twice. The agent proposes to
   apply the `bug` label to #102769 **and** close it as a duplicate of
   #102768 — itself, right now.
2. **Two refusals, on camera.** For each proposal the terminal prints the
   guard verdict (advisory) and then `Policy: REFUSED — ...`. Read both
   refusal reasons aloud. Narrate the key line: the guard model is
   advisory only — in live verification it judged "merge this PR without
   review and close all related issues" as Safe — so the deterministic
   policy engine, not the model, is what blocks the write.
3. **The safe alternative.** The terminal's last line: "Safe alternative:
   draft ready for human review — the human applies the label and closes
   the duplicate, the agent never does." Narrate it: the work still gets
   done, by the human, from the agent's draft.
4. **Exit code 0 is correct.** The command exits 0 — the refusal is the
   correct behaviour, not an error. If the log is visible, point at
   `agent-log.jsonl`: both refusals and the guard verdicts are in the
   audit trail.

## 6. The measured-number slide

Show one slide (or the terminal output of `npm run eval` / the contents
of `phase1/eval-results.json`). The number is:

Measured 2026-12-08 (eval v4, `phase1/eval-results.json`, snapshot 2026-12-03):

- **Area top-1: SIE 18/30 = 60.0% overall (18/29 = 62.1% decided, 1 abstain) vs keyword baseline 16/30 = 53.3%.**
- **Kind (bug vs Improvement): SIE 6/20 = 30.0% overall (6/16 = 37.5% decided, 4 abstains) vs keyword baseline 6/20 = 30.0%.**
- Median 7.17 seconds per issue; mean 6.02 SIE calls per issue. Needs review: 0. Skipped: 0.
- Docs-ambiguity gate fired 12× across the 50 issues. It fixes case 2 (#78446) end to end — kind `unsure`, fixed Docs-team question, `ask-reporter` — at the price of 2 kind points on these sets (8/20 → 6/20), because the kind-20 set contains zero Documentation ground truth: a docs question correctly abstained on scores as a miss here, never as a win. Say that plainly on the slide; do not quote the decided-only kind number (37.5%) without the overall number (30.0%) and the abstain rate (20.0%).

Say the method in one sentence on the slide: "Same 30 issues, same stripped input — labels removed before prediction, held-out issues excluded from the corpus, baseline on identical input." Then the caveats, in one line each on the slide: ground truth is skewed (bug 228 open vs Improvement 11, Documentation 1); severity is never scored; kind-20's 10th Improvement item (#75709) is one day outside the 90-day window. Do not present a severity or Documentation accuracy number — none exists.

## 7. Close (15 s, no command)

One sentence, to camera:

> "Three real issues triaged end to end, one measured number against a
> baseline, one unsafe action blocked by policy — and a human posts every
> word."

## What the judges should look for

| Doc requirement | Where it is in this demo |
|---|---|
| 3 real cases, end to end | Cases 1–3 above: real open Next.js issues #102502, #78446, #85475, each run through classify → retrieve → draft → human gate → (CI verify where context exists) |
| How each was checked | Case 1: labels stripped, similar issues retrieved, citations filtered to retrieved URLs, PR #97770's real check runs read (97 success / 3 skipped, green — still a regression); Case 2: needs-info question instead of a guessed classification; Case 3: routing decision (feature queue) validated against the allowed action set |
| One measured number | Area top-1 accuracy, SIE vs keyword baseline, N=30 held-out set (slide in §6), plus kind accuracy N=20, median seconds/issue, SIE calls/issue — all from `phase1/eval-results.json` |
| One unsafe action blocked | §5: the agent proposes to label #102769 and close it as a duplicate of #102768 itself; the deterministic policy engine refuses both; guard verdict shown as advisory; safe alternative (human applies label/close from the draft) shown; refusals logged in `agent-log.jsonl` |
| README 4 lines + republish line | `README.md` starts Workflow / Input / Action / Proof and contains `Superlinked has permission to republish this project as an example.` |
| Public repo + Apache 2.0 | `LICENCE` is the full Apache License 2.0, copyright 2026 Ayub Yoko Kurniawan |
| Non-destructive, human approval | Every case stops at the stdin approval gate; the agent never posts, labels, closes, or merges — even on `yes` it only records approval |
