import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestOf, parseAlerts, parseHealth, parseInventory, parseMetrics, parseRevisions, peakOf, requestsOf, restartsIn, shortNames, sumOf, TYPES, typeName } from './parse.ts';
import { fixture, PRE, PRO } from './test-helpers.ts';

test('the inventory: each resource with its states, from Resource Graph’s real answer', () => {
  const rs = parseInventory(fixture('graph-inventory').data);
  assert.equal(rs.length, 27);
  const apps = rs.filter((r) => r.type === TYPES.app);
  assert.equal(apps.length, 12);
  assert.ok(apps.filter((a) => a.subscription === PRO).every((a) => a.running === 'Running' && a.state === 'Succeeded'));
  assert.ok(apps.filter((a) => a.subscription === PRE).every((a) => a.running === 'Stopped'));
  const web = apps.find((a) => a.name === 'contoso-pro-app-web')!;
  assert.equal(web.minReplicas, 2);
  assert.equal(web.maxReplicas, 2);
  assert.match(web.latestRevision!, /--\d+$/);
  // The VM's power without its "PowerState/" prefix; empty strings are left out.
  const vm = rs.find((r) => r.type === TYPES.vm)!;
  assert.equal(vm.power, 'deallocated');
  assert.equal(vm.running, undefined);
  assert.equal(rs.find((r) => r.type === TYPES.gateway && r.subscription === PRO)!.operational, 'Running');
  // Rows without an id or a type are skipped, not thrown on.
  assert.equal(parseInventory([{ name: 'x' }, null, 3]).length, 0);
});

test('the firing alerts: severity, since when, stateful or not, the rule by its name', () => {
  const a = parseAlerts(fixture('graph-alerts').data);
  assert.equal(a.length, 9);
  const [gw] = a;
  assert.equal(gw!.rule, 'contoso-pre-alert-gateway-backends');
  assert.equal(gw!.severity, 1);
  assert.equal(gw!.stateful, true);
  assert.equal(gw!.subscription, PRE);
  assert.equal(gw!.since, Date.parse('2026-12-09T18:17:14.1635959Z'));
  assert.match(gw!.target!, /applicationgateways\/contoso-pre-gateway$/);
  const rh = a.filter((x) => x.service === 'Resource Health');
  assert.equal(rh.length, 8);
  assert.ok(rh.every((x) => x.severity === 4 && !x.stateful && x.rule === 'alert-resource-health-global'));
  // Without isStatefulAlert: a metric alert is stateful, a log one isn't.
  const [m, l] = parseAlerts([{ id: 'a', subscriptionId: PRO, severity: 'Sev2', signal: 'Metric' }, { id: 'b', subscriptionId: PRO, severity: 'Sev0', signal: 'Log' }]);
  assert.equal(m!.stateful, true);
  assert.equal(l!.stateful, false);
  assert.equal(l!.severity, 0);
});

test('Resource Health: the resource each status is about, lower case, and its state', () => {
  const h = [...parseHealth(fixture('health-b-1').value), ...parseHealth(fixture('health-b-2').value)];
  const vm = h.find((x) => x.resource.endsWith('/virtualmachines/contoso-bastion'))!;
  assert.equal(vm.state, 'Unavailable');
  assert.equal(vm.reason, 'Customer Initiated');
  assert.ok(vm.since! > 0);
  assert.ok(h.every((x) => x.resource === x.resource.toLowerCase() && !x.resource.includes('resourcehealth')));
  assert.ok(h.some((x) => x.state === 'Available' && x.resource.includes('/redis/')));
  // The first page says there is a second.
  assert.match(fixture('health-a-1').nextLink, /skiptoken/);
});

test('revisions: active, replicas, health and running state', () => {
  const [r] = parseRevisions(fixture('revisions').value);
  assert.equal(r!.active, true);
  assert.equal(r!.replicas, 1);
  assert.equal(r!.health, 'Healthy');
  assert.equal(r!.running, 'RunningAtMaxScale');
  assert.equal(r!.traffic, 100);
});

test('metrics: answers by status class, the 5xx among them, replicas, restarts in the window', () => {
  const req = parseMetrics(fixture('metrics-requests'));
  assert.deepEqual(requestsOf(req), { requests: 45, errors: 0 });
  // A day with 3xx and 4xx (recorded) plus a made-up 5xx series: only 5xx are errors.
  const day = fixture('metrics-requests-day');
  day.value[0].timeseries.push({ metadatavalues: [{ name: { value: 'statuscodecategory' }, value: '5xx' }], data: [{ timeStamp: '2026-12-10T03:00:00Z', total: 7 }, { timeStamp: '2026-12-10T04:00:00Z', total: 5 }] });
  const r = requestsOf(parseMetrics(day));
  assert.equal(r.errors, 12);
  assert.ok(r.requests! > 4000);
  assert.equal(sumOf(parseMetrics(day), 'Requests', (d) => d === '2xx'), r.requests! - 12);
  const rst = parseMetrics(fixture('metrics-restarts'));
  assert.equal(restartsIn(rst), 0);
  assert.equal(latestOf(rst, 'Replicas'), 1);
  // The day with a restart: the count went from 0 to 1.
  assert.equal(restartsIn(parseMetrics(fixture('metrics-restarts-day'))), 1);
  // A replica that restarted before the window keeps saying 1: no restart in it.
  assert.equal(restartsIn(parseMetrics({ value: [{ name: { value: 'RestartCount' }, timeseries: [{ metadatavalues: [], data: [{ timeStamp: '2026-12-10T04:00:00Z', maximum: 1 }, { timeStamp: '2026-12-10T04:05:00Z', maximum: 1 }] }] }] })), 0);
  // No data at all: unknown, not zero.
  assert.equal(restartsIn(parseMetrics({ value: [] })), undefined);
  assert.deepEqual(requestsOf(parseMetrics({ value: [{ name: { value: 'Requests' }, timeseries: [] }] })), {});
});

test('a gateway’s backends and a Redis cache’s load and memory', () => {
  const b = parseMetrics(fixture('metrics-gateway-b'));
  assert.equal(latestOf(b, 'UnhealthyHostCount'), 1);
  assert.equal(latestOf(b, 'HealthyHostCount'), 0);
  assert.equal(sumOf(b, 'FailedRequests'), 0);
  const a = parseMetrics(fixture('metrics-gateway-a'));
  assert.equal(latestOf(a, 'UnhealthyHostCount'), 0);
  assert.equal(latestOf(a, 'HealthyHostCount'), 1);
  const r = parseMetrics(fixture('metrics-redis'));
  assert.equal(peakOf(r, 'usedmemorypercentage'), 40);
  assert.equal(peakOf(r, 'serverLoad'), 1);
  // A metric Azure couldn't give, or an answer that isn't one.
  assert.equal(parseMetrics(null).size, 0);
  assert.equal(peakOf(r, 'nothing'), undefined);
});

test('short names: what siblings share, cut at a separator', () => {
  const s = shortNames(['contoso-pro-app-api', 'contoso-pro-app-web', 'contoso-pro-app-apps']);
  assert.equal(s.get('contoso-pro-app-api'), 'api');
  assert.equal(s.get('contoso-pro-app-apps'), 'apps');
  assert.equal(shortNames(['alone']).get('alone'), 'alone');
  assert.equal(shortNames(['a-x', 'a-x']).get('a-x'), 'a-x');
  assert.equal(shortNames(['web', 'web-2']).get('web'), 'web');
  assert.equal(typeName('Microsoft.Cache/Redis'), 'Redis');
});
