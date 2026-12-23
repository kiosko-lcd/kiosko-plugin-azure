import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderWidget, tapWidget, widgetState } from '@kiosko/sdk/testing';
import { alertRows, alerts } from './alerts-widget.ts';
import { appRows, apps } from './apps-widget.ts';
import { demoStatus, type DemoCase } from './demo.ts';
import { STATUS } from './source.ts';
import { status } from './status-widget.ts';
import type { StatusData } from './types.ts';

const NOW = Date.parse('2026-12-09T11:42:00');
const LOCALES = ['en', 'es', 'de', 'zh-Hans', 'zh-Hant'];
const of = (which: DemoCase = 'mixed', change?: (s: StatusData) => void) => {
  const s = demoStatus(NOW, which);
  change?.(s);
  return { [STATUS]: s };
};
const all = (r: { texts: string[] }) => r.texts.join(' | ');

test('every widget paints inside its box at the sizes panels have, in each language and case', () => {
  const sizes = [
    { w: 290, h: 250 },
    { w: 172, h: 320 },
    { w: 1280, h: 308 },
    { w: 420, h: 240 },
    { w: 160, h: 100 },
    { w: 240, h: 100 },
  ];
  for (const w of [status, apps, alerts]) {
    for (const size of [w.size!.min!, w.size!.preferred!, ...sizes]) {
      for (const locale of LOCALES) {
        for (const which of ['mixed', 'down', 'asleep', 'signed-out'] as const) {
          const r = renderWidget(w, { now: NOW, locale, size, sources: of(which) });
          assert.equal(r.error, undefined, `${w.id} ${size.w}×${size.h} ${locale} ${which}`);
          assert.equal(r.outside, 0, `${w.id} ${size.w}×${size.h} ${locale} ${which}: ${r.outside} px outside`);
        }
      }
    }
  }
});

test('status: a lamp per environment, its state in words, what is wrong, and when it was checked', () => {
  const r = renderWidget(status, { now: NOW, locale: 'es', size: { w: 420, h: 240 }, sources: of() });
  const t = all(r);
  for (const s of ['PRO', 'PRE', 'Todo bien', 'Atención']) assert.ok(r.texts.includes(s), t);
  assert.ok(r.texts.some((x) => /web/.test(x) && /reinicio/.test(x)), t);
  assert.ok(r.texts.some((x) => /Redis/.test(x) && /92/.test(x)), t);
  assert.ok(r.texts.some((x) => /^comprobado/i.test(x)), t);
  const down = renderWidget(status, { now: NOW, locale: 'en', size: { w: 420, h: 240 }, sources: of('down') });
  assert.ok(down.texts.includes('Down'), all(down));
  assert.ok(down.texts.some((x) => /api/.test(x) && /5xx/.test(x)), all(down));
  const asleep = renderWidget(status, { now: NOW, locale: 'es', size: { w: 420, h: 240 }, sources: of('asleep') });
  assert.ok(asleep.texts.includes('Parado'), all(asleep));
});

test('status signed out: it says to run az login, not that Azure is down', () => {
  for (const size of [{ w: 420, h: 240 }, { w: 172, h: 320 }]) {
    const r = renderWidget(status, { now: NOW, locale: 'es', size, sources: of('signed-out') });
    assert.ok(r.texts.some((x) => /az login/.test(x)), all(r));
    assert.ok(!r.texts.includes('Caído'), all(r));
  }
  assert.equal(widgetState(status, 'urgent', { sources: of('signed-out') }), false);
});

test('status: urgent when production is down, idle when all is well or stopped', () => {
  assert.equal(widgetState(status, 'urgent', { sources: of('down') }), true);
  assert.equal(widgetState(status, 'urgent', { sources: of('mixed') }), false);
  assert.equal(widgetState(status, 'idle', { sources: of('mixed') }), false);
  assert.equal(widgetState(status, 'idle', { sources: of('asleep') }), true);
  // Only preproduction shown: amber is not urgent.
  assert.equal(widgetState(status, 'urgent', { sources: of('down'), options: { environments: ['PRE'] } }), false);
});

test('status: a tap on an environment (one above the other at this size) shows all of it; another goes back', async (t) => {
  if (!status.tap) return t.skip('this Kiosko has no touch');
  const size = { w: 420, h: 240 };
  const left = await tapWidget(status, { fx: 0.5, fy: 0.25 }, { now: NOW, size, sources: of() });
  const right = await tapWidget(status, { fx: 0.5, fy: 0.75 }, { now: NOW, size, sources: of() });
  const keys = demoStatus(NOW).envs.map((e) => e.key);
  assert.deepEqual([left?.view, right?.view], [{ env: keys[0] }, { env: keys[1] }]);
  const d = renderWidget(status, { now: NOW, locale: 'en', size: { w: 420, h: 300 }, sources: of(), view: right!.view, touch: true });
  assert.equal(d.outside, 0);
  assert.ok(d.texts.includes('PRE'), all(d));
  assert.ok(d.texts.some((x) => /Redis/.test(x)), all(d));
  assert.deepEqual(await tapWidget(status, { fx: 0.5, fy: 0.5 }, { now: NOW, size, sources: of(), view: right!.view }), { view: null });
});

test('apps: the troubled first, with restarts, 5xx and replicas', () => {
  const rows = appRows(demoStatus(NOW, 'down'), { environments: [], onlyProblems: false });
  assert.equal(rows[0]!.app.short, 'api');
  assert.equal(rows[0]!.app.level, 'alert');
  const r = renderWidget(apps, { now: NOW, locale: 'en', size: { w: 440, h: 300 }, sources: of('down') });
  assert.ok(r.texts.some((x) => /5xx/.test(x)), all(r));
  const onlyBad = appRows(demoStatus(NOW, 'mixed'), { environments: [], onlyProblems: true });
  assert.deepEqual(onlyBad.map((x) => x.app.short), ['web']);
  assert.equal(widgetState(apps, 'empty', { sources: of('mixed', (s) => s.envs.forEach((e) => (e.apps = []))) }), true);
  assert.equal(widgetState(apps, 'empty', { sources: of('signed-out', (s) => s.envs.forEach((e) => (e.apps = []))) }), false, 'it says why rather than hide');
});

test('alerts: the most severe first; passes its turn when none fire', () => {
  const rows = alertRows(demoStatus(NOW, 'down'), { environments: [] });
  assert.deepEqual(rows.map((r) => r.alert.severity), [...rows.map((r) => r.alert.severity)].sort((a, b) => a - b));
  assert.equal(rows[0]!.alert.rule, 'pro-api-5xx');
  const r = renderWidget(alerts, { now: NOW, locale: 'en', size: { w: 440, h: 200 }, sources: of('down') });
  assert.ok(r.texts.includes('Sev1') && r.texts.includes('pro-api-5xx'), all(r));
  assert.equal(widgetState(alerts, 'empty', { sources: of('asleep', (s) => s.envs.forEach((e) => (e.alerts = []))) }), true);
  assert.equal(widgetState(alerts, 'empty', { sources: of('down') }), false);
});

test('before the first check: nothing painted, no state, no throw', () => {
  for (const w of [status, apps, alerts]) {
    const r = renderWidget(w, { now: NOW, sources: {}, demo: false });
    assert.equal(r.error, undefined);
  }
  assert.equal(widgetState(status, 'urgent', { sources: {}, demo: false }), false);
});

test('status: the detail of each environment paints inside its box too', () => {
  for (const which of ['mixed', 'down', 'asleep', 'signed-out'] as const) {
    for (const env of demoStatus(NOW, which).envs) {
      for (const size of [{ w: 160, h: 100 }, { w: 172, h: 320 }, { w: 290, h: 250 }, { w: 420, h: 300 }, { w: 1280, h: 308 }]) {
        for (const locale of LOCALES) {
          const r = renderWidget(status, { now: NOW, locale, size, sources: of(which), view: { env: env.key }, touch: true });
          assert.equal(r.error, undefined);
          assert.equal(r.outside, 0, `${which} ${env.label} ${size.w}×${size.h} ${locale}`);
        }
      }
    }
  }
});

test('alerts: one alone fills the tile, its rule whole; apps on a wide bar go in columns', () => {
  for (const size of [{ w: 440, h: 200 }, { w: 1890, h: 415 }, { w: 450, h: 430 }]) {
    for (const locale of LOCALES) {
      const r = renderWidget(alerts, { now: NOW, locale, size, sources: of() });
      assert.ok(r.texts.includes('pre-web-cpu-high') && r.texts.includes('web · Platform'), `${size.w}×${size.h} ${locale}: ${all(r)}`);
      assert.equal(r.outside, 0);
    }
  }
  const bar = renderWidget(apps, { now: NOW, size: { w: 1890, h: 415 }, sources: of() });
  assert.ok(bar.texts.some((x) => /^Running/.test(x)), 'with room for the details');
  assert.equal(bar.texts.filter((x) => x === 'PRO' || x === 'PRE').length, 12, 'and every app');
});
