/**
 * Sample data for the gallery, the editor and docs/: two made-up
 * environments, assessed by the same code as the real ones. Production is
 * well; pre-production has a web app that restarted and a Redis cache
 * nearly full.
 */
import { assess, DEFAULT_THRESHOLDS, type AppMetrics, type Snapshot } from './assess.ts';
import type { Env } from './envs.ts';
import { TYPES, type AlertRow, type Resource } from './parse.ts';
import type { StatusData } from './types.ts';

const PRO = '00000000-0000-4000-8000-0000000000a1';
const PRE = '00000000-0000-4000-8000-0000000000b2';
const APPS = ['api', 'web', 'worker', 'auth', 'jobs', 'admin'];

function resources(sub: string, env: string, opts: { stopped?: boolean } = {}): Resource[] {
  const rg = `demo-${env}-rg`;
  const id = (type: string, name: string) => `/subscriptions/${sub}/resourceGroups/${rg}/providers/${type}/${name}`;
  const out: Resource[] = APPS.map((a) => ({
    id: id('Microsoft.App/containerApps', `demo-${env}-${a}`),
    name: `demo-${env}-${a}`,
    type: TYPES.app,
    group: rg,
    subscription: sub,
    state: 'Succeeded',
    running: opts.stopped ? 'Stopped' : 'Running',
    minReplicas: a === 'jobs' || a === 'admin' ? 1 : 2,
    maxReplicas: a === 'api' ? 6 : 2,
  }));
  out.push(
    { id: id('Microsoft.App/managedEnvironments', `demo-${env}-cae`), name: `demo-${env}-cae`, type: TYPES.appEnv, group: rg, subscription: sub, state: 'Succeeded' },
    { id: id('Microsoft.Network/applicationGateways', `demo-${env}-agw`), name: `demo-${env}-agw`, type: TYPES.gateway, group: rg, subscription: sub, state: 'Succeeded', operational: 'Running' },
    { id: id('Microsoft.Cache/Redis', `demo-${env}-redis`), name: `demo-${env}-redis`, type: TYPES.redis, group: rg, subscription: sub, state: 'Succeeded' },
    { id: id('Microsoft.KeyVault/vaults', `demo-${env}-kv`), name: `demo-${env}-kv`, type: 'microsoft.keyvault/vaults', group: rg, subscription: sub, state: 'Succeeded' },
    { id: id('Microsoft.Storage/storageAccounts', `demo${env}st`), name: `demo${env}st`, type: 'microsoft.storage/storageaccounts', group: rg, subscription: sub, state: 'Succeeded' },
  );
  return out;
}

function metrics(rs: Resource[], f: (app: string) => AppMetrics): Map<string, AppMetrics> {
  return new Map(rs.filter((r) => r.type === TYPES.app).map((r) => [r.id.toLowerCase(), f(r.name.split('-').pop()!)]));
}

export type DemoCase = 'mixed' | 'down' | 'asleep' | 'signed-out';

/** The sample: `mixed` (the default) is the one shown first. */
export function demoStatus(now: number, which: DemoCase = 'mixed'): StatusData {
  const pro: Env = { key: PRO, id: PRO, name: 'Demo Production', label: 'PRO', important: true, stopped: 'warn' };
  const pre: Env = { key: PRE, id: PRE, name: 'Demo Pre-production', label: 'PRE', important: false, stopped: 'ok' };
  const proRes = resources(PRO, 'pro');
  const preRes = resources(PRE, 'pre', { stopped: which === 'asleep' });
  const replicasOf = (r: Resource) => r.minReplicas ?? 1;
  const proSnap: Snapshot = {
    resources: proRes,
    alerts: [],
    apps: metrics(proRes, (a) => ({ requests: a === 'api' ? 1840 : 320, errors: which === 'down' && a === 'api' ? 212 : 0, restarts: 0, replicas: replicasOf(proRes.find((r) => r.name.endsWith(`-${a}`))!) })),
    gateways: new Map([[proRes.find((r) => r.type === TYPES.gateway)!.id.toLowerCase(), { unhealthy: which === 'down' ? 1 : 0, healthy: which === 'down' ? 5 : 6, failed: which === 'down' ? 64 : 0 }]]),
    redis: new Map([[proRes.find((r) => r.type === TYPES.redis)!.id.toLowerCase(), { load: 12, memory: 41 }]]),
    health: [],
    checkedAt: now - 40_000,
    metricsAt: now - 40_000,
    healthAt: now - 40_000,
  };
  const preAlerts: AlertRow[] =
    which === 'mixed'
      ? [{ id: `/subscriptions/${PRE}/providers/Microsoft.AlertsManagement/alerts/1`, subscription: PRE, rule: 'pre-web-cpu-high', severity: 2, since: now - 22 * 60_000, stateful: true, service: 'Platform', target: preRes[1]!.id }]
      : which === 'asleep'
        ? [{ id: `/subscriptions/${PRE}/providers/Microsoft.AlertsManagement/alerts/2`, subscription: PRE, rule: 'pre-agw-backend-unhealthy', severity: 1, since: now - 3 * 3600_000, stateful: true, service: 'Platform', target: preRes.find((r) => r.type === TYPES.gateway)!.id }]
        : [];
  if (which === 'down') proSnap.alerts = [{ id: `/subscriptions/${PRO}/providers/Microsoft.AlertsManagement/alerts/3`, subscription: PRO, rule: 'pro-api-5xx', severity: 1, since: now - 6 * 60_000, stateful: true, service: 'Platform', target: proRes[0]!.id }];
  const preSnap: Snapshot = {
    resources: preRes,
    alerts: preAlerts,
    apps: which === 'asleep' ? new Map() : metrics(preRes, (a) => ({ requests: 40, errors: 0, restarts: which === 'mixed' && a === 'web' ? 3 : 0, replicas: replicasOf(preRes.find((r) => r.name.endsWith(`-${a}`))!) })),
    gateways: new Map([[preRes.find((r) => r.type === TYPES.gateway)!.id.toLowerCase(), which === 'asleep' ? { unhealthy: 1, healthy: 0 } : { unhealthy: 0, healthy: 6 }]]),
    redis: new Map([[preRes.find((r) => r.type === TYPES.redis)!.id.toLowerCase(), { load: 8, memory: which === 'mixed' ? 92 : 30 }]]),
    health: [],
    checkedAt: now - 40_000,
    metricsAt: now - 40_000,
    healthAt: now - 40_000,
  };
  const envs = [assess(pro, proSnap, DEFAULT_THRESHOLDS, now), assess(pre, preSnap, DEFAULT_THRESHOLDS, now)];
  const data: StatusData = {
    at: now - 40_000,
    okAt: now - 40_000,
    envs,
    subscriptions: [pro, pre].map((e) => ({ id: e.id!, name: e.name, enabled: true })),
    demo: true,
  };
  if (which === 'signed-out') data.problem = 'signed-out';
  return data;
}
