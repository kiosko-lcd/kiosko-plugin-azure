/**
 * One read of Azure, as cheap as it can be:
 *
 * - every time (every 3 minutes by default): two Resource Graph queries for
 *   all the subscriptions at once, the inventory with each resource's state
 *   and the alerts that are firing;
 * - every 5 minutes: Resource Health, one list per resource group, and the
 *   metrics of the last 15 minutes: per running container app its revisions,
 *   its answers by status class and its restarts and replicas; per
 *   application gateway its backends; per Redis its load and memory;
 * - the user's URLs, if any, every time.
 *
 * Stopped apps are not asked for metrics. After a 429 (or a 503) nothing
 * is asked until the time Azure gave; when the network or the sign-in
 * fails, the last good picture is kept and the problem said on top of it.
 */
import { armToken, AzError, dropToken, type Runner } from './az.ts';
import { allPages, API, arm, ArmError, graph, restingUntil, type Arm } from './arm.ts';
import { assess, type AppMetrics, type GatewayMetrics, type ProbeResult, type RedisMetrics, type Snapshot, type Thresholds } from './assess.ts';
import { parseSubscriptions, resolveEnvs, type Env, type EnvOption, type Subscription } from './envs.ts';
import {
  ALERTS_QUERY,
  INVENTORY_QUERY,
  latestOf,
  parseAlerts,
  parseHealth,
  parseInventory,
  parseMetrics,
  parseRevisions,
  peakOf,
  requestsOf,
  restartsIn,
  sumOf,
  TYPES,
  watchesProvisioning,
  type HealthStatus,
  type Resource,
  type Revision,
} from './parse.ts';
import { probe, type ProbeOption } from './probes.ts';
import type { Finding, Problem, StatusData } from './types.ts';

/** The window the metrics look back over. */
export const WINDOW_MS = 15 * 60_000;
/** How often Resource Health and the metrics are read again (a little early, so a read every 5 minutes always gets them). */
export const SLOW_MS = 5 * 60_000;
const SLOW_SLACK_MS = 20_000;
/** The subscriptions the sign-in sees, read again after this long. */
const SUBS_MS = 60 * 60_000;
/** At most this many requests to Azure at once. */
const PARALLEL = 4;

export interface CollectOptions extends Thresholds {
  environments: EnvOption[];
  probes: ProbeOption[];
  azBin: string;
  azConfigDir: string;
}

export interface CollectDeps {
  now: number;
  signal?: AbortSignal;
  /** Separate state per source profile. */
  profile?: string;
  /** Tests: az's stand-in. */
  run?: Runner;
  /** Tests: the URLs' fetch. */
  fetch?: typeof fetch;
}

interface Slow<T> {
  at: number;
  value: T;
}

interface Memory {
  subs?: Slow<Subscription[]>;
  health: Map<string, Slow<HealthStatus[]>>;
  metrics: Map<string, Slow<EnvMetrics>>;
  last?: StatusData;
}

interface EnvMetrics {
  revisions: Map<string, Revision[]>;
  apps: Map<string, AppMetrics>;
  gateways: Map<string, GatewayMetrics>;
  redis: Map<string, RedisMetrics>;
}

const memories = new Map<string, Memory>();
const memoryOf = (profile = ''): Memory => {
  let m = memories.get(profile);
  if (!m) memories.set(profile, (m = { health: new Map(), metrics: new Map() }));
  return m;
};

/** Tests: start again from nothing. */
export function forgetCollected(): void {
  memories.clear();
}

/** The last picture, with a problem said on top. */
function withProblem(mem: Memory, problem: Problem, now: number, retryAt?: number): StatusData {
  const last = mem.last;
  const d: StatusData = { at: now, problem, envs: last?.envs ?? [], subscriptions: last?.subscriptions ?? [] };
  if (last?.okAt) d.okAt = last.okAt;
  if (retryAt) d.retryAt = retryAt;
  return d;
}

/** Runs `jobs` `PARALLEL` at a time; the first throttling stops the rest. */
async function pool(jobs: (() => Promise<void>)[], signal?: AbortSignal): Promise<void> {
  let i = 0;
  let stop: unknown;
  const worker = async () => {
    while (i < jobs.length && !stop && !signal?.aborted) {
      const job = jobs[i++]!;
      try {
        await job();
      } catch (err) {
        if (err instanceof ArmError && (err.failure === 'throttled' || err.failure === 'unauthorized' || err.failure === 'network')) stop = err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, worker));
  if (stop) throw stop;
}

const metricsPath = (id: string, names: string, aggregation: string, filter?: string) =>
  `${id}/providers/Microsoft.Insights/metrics?api-version=${API.metrics}&metricnames=${names}&timespan=PT${WINDOW_MS / 60_000}M&interval=PT5M&aggregation=${aggregation}${filter ? `&$filter=${encodeURIComponent(filter)}` : ''}`;

/** Revisions and metrics of an environment's running apps, gateways and caches. */
async function readMetrics(a: Arm, resources: Resource[], signal?: AbortSignal): Promise<EnvMetrics> {
  const out: EnvMetrics = { revisions: new Map(), apps: new Map(), gateways: new Map(), redis: new Map() };
  const jobs: (() => Promise<void>)[] = [];
  for (const r of resources) {
    const id = r.id.toLowerCase();
    if (r.type === TYPES.app && (r.running ?? '').toLowerCase() !== 'stopped') {
      jobs.push(async () => {
        const revs = parseRevisions(await allPages(a, `${r.id}/revisions?api-version=${API.revisions}`, signal, 3));
        out.revisions.set(id, revs);
      });
      jobs.push(async () => {
        const m = parseMetrics(await a.get(metricsPath(r.id, 'Requests', 'Total', "statusCodeCategory eq '*'"), signal));
        out.apps.set(id, { ...out.apps.get(id), ...requestsOf(m) });
      });
      jobs.push(async () => {
        const m = parseMetrics(await a.get(metricsPath(r.id, 'RestartCount,Replicas', 'Maximum'), signal));
        const restarts = restartsIn(m);
        const replicas = latestOf(m, 'Replicas');
        out.apps.set(id, { ...out.apps.get(id), ...(restarts !== undefined ? { restarts } : {}), ...(replicas !== undefined ? { replicas } : {}) });
      });
    } else if (r.type === TYPES.gateway) {
      jobs.push(async () => {
        const m = parseMetrics(await a.get(metricsPath(r.id, 'UnhealthyHostCount,HealthyHostCount,FailedRequests', 'Maximum,Total'), signal));
        const g: GatewayMetrics = {};
        const unhealthy = latestOf(m, 'UnhealthyHostCount');
        const healthy = latestOf(m, 'HealthyHostCount');
        const failed = sumOf(m, 'FailedRequests');
        if (unhealthy !== undefined) g.unhealthy = unhealthy;
        if (healthy !== undefined) g.healthy = healthy;
        if (failed !== undefined) g.failed = failed;
        out.gateways.set(id, g);
      });
    } else if (r.type === TYPES.redis) {
      jobs.push(async () => {
        const m = parseMetrics(await a.get(metricsPath(r.id, 'serverLoad,usedmemorypercentage', 'Maximum'), signal));
        const c: RedisMetrics = {};
        const load = peakOf(m, 'serverLoad');
        const memory = peakOf(m, 'usedmemorypercentage');
        if (load !== undefined) c.load = load;
        if (memory !== undefined) c.memory = memory;
        out.redis.set(id, c);
      });
    }
  }
  await pool(jobs, signal);
  return out;
}

/** Resource Health of the resource groups that hold something it watches. */
async function readHealth(a: Arm, resources: Resource[], signal?: AbortSignal): Promise<HealthStatus[]> {
  const groups = new Set<string>();
  for (const r of resources) {
    // Container apps aren't covered by Resource Health; links, records and rules say nothing.
    if (r.type === TYPES.app || !watchesProvisioning(r.type) || !r.group) continue;
    groups.add(`/subscriptions/${r.subscription}/resourceGroups/${r.group}`);
  }
  const out: HealthStatus[] = [];
  const jobs = [...groups].map((g) => async () => {
    out.push(...parseHealth(await allPages(a, `${g}/providers/Microsoft.ResourceHealth/availabilityStatuses?api-version=${API.health}`, signal, 5)));
  });
  await pool(jobs, signal);
  return out;
}

/** One read: Azure's state now, assessed per environment. */
export async function collect(o: CollectOptions, deps: CollectDeps): Promise<StatusData> {
  const { now, signal } = deps;
  const mem = memoryOf(deps.profile);
  const resting = restingUntil();
  if (resting && resting > now) return withProblem(mem, 'throttled', now, resting);

  const tokenOpts = { bin: o.azBin, ...(o.azConfigDir.trim() ? { configDir: o.azConfigDir.trim() } : {}), now, ...(signal ? { signal } : {}), ...(deps.run ? { run: deps.run } : {}) };
  let retried = false;
  const a = arm(() => armToken(tokenOpts));

  /** A read with the token renewed once if Azure refuses it. */
  async function withAuth<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (err) {
      if (err instanceof ArmError && err.failure === 'unauthorized' && !retried) {
        retried = true;
        dropToken(o.azBin, o.azConfigDir.trim() || undefined);
        return f();
      }
      throw err;
    }
  }

  try {
    // The subscriptions the sign-in sees, once an hour.
    if (!mem.subs || now - mem.subs.at > SUBS_MS) {
      const list = parseSubscriptions(await withAuth(() => allPages(a, `/subscriptions?api-version=${API.subscriptions}`, signal, 5)));
      mem.subs = { at: now, value: list };
    }
    const subs = mem.subs.value;
    const envs = resolveEnvs(o.environments, subs);
    const ids = envs.flatMap((e) => (e.id ? [e.id] : []));

    const [inventory, alerts] = await withAuth(() => Promise.all([graph<unknown>(a, ids, INVENTORY_QUERY, signal).then(parseInventory), graph<unknown>(a, ids, ALERTS_QUERY, signal).then(parseAlerts)]));

    // The slow reads of the environments that are due, together.
    const slow: (() => Promise<void>)[] = [];
    for (const env of envs) {
      if (!env.id) continue;
      const mine = inventory.filter((r) => r.subscription === env.id);
      const h = mem.health.get(env.id);
      if (!h || now - h.at >= SLOW_MS - SLOW_SLACK_MS) {
        slow.push(async () => {
          mem.health.set(env.id!, { at: now, value: await readHealth(a, mine, signal) });
        });
      }
      const m = mem.metrics.get(env.id);
      if (!m || now - m.at >= SLOW_MS - SLOW_SLACK_MS) {
        slow.push(async () => {
          mem.metrics.set(env.id!, { at: now, value: await readMetrics(a, mine, signal) });
        });
      }
    }
    // Each slow read runs its own pool; one that is throttled throws, the others keep what they had.
    const slowResults = await Promise.allSettled(slow.map((f) => f()));
    const throttled = slowResults.find((r) => r.status === 'rejected' && r.reason instanceof ArmError && r.reason.failure === 'throttled');

    const probes: ProbeResult[] = o.probes.length ? await Promise.all(o.probes.filter((p) => p.url.trim()).map((p) => probe(p, { ...(signal ? { signal } : {}), ...(deps.fetch ? { fetch: deps.fetch } : {}) }))) : [];

    const statuses = envs.map((env) => assess(env, snapshotOf(env, inventory, alerts, mem, probes, envs, now), o, now));
    const data: StatusData = { at: now, okAt: now, envs: statuses, subscriptions: subs.map((s) => ({ id: s.id, name: s.name, enabled: s.enabled })) };
    if (throttled?.status === 'rejected') {
      data.problem = 'throttled';
      const at = (throttled.reason as ArmError).retryAt;
      if (at) data.retryAt = at;
    }
    mem.last = data;
    return data;
  } catch (err) {
    if (signal?.aborted) throw err;
    if (err instanceof AzError) return withProblem(mem, err.code, now);
    if (err instanceof ArmError) {
      if (err.failure === 'throttled') return withProblem(mem, 'throttled', now, err.retryAt);
      if (err.failure === 'unauthorized') return withProblem(mem, 'signed-out', now);
      if (err.failure === 'forbidden') return withProblem(mem, 'forbidden', now);
      if (err.failure === 'network') return withProblem(mem, 'network', now);
      return withProblem(mem, 'error', now);
    }
    throw err;
  }
}

/** What is known of one environment now. */
function snapshotOf(env: Env, inventory: Resource[], alerts: ReturnType<typeof parseAlerts>, mem: Memory, probes: ProbeResult[], envs: Env[], now: number): Snapshot {
  if (!env.id) return { resources: [], alerts: [], failure: { level: 'alert', kind: 'not-found', text: env.name } satisfies Finding, checkedAt: now };
  const resources = inventory.filter((r) => r.subscription === env.id);
  const snap: Snapshot = { resources, alerts: alerts.filter((x) => x.subscription === env.id), checkedAt: now };
  const h = mem.health.get(env.id);
  if (h) {
    snap.health = h.value;
    snap.healthAt = h.at;
  }
  const m = mem.metrics.get(env.id);
  if (m) {
    snap.revisions = m.value.revisions;
    snap.apps = m.value.apps;
    snap.gateways = m.value.gateways;
    snap.redis = m.value.redis;
    snap.metricsAt = m.at;
  }
  // A URL goes with the environment its label names; without one, with the first.
  const mine = probes.filter((p) => (p.env ? p.env.toLowerCase() === env.label.toLowerCase() : env === envs[0]));
  if (mine.length) snap.probes = mine;
  // Nothing in it (or nothing the sign-in may read): said, quietly.
  if (!resources.length && !snap.alerts.length && !h?.value.length) snap.failure = { level: 'info', kind: 'empty', text: env.name };
  return snap;
}
