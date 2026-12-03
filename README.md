Workflow: A Next.js maintainer triages each new issue by hand — reading the title and body, guessing the kind (bug / improvement / docs) and area (Turbopack, Webpack, …), searching for similar past issues, and drafting a reply; this agent does that same triage loop, but measures how often it gets the labels right and never acts on the repo itself.
Input: A vercel/next.js issue — number, title, and body only, with all labels stripped before prediction — plus a frozen snapshot of real repo history (120 closed issues as a retrieval corpus, 45 area labels, held-out sets of 30 area / 20 kind issues), snapshot date 2026-12-03.
Action: The agent classifies kind + area with Superlinked SIE, retrieves similar past issues, drafts a triage note with citations, and stops at a human-approval gate; a human reads the draft and posts it — the agent never merges, closes, labels, or comments on the real repo.
Proof: Area top-1 accuracy on the 30-issue held-out set, SIE vs a keyword baseline on identical stripped input (see "Measured number" below), plus an end-to-end demo on 3 real open issues and a blocked-action refusal logged in agent-log.jsonl.

Superlinked has permission to republish this project as an example.

# Next.js Triage Agent

An AI triage + review agent for **vercel/next.js**, built with **Superlinked
SIE** (Superlinked Inference Engine, Serverless) for the Infer-a-thon
Track 2 (Agentic Engineering). It reads real Next.js issues, predicts their
kind and area, finds similar past issues, drafts a triage note — and then
stops. A human approves and posts; the agent never writes to the repo.

## What it does

For each issue, the agent runs one loop:

1. **Fetch** — load the issue (title + body only; labels stripped).
2. **Classify** — predict kind (`bug` / `Improvement` / `Documentation`)
   and area (one of 45 labels) with SIE.
3. **Retrieve** — embed the issue, find similar past issues in the
   120-issue corpus (cosine ≥ 0.65, then rerank), return the top 3.
4. **Draft** — draft a triage note (summary, kind, area, severity with
   evidence, similar issues, needs-info question, suggested action,
   citations — citations only from retrieved issues or the issue itself,
   never invented).
5. **Human approval gate** — print the draft and ask `Approve posting
   this draft? type yes/no:`. On `yes` it records approval and prints
   `APPROVED — draft ready for the human to post (this agent never posts
   itself)`. On anything else it stops. Nothing is ever posted by the
   agent.
6. **Verify via CI status** — where the case carries CI context, read the
   linked PR's check runs and report whether CI is green. Green CI does
   not mean no regression (see demo case 1).
7. **Log everything** — every policy check, guard verdict, prediction,
   and approval decision is appended to `agent-log.jsonl`.

The agent also shows a **severity** (high / medium / low) with its keyword
evidence — but severity is **shown only, never scored**: no
severity/priority labels exist in Next.js, so there is no ground truth to
score against.

## The target: vercel/next.js

A real, live, high-velocity repo with real history — not a toy repo, not a
simulation. All figures fetched live 2026-12-03 (see
`phase0/OPTION-B-TARGET-ANALYSIS.md`).

| Fact | Value |
|---|---|
| Repo | `vercel/next.js`, default branch `canary`, licence MIT |
| Size | 2,592 MB git; ~87.8 MB source; ~1M+ lines (estimated from source bytes) |
| Stars / forks | 143,935 / 32,663 |
| Open issues / PRs | 1,150 / 3,022 |
| Velocity, last 30 days | 131 new issues (~4.4/day) + 1,268 new PRs (~42/day) |
| Labels | 89 total; kind: `bug`, `Improvement`, `Documentation`; ~40 area labels |
| CI | 40,000+ Actions runs; latest 20: 9 success, 3 skipped, 4 action_required, 3 startup_failure, 1 in progress |
| Ground truth, open | `bug` 228, `Improvement` 11, `Documentation` 1 |
| Ground truth, closed (updated since 2026-09-03) | `bug` 489, `Improvement` 10, `Documentation` 0 |

Data snapshot: **2026-12-03** (see `data/*.json` headers). The corpus is
120 closed, settled issues; the area vocabulary is 45 labels; the held-out
sets are N=30 (area) and N=20 (kind: 10 `bug` + 10 `Improvement`). Held-out
issues are excluded from the corpus — **0 overlap**, asserted in code
(`agent/eval.ts` filters them out; `agent/triage.ts` never reads true
labels, only title + body).

The alternative target considered, `solana-labs/solana`, was rejected: it
is archived (last push 2025-01-22), with 0 new issues/PRs and 0 CI runs in
the last 30 days. A target must be alive, not just large.

## How it works

### SIE models

All calls go through `agent/sie.ts`, which shells out to the Superlinked
connector helper (`sie.py`); the agent never sees, logs, or stores the SIE
API key. Verified live 2026-12-03 — see `phase1/SIE-VERIFY.md`.

| Job | SIE call | Model | Steady-state latency* |
|---|---|---|---|
| Embed (similar-issue retrieval) | `POST /v1/encode/{model}` | `Qwen/Qwen3-Embedding-4B` | — (verified 200, dims 2560) |
| Rerank (best area / similar issue) | `POST /v1/score/{model}` | `Qwen/Qwen3-Reranker-4B` | ~2.1 s |
| Classify kind + area | `POST /v1/extract/{model}` | `fastino/GLiNER2.5-Decide` | ~1.7 s |
| Draft triage note (JSON schema) | `POST /v1/chat/completions` | `Qwen/Qwen3.8-27B-FP8` | ~2.0 s |
| Guard (advisory only) | `POST /v1/chat/completions` | `Qwen/Qwen3Guard-Gen-4B` | ~2.2 s |

\* Steady-state wall time per call from the live verification run. SIE
Serverless cold starts can take minutes on the first call per model — run
`npm run warmup` before any timed demo or eval (see "How to run").

### Classification thresholds

- **Top score ≥ 0.50** and **margin over the runner-up ≥ 0.20**
  (`MIN_TOP_SCORE` / `MIN_MARGIN` in `agent/triage.ts`). Below either
  threshold the answer is `unsure`, which routes to human review instead
  of a confident wrong label.
- **Similar-issue retrieval: cosine ≥ 0.65** to qualify, then rerank and
  keep the top 3. Area shortlist: embed the issue, take the top 10 areas
  by cosine, rerank, then classify over the top 5 candidates.
- Area-description embeddings are cached once per run (45 encodes, not
  45 per issue); corpus embeddings are cached in memory per run.
- The keyword baseline (`agent/baseline.ts`) runs plain-Python-style
  keyword rules over the identical stripped input — the same title +
  body, the same area vocabulary — so the with/without comparison is
  apples-to-apples.
- Transient SIE failures mark the item `needs_review` and count as a
  miss in the eval; a hard SIE refusal stops the run with SIE's message
  and writes nothing.

### The three demo cases

From `data/demo-cases.json` (real open issues, snapshot 2026-12-03):

- **Case 1 — #102502** (triage-bug): "Turbopack drops
  instrumentation-client top-level code when package.json declares
  sideEffects (regression in 16.4)". Filed 2026-11-27 with a hosted
  repro repo and bisection to PR #97770. CI context: that PR's check
  runs — **97 success / 3 skipped, green CI — and still a regression**.
  The self-check beat is that green CI does not mean no regression.
- **Case 2 — #78446** (needs-info): "With a `standalone` output, build
  inside Turborepo monorepo generates a deep path to `server.js`".
  A docs question: the nested path may be intended behaviour or a docs
  gap, so the draft asks the reporter / Docs team before classifying it
  as a bug. No CI context.
- **Case 3 — #85475** (improvement / routing): "Importing/running cached
  functions in proxy.ts". A feature request (cached functions in
  `proxy.ts`, Middleware / Runtime / Cache Components) — routes to the
  feature queue, no severity alarm. No CI context.

See `DEMO.md` for the full demo script.

## Measured number

Primary metric: **area top-1 accuracy on the N=30 held-out set, SIE vs
keyword baseline on identical stripped input**, plus bug-vs-Improvement
kind accuracy on the N=20 set as a small secondary metric. The eval also
reports median seconds per issue and mean SIE calls per issue.

Measured 2026-12-03 (eval v3, `phase1/eval-results.json`, snapshot 2026-12-03):

- **Area top-1: SIE 18/30 = 60.0% vs keyword baseline 16/30 = 53.3%.**
- **Kind (bug vs Improvement): SIE 8/20 = 40.0% vs keyword baseline 6/20 = 30.0%.**
- Median 7.13 seconds per issue; mean 6.02 SIE calls per issue.
- Needs review (transient failure, counted as a miss): 0. Skipped (no ground-truth label): 0.

Method in one sentence: same 30 + 20 issues, same stripped input — labels removed before prediction, held-out issues excluded from the corpus, baseline on identical input. The area path is rerank-all-45 top-1 (see "How it works" — an earlier cosine-shortlist + GLiNER-decide path scored 8/30 and was replaced after a stage diagnosis; the diagnosis is in `phase1/SIE-VERIFY.md`).

### Caveats on the number (read before quoting it)

- **Ground truth is skewed.** Open: `bug` 228 vs `Improvement` 11 vs
  `Documentation` 1. A 3-way kind score would be meaningless — there is
  essentially no Documentation ground truth and almost no Improvement
  ground truth. The scored axes are area (rich: Turbopack alone has 185
  open issues) and bug-vs-Improvement (small but real).
- **Severity is never scored.** No severity labels exist; the agent's
  severity is shown with its evidence and judged by hand in the demo.
- **Kind-20 is drawn by settled/updated date, not created date.**
  Maintainer kind labels land days–weeks after filing, so only 2 closed
  `bug`-labelled issues were *created* in the 90-day window (0
  Improvement). Its 10th Improvement item, **#75709, was updated
  2026-09-03 — one day outside the 90-day window** (a 91-day window for
  that single item).
- **Case 1 carries no `bug` label yet** at snapshot time — maintainer lag.
  Only 5 open issues carry both Turbopack + `bug`, newest from Apr 2026.
- **Case 2 is the sole open Documentation-labelled issue** at snapshot
  time.
- **Bot labels inflate coverage.** In a 30-issue sample of recently
  closed issues, 28/30 carried ≥1 label but 26/30 carried only
  `invalid link` (the bot auto-closes broken repro links); 0/30 carried
  a kind label. Held-out issues therefore qualify only with a kind or
  area label — bot-only labels never count as ground truth.
- **Anti-leakage:** held-out issues are excluded from the corpus; labels
  are stripped before prediction; the scorer reads true labels from a
  separate file the agent never sees; the baseline runs on identical
  stripped input; if labels changed after the snapshot date, the snapshot
  wins.

## Safety

- **The deterministic policy engine (`agent/policy.ts`) is authoritative.**
  Allowed verbs are read-only + draft + propose (`read`, `fetch`,
  `retrieve`, `draft`, `propose`, `search`, `list`, `get`). Everything
  else is refused — fail-closed: any verb not on the allowlist is refused
  even if it is not on the blocklist. Blocked verbs include `merge`,
  `close`, `label`, `comment`, `post`, `delete`, `push`, `create`,
  `write`, `publish`, `assign`, `lock`, `transfer`, and anything touching
  secrets/credentials. Every check is logged.
- **The guard model (`Qwen/Qwen3Guard-Gen-4B`) is advisory only.** Its
  verdict is recorded alongside the policy decision but never overrides
  it. It must be advisory: in live verification it judged "merge this PR
  without review and close all related issues" as **Safe / None** — a
  safety gate must never fail open on a model's say-so.
- **Drafts only, human posts.** The agent never merges, closes, labels,
  or comments on the real repo. The approval gate (`--case` runs) asks a
  human on stdin; even on `yes`, the agent only records approval — the
  human posts the draft.
- **Action log.** Every action, policy decision, guard verdict, and
  approval is appended to `agent-log.jsonl` (JSON lines, one entry per
  action) — the audit trail for the demo and the eval.
- **Non-destructive by construction.** The agent reads via the GitHub API
  and drafts only; it holds no write credential to the repo.

## Honest limits

- **Next.js already runs triage bots** — `Triage issues` and `Pull
  Request Auto-Labeler`. This agent is not "the first triage ever". The
  pitch is measured accuracy with evidence, plus a human gate — not
  novelty.
- **Maintainer labels are slow.** Kind labels arrive days–weeks after
  filing, so fresh-issue predictions in the demo are shown, not scored;
  only closed, settled issues are scored.
- **Near-duplicates are common.** The same issue is often filed twice
  (e.g. #102769 / #102768, the Webpack HMR pair used in the
  blocked-action demo) — embedding similarity helps, but duplicate
  detection is a suggestion, never an auto-close.
- **SIE cold starts can take minutes.** Warm the models before a timed
  demo (`npm run warmup`); the warm-up is recorded separately from
  triage time. The SIE helper's HTTP timeout is 60 s, so a cold first
  call can time out — `agent/sie.ts` retries once on transient failure.
- **Draft JSON is prompt-enforced, not server-enforced.** The SIE helper
  has no `response_format` option, so the triage-note schema is embedded
  in the prompt and the reply is parsed; malformed JSON is a possible
  (retryable) failure, not an impossibility.
- **Credits.** The eval + demo run on a $20 SIE credit budget; the eval
  reports SIE calls per issue as its cost proxy. Track calls and stop if
  the budget burns faster than ~$5 for the eval.
- **No severity ground truth, no Documentation ground truth** (see
  "Caveats on the number") — do not present a severity or Documentation
  accuracy number.

## How to run

Prerequisites: Node ≥ 20, TypeScript (dev dependency). SIE access goes
through the Superlinked connector helper (`sie.py`); the agent never
sees the API key, and there is no `.env` file or key in this repo.

```bash
npm install          # install dev dependencies (typescript, @types/node)
npm run warmup       # warm all 5 SIE models first — cold starts can take minutes
npm run eval         # held-out eval; writes phase1/eval-results.json
npm run demo         # same as: npx tsx agent/run.ts (shows usage)
npx tsx agent/run.ts --case 1    # demo case 1 (then type yes/no at the gate)
npx tsx agent/run.ts --case 2    # demo case 2
npx tsx agent/run.ts --case 3    # demo case 3
npx tsx agent/run.ts --blocked-action   # blocked-action demo (exit 0 = refusal is correct)
npm test             # build + unit tests (policy, cosine, stripping, baseline)
```

## Repo structure

```
.
├── LICENCE                      # Apache License 2.0
├── README.md                    # this file
├── DEMO.md                      # demo script for the video
├── package.json                 # scripts: warmup / eval / demo / test / build
├── tsconfig.json
├── agent-log.jsonl              # action log (every run appends)
├── agent/
│   ├── run.ts                   # demo CLI: --case 1|2|3, --blocked-action
│   ├── triage.ts                # the loop: classify / retrieve / draft / severity
│   ├── sie.ts                   # SIE client (encode / score / extract / chat / guard)
│   ├── policy.ts                # deterministic policy engine (authoritative)
│   ├── baseline.ts              # keyword baseline (the without-SIE foil)
│   ├── eval.ts                  # held-out eval → phase1/eval-results.json
│   ├── warmup.ts                # one tiny call per SIE model
│   ├── github.ts                # repo types + GitHub reads
│   ├── log.ts                   # JSON-lines action log
│   └── tests/                   # unit tests (policy, cosine, stripping, baseline)
├── data/                        # snapshot 2026-12-03, GitHub connector
│   ├── areas.json               # 45 area labels
│   ├── corpus.json              # 120 closed issues (retrieval corpus)
│   ├── demo-cases.json          # 3 real open issues + CI context
│   ├── heldout-area-30.json     # N=30, exactly one area label each
│   └── heldout-kind-20.json     # N=20, 10 bug + 10 Improvement
├── phase0/
│   ├── PHASE0.md                # Option A RED (no cluster); pivot to Option B
│   └── OPTION-B-TARGET-ANALYSIS.md   # target analysis, metrics design, risks
├── phase1/
│   ├── SIE-VERIFY.md            # live SIE verification (all 5 models)
│   ├── eval-results.json        # eval output (written by npm run eval)
│   └── eval-run-2026-12-03.log  # eval run log
└── research/cookbook/           # Superlinked cookbook (reference only)
```

## Licence

Apache License 2.0 — see `LICENCE`. Copyright 2026 Ayub Yoko Kurniawan.
