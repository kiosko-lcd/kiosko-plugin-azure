/**
 * Which subscriptions to watch, and how: the ones the user lists (by name
 * or id, each with a short label and how much it matters), or, with none
 * listed, every enabled subscription the Azure CLI's sign-in sees, labelled
 * and weighed by its name ("…Production" → PRO, important; "…Preproduction"
 * → PRE).
 */

export type Importance = 'auto' | 'high' | 'normal';
export type StoppedMeans = 'warn' | 'ok' | 'alert';

export interface EnvOption {
  subscription: string;
  label: string;
  importance: Importance;
  stopped: StoppedMeans;
}

export interface Subscription {
  id: string;
  name: string;
  enabled: boolean;
}

export interface Env {
  /** The subscription's id, lower case; for one not found, the text typed. */
  key: string;
  id?: string;
  name: string;
  label: string;
  important: boolean;
  stopped: StoppedMeans;
}

/** `GET /subscriptions`' answer. */
export function parseSubscriptions(values: unknown[]): Subscription[] {
  const out: Subscription[] = [];
  for (const v of values as { subscriptionId?: unknown; displayName?: unknown; state?: unknown }[]) {
    if (typeof v?.subscriptionId !== 'string') continue;
    const id = v.subscriptionId.toLowerCase();
    out.push({ id, name: typeof v.displayName === 'string' && v.displayName ? v.displayName : id, enabled: String(v.state ?? 'Enabled').toLowerCase() === 'enabled' });
  }
  return out;
}

/** What a subscription's name says it is: a short label and whether it is production. */
export function guessFromName(name: string): { label: string; important: boolean } {
  const n = ` ${name.toLowerCase()} `;
  // Before production: "Preproduction" and "pre-prod" contain it.
  if (/pre-?pro|preprod|pre[\s_-]|staging|\bstg\b|\bstage\b/.test(n)) return { label: 'PRE', important: false };
  if (/\buat\b/.test(n)) return { label: 'UAT', important: false };
  if (/\bqa\b|quality/.test(n)) return { label: 'QA', important: false };
  if (/\btest|testing|\btst\b|pruebas/.test(n)) return { label: 'TEST', important: false };
  if (/\bdev\b|develop|desarrollo|sandbox/.test(n)) return { label: 'DEV', important: false };
  if (/prod|\bprd\b|\bpro\b|producci|live/.test(n)) return { label: 'PRO', important: true };
  // Otherwise the initials of its first words: "Visual Studio Enterprise" → VSE.
  const words = name.split(/[\s_-]+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  const label = words.length > 1 ? words.slice(0, 3).map((w) => [...w][0]!.toUpperCase()).join('') : [...(words[0] ?? name)].slice(0, 4).join('').toUpperCase();
  return { label: label || '?', important: false };
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The environments to watch, from the options and the subscriptions the sign-in sees. */
export function resolveEnvs(options: EnvOption[], subs: Subscription[]): Env[] {
  const listed = options.filter((o) => o.subscription.trim());
  if (!listed.length) {
    const envs = subs.filter((s) => s.enabled).map((s): Env => {
      const g = guessFromName(s.name);
      return { key: s.id, id: s.id, name: s.name, label: g.label, important: g.important, stopped: 'warn' };
    });
    // Production first.
    return envs.sort((a, b) => Number(b.important) - Number(a.important));
  }
  const envs: Env[] = [];
  const seen = new Set<string>();
  for (const o of listed) {
    const want = o.subscription.trim();
    const sub = GUID.test(want) ? subs.find((s) => s.id === want.toLowerCase()) : subs.find((s) => s.name.toLowerCase() === want.toLowerCase());
    const key = sub?.id ?? want.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const g = guessFromName(sub?.name ?? want);
    const env: Env = {
      key,
      name: sub?.name ?? want,
      label: o.label.trim() || g.label,
      important: o.importance === 'auto' ? g.important : o.importance === 'high',
      stopped: o.stopped,
    };
    if (sub) env.id = sub.id;
    envs.push(env);
  }
  return envs;
}
