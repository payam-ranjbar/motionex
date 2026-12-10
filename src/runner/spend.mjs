// The spend ledger and budgets: what paid providers cost, per workspace, project, provider and model, and the guard
// that refuses a paid call before it is made when a budget would be passed.
//
// One writer: the service process. Tools ask for money through ctx.spend (an IPC request, see node-host.mjs):
//   reserve -> the provider call -> commit (what it really cost) | release (nothing was charged)
// A reservation counts against every budget it falls under until it is settled, so jobs running at the same time
// cannot together pass a limit. A reservation a tool never settled (a crash, a restart) is committed as estimated:
// the money may have been spent, so the ledger assumes it was.
//
// Files, under the state dir (the workspace's .mx/, so every workspace has its own ledger):
//   spend/ledger.jsonl   append-only, one JSON object per line (op: reserve | commit | release | record)
//   spend/budgets.json   {"budgets": [{id, limit_usd, period, project?, provider?, note?}]}
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { problem } from '../lib/problem.mjs';

/** @typedef {{id: string, limit_usd: number, period: 'total'|'day'|'month', project?: string, provider?: string, note?: string}} Budget */
/**
 * @typedef {{id: string, at: string, job_id: string|null, project: string|null, label: string|null, tool: string|null,
 *   provider: string, model: string|null, amount_usd: number, estimated: boolean, billing: string, units: number|null,
 *   unit: string|null, credits: number|null, task_id: string|null, request_id: string|null, note: string|null}} Charge
 */

export const PERIODS = new Set(['total', 'day', 'month']);
export const BILLING = new Set(['api', 'subscription', 'self-hosted', 'free']);
const BUDGET_ID = /^[\w.:-]{1,64}$/;
const NAME = /^[\w.:/-]{1,128}$/;

const round = (usd) => Math.round(usd * 1e6) / 1e6;
const str = (v, max = 500) => (typeof v === 'string' && v !== '' ? v.slice(0, max) : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The period key a time falls in: '' (total), 'YYYY-MM-DD' (day) or 'YYYY-MM' (month), in UTC. */
function periodKey(period, iso) {
  if (period === 'day') return iso.slice(0, 10);
  if (period === 'month') return iso.slice(0, 7);
  return '';
}

/** True when a budget covers a charge: its project and provider (when set) match. */
const covers = (b, c) =>
  (b.project === undefined || b.project === c.project) && (b.provider === undefined || b.provider === c.provider);

/**
 * Check and normalise a budgets list. Throws an invalid-request problem naming the bad entry.
 * @param {unknown} list
 * @returns {Budget[]}
 */
export function checkBudgets(list) {
  if (!Array.isArray(list)) throw problem('invalid-request', 'budgets must be an array');
  const seen = new Set();
  return list.map((b, i) => {
    const at = `budgets[${i}]`;
    if (!b || typeof b !== 'object') throw problem('invalid-request', `${at} must be an object`);
    if (typeof b.id !== 'string' || !BUDGET_ID.test(b.id))
      throw problem('invalid-request', `${at}.id must match ${BUDGET_ID}`);
    if (seen.has(b.id)) throw problem('invalid-request', `${at}.id "${b.id}" is used twice`);
    seen.add(b.id);
    if (num(b.limit_usd) === null || b.limit_usd < 0)
      throw problem('invalid-request', `${at}.limit_usd must be a number >= 0`);
    const period = b.period ?? 'total';
    if (!PERIODS.has(period)) throw problem('invalid-request', `${at}.period must be total, day or month`);
    for (const k of ['project', 'provider']) {
      if (b[k] !== undefined && (typeof b[k] !== 'string' || !NAME.test(b[k]))) {
        throw problem('invalid-request', `${at}.${k} must be a name (letters, digits, . _ : / -)`);
      }
    }
    /** @type {Budget} */
    const out = { id: b.id, limit_usd: b.limit_usd, period };
    if (b.project !== undefined) out.project = b.project;
    if (b.provider !== undefined) out.provider = b.provider;
    if (typeof b.note === 'string') out.note = b.note.slice(0, 500);
    return out;
  });
}

/**
 * @param {{stateDir: string, requireBudget?: boolean, now?: () => Date}} opts
 *   requireBudget: a call that costs money and falls under no budget is refused (default true).
 */
export function createSpend({ stateDir, requireBudget = true, now = () => new Date() }) {
  const dir = path.join(stateDir, 'spend');
  const ledgerFile = path.join(dir, 'ledger.jsonl');
  const budgetsFile = path.join(dir, 'budgets.json');
  /** @type {Charge[]} settled charges (commit + record) */
  const charges = [];
  /** @type {Map<string, Charge>} open reservations */
  const open = new Map();
  /** @type {Budget[]} */
  let budgets = [];
  let writes = Promise.resolve();
  let opened = false;

  const append = (line) => {
    writes = writes.then(async () => {
      await mkdir(dir, { recursive: true });
      await appendFile(ledgerFile, `${JSON.stringify(line)}\n`);
    });
    return writes;
  };

  /** Used money (settled + reserved) under one budget in the period that holds `iso`. */
  function usedUnder(b, iso) {
    const key = periodKey(b.period, iso);
    let spent = 0;
    let reserved = 0;
    for (const c of charges) if (covers(b, c) && periodKey(b.period, c.at) === key) spent += c.amount_usd;
    for (const c of open.values()) if (covers(b, c) && periodKey(b.period, c.at) === key) reserved += c.amount_usd;
    return { spent: round(spent), reserved: round(reserved) };
  }

  /** A charge from a request, with every field present. */
  function chargeOf(req, at) {
    return {
      id: req.id ?? `sp_${randomUUID()}`,
      at,
      job_id: str(req.job_id, 64),
      project: str(req.project, 128),
      label: str(req.label, 200),
      tool: str(req.tool, 128),
      provider: str(req.provider, 128) ?? 'unknown',
      model: str(req.model, 200),
      amount_usd: round(Math.max(0, num(req.amount_usd) ?? 0)),
      estimated: req.estimated !== false,
      billing: BILLING.has(req.billing) ? req.billing : 'api',
      units: num(req.units),
      unit: str(req.unit, 64),
      credits: num(req.credits),
      task_id: str(req.task_id, 200),
      request_id: str(req.request_id, 200),
      note: str(req.note),
    };
  }

  const api = {
    ledgerFile,
    budgetsFile,

    /** Load the ledger and budgets. Reservations left open by a crash are committed as estimated. */
    async open() {
      if (opened) return;
      opened = true;
      try {
        budgets = checkBudgets(JSON.parse(await readFile(budgetsFile, 'utf8')).budgets ?? []);
      } catch (e) {
        if (e?.code !== 'ENOENT') throw new Error(`cannot read ${budgetsFile}: ${e.detail ?? e.message}`);
      }
      let text = '';
      try {
        text = await readFile(ledgerFile, 'utf8');
      } catch (e) {
        if (e?.code !== 'ENOENT') throw e;
      }
      for (const raw of text.split('\n')) {
        if (!raw.trim()) continue;
        let line;
        try {
          line = JSON.parse(raw);
        } catch {
          continue; // a torn last line after a crash
        }
        if (line.op === 'reserve') open.set(line.id, line);
        else if (line.op === 'commit') {
          open.delete(line.id);
          charges.push(line);
        } else if (line.op === 'release') open.delete(line.id);
        else if (line.op === 'record') charges.push(line);
      }
      for (const id of [...open.keys()]) {
        await api.commit(id, { note: 'not settled before the service stopped; counted as estimated' });
      }
    },

    /** @returns {Budget[]} */
    budgets: () => budgets.map((b) => ({ ...b })),

    /** Replace the budgets (validated). @param {unknown} list */
    async setBudgets(list) {
      const next = checkBudgets(list);
      await mkdir(dir, { recursive: true });
      const tmp = `${budgetsFile}.${process.pid}.tmp`;
      await writeFile(tmp, `${JSON.stringify({ budgets: next }, null, 2)}\n`);
      await rename(tmp, budgetsFile);
      budgets = next;
      return api.budgets();
    },

    /**
     * Ask to spend money. Allowed when every budget that covers the call has room for it (settled + reserved +
     * this amount <= limit) and, when requireBudget is on, at least one budget covers a call that costs money.
     * @param {object} req {job_id, project, label, tool, provider, model, amount_usd, estimated, billing, units, unit, note}
     * @returns {Promise<{ok: true, id: string, amount_usd: number} | {ok: false, detail: string}>}
     */
    async reserve(req) {
      const at = now().toISOString();
      const c = chargeOf({ ...req, id: undefined }, at);
      const under = budgets.filter((b) => covers(b, c));
      if (c.amount_usd > 0 && under.length === 0 && requireBudget) {
        const scope = [c.project && `project "${c.project}"`, `provider "${c.provider}"`].filter(Boolean).join(', ');
        return {
          ok: false,
          detail: `no budget covers ${scope}; this call is estimated at ${c.amount_usd} USD. Set one with PUT /v1/spend/budgets`,
        };
      }
      for (const b of under) {
        const { spent, reserved } = usedUnder(b, at);
        if (spent + reserved + c.amount_usd > b.limit_usd + 1e-9) {
          const period = b.period === 'total' ? '' : ` this ${b.period}`;
          return {
            ok: false,
            detail:
              `budget "${b.id}" (${b.limit_usd} USD${period}) has ${round(Math.max(0, b.limit_usd - spent - reserved))} USD ` +
              `left (spent ${spent}, reserved ${reserved}); this call is estimated at ${c.amount_usd} USD`,
          };
        }
      }
      open.set(c.id, c);
      await append({ op: 'reserve', ...c });
      return { ok: true, id: c.id, amount_usd: c.amount_usd };
    },

    /**
     * Settle a reservation with what the call cost. Fields left out keep the reservation's values; an amount
     * given here is taken as exact unless `estimated: true` is passed.
     * @param {string} id
     * @param {object} [actual] {amount_usd, estimated, units, unit, credits, task_id, request_id, model, note}
     */
    async commit(id, actual = {}) {
      const r = open.get(id);
      if (!r) return null;
      open.delete(id);
      const exact = num(actual.amount_usd) !== null;
      const c = chargeOf(
        {
          ...r,
          ...Object.fromEntries(Object.entries(actual).filter(([, v]) => v !== undefined && v !== null)),
          estimated: exact ? actual.estimated === true : r.estimated,
          id,
        },
        r.at,
      );
      charges.push(c);
      await append({ op: 'commit', ...c, settled_at: now().toISOString() });
      return c;
    },

    /** Drop a reservation: the call charged nothing (refused, failed before it started). */
    async release(id, note = null) {
      const r = open.get(id);
      if (!r) return false;
      open.delete(id);
      await append({ op: 'release', id, at: r.at, settled_at: now().toISOString(), note: str(note) });
      return true;
    },

    /** Commit every reservation a job left open (it ended without settling them). @param {string} jobId */
    async settleJob(jobId) {
      for (const [id, r] of [...open]) {
        if (r.job_id === jobId)
          await api.commit(id, { note: 'not settled by the tool before its job ended; counted as estimated' });
      }
    },

    /**
     * Record money spent outside the service (a subscription tool, a manual top-up), so the report is whole.
     * @param {object} req {provider, amount_usd, project, model, billing, units, unit, credits, note, at, estimated}
     */
    async record(req) {
      if (!req || typeof req !== 'object') throw problem('invalid-request', 'body must be an object');
      if (typeof req.provider !== 'string' || !NAME.test(req.provider)) {
        throw problem('invalid-request', 'provider must be a name (letters, digits, . _ : / -)');
      }
      if (num(req.amount_usd) === null || req.amount_usd < 0)
        throw problem('invalid-request', 'amount_usd must be a number >= 0');
      if (req.billing !== undefined && !BILLING.has(req.billing)) {
        throw problem('invalid-request', `billing must be one of ${[...BILLING].join(', ')}`);
      }
      let at = now().toISOString();
      if (req.at !== undefined) {
        const t = new Date(req.at);
        if (typeof req.at !== 'string' || Number.isNaN(t.getTime()))
          throw problem('invalid-request', 'at must be an ISO time');
        at = t.toISOString();
      }
      const c = chargeOf({ ...req, id: undefined, job_id: null, estimated: req.estimated === true }, at);
      charges.push(c);
      await append({ op: 'record', ...c });
      return c;
    },

    /**
     * Totals, grouped, and the state of every budget.
     * @param {{project?: string, provider?: string, since?: string, until?: string, group?: string}} [f]
     */
    report(f = {}) {
      const list = api.entries({ ...f, limit: Number.POSITIVE_INFINITY });
      const groupBy = ['project', 'provider', 'model', 'tool', 'day', 'month', 'billing'].includes(f.group)
        ? f.group
        : 'provider';
      const keyOf = (c) =>
        groupBy === 'day' ? c.at.slice(0, 10) : groupBy === 'month' ? c.at.slice(0, 7) : (c[groupBy] ?? '(none)');
      const groups = new Map();
      let total = 0;
      let estimated = 0;
      for (const c of list) {
        total += c.amount_usd;
        if (c.estimated) estimated += c.amount_usd;
        const g = groups.get(keyOf(c)) ?? { key: keyOf(c), usd: 0, calls: 0, units: {} };
        g.usd += c.amount_usd;
        g.calls += 1;
        if (c.unit && c.units !== null) g.units[c.unit] = round((g.units[c.unit] ?? 0) + c.units);
        groups.set(g.key, g);
      }
      const at = now().toISOString();
      return {
        total_usd: round(total),
        estimated_usd: round(estimated),
        calls: list.length,
        reserved_usd: round([...open.values()].reduce((s, c) => s + c.amount_usd, 0)),
        group: groupBy,
        groups: [...groups.values()].map((g) => ({ ...g, usd: round(g.usd) })).sort((a, b) => b.usd - a.usd),
        budgets: budgets.map((b) => {
          const { spent, reserved } = usedUnder(b, at);
          return {
            ...b,
            spent_usd: spent,
            reserved_usd: reserved,
            left_usd: round(Math.max(0, b.limit_usd - spent - reserved)),
          };
        }),
        require_budget: requireBudget,
      };
    },

    /**
     * Settled charges, newest first.
     * @param {{project?: string, provider?: string, since?: string, until?: string, limit?: number}} [f]
     * @returns {Charge[]}
     */
    entries({ project, provider, since, until, limit = 200 } = {}) {
      const out = [];
      for (let i = charges.length - 1; i >= 0 && out.length < limit; i -= 1) {
        const c = charges[i];
        if (project !== undefined && c.project !== project) continue;
        if (provider !== undefined && c.provider !== provider) continue;
        if (since && c.at < since) continue;
        if (until && c.at >= until) continue;
        out.push(c);
      }
      return out;
    },

    /** Wait for pending ledger writes (tests, shutdown). */
    flush: () => writes,
  };
  return api;
}
