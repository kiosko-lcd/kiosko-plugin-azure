import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess, DEFAULT_THRESHOLDS, isIgnored, type Snapshot, type Thresholds } from './assess.ts';
import type { Env } from './envs.ts';
import { parseAlerts, parseHealth, parseInventory, TYPES } from './parse.ts';
import { fixture, PRE, PRO, RECORDED } from './test-helpers.ts';

const inventory = parseInventory(fixture('graph-inventory').data);
const alerts = parseAlerts(fixture('graph-alerts').data);
const health = [...parseHealth(fixture('health-a-1').value), ...parseHealth(fixture('health-a-2').value), ...parseHealth(fixture('health-b-1').value), ...parseHealth(fixture('health-b-2').value)];
const pro: Env = { key: PRO, id: PRO, name: 'Contoso Production', label: 'PRO', important: true, stopped: 'warn' };
const pre: Env = { key: PRE, id: PRE, name: 'Contoso Preproduction', label: 'PRE', important: false, stopped: 'warn' };
const now = RECORDED;

const appId = (env: string, app: string) => inventory.find((r) => r.subscription === env && r.name.endsWith(`-${app}`))!.id.toLowerCase();
const gwId = (env: string) => inventory.find((r) => r.subscription === env && r.type === TYPES.gateway)!.id.toLowerCase();
const redisId = (env: string) => inventory.find((r) => r.subscription === env && r.type === TYPES.redis)!.id.toLowerCase();

function snap(env: string, o: Partial<Snapshot> = {}): Snapshot {
  return { resources: inventory.filter((r) => r.subscription === env), alerts: alerts.filter((a) => a.subscription === env), health, checkedAt: now, ...o };
}
const th = (o: Partial<Thresholds> = {}): Thresholds => ({ ...DEFAULT_THRESHOLDS, ...o });
const kinds = (s: ReturnType<typeof assess>) => s.findings.map((f) => `${f.level}:${f.kind}:${(f.kind === 'alert' ? f.text : f.who) ?? f.text ?? ''}${f.n !== undefined ? `=${f.n}` : ''}`);

test('production as it was recorded: all good, six apps running, nothing said', () => {
  const s = assess(pro, snap(PRO, { gateways: new Map([[gwId(PRO), { unhealthy: 0, healthy: 1, failed: 0 }]]), redis: new Map([[redisId(PRO), { load: 1, memory: 40 }]]) }), th(), now);
  assert.equal(s.state, 'ok');
  assert.deepEqual(s.findings, []);
  assert.equal(s.running, 6);
  assert.deepEqual(s.apps.map((a) => a.short).sort(), ['api', 'cache', 'engine', 'etl', 'gateway', 'web']);
  assert.equal(s.resources, 13);
});

test('preproduction stopped for the night: amber by default, grey ("stopped") when that is normal', () => {
  const night = snap(PRE, { gateways: new Map([[gwId(PRE), { unhealthy: 1, healthy: 0 }]]) });
  const s = assess(pre, night, th(), now);
  assert.equal(s.state, 'warn');
  // Stopped apps and VM, the gateway without backends and its Sev1 alert (only amber: not important).
  assert.ok(kinds(s).includes('warn:gateway:App Gateway=1'));
  assert.ok(kinds(s).includes('warn:alert:contoso-pre-alert-gateway-backends=1'));
  assert.equal(s.findings.filter((f) => f.kind === 'stopped').length, 7);
  assert.ok(s.findings.every((f) => f.level !== 'alert'), 'not important: never red');
  // The stopped VM's "Unavailable" in Resource Health follows from it: not said.
  assert.ok(!s.findings.some((f) => f.kind === 'health'));
  // The stateless Resource Health alerts (Sev4) are left out by the default severity.
  assert.equal(s.alerts.length, 1);
  const asleep = assess({ ...pre, stopped: 'ok' }, night, th(), now);
  assert.equal(asleep.state, 'stopped');
  assert.ok(asleep.findings.every((f) => f.level === 'info'));
  assert.equal(asleep.running, 0);
});

test('5xx errors and restarts against their thresholds; replicas under the minimum', () => {
  const apps = new Map([
    [appId(PRO, 'api'), { requests: 900, errors: 12, restarts: 0, replicas: 2 }],
    [appId(PRO, 'web'), { requests: 300, errors: 80, restarts: 6, replicas: 1 }],
    [appId(PRO, 'etl'), { requests: 0, errors: 0, restarts: 1, replicas: 0 }],
  ]);
  const s = assess(pro, snap(PRO, { apps }), th(), now);
  assert.equal(s.state, 'down');
  assert.deepEqual(kinds(s), ['alert:replicas:etl=0', 'alert:errors:web=80', 'alert:restarts:web=6', 'warn:replicas:web=1', 'warn:errors:api=12', 'warn:restarts:etl=1']);
  assert.equal(s.apps[0]!.level, 'alert');
  const web = s.apps.find((a) => a.short === 'web')!;
  assert.deepEqual([web.errors, web.restarts, web.replicas, web.minReplicas], [80, 6, 1, 2]);
  // Thresholds at 0 never colour.
  assert.equal(assess(pro, snap(PRO, { apps }), th({ errorsWarn: 0, errorsAlert: 0, restartsWarn: 0, restartsAlert: 0 }), now).findings.filter((f) => f.kind !== 'replicas').length, 0);
  // The same in preproduction: amber at most.
  const preApps = new Map([[appId(PRE, 'web'), { errors: 500 }]]);
  const running = inventory.filter((r) => r.subscription === PRE).map((r) => (r.type === TYPES.app ? { ...r, running: 'Running' } : r));
  const p = assess(pre, { ...snap(PRE, { apps: preApps }), resources: running, alerts: [] }, th(), now);
  assert.equal(p.state, 'warn');
  assert.ok(kinds(p).includes('warn:errors:web=500'));
});

test('a revision that isn’t healthy, an app that failed', () => {
  const revisions = new Map([[appId(PRO, 'api'), [{ name: 'api--2', active: true, health: 'Unhealthy', running: 'Running', replicas: 2 }, { name: 'api--1', active: false, health: 'Healthy' }]]]);
  const resources = inventory.filter((r) => r.subscription === PRO).map((r) => (r.name.endsWith('-engine') ? { ...r, running: 'Failed' } : r));
  const s = assess(pro, { ...snap(PRO, { revisions }), resources }, th(), now);
  assert.deepEqual(kinds(s), ['alert:app-state:engine', 'alert:revision:api']);
  assert.equal(s.apps.find((a) => a.short === 'api')!.revisionHealth, 'Unhealthy');
});

test('Redis: memory and load against redisWarn and redisAlert', () => {
  const s = assess(pro, snap(PRO, { redis: new Map([[redisId(PRO), { load: 81, memory: 96 }]]) }), th(), now);
  assert.deepEqual(kinds(s), ['alert:redis-memory:Redis=96', 'warn:redis-load:Redis=81']);
});

test('Resource Health: unavailable red, degraded amber, unknown nothing', () => {
  const kv = inventory.find((r) => r.subscription === PRO && r.type === 'microsoft.keyvault/vaults')!;
  const gw = inventory.find((r) => r.subscription === PRO && r.type === TYPES.gateway)!;
  const h = [
    { resource: kv.id.toLowerCase(), state: 'Unavailable' },
    { resource: gw.id.toLowerCase(), state: 'Degraded' },
    { resource: redisId(PRO), state: 'Unknown' },
  ];
  assert.deepEqual(kinds(assess(pro, snap(PRO, { health: h }), th(), now)), ['alert:health:Key Vault', 'warn:health:App Gateway']);
});

test('alerts: by severity, stateless ones only for a while, and the severity cap', () => {
  const base = { id: 'x', subscription: PRO, rule: 'r', since: now - 10 * 60_000, stateful: true };
  const a = [
    { ...base, id: '0', rule: 'sev0', severity: 0 },
    { ...base, id: '2', rule: 'sev2', severity: 2 },
    { ...base, id: '3', rule: 'sev3', severity: 3 },
    { ...base, id: 'old', rule: 'old-log', severity: 1, stateful: false, since: now - 2 * 3600_000 },
    { ...base, id: 'new', rule: 'new-log', severity: 1, stateful: false, since: now - 5 * 60_000 },
  ];
  const s = assess(pro, snap(PRO, { alerts: a }), th(), now);
  assert.deepEqual(kinds(s), ['alert:alert:sev0=0', 'alert:alert:new-log=1', 'warn:alert:sev2=2']);
  assert.deepEqual(s.alerts.map((x) => x.rule), ['sev0', 'new-log', 'sev2', 'sev3']);
  assert.equal(assess(pro, snap(PRO, { alerts: a }), th({ statelessMs: 0 }), now).alerts.length, 5);
  assert.equal(assess(pro, snap(PRO, { alerts: a }), th({ maxSeverity: 1 }), now).alerts.length, 2);
});

test('left out: by name, short name, type or rule', () => {
  const night = snap(PRE, { gateways: new Map([[gwId(PRE), { unhealthy: 1, healthy: 0 }]]) });
  const s = assess(pre, night, th({ ignore: ['contoso-bastion', '*gateway-backends', 'applicationgateways', 'web'] }), now);
  assert.ok(!s.findings.some((f) => f.kind === 'gateway' || f.kind === 'alert' || f.who === 'web' || f.who === 'contoso-bastion'));
  assert.equal(s.apps.length, 5);
  assert.equal(isIgnored(['a', 'b'], []), false);
  assert.equal(isIgnored(['a', 'b'], ['!a']), false);
  assert.equal(isIgnored(['microsoft.compute/virtualmachines'], ['virtualmachines']), true);
});

test('the user’s URLs: down, wrong status, slow', () => {
  const probes = [
    { label: 'web', status: 200, expect: 200, ms: 120, slowMs: 3000 },
    { label: 'api', status: 503, expect: 200, ms: 80, slowMs: 3000 },
    { label: 'docs', status: 200, expect: 200, ms: 4200, slowMs: 3000 },
    { label: 'admin', expect: 200, slowMs: 3000, error: 'timeout' },
  ];
  assert.deepEqual(kinds(assess(pro, snap(PRO, { probes }), th(), now)), ['alert:probe-down:admin', 'alert:probe-status:api=503', 'warn:probe-slow:docs=4200']);
});

test('a subscription not found is said; one never read yet is unknown', () => {
  const s = assess({ key: 'nope', name: 'Nope', label: 'X', important: true, stopped: 'warn' }, { resources: [], alerts: [], failure: { level: 'alert', kind: 'not-found', text: 'Nope' }, checkedAt: now }, th(), now);
  assert.equal(s.state, 'down');
  assert.equal(assess(pro, { resources: [], alerts: [] }, th(), now).state, 'unknown');
});
