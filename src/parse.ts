/**
 * Azure's answers, read into plain data: the Resource Graph rows of the
 * inventory and of the firing alerts, Resource Health's statuses, a
 * container app's revisions and Azure Monitor's metrics. Pure functions:
 * the tests feed them answers recorded from Azure (src/fixtures, with the
 * names made up).
 */

/* ---------- the inventory (Resource Graph) ---------- */

/** One query for every subscription: what each resource is and the states that matter. */
export const INVENTORY_QUERY = `resources
| project id, name, type = tolower(type), resourceGroup, subscriptionId,
  state = tostring(properties.provisioningState),
  running = tostring(properties.runningStatus),
  power = tostring(properties.extended.instanceView.powerState.code),
  operational = tostring(properties.operationalState),
  minReplicas = toint(properties.template.scale.minReplicas),
  maxReplicas = toint(properties.template.scale.maxReplicas),
  latestRevision = tostring(properties.latestRevisionName),
  readyRevision = tostring(properties.latestReadyRevisionName)`;

export interface Resource {
  id: string;
  name: string;
  /** Lower case: microsoft.app/containerapps. */
  type: string;
  group: string;
  subscription: string;
  /** provisioningState: Succeeded, Failed, Updating… */
  state?: string;
  /** A container app's runningStatus: Running, Stopped… */
  running?: string;
  /** A VM's power state: running, deallocated, stopped… */
  power?: string;
  /** An application gateway's operationalState. */
  operational?: string;
  minReplicas?: number;
  maxReplicas?: number;
  latestRevision?: string;
  readyRevision?: string;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);

export function parseInventory(rows: unknown[]): Resource[] {
  const out: Resource[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const id = str(r?.id);
    const name = str(r?.name);
    const type = str(r?.type)?.toLowerCase();
    const subscription = str(r?.subscriptionId)?.toLowerCase();
    if (!id || !name || !type || !subscription) continue;
    const power = str(r.power);
    const res: Resource = { id, name, type, group: str(r.resourceGroup) ?? '', subscription };
    const set = <K extends keyof Resource>(k: K, v: Resource[K] | undefined) => {
      if (v !== undefined) res[k] = v;
    };
    set('state', str(r.state));
    set('running', str(r.running));
    set('power', power?.replace(/^PowerState\//i, '').toLowerCase());
    set('operational', str(r.operational));
    set('minReplicas', num(r.minReplicas));
    set('maxReplicas', num(r.maxReplicas));
    set('latestRevision', str(r.latestRevision));
    set('readyRevision', str(r.readyRevision));
    out.push(res);
  }
  return out;
}

export const TYPES = {
  app: 'microsoft.app/containerapps',
  appEnv: 'microsoft.app/managedenvironments',
  gateway: 'microsoft.network/applicationgateways',
  redis: 'microsoft.cache/redis',
  vm: 'microsoft.compute/virtualmachines',
} as const;

/** The resources whose own state says nothing worth a light (links, records, rules): left out of "provisioning failed". */
const QUIET_TYPES = /^microsoft\.(insights|alertsmanagement|authorization|resources|security|policyinsights|advisor)\//;

/** Whether a resource's failed provisioning is worth saying. */
export const watchesProvisioning = (type: string) => !QUIET_TYPES.test(type);

/* ---------- names ---------- */

/** What people call these types, for the one of its kind in an environment. */
const TYPE_NAMES: Record<string, string> = {
  [TYPES.gateway]: 'App Gateway',
  [TYPES.redis]: 'Redis',
  [TYPES.appEnv]: 'Container Apps',
  'microsoft.keyvault/vaults': 'Key Vault',
  'microsoft.storage/storageaccounts': 'Storage',
  'microsoft.containerregistry/registries': 'Registry',
  'microsoft.operationalinsights/workspaces': 'Log Analytics',
  'microsoft.eventgrid/systemtopics': 'Event Grid',
  'microsoft.eventgrid/topics': 'Event Grid',
  'microsoft.sql/servers': 'SQL',
  'microsoft.sql/servers/databases': 'SQL',
  'microsoft.dbforpostgresql/flexibleservers': 'PostgreSQL',
  'microsoft.dbformysql/flexibleservers': 'MySQL',
  'microsoft.documentdb/databaseaccounts': 'Cosmos DB',
  'microsoft.web/sites': 'App Service',
  'microsoft.servicebus/namespaces': 'Service Bus',
  'microsoft.eventhub/namespaces': 'Event Hubs',
  'microsoft.network/loadbalancers': 'Load Balancer',
  'microsoft.network/frontdoors': 'Front Door',
  'microsoft.cdn/profiles': 'Front Door',
  'microsoft.containerservice/managedclusters': 'AKS',
  'microsoft.signalrservice/signalr': 'SignalR',
  'microsoft.apimanagement/service': 'API Management',
};

export const typeName = (type: string): string | undefined => TYPE_NAMES[type.toLowerCase()];

/**
 * Short names: what several names share at the start, up to a dash, an
 * underscore or a dot, taken off ("acme-pro-app-api", "acme-pro-app-web"
 * → "api", "web"). A name that would be left empty stays whole.
 */
export function shortNames(names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const uniq = [...new Set(names)];
  let cut = 0;
  if (uniq.length > 1) {
    let prefix = uniq[0]!;
    for (const n of uniq) while (!n.toLowerCase().startsWith(prefix.toLowerCase())) prefix = prefix.slice(0, -1);
    // Back to the last separator, so "api" and "apps" don't become "i" and "ps".
    const m = /^.*[-_.]/.exec(prefix);
    cut = m ? m[0].length : 0;
  }
  for (const n of uniq) out.set(n, n.slice(cut) || n);
  return out;
}

/** The last part of a resource id: its name. */
export const nameOfId = (id: string): string => id.split('/').filter(Boolean).pop() ?? id;

/* ---------- firing alerts (Resource Graph) ---------- */

export const ALERTS_QUERY = `alertsmanagementresources
| where tostring(properties.essentials.monitorCondition) =~ 'Fired' and tostring(properties.essentials.alertState) !~ 'Closed'
| project id, subscriptionId, name,
  severity = tostring(properties.essentials.severity),
  since = tostring(properties.essentials.startDateTime),
  stateful = tostring(properties.essentials.isStatefulAlert),
  signal = tostring(properties.essentials.signalType),
  service = tostring(properties.essentials.monitorService),
  target = tostring(properties.essentials.targetResource),
  rule = tostring(properties.essentials.alertRule)
| order by since desc
| take 500`;

export interface AlertRow {
  id: string;
  subscription: string;
  /** The rule's name (the alert's own name is the rule's). */
  rule: string;
  severity: number;
  since: number;
  stateful: boolean;
  service?: string;
  /** The resource it is about: its id. */
  target?: string;
}

export function parseAlerts(rows: unknown[]): AlertRow[] {
  const out: AlertRow[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const id = str(r?.id);
    const subscription = str(r?.subscriptionId)?.toLowerCase();
    if (!id || !subscription) continue;
    const sev = /^Sev([0-4])$/i.exec(str(r.severity) ?? '');
    const since = Date.parse(str(r.since) ?? '');
    const rule = str(r.rule) ? nameOfId(str(r.rule)!) : (str(r.name) ?? 'alert');
    const said = str(r.stateful)?.toLowerCase();
    // Metric alerts are stateful (they resolve themselves); log and activity log alerts, unless they say so, are not.
    const stateful = said === 'true' ? true : said === 'false' ? false : /metric/i.test(str(r.signal) ?? '');
    const a: AlertRow = { id, subscription, rule, severity: sev ? Number(sev[1]) : 3, since: Number.isFinite(since) ? since : 0, stateful };
    if (str(r.service)) a.service = str(r.service)!;
    if (str(r.target)) a.target = str(r.target)!;
    out.push(a);
  }
  return out;
}

/* ---------- Resource Health ---------- */

export interface HealthStatus {
  /** The resource's id, lower case. */
  resource: string;
  /** Available, Degraded, Unavailable, Unknown. */
  state: string;
  reason?: string;
  summary?: string;
  since?: number;
}

/** availabilityStatuses of a resource group, one per resource. */
export function parseHealth(values: unknown[]): HealthStatus[] {
  const out: HealthStatus[] = [];
  for (const v of values as { id?: unknown; properties?: Record<string, unknown> }[]) {
    const id = str(v?.id);
    const state = str(v?.properties?.availabilityState);
    if (!id || !state) continue;
    const at = id.toLowerCase().indexOf('/providers/microsoft.resourcehealth/');
    const h: HealthStatus = { resource: (at > 0 ? id.slice(0, at) : id).toLowerCase(), state };
    const p = v.properties!;
    if (str(p.reasonType)) h.reason = str(p.reasonType)!;
    if (str(p.summary)) h.summary = str(p.summary)!;
    // Azure spells it "occuredTime".
    const t = Date.parse(str(p.occurredTime) ?? str(p.occuredTime) ?? '');
    if (Number.isFinite(t)) h.since = t;
    out.push(h);
  }
  return out;
}

/* ---------- a container app's revisions ---------- */

export interface Revision {
  name: string;
  active: boolean;
  replicas?: number;
  /** Healthy, Unhealthy, None. */
  health?: string;
  /** Running, RunningAtMaxScale, Processing, Activating, Failed, Degraded, Deprovisioning, Stopped… */
  running?: string;
  provisioning?: string;
  traffic?: number;
}

export function parseRevisions(values: unknown[]): Revision[] {
  const out: Revision[] = [];
  for (const v of values as { name?: unknown; properties?: Record<string, unknown> }[]) {
    const name = str(v?.name);
    const p = v?.properties;
    if (!name || !p) continue;
    const r: Revision = { name, active: p.active === true };
    if (num(p.replicas) !== undefined) r.replicas = num(p.replicas)!;
    if (str(p.healthState)) r.health = str(p.healthState)!;
    if (str(p.runningState)) r.running = str(p.runningState)!;
    if (str(p.provisioningState)) r.provisioning = str(p.provisioningState)!;
    if (num(p.trafficWeight) !== undefined) r.traffic = num(p.trafficWeight)!;
    out.push(r);
  }
  return out;
}

/** Revision states that mean it isn't serving as it should. */
export const REVISION_BAD = /^(failed|degraded|unhealthy)$/i;

/* ---------- metrics ---------- */

export interface Series {
  /** The dimension's value, lower case ("5xx"), or '' for none. */
  dim: string;
  points: { at: number; total?: number; maximum?: number; average?: number }[];
}

/** A metrics answer, by metric name (lower case). */
export type Metrics = Map<string, Series[]>;

export function parseMetrics(answer: unknown): Metrics {
  const out: Metrics = new Map();
  const values = (answer as { value?: unknown[] })?.value;
  if (!Array.isArray(values)) return out;
  for (const m of values as { name?: { value?: unknown }; errorCode?: unknown; timeseries?: unknown[] }[]) {
    const name = str(m?.name?.value)?.toLowerCase();
    if (!name) continue;
    const series: Series[] = [];
    for (const ts of (m.timeseries ?? []) as { metadatavalues?: { value?: unknown }[]; data?: Record<string, unknown>[] }[]) {
      const points = (ts.data ?? [])
        .map((d) => {
          const p: Series['points'][number] = { at: Date.parse(str(d.timeStamp) ?? '') };
          if (num(d.total) !== undefined) p.total = num(d.total)!;
          if (num(d.maximum) !== undefined) p.maximum = num(d.maximum)!;
          if (num(d.average) !== undefined) p.average = num(d.average)!;
          return p;
        })
        .filter((p) => Number.isFinite(p.at))
        .sort((a, b) => a.at - b.at);
      series.push({ dim: (str(ts.metadatavalues?.[0]?.value) ?? '').toLowerCase(), points });
    }
    out.set(name, series);
  }
  return out;
}

const pointsOf = (m: Metrics, name: string, dim?: (d: string) => boolean) => (m.get(name.toLowerCase()) ?? []).filter((s) => !dim || dim(s.dim)).flatMap((s) => s.points);

/** The sum of a metric's totals, of the series whose dimension passes `dim`; undefined when it has no points at all. */
export function sumOf(m: Metrics, name: string, dim?: (d: string) => boolean): number | undefined {
  const pts = pointsOf(m, name, dim);
  if (!pts.length) return undefined;
  return pts.reduce((a, p) => a + (p.total ?? 0), 0);
}

/** The highest maximum in the window. */
export function peakOf(m: Metrics, name: string): number | undefined {
  const v = pointsOf(m, name).map((p) => p.maximum ?? p.average).filter((x): x is number => x !== undefined);
  return v.length ? Math.max(...v) : undefined;
}

/** The maximum of the latest bucket that has one (the newest is often still empty). */
export function latestOf(m: Metrics, name: string): number | undefined {
  const pts = pointsOf(m, name).filter((p) => p.maximum !== undefined || p.average !== undefined);
  const last = pts.at(-1);
  return last ? (last.maximum ?? last.average) : undefined;
}

/**
 * Restarts in the window. Azure's RestartCount is each replica's count since
 * it was made, so a replica that restarted days ago keeps saying 1: what
 * counts is how much the highest grew within the window.
 */
export function restartsIn(m: Metrics): number | undefined {
  const v = pointsOf(m, 'RestartCount').map((p) => p.maximum).filter((x): x is number => x !== undefined);
  if (!v.length) return undefined;
  return Math.max(0, Math.max(...v) - v[0]!);
}

/** A container app's answers: requests by status class and 5xx among them. */
export function requestsOf(m: Metrics): { requests?: number; errors?: number } {
  const requests = sumOf(m, 'Requests');
  const errors = sumOf(m, 'Requests', (d) => d === '5xx');
  return { ...(requests !== undefined ? { requests } : {}), ...(requests !== undefined ? { errors: errors ?? 0 } : {}) };
}
