/**
 * From what was read to the traffic light: each environment's findings,
 * most serious first, and its state. Pure: the same reads and options give
 * the same light.
 *
 * - Red (`down`) is for what stops the service: an app or a revision that
 *   failed, no replicas, every backend of a gateway unhealthy, a resource
 *   Resource Health says is unavailable, a Sev0–Sev1 alert, errors or
 *   restarts past their red threshold, a URL that doesn't answer.
 * - Amber (`warn`) for the rest that is wrong: fewer replicas than the
 *   minimum, some backends unhealthy, a Sev2 alert, Redis busy or full,
 *   errors or restarts past their amber threshold, a slow URL…
 * - An environment that isn't important never goes red: amber at most.
 * - One whose stopped things are normal (`stopped: 'ok'`) and whose apps are
 *   all stopped is `stopped`: asleep on purpose, and what follows from it
 *   (its gateway's backends, its alerts) is said but doesn't colour it.
 */
import { filterPatterns, matchFilter } from '@kiosko/sdk';
import type { Env } from './envs.ts';
import { REVISION_BAD, shortNames, TYPES, typeName, watchesProvisioning, type AlertRow, type HealthStatus, type Resource, type Revision } from './parse.ts';
import type { AppStatus, EnvState, EnvStatus, FiredAlert, Finding, FindingKind, Level } from './types.ts';

export interface Thresholds {
  errorsWarn: number;
  errorsAlert: number;
  restartsWarn: number;
  restartsAlert: number;
  redisWarn: number;
  redisAlert: number;
  /** Alerts of this severity or more serious count (0–4). */
  maxSeverity: number;
  /** How long a stateless alert counts after it fires. */
  statelessMs: number;
  /** Names, types or rules to leave out. */
  ignore: string[];
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  errorsWarn: 5,
  errorsAlert: 50,
  restartsWarn: 1,
  restartsAlert: 5,
  redisWarn: 80,
  redisAlert: 95,
  maxSeverity: 3,
  statelessMs: 60 * 60_000,
  ignore: [],
};

export interface AppMetrics {
  requests?: number;
  errors?: number;
  restarts?: number;
  replicas?: number;
}

export interface GatewayMetrics {
  unhealthy?: number;
  healthy?: number;
  failed?: number;
}

export interface RedisMetrics {
  load?: number;
  memory?: number;
}

export interface ProbeResult {
  label: string;
  /** Which environment's (its label), if the user said. */
  env?: string;
  status?: number;
  expect: number;
  ms?: number;
  slowMs: number;
  /** Why it didn't answer: timeout, refused, dns, tls… */
  error?: string;
}

/** What is known of an environment, from the reads of this time and the last ones. */
export interface Snapshot {
  resources: Resource[];
  alerts: AlertRow[];
  health?: HealthStatus[];
  /** By the app's id, lower case. */
  revisions?: Map<string, Revision[]>;
  apps?: Map<string, AppMetrics>;
  gateways?: Map<string, GatewayMetrics>;
  redis?: Map<string, RedisMetrics>;
  probes?: ProbeResult[];
  /** The subscription can't be read at all (not found, no access). */
  failure?: Finding;
  checkedAt?: number;
  metricsAt?: number;
  healthAt?: number;
}

const RANK: Record<Level, number> = { alert: 0, warn: 1, info: 2 };
/** Among findings of the same level, what to say first. */
const ORDER: FindingKind[] = [
  'not-found',
  'empty',
  'probe-down',
  'probe-status',
  'app-state',
  'revision',
  'replicas',
  'health',
  'gateway',
  'errors',
  'alert',
  'restarts',
  'redis-memory',
  'redis-load',
  'gateway-failed',
  'probe-slow',
  'provisioning',
  'stopped',
];

export const sortFindings = (f: Finding[]): Finding[] =>
  f.sort(
    (a, b) =>
      RANK[a.level] - RANK[b.level] ||
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      // Alerts by severity (0 first), the rest by their number (most first).
      (a.kind === 'alert' ? (a.n ?? 9) - (b.n ?? 9) : (b.n ?? 0) - (a.n ?? 0)) ||
      (a.who ?? '').localeCompare(b.who ?? ''),
  );

/** Whether any of these names (a resource's name, short name, type, an alert's rule) is one the user left out. */
export function isIgnored(names: (string | undefined)[], ignore: string[]): boolean {
  const include = filterPatterns(ignore).filter((p) => !p.startsWith('!'));
  if (!include.length) return false;
  return matchFilter(names.filter((n): n is string => !!n), include);
}

const byLevel = (count: number, warn: number, alert: number): Level | undefined => (alert > 0 && count >= alert ? 'alert' : warn > 0 && count >= warn ? 'warn' : undefined);

export const severityLevel = (sev: number): Level => (sev <= 1 ? 'alert' : sev === 2 ? 'warn' : 'info');

const worst = (levels: Level[]): Level | undefined => levels.sort((a, b) => RANK[a] - RANK[b])[0];

/** An environment's status from what is known of it. */
export function assess(env: Env, snap: Snapshot, th: Thresholds, now: number): EnvStatus {
  const findings: Finding[] = [];
  const add = (f: Finding) => findings.push(f);
  const stoppedLevel: Level | undefined = env.stopped === 'alert' ? 'alert' : env.stopped === 'warn' ? 'warn' : undefined;
  // Short names among all of them, so leaving one out doesn't rename the others.
  const appShort = shortNames(snap.resources.filter((r) => r.type === TYPES.app).map((a) => a.name));
  const allShort = shortNames(snap.resources.map((r) => r.name));
  const resources = snap.resources.filter((r) => !isIgnored([r.name, appShort.get(r.name) ?? allShort.get(r.name), r.type], th.ignore));
  const apps = resources.filter((r) => r.type === TYPES.app);
  const countOf = new Map<string, number>();
  for (const r of resources) countOf.set(r.type, (countOf.get(r.type) ?? 0) + 1);
  /** How to call a resource: an app by its short name, the one gateway or Redis of the environment by its kind, others by their short name. */
  const whoOf = (r: Resource) => (r.type === TYPES.app ? appShort.get(r.name)! : countOf.get(r.type) === 1 && typeName(r.type) ? typeName(r.type)! : allShort.get(r.name) ?? r.name);
  const byId = new Map(resources.map((r) => [r.id.toLowerCase(), r]));
  /** Resources stopped on purpose (an app or a VM): what Resource Health or a gateway says of them follows from it. */
  const stoppedIds = new Set<string>();

  // Container apps.
  const appStatus: AppStatus[] = [];
  for (const a of apps) {
    const who = whoOf(a);
    const id = a.id.toLowerCase();
    const st: AppStatus = { name: a.name, short: who, level: 'ok' };
    if (a.running) st.running = a.running;
    if (a.minReplicas !== undefined) st.minReplicas = a.minReplicas;
    if (a.maxReplicas !== undefined) st.maxReplicas = a.maxReplicas;
    const mine: Finding[] = [];
    const running = (a.running ?? '').toLowerCase();
    if (running === 'stopped') {
      stoppedIds.add(id);
      st.level = 'stopped';
      if (stoppedLevel) mine.push({ level: stoppedLevel, kind: 'stopped', who });
    } else {
      if (/^fail/i.test(a.state ?? '')) mine.push({ level: 'alert', kind: 'app-state', who, text: a.state! });
      else if (/^(failed|degraded)$/.test(running)) mine.push({ level: running === 'failed' ? 'alert' : 'warn', kind: 'app-state', who, text: a.running! });
      const revs = snap.revisions?.get(id);
      const active = revs?.filter((r) => r.active) ?? [];
      const bad = active.find((r) => REVISION_BAD.test(r.health ?? '') || REVISION_BAD.test(r.running ?? ''));
      if (active.length) {
        const main = active.find((r) => r.name === a.latestRevision) ?? active[0]!;
        if (main.health) st.revisionHealth = main.health;
      }
      if (bad) mine.push({ level: 'alert', kind: 'revision', who, text: REVISION_BAD.test(bad.health ?? '') ? bad.health! : bad.running! });
      const m = snap.apps?.get(id);
      const replicas = m?.replicas ?? (revs ? active.reduce((s, r) => s + (r.replicas ?? 0), 0) : undefined);
      if (replicas !== undefined) st.replicas = replicas;
      const min = a.minReplicas ?? 0;
      if (replicas !== undefined && min > 0 && replicas < min) mine.push({ level: replicas === 0 ? 'alert' : 'warn', kind: 'replicas', who, n: replicas, m: min });
      if (m?.requests !== undefined) st.requests = m.requests;
      if (m?.errors !== undefined) {
        st.errors = m.errors;
        const l = byLevel(m.errors, th.errorsWarn, th.errorsAlert);
        if (l) mine.push({ level: l, kind: 'errors', who, n: m.errors });
      }
      if (m?.restarts !== undefined) {
        st.restarts = m.restarts;
        const l = byLevel(m.restarts, th.restartsWarn, th.restartsAlert);
        if (l) mine.push({ level: l, kind: 'restarts', who, n: m.restarts });
      }
    }
    const lv = worst(mine.map((f) => f.level));
    if (lv) st.level = lv;
    findings.push(...mine);
    appStatus.push(st);
  }

  // VMs: their power.
  for (const vm of resources.filter((r) => r.type === TYPES.vm)) {
    if (vm.power && vm.power !== 'running' && vm.power !== 'starting') {
      stoppedIds.add(vm.id.toLowerCase());
      if (stoppedLevel) add({ level: stoppedLevel, kind: 'stopped', who: whoOf(vm) });
    }
  }

  // Application gateways: their backends and failed requests.
  for (const gw of resources.filter((r) => r.type === TYPES.gateway)) {
    const m = snap.gateways?.get(gw.id.toLowerCase());
    if (!m) continue;
    if ((m.unhealthy ?? 0) > 0) add({ level: (m.healthy ?? 0) === 0 ? 'alert' : 'warn', kind: 'gateway', who: whoOf(gw), n: m.unhealthy!, m: m.healthy ?? 0 });
    if (m.failed !== undefined && th.errorsWarn > 0 && m.failed >= th.errorsWarn) add({ level: 'warn', kind: 'gateway-failed', who: whoOf(gw), n: m.failed });
  }

  // Redis: its load and memory.
  for (const rc of resources.filter((r) => r.type === TYPES.redis)) {
    const m = snap.redis?.get(rc.id.toLowerCase());
    const mem = m?.memory !== undefined ? byLevel(Math.round(m.memory), th.redisWarn, th.redisAlert) : undefined;
    const load = m?.load !== undefined ? byLevel(Math.round(m.load), th.redisWarn, th.redisAlert) : undefined;
    // Full or saturated is a warning first: Redis keeps answering, slower or evicting keys.
    if (mem) add({ level: mem === 'alert' ? 'alert' : 'warn', kind: 'redis-memory', who: whoOf(rc), n: Math.round(m!.memory!) });
    if (load) add({ level: load === 'alert' ? 'alert' : 'warn', kind: 'redis-load', who: whoOf(rc), n: Math.round(m!.load!) });
  }

  // Provisioning that failed, on anything else.
  for (const r of resources) {
    if (r.type === TYPES.app || !watchesProvisioning(r.type)) continue;
    if (/^fail/i.test(r.state ?? '')) add({ level: 'warn', kind: 'provisioning', who: whoOf(r), text: r.state! });
  }

  // Resource Health: what Azure itself sees.
  for (const h of snap.health ?? []) {
    const r = byId.get(h.resource);
    if (!r || stoppedIds.has(h.resource) || !watchesProvisioning(r.type)) continue;
    const s = h.state.toLowerCase();
    if (s === 'unavailable') add({ level: 'alert', kind: 'health', who: whoOf(r), text: h.state });
    else if (s === 'degraded') add({ level: 'warn', kind: 'health', who: whoOf(r), text: h.state });
  }

  // Azure Monitor alerts that are firing.
  const fired: FiredAlert[] = [];
  for (const a of snap.alerts) {
    if (a.severity > th.maxSeverity) continue;
    if (!a.stateful && th.statelessMs > 0 && now - a.since > th.statelessMs) continue;
    const target = a.target ? byId.get(a.target.toLowerCase()) : undefined;
    const targetName = a.target ? a.target.split('/').filter(Boolean).pop() : undefined;
    if (isIgnored([a.rule, target?.name, targetName, target?.type], th.ignore)) continue;
    const level = severityLevel(a.severity);
    const f: FiredAlert = { id: a.id, rule: a.rule, severity: a.severity, since: a.since, stateful: a.stateful, level };
    const who = target ? whoOf(target) : targetName;
    if (who) f.target = who;
    if (a.service) f.service = a.service;
    fired.push(f);
    if (level !== 'info') add({ level, kind: 'alert', text: a.rule, n: a.severity, ...(who ? { who } : {}) });
  }
  fired.sort((a, b) => a.severity - b.severity || b.since - a.since);

  // The user's URLs.
  for (const p of snap.probes ?? []) {
    if (p.error) add({ level: 'alert', kind: 'probe-down', who: p.label, text: p.error });
    else if (p.status !== undefined && p.status !== p.expect) add({ level: 'alert', kind: 'probe-status', who: p.label, n: p.status, m: p.expect });
    else if (p.ms !== undefined && p.slowMs > 0 && p.ms > p.slowMs) add({ level: 'warn', kind: 'probe-slow', who: p.label, n: p.ms });
  }

  if (snap.failure) add(snap.failure);

  // Asleep on purpose: every app stopped, and stopped is normal here.
  const asleep = env.stopped === 'ok' && apps.length > 0 && apps.every((a) => stoppedIds.has(a.id.toLowerCase()));
  for (const f of findings) {
    if (asleep && f.kind !== 'provisioning' && f.kind !== 'not-found' && f.kind !== 'empty') f.level = 'info';
    else if (!env.important && f.level === 'alert') f.level = 'warn';
  }
  if (asleep || !env.important) for (const a of fired) if (a.level === 'alert') a.level = asleep ? 'info' : 'warn';

  sortFindings(findings);
  const top = findings[0]?.level;
  let state: EnvState = top === 'alert' ? 'down' : top === 'warn' ? 'warn' : 'ok';
  if (asleep && state === 'ok') state = 'stopped';
  if (!snap.checkedAt && !snap.failure) state = 'unknown';

  const status: EnvStatus = {
    key: env.key,
    label: env.label,
    name: env.name,
    important: env.important,
    state,
    findings,
    apps: appStatus.sort((a, b) => levelRank(a.level) - levelRank(b.level) || a.short.localeCompare(b.short)),
    alerts: fired,
    resources: resources.length,
    running: apps.filter((a) => !stoppedIds.has(a.id.toLowerCase())).length,
  };
  if (snap.checkedAt) status.checkedAt = snap.checkedAt;
  if (snap.metricsAt) status.metricsAt = snap.metricsAt;
  if (snap.healthAt) status.healthAt = snap.healthAt;
  return status;
}

const levelRank = (l: AppStatus['level']) => (l === 'alert' ? 0 : l === 'warn' ? 1 : l === 'info' ? 2 : l === 'stopped' ? 4 : 3);
