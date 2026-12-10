/**
 * `azure/watch`: an alert on every screen when an important environment
 * goes red ("PRO down · api: 212 5xx errors in 15 min"), and another when it
 * recovers. Made from `azure/status`, asking Azure nothing of its own.
 *
 * With hysteresis, so a blip doesn't flash a panel: it takes
 * `confirmChecks` checks in a row (two by default, six minutes at the
 * status' pace) to raise an alert, and as many good ones to call it over.
 * Checks that couldn't reach Azure (no network, Azure asking to wait)
 * count neither way.
 *
 * No widget reads it: it runs only when the user turns on **Watch for alerts
 * without a widget** for it (Settings → Data sources), and then keeps
 * `azure/status` running too.
 */
import { createFormatters, defineSource, t, type Alert, type Infer, type Localized } from '@kiosko/sdk';
import { findingTexts, PROBLEMS } from './format.ts';
import { each, fill, L, pick } from './i18n.ts';
import { STATUS } from './source.ts';
import type { EnvState, Finding, RaisedAlert, StatusData, WatchData } from './types.ts';

export const WATCH = 'azure/watch';
/** How long a "recovered" alert stays. */
export const RECOVERED_MS = 15 * 60_000;

export const watchOptions = t.object({
  confirmChecks: t.integer({
    default: 2,
    min: 1,
    max: 10,
    label: L('Checks in a row before alerting', 'Comprobaciones seguidas antes de avisar', 'Prüfungen in Folge vor dem Hinweis', '连续检查几次后提醒', '連續檢查幾次後提醒'),
    help: L('And as many good ones to call it recovered. Two at the usual pace are six minutes.', 'Y otras tantas buenas para darlo por recuperado. Dos, al ritmo normal, son seis minutos.', 'Und ebenso viele gute, bis es als behoben gilt. Zwei sind im üblichen Takt sechs Minuten.', '恢复也需要同样次数的正常检查。按常规频率，两次约为六分钟。', '恢復也需要同樣次數的正常檢查。依一般頻率，兩次約為六分鐘。'),
  }),
  onlyImportant: t.boolean({
    default: true,
    label: L('Only important environments', 'Solo entornos importantes', 'Nur wichtige Umgebungen', '仅限重要环境', '僅限重要環境'),
    help: L('Production, or those you marked Important.', 'Producción, o los que marcaste como Importante.', 'Produktion oder die, die du als wichtig markiert hast.', '生产环境，或你标记为重要的环境。', '正式環境，或你標記為重要的環境。'),
  }),
  includeWarnings: t.boolean({
    default: false,
    label: L('Also amber', 'También ámbar', 'Auch gelb', '琥珀色也提醒', '琥珀色也提醒'),
    help: L('Alert on Attention too, not only on Down.', 'Avisar también con Atención, no solo con Caído.', 'Auch bei Achtung hinweisen, nicht nur bei Ausfall.', '“需注意”时也提醒，而不只在“故障”时。', '「需注意」時也提醒，而不只在「故障」時。'),
  }),
  includeSignIn: t.boolean({
    default: true,
    label: L('When the sign-in expires', 'Cuando caduca la sesión', 'Wenn die Anmeldung abläuft', '登录过期时', '登入過期時'),
    help: L('A warning to run az login, since nothing can be watched until then.', 'Un aviso para hacer az login, porque hasta entonces no se puede vigilar nada.', 'Ein Hinweis, az login auszuführen, da bis dahin nichts überwacht werden kann.', '提醒运行 az login，在此之前无法监视任何内容。', '提醒執行 az login，在此之前無法監看任何內容。'),
  }),
});

export type WatchOptions = Infer<typeof watchOptions>;

interface Track {
  bad: number;
  good: number;
  badSince?: number;
  raised?: { kind: 'down' | 'warn'; since: number; findings: Finding[] };
}

interface WatchState {
  lastAt?: number;
  tracks: Map<string, Track>;
  /** The sign-in, tracked as an environment of its own. */
  signIn: Track;
  recovered: RaisedAlert[];
}

const states = new Map<string, WatchState>();
const stateOf = (profile = ''): WatchState => {
  let s = states.get(profile);
  if (!s) states.set(profile, (s = { tracks: new Map(), signIn: { bad: 0, good: 0 }, recovered: [] }));
  return s;
};

export function forgetWatch(): void {
  states.clear();
}

type Seen = 'bad' | 'good' | 'skip';

/** One more check of a track; returns the recovery when it ends a raised alert. */
export function step(track: Track, seen: Seen, kind: 'down' | 'warn', at: number, confirm: number, findings: Finding[]): { recovered?: { since: number; forMs: number } } {
  if (seen === 'skip') return {};
  if (seen === 'bad') {
    track.bad++;
    track.good = 0;
    track.badSince ??= at;
    if (track.raised) {
      // Worse than what was raised: a new alert, from now. Still the same: the same one, with fresh findings.
      if (track.raised.kind === 'warn' && kind === 'down') track.raised = { kind, since: at, findings };
      else track.raised.findings = findings;
    } else if (track.bad >= confirm) track.raised = { kind, since: track.badSince, findings };
    return {};
  }
  track.good++;
  track.bad = 0;
  delete track.badSince;
  if (track.raised && track.good >= confirm) {
    const since = track.raised.since;
    delete track.raised;
    return { recovered: { since: at, forMs: at - since } };
  }
  return {};
}

const BAD: Record<EnvState, (o: WatchOptions) => boolean> = {
  down: () => true,
  warn: (o) => o.includeWarnings,
  ok: () => false,
  stopped: () => false,
  unknown: () => false,
};

/** One look at the status: the tracks moved on if it is a new check. */
export function watchStatus(status: StatusData | undefined, o: WatchOptions, now: number, profile?: string): WatchData {
  const st = stateOf(profile);
  st.recovered = st.recovered.filter((r) => now - r.since < RECOVERED_MS);
  if (status && !status.demo && status.at !== st.lastAt) {
    st.lastAt = status.at;
    const blind = status.problem === 'signed-out' || status.problem === 'no-az' || status.problem === 'az-failed';
    // What couldn't reach Azure doesn't count; neither does a picture older than the check.
    const fresh = !status.problem && status.okAt === status.at;
    for (const env of status.envs) {
      if (o.onlyImportant && !env.important) continue;
      let track = st.tracks.get(env.key);
      if (!track) st.tracks.set(env.key, (track = { bad: 0, good: 0 }));
      const kind = env.state === 'down' ? 'down' : 'warn';
      const seen: Seen = !fresh ? 'skip' : BAD[env.state](o) ? 'bad' : 'good';
      const { recovered } = step(track, seen, kind, status.at, o.confirmChecks, env.findings.filter((f) => f.level !== 'info').slice(0, 3));
      if (recovered) st.recovered.push({ key: env.key, label: env.label, kind: 'recovered', since: recovered.since, forMs: recovered.forMs, findings: [] });
    }
    if (o.includeSignIn) step(st.signIn, blind ? 'bad' : status.problem ? 'skip' : 'good', 'warn', status.at, o.confirmChecks, []);
  }
  const raised: RaisedAlert[] = [];
  for (const [key, track] of st.tracks) {
    if (!track.raised) continue;
    const env = status?.envs.find((e) => e.key === key);
    raised.push({ key, label: env?.label ?? key, kind: track.raised.kind, since: track.raised.since, findings: track.raised.findings });
  }
  if (st.signIn.raised) raised.push({ key: 'sign-in', label: '', kind: 'signed-out', since: st.signIn.raised.since, findings: [] });
  return { raised: [...raised, ...st.recovered] };
}

const TITLES: Record<RaisedAlert['kind'], Localized> = {
  down: L('{label} is down', '{label} caído', '{label}: Ausfall', '{label} 故障', '{label} 故障'),
  warn: L('{label} needs attention', '{label} requiere atención', '{label} braucht Aufmerksamkeit', '{label} 需要注意', '{label} 需要注意'),
  recovered: L('{label} recovered', '{label} recuperado', '{label} wieder in Ordnung', '{label} 已恢复', '{label} 已恢復'),
  'signed-out': L('Azure: signed out', 'Azure: sin sesión', 'Azure: abgemeldet', 'Azure：未登录', 'Azure：未登入'),
};

const AFTER = L('after {d}', 'tras {d}', 'nach {d}', '历时 {d}', '歷時 {d}');

const LOCALES = { en: 'en', es: 'es', de: 'de', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' } as const;

/** The alerts to show. */
export function watchAlerts(data: WatchData | undefined, now: number): Alert[] {
  return (data?.raised ?? []).map((r): Alert => {
    const title = each((lang) => fill(pick(TITLES[r.kind], lang), { label: r.label }));
    const base = { id: `${r.kind}-${r.key.replace(/[^a-z0-9]/gi, '').slice(0, 40)}-${r.since}`, source: 'Azure' as Localized, title };
    if (r.kind === 'recovered') {
      return {
        ...base,
        level: 'info',
        icon: 'activity',
        expiresAt: r.since + RECOVERED_MS,
        text: each((lang) => fill(pick(AFTER, lang), { d: createFormatters({ locale: LOCALES[lang as keyof typeof LOCALES] ?? 'en', now }).duration(r.forMs ?? 0) })),
      };
    }
    if (r.kind === 'signed-out') return { ...base, level: 'warn', icon: 'shield-alert', text: PROBLEMS['signed-out'] };
    const [first, second, ...rest] = r.findings;
    const alert: Alert = { ...base, level: r.kind === 'down' ? 'critical' : 'warn', icon: r.kind === 'down' ? 'octagon-alert' : 'triangle-alert' };
    if (first) alert.text = findingTexts(first);
    if (second) alert.detail = each((lang) => `${pick(findingTexts(second), lang)}${rest.length ? ` · +${rest.length}` : ''}`);
    return alert;
  });
}

export const watchSource = defineSource({
  id: 'watch',
  name: L('Azure alerts', 'Avisos de Azure', 'Azure-Hinweise', 'Azure 提醒', 'Azure 提醒'),
  description: L(
    'An alert on every screen when an important Azure environment goes down, and when it recovers. Turn on “Watch for alerts without a widget” to use it.',
    'Un aviso en todas las pantallas cuando un entorno importante de Azure cae, y cuando se recupera. Enciende «Vigilar avisos sin widget» para usarlo.',
    'Ein Hinweis auf jedem Bildschirm, wenn eine wichtige Azure-Umgebung ausfällt und wenn sie sich erholt. Schalte „Ohne Widget auf Hinweise achten“ ein, um es zu nutzen.',
    '当重要的 Azure 环境发生故障以及恢复时，在所有屏幕上提醒。打开“无小组件时也监视提醒”即可使用。',
    '當重要的 Azure 環境發生故障以及恢復時，在所有螢幕上提醒。開啟「無小工具時也監看提醒」即可使用。',
  ),
  sources: [STATUS],
  options: watchOptions,
  intervalMs: 60_000,
  minIntervalMs: 30_000,
  background: true,
  read: async (ctx) => watchStatus(ctx.sources?.[STATUS] as StatusData | undefined, ctx.options, ctx.now, ctx.profile),
  alerts: ({ data, now }) => watchAlerts(data, now),
  demo: (): WatchData => ({ raised: [] }),
});
