/**
 * Records Azure's real answers into src/fixtures, with every name made up,
 * so the tests read what Azure really sends. Read only: GETs and Resource
 * Graph queries, with the Azure CLI's sign-in.
 *
 *   node --conditions=source scripts/capture.ts <names.json>
 *
 * <names.json>, kept OUT of the repository, says how to make the names up:
 *
 *   { "replace": [["real-prefix", "contoso"], ["Real Subscription Name", "Contoso Production"], …],
 *     "forbidden": ["real-prefix", "client", …] }
 *
 * Besides those replacements every GUID becomes a made-up one (the same
 * GUID, the same made-up one), long hex strings and IP addresses are
 * blanked, opaque page tokens replaced, and only the kinds of resources the
 * plugin reads are kept. The script refuses to write a file in which any
 * `forbidden` word is left.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { armToken } from '../src/az.ts';
import { allPages, API, arm } from '../src/arm.ts';
import { ALERTS_QUERY, INVENTORY_QUERY, TYPES } from '../src/parse.ts';

const mapFile = process.argv[2];
if (!mapFile) throw new Error('usage: node --conditions=source scripts/capture.ts <names.json>');
const names = JSON.parse(readFileSync(mapFile, 'utf8')) as { replace: [string, string][]; forbidden: string[] };

const KEEP = new Set<string>([TYPES.app, TYPES.appEnv, TYPES.gateway, TYPES.redis, TYPES.vm, 'microsoft.keyvault/vaults', 'microsoft.containerregistry/registries', 'microsoft.operationalinsights/workspaces', 'microsoft.insights/metricalerts']);

const guids = new Map<string, string>();
function fakeGuid(g: string): string {
  const k = g.toLowerCase();
  if (!guids.has(k)) guids.set(k, `00000000-0000-4000-8000-${String(guids.size + 1).padStart(12, '0')}`);
  return guids.get(k)!;
}

function scrub(text: string): string {
  let s = text;
  for (const [from, to] of names.replace) s = s.split(from).join(to).split(from.toLowerCase()).join(to.toLowerCase()).split(from.toUpperCase()).join(to.toUpperCase());
  s = s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, fakeGuid);
  s = s.replace(/\b[0-9a-f]{24,}\b/gi, (m) => '0'.repeat(m.length));
  s = s.replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '192.0.2.1');
  s = s.replace(/(skiptoken=)[^"&]+/gi, '$1page2');
  s = s.replace(/("\$skipToken"\s*:\s*")[^"]+/g, '$1page2');
  s = s.replace(/TraceId: [0-9a-f-]+/gi, 'TraceId: 0');
  const left = names.forbidden.filter((w) => s.toLowerCase().includes(w.toLowerCase()));
  if (left.length) throw new Error(`a forbidden word is left (${left.length}); add a replacement for it`);
  return s;
}

const save = (file: string, value: unknown) => {
  writeFileSync(new URL(`../src/fixtures/${file}`, import.meta.url), `${scrub(JSON.stringify(value, null, 1))}\n`);
  console.log(`src/fixtures/${file}`);
};

const a = arm(() => armToken({ bin: 'az', now: Date.now() }));
const subs = await allPages<{ subscriptionId: string; displayName: string }>(a, `/subscriptions?api-version=${API.subscriptions}`);
// Only what the plugin reads (a subscription's tags and policies may say more than its name).
save('subscriptions.json', { value: subs.map((x) => ({ id: `/subscriptions/${x.subscriptionId}`, subscriptionId: x.subscriptionId, displayName: x.displayName, state: (x as { state?: string }).state })) });
const ids = subs.map((s) => s.subscriptionId);

const graphOnce = (query: string) => a.post<{ data: Record<string, unknown>[]; count: number; totalRecords: number }>(`/providers/Microsoft.ResourceGraph/resources?api-version=${API.graph}`, { subscriptions: ids, query, options: { resultFormat: 'objectArray', $top: 1000 } });
const inv = await graphOnce(INVENTORY_QUERY);
inv.data = inv.data.filter((r) => KEEP.has(String(r.type)));
inv.count = inv.totalRecords = inv.data.length;
save('graph-inventory.json', inv);

const alerts = await graphOnce(ALERTS_QUERY);
// A handful is enough: the stateful ones and the newest stateless ones.
alerts.data = [...alerts.data.filter((r) => r.stateful === 'true'), ...alerts.data.filter((r) => r.stateful !== 'true').slice(0, 8)];
alerts.count = alerts.totalRecords = alerts.data.length;
save('graph-alerts.json', alerts);

const byType = (type: string) => inv.data.filter((r) => r.type === type) as { id: string; subscriptionId: string; resourceGroup: string; running?: string; name: string }[];
const envOf = (r: { subscriptionId: string }) => (ids.indexOf(r.subscriptionId) === 0 ? 'a' : 'b');

// Resource Health: each page of each resource group, as it came.
for (const rg of [...new Set(inv.data.map((r) => `/subscriptions/${r.subscriptionId}/resourceGroups/${r.resourceGroup}`))]) {
  let next: string | undefined = `${rg}/providers/Microsoft.ResourceHealth/availabilityStatuses?api-version=${API.health}`;
  const env = ids.indexOf(rg.split('/')[2]!) === 0 ? 'a' : 'b';
  for (let page = 1; next && page <= 3; page++) {
    const p: { value: unknown[]; nextLink?: string } = await a.get(next);
    save(`health-${env}-${page}.json`, p);
    next = p.nextLink;
  }
}

const running = byType(TYPES.app).filter((r) => r.running !== 'Stopped');
if (running[0]) {
  const app = running[0];
  // Without the template: its containers' images and variables are none of the tests' business.
  const revs = await a.get<{ value: { properties: Record<string, unknown> }[] }>(`${app.id}/revisions?api-version=${API.revisions}`);
  for (const r of revs.value) {
    delete r.properties.template;
    delete r.properties.fqdn;
  }
  save('revisions.json', revs);
  const m = (names_: string, agg: string, span: string, filter?: string) =>
    a.get(`${app.id}/providers/Microsoft.Insights/metrics?api-version=${API.metrics}&metricnames=${names_}&timespan=${span}&interval=PT5M&aggregation=${agg}${filter ? `&$filter=${encodeURIComponent(filter)}` : ''}`);
  save('metrics-requests.json', await m('Requests', 'Total', 'PT15M', "statusCodeCategory eq '*'"));
  save('metrics-requests-day.json', await a.get(`${app.id}/providers/Microsoft.Insights/metrics?api-version=${API.metrics}&metricnames=Requests&timespan=P1D&interval=PT1H&aggregation=Total&$filter=${encodeURIComponent("statusCodeCategory eq '*'")}`));
  save('metrics-restarts.json', await m('RestartCount,Replicas', 'Maximum', 'PT15M'));
}
// A day of restarts and replicas of each running app: the one that restarted, if any, for the tests.
for (const app of running) {
  const day = await a.get<{ value: { name: { value: string }; timeseries: { data: { maximum?: number }[] }[] }[] }>(`${app.id}/providers/Microsoft.Insights/metrics?api-version=${API.metrics}&metricnames=RestartCount,Replicas&timespan=P1D&interval=PT1H&aggregation=Maximum`);
  if (day.value.some((v) => v.name.value === 'RestartCount' && v.timeseries.some((t) => t.data.some((d) => (d.maximum ?? 0) > 0)))) {
    save('metrics-restarts-day.json', day);
    break;
  }
}
for (const gw of byType(TYPES.gateway)) save(`metrics-gateway-${envOf(gw)}.json`, await a.get(`${gw.id}/providers/Microsoft.Insights/metrics?api-version=${API.metrics}&metricnames=UnhealthyHostCount,HealthyHostCount,FailedRequests&timespan=PT15M&interval=PT5M&aggregation=Maximum,Total`));
const redis = byType(TYPES.redis)[0];
if (redis) save('metrics-redis.json', await a.get(`${redis.id}/providers/Microsoft.Insights/metrics?api-version=${API.metrics}&metricnames=serverLoad,usedmemorypercentage&timespan=PT15M&interval=PT5M&aggregation=Maximum`));
