import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useFetch } from './arm.ts';
import { DEFAULT_THRESHOLDS } from './assess.ts';
import { forgetTokens } from './az.ts';
import { collect, forgetCollected, SLOW_MS, type CollectOptions } from './collect.ts';
import type { EnvOption } from './envs.ts';
import { FAKE_TOKEN, fakeArm, fakeAz, json, PRE, PRO, RECORDED } from './test-helpers.ts';

const opts = (o: Partial<CollectOptions> = {}): CollectOptions => ({ ...DEFAULT_THRESHOLDS, environments: [], probes: [], azBin: 'az', azConfigDir: '', ...o });
const env = (o: Partial<EnvOption>): EnvOption => ({ subscription: '', label: '', importance: 'auto', stopped: 'warn', ...o });

let now = RECORDED;
beforeEach(() => {
  forgetTokens();
  forgetCollected();
  now = RECORDED;
});

test('a whole read from the recorded answers: production all good, preproduction stopped', async () => {
  const arm = fakeArm();
  useFetch(arm.fetch, () => now);
  const az = fakeAz({ now: () => now });
  const d = await collect(opts(), { now, run: az.run });
  assert.equal(d.problem, undefined);
  assert.equal(d.okAt, now);
  assert.deepEqual(d.envs.map((e) => [e.label, e.state, e.running, e.apps.length]), [
    ['PRO', 'ok', 6, 6],
    ['PRE', 'warn', 0, 6],
  ]);
  assert.deepEqual(d.subscriptions.map((s) => s.name), ['Contoso Production', 'Contoso Preproduction']);
  const api = d.envs[0]!.apps.find((a) => a.short === 'cache')!;
  assert.deepEqual([api.replicas, api.errors, api.restarts, api.revisionHealth], [1, 0, 0, 'Healthy']);
  // One az run; every request signed with its token, read only, and named as the plugin.
  assert.equal(az.runs.length, 1);
  assert.ok(arm.asked.every((a) => a.auth === `Bearer ${FAKE_TOKEN}.1`));
  assert.ok(arm.asked.every((a) => a.url.host === 'management.azure.com'));
  assert.ok(arm.asked.every((a) => a.method === 'GET' || /\/providers\/Microsoft\.ResourceGraph\/resources$/.test(a.url.pathname)));
  // Stopped apps are not asked for metrics or revisions.
  assert.ok(!arm.asked.some((a) => /contoso-pre-apps/.test(a.url.pathname)));
  const count = (re: RegExp) => arm.asked.filter((a) => re.test(a.url.pathname + a.url.search)).length;
  assert.equal(count(/^\/subscriptions\?/), 1);
  assert.equal(count(/ResourceGraph/), 2);
  assert.equal(count(/ResourceHealth/), 4, 'two resource groups, two pages each');
  assert.equal(count(/\/revisions/), 6);
  assert.equal(count(/metrics/), 6 * 2 + 2 + 2);
  assert.equal(arm.asked.length, 1 + 2 + 4 + 6 + 16);
});

test('the slow reads (health, metrics) every five minutes; the subscriptions every hour', async () => {
  const arm = fakeArm();
  useFetch(arm.fetch, () => now);
  const az = fakeAz({ now: () => now });
  await collect(opts(), { now, run: az.run });
  const first = arm.asked.length;
  now += 3 * 60_000;
  const d = await collect(opts(), { now, run: az.run });
  assert.equal(arm.asked.length - first, 2, 'only the two Resource Graph queries');
  assert.equal(d.envs[0]!.metricsAt, RECORDED);
  assert.equal(d.envs[0]!.apps.find((a) => a.short === 'web')!.replicas, 2, 'the metrics kept from before');
  now = RECORDED + SLOW_MS;
  const before = arm.asked.length;
  await collect(opts(), { now, run: az.run });
  assert.equal(arm.asked.length - before, 2 + 4 + 6 + 16);
});

test('environments as the user lists them: preproduction stopped on purpose, one that doesn’t exist', async () => {
  useFetch(fakeArm().fetch, () => now);
  const d = await collect(opts({ environments: [env({ subscription: 'Contoso Preproduction', stopped: 'ok' }), env({ subscription: 'Contoso Test', label: 'TST' })] }), { now, run: fakeAz({ now: () => now }).run });
  assert.deepEqual(d.envs.map((e) => [e.label, e.state]), [
    ['PRE', 'stopped'],
    ['TST', 'warn'],
  ]);
  assert.equal(d.envs[1]!.findings[0]!.kind, 'not-found');
});

test('without the sign-in: it says so, and asks Azure nothing', async () => {
  const arm = fakeArm();
  useFetch(arm.fetch, () => now);
  const signedOut = fakeAz({ fail: Object.assign(new Error('Command failed'), { code: 1, stderr: "ERROR: AADSTS700082: The refresh token has expired. Please run 'az login'" }) });
  const d = await collect(opts(), { now, run: signedOut.run });
  assert.equal(d.problem, 'signed-out');
  assert.equal(arm.asked.length, 0);
  const missing = fakeAz({ fail: Object.assign(new Error('spawn az ENOENT'), { code: 'ENOENT' }) });
  assert.equal((await collect(opts(), { now, run: missing.run })).problem, 'no-az');
});

test('a token Azure refuses (401) is asked for again, once', async () => {
  let refused = 0;
  const arm = fakeArm(({ url }) => (url.pathname === '/subscriptions' && refused++ === 0 ? json({ error: { code: 'ExpiredAuthenticationToken' } }, 401) : undefined));
  useFetch(arm.fetch, () => now);
  const az = fakeAz({ now: () => now });
  const d = await collect(opts(), { now, run: az.run });
  assert.equal(d.problem, undefined);
  assert.equal(az.runs.length, 2);
  // Refused again and again: signed out.
  forgetCollected();
  useFetch(fakeArm(() => json({ error: {} }, 401)).fetch, () => now);
  assert.equal((await collect(opts(), { now, run: az.run })).problem, 'signed-out');
});

test('429: the last picture, and nothing asked until the time Azure gave', async () => {
  let throttle = false;
  const arm = fakeArm(({ url }) => (throttle && url.pathname.includes('ResourceGraph') ? json({ error: { code: 'RateLimiting' } }, 429, { 'retry-after': '120' }) : undefined));
  useFetch(arm.fetch, () => now);
  const az = fakeAz({ now: () => now });
  const good = await collect(opts(), { now, run: az.run });
  throttle = true;
  now += 3 * 60_000;
  const d = await collect(opts(), { now, run: az.run });
  assert.equal(d.problem, 'throttled');
  assert.equal(d.retryAt, now + 120_000);
  assert.deepEqual(d.envs, good.envs);
  assert.equal(d.okAt, good.okAt);
  const asked = arm.asked.length;
  now += 60_000;
  const again = await collect(opts(), { now, run: az.run });
  assert.equal(again.problem, 'throttled');
  assert.equal(arm.asked.length, asked, 'nothing asked while resting');
  now += 61_000;
  throttle = false;
  assert.equal((await collect(opts(), { now, run: az.run })).problem, undefined);
});

test('no network: the last picture with the problem said; no token or URL in anything it returns', async () => {
  let down = false;
  const arm = fakeArm(() => {
    if (down) throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
    return undefined;
  });
  useFetch(arm.fetch, () => now);
  const az = fakeAz({ now: () => now });
  const good = await collect(opts(), { now, run: az.run });
  down = true;
  now += 3 * 60_000;
  const d = await collect(opts(), { now, run: az.run });
  assert.equal(d.problem, 'network');
  assert.equal(d.okAt, good.okAt);
  assert.equal(d.envs.length, 2);
  assert.doesNotMatch(JSON.stringify(d), new RegExp(`${FAKE_TOKEN}|management\\.azure\\.com`));
  // Azure's own error: a code, not its body.
  down = false;
  forgetCollected();
  useFetch(fakeArm(({ url }) => (url.pathname.includes('ResourceGraph') ? json({ error: { message: `secret ${FAKE_TOKEN}` } }, 500) : undefined)).fetch, () => now);
  const e = await collect(opts(), { now, run: az.run });
  assert.equal(e.problem, 'error');
  assert.doesNotMatch(JSON.stringify(e), new RegExp(FAKE_TOKEN));
});

test('the user’s URLs, with the environment they name', async () => {
  useFetch(fakeArm().fetch, () => now);
  const asked: string[] = [];
  const probeFetch = (async (u: string | URL | Request, init?: RequestInit) => {
    asked.push(`${String(u)} ${init?.redirect}`);
    return new Response('', { status: String(u).includes('down') ? 503 : 200 });
  }) as typeof fetch;
  const probes = [
    { url: 'https://www.example.com/', label: '', env: '', expect: 200, slowMs: 3000 },
    { url: 'https://down.example.com/health', label: 'api', env: 'pre', expect: 200, slowMs: 3000 },
    { url: '  ', label: 'empty', env: '', expect: 200, slowMs: 3000 },
  ];
  const d = await collect(opts({ probes }), { now, run: fakeAz({ now: () => now }).run, fetch: probeFetch });
  assert.deepEqual(asked, ['https://www.example.com/ manual', 'https://down.example.com/health manual']);
  assert.equal(d.envs[0]!.state, 'ok');
  assert.ok(d.envs[1]!.findings.some((f) => f.kind === 'probe-status' && f.who === 'api' && f.n === 503));
});
