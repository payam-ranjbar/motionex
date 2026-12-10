// The spend ledger: reservations against budgets, settling, crash recovery, reports and outside records.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { estimate } from '../../src/lib/prices.mjs';
import { createSpend } from '../../src/runner/spend.mjs';
import { mkTmp, rmTmp } from '../helpers/tmp.mjs';

const clock = (iso) => {
  const t = { now: new Date(iso) };
  return { t, now: () => t.now };
};

test('a paid call under no budget is refused when a budget is required; a free one is not', async () => {
  const dir = await mkTmp();
  try {
    const s = createSpend({ stateDir: dir });
    await s.open();
    const paid = await s.reserve({ provider: 'kling', amount_usd: 0.5, project: 'p1' });
    assert.equal(paid.ok, false);
    assert.match(paid.detail, /no budget covers project "p1", provider "kling"/);
    const free = await s.reserve({ provider: 'piper', amount_usd: 0 });
    assert.equal(free.ok, true);
    const open = createSpend({ stateDir: `${dir}/b`, requireBudget: false });
    await open.open();
    assert.equal((await open.reserve({ provider: 'kling', amount_usd: 0.5 })).ok, true);
  } finally {
    await rmTmp(dir);
  }
});

test('reservations count until settled, so two calls cannot pass a limit together', async () => {
  const dir = await mkTmp();
  try {
    const s = createSpend({ stateDir: dir });
    await s.open();
    await s.setBudgets([{ id: 'ws', limit_usd: 1 }]);
    const a = await s.reserve({ provider: 'kling', amount_usd: 0.6, job_id: 'j1' });
    assert.equal(a.ok, true);
    const b = await s.reserve({ provider: 'kling', amount_usd: 0.6, job_id: 'j2' });
    assert.equal(b.ok, false);
    assert.match(b.detail, /budget "ws" \(1 USD\) has 0\.4 USD left \(spent 0, reserved 0\.6\)/);
    await s.release(a.id, 'refused by the provider');
    const c = await s.reserve({ provider: 'kling', amount_usd: 0.6, job_id: 'j3' });
    assert.equal(c.ok, true);
    await s.commit(c.id, { amount_usd: 0.42, task_id: 't-1' });
    const r = s.report();
    assert.equal(r.total_usd, 0.42);
    assert.equal(r.estimated_usd, 0);
    assert.equal(r.budgets[0].left_usd, 0.58);
    assert.equal(s.entries()[0].task_id, 't-1');
  } finally {
    await rmTmp(dir);
  }
});

test('budgets apply by project, provider and period', async () => {
  const dir = await mkTmp();
  try {
    const c = clock('2026-11-29T10:00:00Z');
    const s = createSpend({ stateDir: dir, now: c.now });
    await s.open();
    await s.setBudgets([
      { id: 'p1-day', limit_usd: 1, period: 'day', project: 'p1' },
      { id: 'kling-total', limit_usd: 5, provider: 'kling' },
    ]);
    const a = await s.reserve({ provider: 'kling', amount_usd: 0.9, project: 'p1' });
    await s.commit(a.id);
    assert.equal((await s.reserve({ provider: 'kling', amount_usd: 0.2, project: 'p1' })).ok, false);
    // another project falls only under the provider budget
    assert.equal((await s.reserve({ provider: 'kling', amount_usd: 0.2, project: 'p2' })).ok, true);
    // the next day p1 has room again
    c.t.now = new Date('2026-11-30T01:00:00Z');
    assert.equal((await s.reserve({ provider: 'kling', amount_usd: 0.2, project: 'p1' })).ok, true);
    // a provider no budget covers is refused
    assert.equal((await s.reserve({ provider: 'minimax', amount_usd: 0.2, project: 'p3' })).ok, false);
  } finally {
    await rmTmp(dir);
  }
});

test('a job that ends unsettled, and a restart, count the reservation as estimated', async () => {
  const dir = await mkTmp();
  try {
    const s = createSpend({ stateDir: dir, requireBudget: false });
    await s.open();
    const a = await s.reserve({ provider: 'kling', amount_usd: 0.3, job_id: 'j1' });
    await s.settleJob('j1');
    assert.equal(s.report().total_usd, 0.3);
    assert.equal(s.entries()[0].estimated, true);
    assert.equal(s.entries()[0].id, a.id);
    await s.reserve({ provider: 'kling', amount_usd: 0.7, job_id: 'j2' });
    await s.flush();
    // a restart: the open reservation is committed
    const again = createSpend({ stateDir: dir, requireBudget: false });
    await again.open();
    const r = again.report();
    assert.equal(r.total_usd, 1);
    assert.equal(r.reserved_usd, 0);
    assert.match(again.entries()[0].note, /not settled before the service stopped/);
    const lines = (await readFile(again.ledgerFile, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l).op);
    assert.deepEqual(lines, ['reserve', 'commit', 'reserve', 'commit']);
  } finally {
    await rmTmp(dir);
  }
});

test('outside records, groups and filters', async () => {
  const dir = await mkTmp();
  try {
    const s = createSpend({ stateDir: dir, requireBudget: false });
    await s.open();
    await s.record({
      provider: 'codex',
      amount_usd: 0,
      billing: 'subscription',
      units: 3,
      unit: 'images',
      project: 'p1',
    });
    const a = await s.reserve({
      provider: 'kling',
      model: 'kling-v2-1',
      amount_usd: 0.49,
      project: 'p1',
      units: 5,
      unit: 'seconds',
    });
    await s.commit(a.id);
    const b = await s.reserve({ provider: 'minimax', amount_usd: 0.28, project: 'p2', units: 6, unit: 'seconds' });
    await s.commit(b.id);
    const byProject = s.report({ group: 'project' });
    assert.deepEqual(
      byProject.groups.map((g) => [g.key, g.usd, g.calls]),
      [
        ['p1', 0.49, 2],
        ['p2', 0.28, 1],
      ],
    );
    assert.equal(s.report({ project: 'p1', group: 'provider' }).groups.find((g) => g.key === 'codex').units.images, 3);
    await assert.rejects(() => s.record({ provider: 'x', amount_usd: -1 }), /amount_usd/);
    await assert.rejects(() => s.setBudgets([{ id: 'a', limit_usd: 1, period: 'week' }]), /period/);
  } finally {
    await rmTmp(dir);
  }
});

test('price rules: the most specific match wins; per second and per call', () => {
  const table = {
    rules: [
      { model: 'm', usd_per_unit: 0.05 },
      { model: 'm', resolution: '1080p', usd_per_unit: 0.1 },
      { model: 'h', resolution: '768P', seconds: 6, usd: 0.28 },
    ],
  };
  assert.equal(estimate(table, { model: 'm' }, 5).usd, 0.25);
  assert.equal(estimate(table, { model: 'm', resolution: '1080p' }, 5).usd, 0.5);
  assert.equal(estimate(table, { model: 'h', resolution: '768P', seconds: 6 }).usd, 0.28);
  assert.equal(estimate(table, { model: 'h', resolution: '768P', seconds: 10 }), null);
  assert.equal(estimate(null, { model: 'm' }), null);
});
