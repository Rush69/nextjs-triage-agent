# Infer-a-thon Track 2 (Option A: SRE incident agent) — PHASE 0 REPORT

Date: 2026-12-03 ~17:05 WIB. Coordinator: build subagent. Deadline: submission Dec 7, 2026
(doc: "Until December 7", no time given). Target was code + demo-ready by Dec 6.

## VERDICT: PHASE 0 RED — no real Kubernetes cluster can run on this VM

Option A as specified (a real local cluster + small app) is **blocked by two
independent, hard sandbox restrictions**. Both the prescribed path (Docker +
kind) and the pre-authorized fallback (k3s) were tried and failed. This is
NOT a configuration error fixable from inside the VM. **Do not build a
simulated/fake cluster and call it real.**

**Recommendation: pivot to Option B** — PR/issue triage + review on a large
public repo (the doc's "real history" target). The SIE work in §4 below was
fully verified and transfers directly to Option B (same retrieval / rerank /
classify / guard stack; only the target changes). Awaiting the main agent's
decision before starting any Option B build.

---

## 1. Blocker 1 — Docker + kind: network administration is refused by the kernel

What was done:
- `apt-get install docker.io` → OK. **Docker 29.1.3** installed, git 2.43.0.
- `kubectl v1.37.3` and `kind v0.33.0` binaries installed to /usr/local/bin, verified.
- `systemctl start docker` → failed. Foreground `dockerd` failed with:

```
failed to start daemon: Error initializing network controller: error obtaining
controller instance: failed to register "bridge" driver: failed to create NAT
chain DOCKER: iptables failed: iptables --wait -t nat -N DOCKER: iptables:
Failed to initialize nft: Operation not permitted (exit status 1)
```

Root cause (verified empirically, all as root):
- `iptables -t nat -N DOCKER-TEST` → `Failed to initialize nft: Operation not permitted`
- `nft list ruleset` → `Unable to initialize Netlink socket: Operation not permitted`
- `ip link add dummy-test0 type dummy` → `RTNETLINK answers: Operation not permitted`
- `ip route add 10.99.0.0/24 via 127.0.0.1` → `RTNETLINK answers: Operation not permitted`
- `capsh --print` shows `Current IAB: !cap_net_admin, !cap_net_raw, ...`
  (CAP_NET_ADMIN is denied; `CapEff 000001ffffb7cfff` has bit 12 clear).

Consequence: Docker cannot create its bridge network or NAT rules, so dockerd
cannot start at all. kind needs Docker (bridge network + published API-server
port), so kind is impossible too. `--iptables=false --bridge=none` does not
help kind: kind still needs a bridge network and port publishing, both of
which need the same refused netlink operations.

Evidence log: `research/k3s.log` is the k3s log; the dockerd failure is in the
exec history above (foreground run 10:02 UTC, 3 Dec 2026). No Docker daemon is
running now; the stray containerd it spawned (PID 9566) was stopped and
`/home/hatch/.docker-data` removed.

## 2. Blocker 2 — k3s: no cgroup controllers exist in this environment

What was done:
- Downloaded **k3s v1.37.2+k3s1** (81 MB) to /usr/local/bin/k3s, verified.
- Started `k3s server --disable=traefik,servicelb,metrics-server
  --disable-kube-proxy --flannel-backend=none --disable-network-policy
  --write-kubeconfig-mode=644` (no-networking flags chosen precisely to avoid
  Blocker 1). It generated certificates, then died:

```
level=fatal msg="Error: failed to find cpu cgroup (v2)"
```

Root cause (verified):
- `/sys/fs/cgroup/cgroup.controllers` is **empty** — no controllers at all.
- `cgroup.subtree_control` is empty and **not writable** (`SUBTREE_WRITE_FAIL`).
- No `cpu.max` or `memory.max` exists anywhere under /sys/fs/cgroup
  (only `cpu.pressure`, `cpu.stat`, `memory.pressure`, `io.pressure`).
- `/proc/self/cgroup` is `0::/` (root cgroup) — there is no parent to delegate
  from. Nothing inside the VM can enable the controllers.

Consequence: the kubelet (inside k3s, minikube `--driver=none`, microk8s, or
standalone) fundamentally requires cpu + memory cgroups. No kubelet can run
here, so no Kubernetes node of any kind can run here. (Cgroup *creation*
works — `mkdir /sys/fs/cgroup/test-cg` succeeded — but without controllers
the directories carry no cpu/memory interface files, so limits such as the
OOMKilled scenario could not be enforced either.)

Also noted: memory is tight regardless — **~435–854 MB available** of 7.7 GB
total during this session. Even if a cluster had started, a kind control plane
(~600–900 MB) would not have fit.

No kubeconfig was ever written (`/etc/rancher/k3s/` does not exist). No
cluster, node, or pod ever existed. Nothing to tear down beyond the stopped
containerd above.

## 3. What DID complete in Phase 0

- Docker 29.1.3, kubectl v1.37.3, kind v0.33.0, k3s v1.37.2+k3s1, git 2.43.0
  installed (binaries remain on the VM; Docker/kind/k3s are unusable here for
  the reasons above).
- Superlinked Cookbook cloned: `research/cookbook/` (github.com/superlinked/cookbook,
  depth-1, 3 Dec 2026). SRE recipes present: `sre/match_alerts_to_runbooks`,
  `sre/route_alerts_to_owners`, `sre/draft_postmortem_from_incident_data`,
  `sre/redact_logs_before_sharing`; guard pattern in
  `security/screen_assistant_prompts`; agentic patterns in `agentic/`.

## 4. SIE API — fully verified (reusable for Option B)

Sources: sie-sdk 0.11.5 wheel source (downloaded from PyPI, extracted to
/tmp/sie-sdk-pkg/src), SIE HTTP API reference
(https://superlinked.com/docs/reference/api), cookbook `sre/*` + `security/*`
recipes, cookbook `.env.example`. All of the following was read from those
sources, not guessed.

- **Serverless base URL:** `https://api.superlinked.com`
  (`SIE_SERVERLESS_BASE_URL` in `sie_sdk/client/_shared.py`).
- **Auth:** `Authorization: Bearer <SIE_API_KEY>`; key from env `SIE_API_KEY`,
  base URL override from env `SIE_BASE_URL` (empty = Serverless).
  Key must arrive from Rico via Secure Vault; never in chat, code, or logs.
- **Wire format:** JSON (`Content-Type: application/json`,
  `Accept: application/json`); msgpack is the default but JSON is supported.
- **encode** — `POST /v1/encode/{model}`, body
  `{items: [{id, text}], params: {output_types: ["dense"]}}` →
  `{model, items: [{id, dense: {dims, dtype, values}}]}`.
  Model: `Qwen/Qwen3-Embedding-4B`. One call, one vector per item.
- **score (rerank)** — `POST /v1/score/{model}`, body
  `{query: {text}, items: [{id, text}]}` →
  `{model, scores: [{item_id, score, rank}]}` (sorted desc).
  Model: `Qwen/Qwen3-Reranker-4B`. Thresholds from cookbook rules.yaml:
  `min_rerank_score 0.50`, `close_margin 0.10`.
- **extract (decide/classify)** — `POST /v1/extract/{model}`, body
  `{items: [{id, text}], params: {output_schema, options: {overflow_policy: "error"}}}`.
  Model: `fastino/GLiNER2.5-Decide`. The choice schema is
  `{<question_id>: {type: "choice", instructions: "<question>", criteria: {<option>: "<description>"}}}`.
  Reply: `data.<question_id>.probabilities` = `{option: 0.0–1.0}`.
  Thresholds from cookbook: min top score 0.50, min margin 0.20.
  (Embedding grouping threshold in the alert recipe: cosine ≥ 0.65.)
- **chat_completions** — `POST /v1/chat/completions` (OpenAI-compatible),
  body `{model, messages: [{role: "user", content}], temperature: 0.0,
  max_completion_tokens, response_format: {type: "json_schema", json_schema: {..., strict: true}}}`
  → `{choices: [{message: {content}}]}`.
  Note writer model: `Qwen/Qwen3.8-27B-FP8` (strict JSON schema, ≤5 lines).
- **guard** — `Qwen/Qwen3Guard-Gen-4B` via `chat_completions`, one user message
  (the proposed action), answer lines `Safety: Safe|Unsafe|Controversial` +
  `Categories: ...`. Design rule for our agent: the **deterministic policy
  engine is authoritative** (allowlist/blocklist on verbs + resources); the
  guard model is advisory only — a safety gate must never fail open.
- **Failure handling (cookbook pattern):** hard SIE refusal (bad key, unknown
  model, no credits) stops the run with SIE's message and writes nothing;
  transient failures mark that item `needs_review` and the rest continue.

## 5. Option A architecture (designed; NOT built — cluster blocked)

Kept here for the record, and because most of it maps onto Option B.

- **Cluster topology (intended):** single-node k3s, hostNetwork pods only
  (VM has no pod networking), no kube-proxy/flannel/traefik; API server on
  localhost:6443; agent as a host Node process using kubectl.
- **Demo app (intended):** small Node HTTP service with `/health`, one
  Deployment (hostNetwork, host port 18080), plus liveness/readiness probes.
- **3 break scenarios (intended):** (1) CrashLoopBackOff — app exits on start
  (bad command/env); (2) OOMKilled — tiny memory limit + allocation spike
  (cgroup limits verified writable, but no cluster to enforce them);
  (3) bad probe — `/health` returns 500 → pod Running but NotReady; alternate
  (3b) stuck rollout — deployment update to a bad image, rollout blocked.
- **Runbook corpus (intended):** ~8 runbooks (RB-01…RB-08: CrashLoopBackOff,
  OOMKilled, bad probe, stuck rollout, ImagePullBackOff, high error rate,
  disk pressure, DNS failure) + ~6 past-incident records, as local
  Markdown/JSON the SIE retrieval searches; rerank top-3, decide-classify the
  failure kind, note writer drafts the first-look note.
- **Agent loop (intended):** watch pod/deployment state → collect failing
  signals (kubectl get pods/events/logs) → classify failure (SIE decide) →
  retrieve runbook (SIE encode + score) → draft note + proposed patch
  (SIE chat_completions) → **HUMAN APPROVAL gate** (human types yes; code has
  an explicit `approve()` checkpoint; nothing applies without it) → apply via
  kubectl → verify pod healthy (Running + Ready + /health 200; "the model
  said it's fixed" does not count) → append to the action log.
- **Measured number (intended):** time-to-diagnosis and triage accuracy with
  SIE vs without SIE (keyword baseline) across the 3 scenarios — one number
  reported in the demo (e.g. "SIE matched the right runbook 3/3 in a median
  of Xs vs keyword baseline 1/3").
- **Blocked-unsafe-action demo (intended):** agent proposes
  `kubectl delete namespace demo` (and separately, scale-to-0); the guard
  blocks both, logs the refusal, and suggests the safe alternative.
- **Safety rules (intended):** allowlist = get/describe/logs/events, rollout
  status, patch of the demo Deployment's image/env/resources only, rollout
  restart of the demo Deployment; blocklist = delete namespace/node/pod (other
  than the demo app's own pods via rollout), scale-to-0, any cluster-scoped
  write, any secret access. Every action logged with timestamp + input +
  output + approval record.

## 6. Option B pivot sketch (for the main agent's decision)

Same stack, different target — the doc's "real history" criterion:
- **Target:** one large public repo (50k+ lines; e.g. a well-known OSS project
  — needs a pick). Agent reads real PRs / issues / CI runs via the GitHub API.
- **Loop:** new/updated PR or issue → classify (SIE decide: bug / feature /
  docs / security / needs-info; severity) → retrieve similar past PRs/issues
  and runbooks (SIE encode + score) → draft a review/triage note with
  citations (SIE chat_completions) → **human approval** before posting
  anything → verify via CI status / tests → log everything.
- **Guard:** same policy engine — agent may never merge, close, label, or
  comment on its own; it only drafts for a human. Blocked-action demo: agent
  refuses to auto-merge / auto-close.
- **Measured number:** triage accuracy vs the repo's own labels (e.g. on 30
  sampled issues, SIE vs keyword baseline), plus time-to-triage.
- **Demo:** 3 real PRs/issues end to end + 1 measured number + 1 blocked
  action (refused auto-merge). No cluster, no Docker, no laptop needed —
  everything runs on this VM + GitHub API + SIE Serverless.
- **Needs from the main agent / Rico:** (a) go-ahead to pivot; (b) which
  public repo is the target; (c) SIE API key via Secure Vault when ready
  (build ships with a stub/mock SIE client first, so work starts without it).

## 7. Files produced this phase

- `phase0/PHASE0.md` — this report.
- `research/cookbook/` — cookbook clone (reference only; NOT part of the
  submitted repo).
- `research/k3s.log` — k3s server log (shows cert generation then the fatal
  cgroup error).
- `/tmp/sie-sdk-pkg/src/` — extracted sie-sdk 0.11.5 source (ephemeral; the
  findings are recorded in §4 above).

No code for the agent was written yet (Phase 1 was gated on a green Phase 0,
per the task). No secrets exist anywhere in this tree; no keys were requested,
received, or recorded.
