/**
 * Azure Resource Manager, read only: GETs, and the two POSTs that only read
 * (a Resource Graph query). Through the SDK's polite client: it names the
 * plugin and Kiosko in the User-Agent, never the person, and after a 429 or
 * a 503 it leaves management.azure.com alone until the time Azure gave.
 *
 * The token goes in the Authorization header and nowhere else: errors say
 * the status and the kind of request, never a URL (which holds the
 * subscription's id and the resources' names) nor the token.
 */
import { createHttp, HttpError, type HttpClient } from '@kiosko/sdk';
import { AGENT } from './version.ts';

export const ARM_HOST = 'management.azure.com';
const BASE = `https://${ARM_HOST}`;

export const API = {
  subscriptions: '2022-12-01',
  graph: '2022-10-01',
  health: '2022-10-01',
  revisions: '2024-03-01',
  metrics: '2023-10-01',
} as const;

/** Why a request to Azure failed, as a code the widgets put in words. */
export type ArmFailure = 'unauthorized' | 'forbidden' | 'not-found' | 'throttled' | 'server' | 'network' | 'bad-answer';

export class ArmError extends Error {
  readonly failure: ArmFailure;
  readonly status: number;
  readonly retryAt?: number;
  constructor(failure: ArmFailure, status = 0, retryAt?: number) {
    super(`Azure Resource Manager: ${failure}${status ? ` (HTTP ${status})` : ''}`);
    this.name = 'ArmError';
    this.failure = failure;
    this.status = status;
    if (retryAt !== undefined) this.retryAt = retryAt;
  }
}

let http: HttpClient = createHttp({ agent: AGENT, maxCached: 0 });

/** Tests: a client with a fetch of their own. */
export function useFetch(f: typeof fetch, now?: () => number): void {
  http = createHttp({ agent: AGENT, maxCached: 0, fetch: f, ...(now ? { now } : {}) });
}

/** Until when Azure asked to wait, if it did. */
export const restingUntil = (): number | undefined => http.resting(`${BASE}/`);

function toArmError(err: unknown, signal?: AbortSignal): Error {
  if (signal?.aborted) return err instanceof Error ? err : new Error('aborted');
  if (err instanceof ArmError) return err;
  if (err instanceof HttpError) {
    const s = err.status;
    if (s === 429 || s === 503 || err.retryAt !== undefined) return new ArmError('throttled', s, err.retryAt);
    if (s === 401) return new ArmError('unauthorized', s);
    if (s === 403) return new ArmError('forbidden', s);
    if (s === 404) return new ArmError('not-found', s);
    if (s >= 500) return new ArmError('server', s);
    return new ArmError('bad-answer', s);
  }
  return new ArmError('network');
}

export interface Arm {
  get<T>(path: string, signal?: AbortSignal): Promise<T>;
  post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T>;
}

/** A client that signs each request with the token `token()` gives. */
export function arm(token: () => Promise<string>): Arm {
  async function call<T>(method: 'GET' | 'POST', pathOrUrl: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const url = pathOrUrl.startsWith('https://') ? pathOrUrl : `${BASE}${pathOrUrl}`;
    // Only ever Resource Manager: a nextLink pointing elsewhere is not followed with the token.
    if (new URL(url).host !== ARM_HOST) throw new ArmError('bad-answer');
    const headers: Record<string, string> = { Authorization: `Bearer ${await token()}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      const r = await http.json<T>(url, { method, headers, noCache: true, maxBytes: 16 << 20, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), ...(signal ? { signal } : {}) });
      return r.data;
    } catch (err) {
      throw toArmError(err, signal);
    }
  }
  return {
    get: (path, signal) => call('GET', path, undefined, signal),
    post: (path, body, signal) => call('POST', path, body, signal),
  };
}

/** Every page of a list (`value` and `nextLink`), up to `maxPages`. */
export async function allPages<T>(a: Arm, path: string, signal?: AbortSignal, maxPages = 5): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  for (let i = 0; next && i < maxPages; i++) {
    const page: { value?: T[]; nextLink?: string } = await a.get(next, signal);
    out.push(...(page.value ?? []));
    next = page.nextLink || undefined;
  }
  return out;
}

/** A Resource Graph query over these subscriptions, every page of it (up to `maxPages` of 1,000 rows). */
export async function graph<T>(a: Arm, subscriptions: string[], query: string, signal?: AbortSignal, maxPages = 5): Promise<T[]> {
  if (!subscriptions.length) return [];
  const out: T[] = [];
  let skipToken: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const r: { data?: T[] | { rows?: unknown[] }; $skipToken?: string } = await a.post(
      `/providers/Microsoft.ResourceGraph/resources?api-version=${API.graph}`,
      { subscriptions, query, options: { resultFormat: 'objectArray', $top: 1000, ...(skipToken ? { $skipToken: skipToken } : {}) } },
      signal,
    );
    if (!Array.isArray(r.data)) throw new ArmError('bad-answer');
    out.push(...r.data);
    skipToken = r.$skipToken;
    if (!skipToken) break;
  }
  return out;
}
