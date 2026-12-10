/**
 * The Azure CLI's sign-in, borrowed: one `az account get-access-token` for
 * Azure Resource Manager, kept in memory until a few minutes before it
 * expires (about an hour), then asked again. `az` renews it by itself with
 * its refresh token, so the user signs in once with `az login` and the
 * plugin never sees a password or a key.
 *
 * The token is never written anywhere (no file, no log, no error message):
 * it lives in this module's memory only. Only `az` itself runs, and only
 * `account get-access-token`, a read of its own cache; nothing that
 * changes Azure.
 */
import { execFile } from 'node:child_process';

/** Azure Resource Manager: the only resource a token is asked for. */
export const ARM = 'https://management.azure.com/';

/** Ask again this long before it expires. */
export const RENEW_BEFORE_MS = 5 * 60_000;

export type AzErrorCode = 'no-az' | 'signed-out' | 'az-failed';

/** What went wrong with `az`, as a code: never its output, which may name the account. */
export class AzError extends Error {
  readonly code: AzErrorCode;
  constructor(code: AzErrorCode) {
    super(code === 'no-az' ? 'Azure CLI (az) not found' : code === 'signed-out' ? 'Azure CLI not signed in: run az login' : 'Azure CLI failed');
    this.name = 'AzError';
    this.code = code;
  }
}

export interface Token {
  token: string;
  expiresAt: number;
}

/** Runs `az` with these arguments and resolves with its standard output; rejects with `{ code, stderr }`. */
export type Runner = (bin: string, args: string[], o: { env: NodeJS.ProcessEnv; signal?: AbortSignal; timeoutMs: number }) => Promise<string>;

export const runAz: Runner = (bin, args, o) =>
  new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        env: o.env,
        timeout: o.timeoutMs,
        maxBuffer: 1 << 20,
        windowsHide: true,
        // az is a .cmd on Windows, which Node only starts through the shell; the arguments are fixed.
        shell: process.platform === 'win32',
        ...(o.signal ? { signal: o.signal } : {}),
      },
      (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr: String(stderr ?? '') })) : resolve(String(stdout))),
    );
  });

/** Signs that az has no usable sign-in: Entra's AADSTS codes, "az login", an expired or revoked refresh token. */
const SIGNED_OUT = /AADSTS\d+|az login|not logged in|no subscription found|refresh token|interaction_required|invalid_grant|expired|re-?authenticate|Please run/i;

/** What a failed `az` means, without keeping any of what it said. */
export function classifyAzFailure(err: unknown): AzErrorCode {
  const e = err as { code?: unknown; stderr?: unknown; message?: unknown };
  if (e?.code === 'ENOENT') return 'no-az';
  const said = `${String(e?.stderr ?? '')}\n${String(e?.message ?? '')}`;
  // The shell's "not found" when az is missing on Windows (exit code 9009) or under /bin/sh (127).
  if (e?.code === 127 || e?.code === 9009 || /is not recognized as an internal or external command|az: (?:command )?not found/i.test(said)) return 'no-az';
  return SIGNED_OUT.test(said) ? 'signed-out' : 'az-failed';
}

/** `az account get-access-token -o json`'s answer, read: the token and when it expires. */
export function parseToken(stdout: string, now: number): Token {
  let j: { accessToken?: unknown; expires_on?: unknown; expiresOn?: unknown };
  try {
    j = JSON.parse(stdout);
  } catch {
    throw new AzError('az-failed');
  }
  if (typeof j.accessToken !== 'string' || !j.accessToken) throw new AzError('az-failed');
  // expires_on: seconds since the epoch (az 2.54 and later); expiresOn: a local time without zone, older ones.
  const s = Number(j.expires_on);
  let expiresAt = Number.isFinite(s) && s > 0 ? s * 1000 : Number.NaN;
  if (!Number.isFinite(expiresAt) && typeof j.expiresOn === 'string') expiresAt = Date.parse(j.expiresOn.replace(' ', 'T'));
  // Unknown: assume the shortest lifetime Entra gives (an hour is usual; ask again in 30 minutes).
  if (!Number.isFinite(expiresAt)) expiresAt = now + 30 * 60_000;
  return { token: j.accessToken, expiresAt };
}

export interface TokenOptions {
  /** The az command: `az` on the PATH by default. */
  bin: string;
  /** AZURE_CONFIG_DIR, when az's sign-in is not in the default folder (~/.azure). */
  configDir?: string;
  signal?: AbortSignal;
  now: number;
  run?: Runner;
}

/** One token per az command and configuration folder, in memory only. */
const tokens = new Map<string, Token>();
const pending = new Map<string, Promise<Token>>();

/** A token for Azure Resource Manager: the one kept while it has more than five minutes left, else a new one from az. */
export async function armToken(o: TokenOptions): Promise<string> {
  const bin = o.bin.trim() || 'az';
  const key = `${bin}\u0000${o.configDir ?? ''}`;
  const kept = tokens.get(key);
  if (kept && kept.expiresAt - o.now > RENEW_BEFORE_MS) return kept.token;
  let p = pending.get(key);
  if (!p) {
    const env = { ...process.env, ...(o.configDir ? { AZURE_CONFIG_DIR: o.configDir } : {}), AZURE_CORE_ONLY_SHOW_ERRORS: '1', AZURE_CORE_COLLECT_TELEMETRY: 'false', AZURE_CORE_NO_COLOR: '1' };
    p = (o.run ?? runAz)(bin, ['account', 'get-access-token', '--resource', ARM, '--output', 'json'], { env, timeoutMs: 60_000, ...(o.signal ? { signal: o.signal } : {}) })
      .then((out) => parseToken(out, o.now))
      .catch((err: unknown) => {
        throw err instanceof AzError ? err : new AzError(classifyAzFailure(err));
      })
      .finally(() => pending.delete(key));
    pending.set(key, p);
  }
  const t = await p;
  tokens.set(key, t);
  return t.token;
}

/** Forget a token Azure refused (a 401): the next call asks az again. */
export function dropToken(bin: string, configDir?: string): void {
  tokens.delete(`${bin.trim() || 'az'}\u0000${configDir ?? ''}`);
}

/** Tests: forget every token. */
export function forgetTokens(): void {
  tokens.clear();
  pending.clear();
}
