/**
 * The user's own URLs: one GET each per read, without following redirects
 * (a 301 to a sign-in page is an answer worth seeing), with how long the
 * first byte took. The body is not read.
 */
import { AGENT } from './version.ts';

export interface ProbeOption {
  url: string;
  label: string;
  env: string;
  expect: number;
  slowMs: number;
}

export interface ProbeOutcome {
  label: string;
  env?: string;
  status?: number;
  expect: number;
  ms?: number;
  slowMs: number;
  error?: string;
}

const TIMEOUT_MS = 10_000;

/** A short name for a URL: its host and the start of its path. */
export function labelOf(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.hostname}${path.length > 1 ? path : ''}`;
  } catch {
    return url;
  }
}

/** Why a request failed, in a word. */
export function failureOf(err: unknown): string {
  const e = err as { name?: string; cause?: { code?: string; name?: string } };
  const code = e?.cause?.code ?? '';
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.cause?.name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'UND_ERR_HEADERS_TIMEOUT') return 'timeout';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns';
  if (code === 'ECONNREFUSED') return 'refused';
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return 'reset';
  if (/CERT|SSL|TLS|SELF_SIGNED/i.test(code)) return 'tls';
  return 'error';
}

export async function probe(p: ProbeOption, o: { signal?: AbortSignal; fetch?: typeof fetch; now?: () => number } = {}): Promise<ProbeOutcome> {
  const out: ProbeOutcome = { label: p.label.trim() || labelOf(p.url.trim()), expect: p.expect, slowMs: p.slowMs };
  if (p.env.trim()) out.env = p.env.trim();
  const now = o.now ?? (() => performance.now());
  const t0 = now();
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const res = await (o.fetch ?? fetch)(p.url.trim(), {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': `${AGENT} Kiosko (+https://kioskolcd.dev)` },
      signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
    });
    out.ms = Math.round(now() - t0);
    out.status = res.status;
    await res.body?.cancel().catch(() => undefined);
  } catch (err) {
    if (o.signal?.aborted) throw err;
    out.error = failureOf(err);
  }
  return out;
}
