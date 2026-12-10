/**
 * For the tests: Azure's real answers (src/fixtures, recorded by
 * scripts/capture.ts with every name made up: Contoso's production and
 * preproduction, at night, with preproduction stopped), a fake Azure
 * Resource Manager that serves them, and a fake `az`.
 */
import { readFileSync } from 'node:fs';
import type { Runner } from './az.ts';

export const fixture = <T = any>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')) as T;

/** The subscriptions of the fixtures. */
export const PRO = '00000000-0000-4000-8000-000000000001';
export const PRE = '00000000-0000-4000-8000-000000000002';
/** When the fixtures were recorded (a little after their newest data). */
export const RECORDED = Date.parse('2026-12-10T04:19:00Z');

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export interface Asked {
  method: string;
  url: URL;
  body?: string;
  auth?: string;
}

/** A token az would give: never a real one. */
export const FAKE_TOKEN = 'eyFAKE.token.for-tests';

/** A fake `az` that answers with a token valid for `ttlMs`, counting its runs. */
export function fakeAz(o: { ttlMs?: number; now?: () => number; fail?: unknown } = {}): { run: Runner; runs: string[][] } {
  const runs: string[][] = [];
  const run: Runner = async (_bin, args) => {
    runs.push(args);
    if (o.fail) throw o.fail;
    const exp = Math.floor(((o.now ?? Date.now)() + (o.ttlMs ?? 3_600_000)) / 1000);
    return JSON.stringify({ accessToken: `${FAKE_TOKEN}.${runs.length}`, expiresOn: '2026-12-10 06:25:19.000000', expires_on: exp, subscription: PRO, tenant: '00000000-0000-4000-8000-0000000000ff', tokenType: 'Bearer' });
  };
  return { run, runs };
}

/**
 * The restarts and replicas recorded for one app, with as many replicas as
 * the app asked for (its minimum), so every running app of the fixtures is
 * as healthy as the recorded one was.
 */
function withReplicas(m: { value: { name: { value: string }; timeseries: { data: { maximum?: number }[] }[] }[] }, path: string) {
  const app = fixture<{ data: { id: string; minReplicas?: number }[] }>('graph-inventory').data.find((r) => path.startsWith(r.id.toLowerCase() + '/'));
  const min = Number(app?.minReplicas ?? 1) || 1;
  for (const v of m.value) if (v.name.value === 'Replicas') for (const t of v.timeseries) for (const d of t.data) if (d.maximum !== undefined) d.maximum = min;
  return m;
}

export type Route = (req: { method: string; url: URL; body: string }) => Response | undefined;

/**
 * Azure Resource Manager as the fixtures recorded it. `override` answers
 * first (return undefined to let the fixtures answer).
 */
export function fakeArm(override?: Route) {
  const asked: Asked[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === 'string' ? init.body : '';
    const auth = headers.Authorization ?? headers.authorization;
    asked.push({ method, url, ...(body ? { body } : {}), ...(auth ? { auth } : {}) });
    const o = override?.({ method, url, body });
    if (o) return o;
    const path = url.pathname.toLowerCase();
    if (path === '/subscriptions') return json(fixture('subscriptions'));
    if (path.endsWith('/providers/microsoft.resourcegraph/resources')) return json(/alertsmanagementresources/.test(body) ? fixture('graph-alerts') : fixture('graph-inventory'));
    if (path.includes('/providers/microsoft.resourcehealth/availabilitystatuses')) {
      const env = path.includes(PRO) ? 'a' : 'b';
      const page = url.searchParams.get('$skiptoken') ? 2 : 1;
      return json(fixture(`health-${env}-${page}`));
    }
    if (path.endsWith('/revisions')) return json(fixture('revisions'));
    if (path.endsWith('/providers/microsoft.insights/metrics')) {
      const names = (url.searchParams.get('metricnames') ?? '').toLowerCase();
      if (names.startsWith('requests')) return json(fixture('metrics-requests'));
      if (names.startsWith('restartcount')) return json(withReplicas(fixture('metrics-restarts'), path));
      if (names.startsWith('unhealthyhostcount')) return json(fixture(path.includes(PRO) ? 'metrics-gateway-a' : 'metrics-gateway-b'));
      if (names.startsWith('serverload')) return json(fixture('metrics-redis'));
    }
    return json({ error: { code: 'ResourceNotFound', message: 'not here' } }, 404);
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}
