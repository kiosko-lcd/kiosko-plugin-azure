import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { demoStatus, type DemoCase } from './demo.ts';
import type { StatusData } from './types.ts';
import { forgetWatch, RECOVERED_MS, watchAlerts, watchStatus, type WatchOptions } from './watch.ts';

const O: WatchOptions = { confirmChecks: 2, onlyImportant: true, includeWarnings: false, includeSignIn: true };
const T0 = Date.parse('2026-12-10T10:00:00Z');
const MIN3 = 3 * 60_000;

/** A real check (not the demo) of one of the sample cases, at `at`. */
function check(which: DemoCase, at: number, problem?: StatusData['problem']): StatusData {
  const s: StatusData = { ...demoStatus(at, which), at, okAt: problem ? at - MIN3 : at };
  delete s.demo;
  if (problem) s.problem = problem;
  return s;
}

beforeEach(() => forgetWatch());

test('production down: the alert after two checks in a row, and the recovery after two good ones', () => {
  let at = T0;
  assert.deepEqual(watchStatus(check('down', at), O, at).raised, [], 'one red check is not enough');
  at += MIN3;
  const down = watchStatus(check('down', at), O, at);
  assert.equal(down.raised.length, 1);
  const r = down.raised[0]!;
  assert.deepEqual([r.label, r.kind, r.since], ['PRO', 'down', T0], 'since the first red check');
  const [a] = watchAlerts(down, at);
  assert.equal(a!.level, 'critical');
  assert.equal((a!.title as Record<string, string>).es!, 'PRO caído');
  assert.match((a!.text as Record<string, string>).en!, /5xx/);
  // The same picture again (the source read twice, no new check) moves nothing.
  assert.equal(watchStatus(check('down', at), O, at).raised.length, 1);
  at += MIN3;
  assert.equal(watchStatus(check('mixed', at), O, at).raised[0]!.kind, 'down', 'one good check is not enough');
  at += MIN3;
  const back = watchStatus(check('mixed', at), O, at);
  assert.deepEqual(back.raised.map((x) => [x.kind, x.forMs]), [['recovered', at - T0]]);
  const [rec] = watchAlerts(back, at);
  assert.equal(rec!.level, 'info');
  assert.equal(rec!.expiresAt, at + RECOVERED_MS);
  assert.match((rec!.text as Record<string, string>).en!, /^after 9 min$/);
  assert.deepEqual(watchStatus(check('mixed', at + RECOVERED_MS), O, at + RECOVERED_MS).raised, [], 'the recovery goes away');
});

test('a blip (one red check between good ones) raises nothing', () => {
  let at = T0;
  for (const which of ['mixed', 'down', 'mixed', 'down', 'mixed'] as const) {
    assert.deepEqual(watchStatus(check(which, at), O, at).raised, []);
    at += MIN3;
  }
});

test('checks that could not reach Azure count neither way', () => {
  let at = T0;
  watchStatus(check('down', at), O, at);
  at += MIN3;
  watchStatus(check('down', at, 'network'), O, at);
  at += MIN3;
  watchStatus(check('down', at, 'throttled'), O, at);
  assert.deepEqual(watchStatus(check('down', at), O, at).raised, [], 'same at: not a new check');
  at += MIN3;
  assert.equal(watchStatus(check('down', at), O, at).raised.length, 1, 'the second real red check');
  at += MIN3;
  assert.equal(watchStatus(check('mixed', at, 'network'), O, at).raised[0]!.kind, 'down', 'still raised while blind');
});

test('preproduction is not watched unless asked; amber only when asked', () => {
  let at = T0;
  // mixed: PRE is amber.
  for (let i = 0; i < 3; i++, at += MIN3) assert.deepEqual(watchStatus(check('mixed', at), O, at).raised, []);
  forgetWatch();
  const all = { ...O, onlyImportant: false, includeWarnings: true };
  watchStatus(check('mixed', at), all, at);
  at += MIN3;
  const w = watchStatus(check('mixed', at), all, at);
  assert.deepEqual(w.raised.map((x) => [x.label, x.kind]), [['PRE', 'warn']]);
  assert.equal(watchAlerts(w, at)[0]!.level, 'warn');
});

test('amber that turns red: a new, critical alert from then', () => {
  const o = { ...O, includeWarnings: true, onlyImportant: false };
  let at = T0;
  const amberPro = (t: number) => {
    const s = check('mixed', t);
    s.envs[0]!.state = 'warn';
    s.envs[0]!.findings = [{ level: 'warn', kind: 'restarts', who: 'api', n: 2 }];
    return s;
  };
  watchStatus(amberPro(at), o, at);
  at += MIN3;
  assert.equal(watchStatus(amberPro(at), o, at).raised.find((r) => r.label === 'PRO')!.kind, 'warn');
  at += MIN3;
  const red = watchStatus(check('down', at), o, at).raised.find((r) => r.label === 'PRO')!;
  assert.deepEqual([red.kind, red.since], ['down', at]);
});

test('the sign-in expired: one warning to run az login, gone when it is back', () => {
  let at = T0;
  watchStatus(check('mixed', at, 'signed-out'), O, at);
  at += MIN3;
  const w = watchStatus(check('mixed', at, 'signed-out'), O, at);
  assert.deepEqual(w.raised.map((r) => r.kind), ['signed-out']);
  const [a] = watchAlerts(w, at);
  assert.equal(a!.level, 'warn');
  assert.match((a!.text as Record<string, string>).es!, /az login/);
  at += MIN3;
  watchStatus(check('mixed', at), O, at);
  at += MIN3;
  assert.deepEqual(watchStatus(check('mixed', at), O, at).raised, []);
  forgetWatch();
  const off = { ...O, includeSignIn: false };
  for (let i = 0; i < 3; i++, at += MIN3) assert.deepEqual(watchStatus(check('mixed', at, 'signed-out'), off, at).raised, []);
});

test('the sample data and no data raise nothing', () => {
  assert.deepEqual(watchStatus(demoStatus(T0, 'down'), O, T0).raised, []);
  assert.deepEqual(watchStatus(demoStatus(T0 + MIN3, 'down'), O, T0 + MIN3).raised, []);
  assert.deepEqual(watchStatus(undefined, O, T0).raised, []);
  assert.deepEqual(watchAlerts(undefined, T0), []);
});
