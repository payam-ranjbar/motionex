# Spend: the ledger, budgets and price tables

Paid providers (video models, ElevenLabs) cost real money, so the service keeps a ledger of every paid call and
refuses a call **before it is made** when a budget would be passed. It does this in the engine, under every paid
tool, so a workspace, an agent or a skill does not have to remember to.

## The pieces
| Piece | Where | Role |
|---|---|---|
| Ledger | `src/runner/spend.mjs`, written to `<workspace>/.mx/spend/ledger.jsonl` | Append-only: one line per reservation, settlement and outside record. Each workspace has its own, next to its jobs |
| Budgets | `<workspace>/.mx/spend/budgets.json`, `PUT /v1/spend/budgets` | Limits in USD, by project, provider and period (total, day, month) |
| Price tables | `prices/<provider>.json`, overridden by `MX_PRICES_DIRS` | What a call is expected to cost, so it can be reserved before the provider is called |
| `ctx.spend` | `src/runner/context.mjs` (an IPC request from the tool to the service) | `reserve`, `commit`, `release`. The service adds the job id, project, label and tool |
| Video task life | `src/lib/videogen.mjs` `runPaidTask` | Reserve, create, poll, settle, download, with the right ledger entry in every outcome |
| Routes | `src/server/routes/spend.mjs` | Report, entries, budgets, outside records, prices |

## How a paid call is guarded
1. The tool prices the call from its price table (model, resolution, seconds...). With no matching rule it needs
   the request's `max_usd`, which is then the amount reserved; a price above `max_usd` fails as invalid input.
2. `ctx.spend.reserve(...)`: the service checks every budget that covers the call (its project and provider, in the
   current period). Spent + reserved + this call must fit each one. A call that costs money and falls under no
   budget is refused too, unless the service runs with `MX_SPEND_REQUIRE_BUDGET=0`. A refusal fails the job with
   `budget-exceeded`, and nothing is paid.
3. A reservation counts against the budgets until it is settled, so jobs running at the same time cannot together
   pass a limit.
4. The tool settles it:
   - `commit` with the real cost when the provider reports one (OpenRouter `usage.cost`, Kling `billing[]` in USD),
     or with the cost from the provider's measured usage at the listed price (MiniMax output seconds, Seedance
     tokens); `estimated` says which;
   - `release` when nothing was charged (the provider refused the request, or the task failed and the provider does
     not bill failures).
5. A reservation the tool never settled (a crash, a timeout, a restart) is committed as **estimated** when the job
   ends or the service starts: the money may have been spent, so the ledger assumes it was.

A request that creates a paid task is never retried on a 5xx or a dropped connection (`src/lib/http.mjs`, retry
`create`): the task may already exist, and a retry could pay twice. It is retried only on 429, which refuses the
request before any work. A task that was paid for but not downloaded is fetched again with `task_id`, for no new
charge.

## Who is charged: workspace and project
- **Workspace**: the ledger lives in the workspace's `.mx/`, so every workspace has its own.
- **Project**: the job's `project` field (`POST /v1/jobs` with `"project": "upstairs"`). Budgets and reports filter
  on it. A workspace's tools should send it on every job.
- **Provider and model**: from the tool.

## API
```bash
MX=http://127.0.0.1:8095
# Budgets: replace the list. Periods: total (default), day, month (UTC).
curl -s -X PUT $MX/v1/spend/budgets -H 'content-type: application/json' --data '{"budgets": [
  {"id": "workspace-month", "limit_usd": 50, "period": "month"},
  {"id": "upstairs", "project": "upstairs", "limit_usd": 10},
  {"id": "kling-day", "provider": "kling", "limit_usd": 5, "period": "day"}]}'
curl -s $MX/v1/spend/budgets                               # each budget with spent, reserved and left
curl -s "$MX/v1/spend?group=project"                       # totals; group by project|provider|model|tool|day|month|billing
curl -s "$MX/v1/spend?project=upstairs&group=model&since=2026-11-01"
curl -s "$MX/v1/spend/entries?project=upstairs&limit=50"   # the settled charges, newest first
curl -s $MX/v1/prices                                      # the price tables the tools estimate from
# Money spent outside the service (a subscription tool, a manual top-up), so the report is whole:
curl -s -X POST $MX/v1/spend -H 'content-type: application/json' \
  --data '{"provider": "codex", "billing": "subscription", "amount_usd": 0, "units": 3, "unit": "images", "project": "upstairs"}'
```
An entry: `{id, at, job_id, project, label, tool, provider, model, amount_usd, estimated, billing, units, unit,
credits, task_id, request_id, note}`. `billing` is `api`, `subscription`, `self-hosted` or `free`.

## Price tables
```json
{"currency": "usd", "billing": "api", "unit": "seconds", "checked": "2026-11-29", "source": "<url>",
 "rules": [{"model": "kling-v3", "resolution": "720p", "audio": false, "usd_per_unit": 0.084}]}
```
A rule matches when every condition it names (any key but `usd`, `usd_per_unit`, `usd_per_mtoken`, `note`) equals
the call's value; the most specific match wins. Cost = `usd + usd_per_unit x units`. Prices change: each table says
when it was checked and where. To use your own rates (a plan's real price, a rented GPU), put a file of the same
name in a folder named by `MX_PRICES_DIRS`; a later folder replaces the built-in table.

## Writing a paid tool
Node tools only (`ctx.spend` is an IPC request to the service; command tools have no way to ask yet).
```js
const id = await ctx.spend.reserve({ provider: 'acme', model, amount_usd: price, units: seconds, unit: 'seconds' });
try {
  const r = await callTheApi();
  await ctx.spend.commit(id, { amount_usd: r.cost, estimated: false, request_id: r.id });
} catch (e) {
  if (nothingWasCharged(e)) await ctx.spend.release(id, 'refused');
  throw e; // otherwise the job's end commits it as estimated
}
```
Video providers get all of this from `generateClip()` in `src/lib/videogen.mjs`.
