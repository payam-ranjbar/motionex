// Price tables: what a paid provider's call is expected to cost, so a tool can reserve money before it calls.
// Prices are data, not code: prices/<provider>.json in the image, overridden by files of the same name in later
// MX_PRICES_DIRS folders (an operator's own rates, a plan's real price). Most vendor APIs do not return the cost of a
// call, so the ledger marks these amounts as estimated unless a provider reports the real cost.
//
//   {"provider": "kling", "currency": "usd", "billing": "api", "unit": "seconds", "checked": "2026-11-29",
//    "source": "<url>", "note": "...",
//    "rules": [{"model": "kling-v2-1", "mode": "pro", "usd_per_unit": 0.098},
//              {"model": "MiniMax-Hailuo-02", "resolution": "768P", "seconds": 6, "usd": 0.28}]}
//
// A rule matches when every condition it names (any key other than usd / usd_per_unit / usd_per_mtoken / note) equals the request's
// value. The most specific match wins (most conditions; on a tie, the first). Cost = usd + usd_per_unit * units,
// where units are the table's `unit` (seconds of video, characters of speech) for this call.
// `billing` (api | subscription | self-hosted | free) is what the ledger records the calls as.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const PRICE_KEYS = new Set(['usd', 'usd_per_unit', 'usd_per_mtoken', 'note']);
const FILE = /^([a-z0-9][a-z0-9_.-]*)\.json$/;

/**
 * Every price table, merged by provider (a later folder replaces an earlier file of the same provider).
 * @param {string[]} dirs
 * @returns {Promise<Record<string, object>>}
 */
export async function listPrices(dirs = []) {
  const out = {};
  for (const dir of dirs) {
    let names = [];
    try {
      names = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      const m = FILE.exec(name);
      if (!m) continue;
      try {
        const table = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
        if (table && Array.isArray(table.rules)) out[m[1]] = { provider: m[1], ...table };
      } catch {
        // a broken table is skipped; the provider then needs max_usd
      }
    }
  }
  return out;
}

/** One provider's table, or null. @param {string[]} dirs @param {string} provider */
export async function loadPrices(dirs, provider) {
  return (await listPrices(dirs))[provider] ?? null;
}

/**
 * The expected cost of one call.
 * @param {{rules: object[]}|null} table
 * @param {Record<string, unknown>} req the call's priced fields: model, mode, resolution, seconds, audio, ...
 * @param {number} [units] how many of the table's units the call uses
 * @returns {{usd: number, rule: object}|null} null when no rule matches
 */
export function estimate(table, req, units = 0) {
  let best = null;
  let bestScore = -1;
  for (const rule of table?.rules ?? []) {
    const conds = Object.keys(rule).filter((k) => !PRICE_KEYS.has(k));
    if (!conds.every((k) => rule[k] === req[k])) continue;
    if (conds.length > bestScore) {
      best = rule;
      bestScore = conds.length;
    }
  }
  if (!best) return null;
  const usd = (best.usd ?? 0) + (best.usd_per_unit ?? 0) * (Number(units) || 0);
  return { usd: Math.round(usd * 1e6) / 1e6, rule: best };
}
