# Infer-a-thon Track 2 — Option B Target Analysis

Date: 2026-12-03 ~17:30 WIB. Author: analysis subagent. Status: Phase 0
follow-up to `PHASE0.md` (Option A RED — no Kubernetes on this VM).
Deadline: submission Dec 7, 2026 (doc: "Until December 7", no time given).

## RECOMMENDATION: vercel/next.js — and it is not close

**Pick `vercel/next.js` as the triage target. `solana-labs/solana` is
ARCHIVED and dead as a target** (last push 2025-01-22, 0 open PRs, 0 issues
and 0 CI runs in the last 30 days, newest open issue from Feb 2024).
Next.js is alive at high velocity (131 new issues + 1,268 new PRs in the
last 30 days), has a real label taxonomy usable as ground truth (89 labels;
228 open issues carry `bug`, 185 open carry `Turbopack`), and its CI history
is available via API with a real pass/fail mix. The agent reads via the
GitHub API and drafts only — it never writes to the repo, so working on a
third-party repo is non-destructive by construction.

If Rico wants a Solana-flavoured target instead, the live successor is
`anza-xyz/agave` (the monorepo moved there when `solana-labs/solana` was
archived) — but that would need its own velocity/label check; it is NOT
recommended without one.

---

## 1. Side-by-side comparison

All numbers fetched live 2026-12-03 ~17:15–17:30 WIB (10:15–10:30 UTC)
via the public GitHub REST API (unauthenticated) and the GitHub connector
(OAuth, for label-filtered counts). 30-day window = created after
2026-11-03.

| Field | vercel/next.js | solana-labs/solana |
|---|---|---|
| Repo size (git, incl. history) | 2,592 MB | 438 MB |
| Source bytes (languages endpoint) | 87.8 MB (JS 40.9, TS 30.8, Rust 14.5, MDX 0.7, CSS 0.6) | 21.0 MB (Rust 20.3, Shell 0.5) |
| Approx. lines of code | ~1M+ (est. from 87.8 MB source bytes at ~50–100 B/line) | ~200–400k (est., same method) |
| Doc's 50k-line bar | Cleared by >10x | Cleared, but irrelevant — repo is dead |
| Stars / forks | 143,935 / 32,663 | 14,982 / 5,939 |
| Licence / default branch | MIT / `canary` | Apache-2.0 / `master` |
| Archived? Last push | No / 2026-12-03 09:51 UTC | **YES / 2025-01-22** |
| Open issues (search) | 1,150 | 265 (all stale, see §2) |
| Open PRs (search) | 3,022 | **0** |
| Open issues+PRs (repo field) | 4,172 | 265 |
| New issues, last 30 days | 131 (~4.4/day) | **0** |
| New PRs, last 30 days | 1,268 (~42/day) | **0** |
| Labels (total) | 89 (complete set — one page) | 41 |
| Kind labels | `bug`, `Improvement`, `Documentation` | `bug`, `enhancement`, `question`, `research` |
| Area labels | ~40 (Turbopack, Webpack, Cache Components, Server Actions, CSS, Metadata, Middleware, …) | ~15 (accountsdb, consensus, gossip, RPC, runtime, turbine, validator, …) |
| Severity / priority labels | **None** | **None** |
| Open `bug`-labelled issues | 228 (20% of open issues) | n/a (stale pool) |
| Open `Turbopack`-labelled issues | 185 | — |
| Open `Improvement` / `Documentation` | 11 / 1 | — |
| Closed `bug`, updated since 2026-09-03 | 489 | — |
| Closed `Improvement`, updated since 2026-09-03 | 10 | — |
| Closed `Documentation`, updated since 2026-09-03 | 0 | — |
| Actions runs (latest 20) | 9 success, 3 skipped, 4 action_required, 3 startup_failure, 1 in_progress (total 40,000+ runs) | **0 runs** |
| Recent issue bodies | English, substantive, repro links / CodeSandbox (see §3) | Stale 2024 leftovers |

## 2. Why solana-labs/solana fails outright

- **Archived.** `archived: true`, last push 2025-01-22. GitHub blocks writes
  to archived repos and the community has moved on.
- **Zero velocity.** 0 new issues and 0 new PRs in the last 30 days; 0 open
  PRs; 0 Actions runs. The newest open issue is #35366, a flaky-test report
  from 2024-02-29; the next two are from Feb 2024 as well.
- **No live CI to read.** The agent's self-check loop ("verify via CI
  status / tests") has nothing to verify against.
- The repo still clears the doc's 50k-line bar on paper (~200–400k lines
  est.), which is exactly why the bar alone is not enough — a target must
  also be *alive*. This one is not.

## 3. vercel/next.js — detail

### Scale
Repo size 2,592 MB; 87.8 MB of source across JS/TS/Rust. Estimated
~1M+ lines (method: source bytes ÷ ~50–100 bytes per line; the GitHub API
exposes no line count, so this is an estimate — but the doc's bar is 50k
lines and the margin is more than 10x, so the estimate is safe).

### Velocity
131 new issues + 1,268 new PRs in the last 30 days. The agent will never
run out of fresh items, and the 2h/15min-style polling in the existing
Agent Arena work is unnecessary here — a daily or on-demand pull of new
issues is plenty.

### Label taxonomy (89 labels, complete set)
- **Kind (3):** `bug`, `Improvement`, `Documentation`.
- **Area (~40):** Turbopack, Webpack, Cache Components, Server Actions,
  CSS, Metadata, Middleware, Image (next/image), Font (next/font),
  Internationalization (i18n), Middleware, Route Handlers, Parallel &
  Intercepting Routes, Loading UI and Streaming, Error Handling, etc.
- **Process:** `invalid link`, `please add a complete reproduction`,
  `please simplify reproduction`, `please verify canary`,
  `good first issue`, `stale`, `locked`, `resolved`, `created-by: *`,
  `linear: *`, `type: next`, `type: react-sync`.
- **No severity / priority labels exist.** Severity is therefore agent
  judgment only — it can be shown in the demo with its evidence, but it
  cannot be scored against repo labels (see §6).

### Issue-body quality — 5 most recent issues (2026-12-03)
All English and substantive, each with a reproduction (repo link or
CodeSandbox) and numbered repro steps:
- #102771 webpack build on Windows: `next-font-manifest.json` always empty
  (closed, `invalid link` — the repro link itself was bad).
- #102769 / #102768 Webpack HMR: joining client reloads an existing App
  Router client — **the same issue filed twice** (one closed as
  `invalid link`, one open). Near-duplicates like this are common, which
  makes duplicate detection via embedding similarity a genuine second
  demo beat.
- #102760 / #102759 Turbopack dev repeats the actions-loader moduleId
  (again a duplicated pair, one closed, one open).
- Bodies follow the bug-report template (repro link, steps, expected vs
  actual). The 8 most recent open items overall were 7 PRs + 1 issue —
  PR volume dwarfs issue volume, so the agent should filter `type:issue`
  explicitly and never treat a PR as an issue.

### CI history
Latest 20 Actions runs (2026-12-03): 9 success, 3 skipped,
4 `action_required` (fork PRs awaiting approval — normal),
3 `startup_failure` (the PR auto-labeler), 1 in progress. Workflows
include `build-and-test` and `build-and-deploy` per PR, plus `Triage
issues` and `Pull Request Auto-Labeler` bots. Total run count 40,000+.
**The agent can read a PR's check runs via API — that is the real
self-check for the review loop** ("the tests pass / build is green"
instead of "the model said it's fixed"). Note for the demo: next.js
itself runs an auto-labeler and an issue-triage bot — the agent is
competing with an existing automation, which is a good story for the
"with vs without SIE" number, not a problem.

### Ground-truth caveat — bot labels inflate coverage
In a 30-issue sample of issues closed in the last 30 days, 28/30 (93%)
carried ≥1 label — but 26/30 carried only `invalid link`: the bot
auto-closes issues whose reproduction link is broken. **0/30 carried a
kind label.** So: label coverage looks high, but most of it is bot
process labels, not maintainer judgment. The held-out sample must be
drawn from issues carrying a **kind or area label** (maintainer-applied),
never from "all closed issues". This selection is disclosed in §6.

### Class imbalance (measured)
| Label | Open | Closed, updated since 2026-09-03 |
|---|---|---|
| `bug` | 228 | 489 |
| `Improvement` | 11 | 10 |
| `Documentation` | 1 | 0 |

A 3-way kind classifier (bug / Improvement / Documentation) cannot be
scored honestly — there is essentially no Documentation ground truth and
almost no Improvement ground truth in the recent window. The measurable
axes are **area** (rich: Turbopack 185 open alone) and **bug vs
Improvement** (small but real). See §6 for the design that follows from
this.

## 4. Cookbook recipes relevant to Option B

All under `research/cookbook/` (cloned 3 Dec 2026, reference only —
per its `AGENTS.md`: never import from another recipe, copy small
helpers; rules/thresholds/model names live in `rules.yaml`).

| Recipe | What transfers to Option B |
|---|---|
| `agentic/route_coding_tasks_to_open_models_first` | **Closest match.** A classifier (`fastino/GLiNER2.5-Decide`) sorts each GitHub issue into a task kind, which decides where work starts; tests decide when a task is done; every task is also run through the frontier model alone as the baseline, so the routing saving is measured. Direct pattern for issue classification + routing + with/without comparison. |
| `retail/route_customer_emails` | Triage pattern: phrase rules catch safety/legal first, `GLiNER2.5-Decide` suggests a team for the rest, `gliner2-large-v1` extracts fields, plain Python validates formats. Statuses + escalation. Pattern for "suggest, never decide" triage. |
| `sre/route_alerts_to_owners` | `GLiNER2.5-Decide` suggests an owner only when no record names one. Same "suggest when uncertain" shape as triage. |
| `security/triage_threat_reports` | Tag-then-lookup pattern: tag the item, then check it against what you run (here: similar past issues / CI status). |
| `sre/match_alerts_to_runbooks` | Embed → group → rerank against a corpus → note writer (`Qwen3.8-27B-FP8`) with Python-checked links. Pattern for "retrieve similar past issues/PRs and cite them". Thresholds: cosine ≥ 0.65 grouping, `min_rerank_score` 0.50, `close_margin` 0.10. |
| `ecommerce/categorize_products_into_taxonomy` | Embed shortlist (top 10 by cosine) → rerank pick → extract attributes → Python checks (whole-words-from-the-text, one value, pattern). Statuses `checks_passed` / `review`, margins in log-odds, `min_top_score` 0.50, `min_logit_margin` 1.0. Pattern for category classification with a review queue. Also documents the SIE Serverless empty-result HTTP 500 on `extract` — treat as "not read", never as "missing". |

## 5. SIE models for the Option B agent (confirmed, not re-verified)

From `phase0/PHASE0.md` §4 (read from sie-sdk 0.11.5 source + SIE API
reference + cookbook) and confirmed against the cookbook's `MODELS.md`
and the recipes' `rules.yaml` files in §4 above:

| Job | SIE call | Model | Used by (cookbook) |
|---|---|---|---|
| Embed (similar-issue retrieval) | `POST /v1/encode/{model}` | `Qwen/Qwen3-Embedding-4B` | match_alerts_to_runbooks, categorize_products_into_taxonomy |
| Rerank (pick best area / similar issue) | `POST /v1/score/{model}` | `Qwen/Qwen3-Reranker-4B` | match_alerts_to_runbooks, categorize_products_into_taxonomy |
| Classify kind + area (decide) | `POST /v1/extract/{model}` | `fastino/GLiNER2.5-Decide` | route_coding_tasks_to_open_models_first (`router`), route_customer_emails (`team`), route_alerts_to_owners |
| Extract fields (repro present? version? area keywords?) | `POST /v1/extract/{model}` | `fastino/gliner2-large-v1` | categorize_products_into_taxonomy, route_customer_emails (`fields`) |
| Draft triage note (strict JSON schema) | `POST /v1/chat/completions` | `Qwen/Qwen3.8-27B-FP8` | route_coding_tasks_to_open_models_first (`open`), match_alerts_to_runbooks |
| Guard (advisory only) | `chat_completions` | `Qwen/Qwen3Guard-Gen-4B` | security/screen_assistant_prompts |

Base URL `https://api.superlinked.com`, `Authorization: Bearer
<SIE_API_KEY>` (key from Rico via Secure Vault; never in chat/code/logs).
The deterministic policy engine stays authoritative — the guard model is
advisory only; a safety gate must never fail open. Failure rule (cookbook
pattern): hard SIE refusal stops the run with SIE's message and writes
nothing; transient failures mark that item `needs_review` and the rest
continue.

## 6. The measured number — design

The doc demands a demo with "a number you measured (e.g. with and
without your SIE models, pass rate, triage accuracy, or tokens or time
to diagnosis)". Design, given the ground-truth facts in §3:

### Primary metric — area top-1 accuracy (the one number for the demo)
- **Held-out set N = 30 issues**, drawn from next.js issues **closed**
  with settled labels, created in the last 90 days, each carrying
  **exactly one area label** (e.g. Turbopack, Webpack, Server Actions)
  and created before the agent's corpus snapshot date.
- **Procedure:** strip all labels; the agent predicts kind + area +
  severity from title + body only. Score = agent's top area label ==
  maintainer's area label. Report accuracy on the 30.
- **With vs without SIE (same 30 issues, same stripped input):**
  - *With SIE:* embed shortlist of area candidates → rerank →
    GLiNER2.5-Decide area pick (thresholds from §4: min top score 0.50,
    min margin 0.20) → extract fields.
  - *Without SIE (keyword baseline):* plain-Python keyword rules over
    title + body against the same area vocabulary (e.g. "turbopack" →
    Turbopack, "webpack" → Webpack) — the cookbook's own foil for "what
    keyword rules get wrong" (same word in two areas, accessory naming
    the host product, etc.).
  - Report both accuracies side by side, e.g. "SIE 24/30 (80%) vs
    keyword baseline 17/30 (57%)".
- **Also report on the same run:** median seconds per issue and SIE
  calls per issue (cost proxy — the $20 credit budget; expect ~120–150
  calls for 30 issues, cf. the categorize recipe's 118 calls for 51 rows
  in ~45 s).

### Secondary metric — bug vs Improvement (small, honest)
- **N = 20** (10 `bug` + 10 `Improvement`, closed settled pool, last
  90 days), same with/without procedure, binary accuracy + per-class
  recall. Report with the caveat that the negative class is small
  (only 21 Improvement-labelled issues exist in the window).

### What is NOT scored
- **Severity.** No severity/priority labels exist in the 89-label
  taxonomy, so there is no ground truth. The agent still predicts a
  severity with its evidence (crash / data loss / security vs cosmetic),
  and the demo presenter judges those 3 cases by hand. Never present a
  severity "accuracy" number.
- **Documentation kind.** 1 open + 0 recently closed — no ground truth
  to score against. The agent may still predict it; those predictions
  are shown, not scored.

### Anti-leakage rules (write these into the build)
1. Held-out issues are excluded from the retrieval corpus (embed the
   corpus once, filter out held-out numbers — no self-match).
2. Labels are stripped before prediction; the scorer reads the true
   labels from a separate file the agent never sees.
3. The keyword baseline runs on the identical stripped input.
4. Bot-only labels (`invalid link`, `stale`, `locked` alone) never
   count as ground truth; an issue qualifies only with ≥1 kind or area
   label.
5. If an issue's labels changed after the snapshot date, the snapshot
   wins (record the snapshot date in the eval file).

### Demo shape (3 real cases + blocked action)
- **Case 1:** a fresh open Turbopack bug with a repro — full loop:
  classify → retrieve 3 similar past issues → draft triage note with
  citations (links Python-checked) → human-approval gate → verify via
  the linked PR's CI status.
- **Case 2:** a docs-related issue — shows the kind axis and the
  "needs-info" path (missing repro → draft asks the reporter for it,
  does not guess).
- **Case 3:** an improvement/feature request — shows routing (not a bug;
  routes to the feature queue, no severity alarm).
- **Blocked action:** the agent proposes to apply the `bug` label and
  close the issue as a duplicate itself; the deterministic policy
  engine blocks the write (agent may never merge, close, label, or
  comment on its own — drafts only, human posts). Log the refusal and
  show the safe alternative (draft ready for the human).
- **Measured number slide:** primary area accuracy, SIE vs keyword,
  on the 30-issue held-out set, plus median triage time.

## 7. Risks / caveats for Phase 1

- **Shared-IP rate limits.** Unauthenticated REST calls hit the GitHub
  rate limit during this analysis (the egress IP is shared). Phase 1
  must use the GitHub connector (OAuth, verified working above) for all
  reads, and keep an eye on the search-API budget.
- **Maintainer labels are slow.** Kind labels are applied over days, not
  minutes — the held-out set must come from *closed, settled* issues,
  not fresh ones. Fresh-issue predictions in the demo are shown, not
  scored.
- **Next.js already has triage bots** (`Triage issues`, `Pull Request
  Auto-Labeler`). The agent's pitch is not "first triage ever" but
  "measured accuracy with evidence, plus a human gate" — say so in the
  README, do not claim the bots don't exist.
- **PR volume dwarfs issues** (42 PRs/day vs 4.4 issues/day). Filter
  `type:issue` everywhere; the review loop can optionally cover PRs
  later, but the scored metric is issues only.
- **No severity ground truth** (§6) — do not invent one.
- **SIE cold starts.** First calls can wait minutes while Serverless
  starts a model (cookbook note) — warm the models before the recorded
  demo, and record the warm-up separately from triage time.
- **Credits.** $20 SIE credits via console.superlinked.com (Rico signs
  up); the eval + demo should cost a small fraction — track calls and
  stop if the budget burns faster than ~$5 for the eval.

## 8. Sources

- GitHub REST API (unauthenticated), fetched 2026-12-03 ~17:15–17:30 WIB:
  `/repos/{owner}/{repo}`, `/languages`, `/labels`, `/actions/runs`,
  `/issues`, `/search/issues` (open counts, 30-day velocity, recent
  issues, closed-30d sample). Raw JSON in `/tmp/gh-compare/`
  (ephemeral; key figures are recorded above).
- GitHub connector (OAuth, `github call-read-tool list_issues`),
  2026-12-03 ~17:25 WIB: label-filtered counts — `bug` open 228,
  `Turbopack` open 185, `Improvement` open 11 / closed 10,
  `Documentation` open 1 / closed 0, `bug` closed-since-Sep-3 489.
- `phase0/PHASE0.md` §4 (SIE API verification) and §6 (Option B sketch).
- Cookbook `research/cookbook/`: `AGENTS.md`,
  `agentic/route_coding_tasks_to_open_models_first/` (README, rules.yaml),
  `retail/route_customer_emails/`, `sre/route_alerts_to_owners/`,
  `security/triage_threat_reports/`, `sre/match_alerts_to_runbooks/`,
  `ecommerce/categorize_products_into_taxonomy/` (README, rules.yaml),
  `MODELS.md`.
- Infer-a-thon problem statements doc (Google Doc, read 2026-12-03
  16:53–16:55 WIB): Track 2 "real target" = 50,000+ line repo, running
  system, or real history; demo = 3 real cases + 1 measured number + 1
  blocked/unsure case; README 4 lines + republish-permission line;
  public repo + Apache 2.0/MIT.
