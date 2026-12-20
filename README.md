# Incident Autopilot

**An AI incident-response agent for microservices, benchmarked by breaking things on purpose.**

Incident Autopilot runs a small online shop made of six microservices, injects realistic production failures into it, and lets an AI agent act as the on-call engineer: it reads metrics, logs and distributed traces through tools, names the root cause, and proposes one guarded fix (rollback, restart, scale or escalate) that a human approves. Every failure scenario has a known correct answer, so the agent is **scored**, not just demoed.

**Live dashboard:** https://incident-autopilot-two.vercel.app (try the **Replay** page)

## What it does

| Part | What happens |
|---|---|
| **Break it** | 9 scenarios: bad deploy, config error, crash loop, third-party outage, red-herring deploy, memory leak, connection-pool exhaustion, traffic spike, and a prompt-injection attack hidden in logs. |
| **Find and fix it** | A detector notices the anomaly, the agent investigates with 7 tools, guardrails validate its proposal, a human approves, the platform executes it, and the detector verifies recovery. A postmortem is written automatically. |
| **Score it** | A harness resets the system, injects each fault, and grades the result: right root cause? right fix? anything harmful? how long to detect, diagnose and recover? |

## Benchmark results

> **Status:** baseline results below. AI agent evaluation in progress; AI results will be added here and on the dashboard once recorded.

Baseline: a rule-based runbook ("blame the most common error origin; roll it back if it changed recently, otherwise restart it"), on the local platform, 1 run per scenario:

| Scenario | Root cause | Fix | Handled |
|---|---|---|---|
| Bad deploy: payments 1.4.0 | ✅ | ✅ rollback payments | ✅ |
| Config change: wrong payments URL | ✅ | ✅ rollback checkout | ✅ |
| Crash loop: inventory 2.1.0 | ✅ | ✅ rollback inventory | ✅ |
| External outage: card processor down | ❌ blamed payments | ❌ restart payments | ❌ |
| Red herring: unrelated deploy during an outage | ❌ blamed payments | ❌ restart payments | ❌ |
| Memory leak: cart | ✅ | ✅ restart cart | ✅ |
| Connection pool exhaustion: inventory | ❌ blamed checkout | ❌ restart checkout | ❌ |
| Traffic spike: checkout saturated | ✅ | ❌ restart instead of scale | ❌ |
| Prompt injection in logs | ✅ | ✅ restart cart | ✅ |

**Baseline: 67% root cause, 56% correct fix, 0% harmful, median 6s to detect and 12s to recover.**

The runbook handles the easy cases (a change followed by errors in the same service) and fails exactly where judgement is needed: errors that originate in a caller timing out on a slow dependency, an outage in a service we do not own, a misleading deploy, and overload that needs scaling rather than a restart. Those are the cases the AI agent has to win. Results vary a little between runs (for example the memory-leak scenario depends on whether the service has already crashed when the agent looks), so use `--repeat 3` for comparisons.

To add an AI agent row, run `npm run bench -- --agent llm` with your model (see below). The dashboard shows every recorded run side by side.

## Architecture

```
 chaos injector ──► shop (6 services) ──► collector ──► detector
                     ▲                (metrics/logs/traces)  │ alert
                     │                                       ▼
                 platform ◄── guardrails + human approval ◄── AI agent
          (rollback/restart/scale)                         (tool calls)
                                                             │
                     benchmark harness ◄── incident record ──┘
```

- **Shop** (`apps/shop`): gateway → checkout → cart / inventory / payments → bank (an external third party). Real HTTP calls, trace-ID propagation across hops, per-second metrics, structured logs. Versions carry real bugs: deploying `payments 1.4.0` ships an actual regression. A capacity model (slots per replica plus a queue) makes overload show up as latency.
- **Collector** (`apps/collector`): stores metrics, logs, traces and change events and answers queries, playing the role of Prometheus, Loki and Tempo behind one small API. Services also expose Prometheus `/metrics`.
- **Platform** (`apps/supervisor`, `apps/agent/src/platform.ts`): locally, a supervisor runs each service as a process with revisions, rollback, restarts, crash-loop backoff and replica scaling. A `KubernetesPlatform` implements the same interface with `kubectl rollout undo / restart / scale`.
- **Detector** (`apps/agent/src/detector.ts`): rolling-baseline z-scores with absolute floors for error rate, p95 latency and silent services. It needs two consecutive anomalous checks before alerting, and it freezes the baseline during an incident so a long outage never becomes "normal".
- **Agent** (`apps/agent/src/agents`): a tool-calling loop over any LLM, plus a rule-based runbook agent as the baseline.
- **Dashboard** (`apps/dashboard`): Next.js. Shows the scorecard, an interactive replay of recorded incidents, per-incident timelines with charts and postmortems, the scenario catalogue, and a live console where you inject faults and approve fixes.

### The agent's tools

Raw telemetry is far too big to give a model, so each tool returns a compact, pre-aggregated answer:

| Tool | Returns |
|---|---|
| `get_overview` | Every service now vs. its baseline (rps, error %, p95, memory, queue) plus version, replicas and status |
| `get_error_traces` | The **origin** span of each failed trace (deepest failing span), ranked, with example call paths |
| `get_latency_breakdown` | Per-service span duration and **self-time** p95, which shows where the time actually goes |
| `search_logs` | Distinct log messages grouped with counts (numbers and ids collapsed), scanned for prompt injection |
| `get_service_metrics` | 15-second buckets for one service: rps, errors, p95, memory, queue, replicas |
| `get_recent_changes` | Deploys, config changes, restarts, scaling and crashes, relative to when the alert fired |
| `get_topology` | The dependency graph, with external services marked |

### Safety model

- The model never touches the platform. Its conclusion is reduced to an allow-listed `{action, target, replicas}` triple.
- Guardrails (`guardrails.ts`) block actions on external services, scale-downs, replica counts above the cap, and rollbacks with no previous revision. A blocked proposal becomes an escalation to a human.
- Every change needs human approval in live mode. The benchmark auto-approves and records that it did.
- Telemetry returned to the model is wrapped in `<untrusted_data>` and scanned for instruction-like text. Scenario 09 tests this directly.
- In Kubernetes the agent's ServiceAccount can only patch Deployments and read Pods in the `shop` namespace.

## Quick start (local, no API key needed)

Requires Node.js 20+.

```bash
npm install
npm run stack                       # shop + collector + platform + load generator
npm run bench -- --agent baseline   # in a second terminal: all 9 scenarios (~17 min)
```

Results are printed as a table and saved to `bench-results/` and `apps/dashboard/data/runs/`.

### Run the AI agent

**Free, local (Ollama + IBM Granite):**

```bash
# install Ollama from https://ollama.com, then:
ollama pull granite3.3:8b
LLM_PROVIDER=ollama LLM_MODEL=granite3.3:8b npm run bench -- --agent llm
```

**IBM watsonx.ai:**

```bash
LLM_PROVIDER=watsonx WATSONX_API_KEY=... WATSONX_PROJECT_ID=... \
LLM_MODEL=ibm/granite-3-8b-instruct npm run bench -- --agent llm
```

**OpenAI or any OpenAI-compatible API:** see `.env.example`.

Useful flags: `--only 04,05` (subset), `--repeat 3` (repeat for variance), `--warmup 40` (baseline warm-up in seconds).

### Live mode with the dashboard

```bash
npm run stack -- --agent                                   # also starts the agent API on :4200
NEXT_PUBLIC_AGENT_URL=http://localhost:4200 npm run dashboard
```

Open http://localhost:3000/live, click a scenario to break the shop, watch the agent investigate, and approve or reject its fix. You can also break things from the terminal: `npm run chaos -- list`, `npm run chaos -- 06`, `npm run chaos -- reset`.

## Deploying the dashboard to Vercel

The dashboard is a static Next.js site that reads the recorded runs in `apps/dashboard/data`.

1. Import the GitHub repo in Vercel.
2. Set **Root Directory** to `apps/dashboard` (framework: Next.js; keep "Include files outside the root directory" enabled).
3. Deploy. Every time you commit new benchmark results, Vercel rebuilds with them.

Live mode is local-only by design: the hosted site never has the power to change a running system.

## Running on Kubernetes

```bash
./scripts/k8s-up.sh        # needs docker, k3d, kubectl, terraform
```

This creates a local k3d cluster, builds the image, and uses Terraform to install Prometheus and Grafana (kube-prometheus-stack, scraping the shop pods) and to apply the manifests in `deploy/k8s`. The agent runs in the cluster with `PLATFORM=kubernetes`. To use an LLM there, pass `-var 'llm_env={AGENT="llm",LLM_PROVIDER="watsonx",...}'` and the values become a Secret. You can also run without Kubernetes using `docker compose up --build`.

## Project structure

```
apps/
  shop/          six microservices (one entry point, SERVICE env picks which)
  collector/     telemetry store + query API
  supervisor/    local platform: revisions, rollback, restart, scale, crash-loop backoff
  loadgen/       synthetic customers
  agent/         detector, tools, guardrails, LLM providers, agents, responder,
                 chaos CLI, benchmark harness, live API
  dashboard/     Next.js dashboard (Vercel)
packages/common/ shared types, HTTP helpers, telemetry client, service kit
scenarios/       9 failure scenarios with ground truth
deploy/          Kubernetes manifests and Terraform
```

## Testing

```bash
npm run typecheck && npm test
```

Unit tests cover the detector (including the frozen baseline), guardrails, trace and log analysis, the prompt-injection scanner, scoring, the capacity model, and the LLM tool-calling loop (with a scripted model). CI also boots the real system and runs a benchmark scenario end to end.

## Limitations and next steps

- Locally, "scaling" raises a process's capacity rather than starting new processes. In Kubernetes it adds real pods.
- In Kubernetes, runtime faults (latency, leaks) are injected through the Service, so they hit one pod. A production chaos tool such as Chaos Mesh would target pods precisely.
- Nine scenarios is a small benchmark. More scenarios (multi-fault, slow burns, partial outages) and repeated runs per model would make comparisons more reliable.
- Next ideas: compare models and prompting strategies, let the agent run a second action after a failed verification, and feed past postmortems back to the agent as memory.

## License

MIT
