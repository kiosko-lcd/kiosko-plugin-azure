/**
 * `azure/status`: is everything all right in Azure? A lamp per environment,
 * big enough to read from across the room, its label and state, and the one
 * to three things that are wrong ("api: 12 5xx errors in 15 min",
 * "Redis: memory at 92 %"), with when it was last checked.
 *
 * Environments side by side on a wide tile, one above the other on a tall
 * or small one. Without the Azure CLI's sign-in the lamps say so, instead of
 * a colour that would mean something about the service. On a touch screen
 * a tap on an environment shows all of it: every finding and its apps.
 */
import * as sdk from '@kiosko/sdk';
import { defineWidget, drawMore, listLayout, matchFilter, t, type Graphics, type RenderContext } from '@kiosko/sdk';
import { demoStatus } from './demo.ts';
import { drawDot, drawLamp, measure, text, type Lamp } from './draw.ts';
import { BLINDING, fillT, findingText, PROBLEMS, STATE_WORDS, T } from './format.ts';
import { L, nf } from './i18n.ts';
import { STATUS } from './source.ts';
import type { AppStatus, EnvStatus, Finding, StatusData } from './types.ts';

const can = (c: string) => !!(sdk as { hasCapability?: (c: string) => boolean }).hasCapability?.(c);

export const envFilter = () =>
  t.filter({
    label: L('Environments', 'Entornos', 'Umgebungen', '环境', '環境'),
    help: L('Their labels (PRO, PRE…). Empty: all.', 'Sus etiquetas (PRO, PRE…). Vacío: todos.', 'Ihre Kürzel (PRO, PRE …). Leer: alle.', '环境标签（PRO、PRE…）。留空：全部。', '環境標籤（PRO、PRE…）。留空：全部。'),
    choices: { source: STATUS, list: 'labels' },
  });

const statusOpts = t.object({
  environments: envFilter(),
  showChecked: t.boolean({ default: true, label: L('Show when it was checked', 'Mostrar cuándo se comprobó', 'Zeigen, wann geprüft wurde', '显示检查时间', '顯示檢查時間') }),
});
type Opts = sdk.Infer<typeof statusOpts>;
type View = { env: string } | null | undefined;
type Ctx = RenderContext<Opts, unknown>;
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const statusOf = (sources: Record<string, unknown>) => sources[STATUS] as StatusData | undefined;
export const envsShown = (data: StatusData | undefined, filter: string[]) => (data?.envs ?? []).filter((e) => matchFilter([e.label, e.name], filter));

/** The lamp of an environment: its state, or the sign-in's when there is none. */
export const lampOf = (data: StatusData, env: EnvStatus): Lamp => (data.problem && BLINDING.includes(data.problem) ? 'signed-out' : env.state);

/** The cells' grid: the one whose cells are closest to a lamp-and-text shape (about 3 wide to 1 tall). */
export function cells(area: Rect, n: number): Rect[] {
  if (n <= 0) return [];
  let best = { cols: 1, rows: n, score: Infinity };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const aspect = area.w / cols / (area.h / rows);
    const score = Math.abs(Math.log(aspect / 3)) + (cols * rows - n) * 0.35;
    if (score < best.score) best = { cols, rows, score };
  }
  const w = area.w / best.cols;
  const h = area.h / best.rows;
  return Array.from({ length: n }, (_, i) => ({ x: area.x + (i % best.cols) * w, y: area.y + Math.floor(i / best.cols) * h, w, h }));
}

/** The footer's height, and the room left above it. */
function split(ctx: Ctx, data: StatusData): { area: Rect; foot: number } {
  const { box } = ctx;
  const small = Math.max(9, Math.min(15, box.h * 0.065, box.w * 0.05));
  const note = data.problem && !BLINDING.includes(data.problem);
  const foot = (ctx.options.showChecked && box.h >= 90) || note ? small * 1.6 : 0;
  return { area: { x: box.x, y: box.y, w: box.w, h: box.h - foot }, foot };
}

/** The lines under the state: what is wrong, or a calm summary. */
function linesOf(ctx: Ctx, data: StatusData, env: EnvStatus): { s: string; color: string }[] {
  const c = ctx.theme.colors;
  if (data.problem && BLINDING.includes(data.problem)) return [{ s: ctx.t(PROBLEMS[data.problem]), color: c.info }];
  const shown = env.findings.filter((f) => f.level !== 'info' || env.state === 'stopped' || env.state === 'ok');
  if (env.state === 'ok' || env.state === 'stopped' || env.state === 'unknown') {
    const calm = env.apps.length
      ? fillT(T.apps, ctx.locale, { n: nf(ctx.locale).format(env.running), m: nf(ctx.locale).format(env.apps.length) })
      : env.findings.find((f) => f.kind === 'empty' || f.kind === 'not-found')
        ? findingText(env.findings.find((f) => f.kind === 'empty' || f.kind === 'not-found')!, ctx.locale)
        : fillT(T.resources, ctx.locale, { n: nf(ctx.locale).format(env.resources) });
    return env.state === 'unknown' ? [] : [{ s: calm, color: c.inkDim }];
  }
  return shown.map((f) => ({ s: findingText(f, ctx.locale), color: f.level === 'alert' ? c.alert : f.level === 'warn' ? c.warn : c.inkDim }));
}

function stateWord(ctx: Ctx, data: StatusData, lamp: Lamp): string {
  if (lamp === 'signed-out') return ctx.t(data.problem === 'no-az' ? STATE_WORDS['no-az'] : STATE_WORDS['signed-out']);
  return ctx.t(STATE_WORDS[lamp]);
}

/** One environment in its cell: lamp, label and state, and up to three lines. */
function paintCell(g: Graphics, ctx: Ctx, data: StatusData, env: EnvStatus, r: Rect): void {
  const c = ctx.theme.colors;
  const lamp = lampOf(data, env);
  const pad = Math.max(3, Math.min(r.w, r.h) * 0.06);
  const inner = { x: r.x + pad, y: r.y + pad, w: r.w - pad * 2, h: r.h - pad * 2 };
  const lines = linesOf(ctx, data, env);
  const word = stateWord(ctx, data, lamp);
  const tall = inner.w / inner.h < 1.35;
  // The lamp: at the left, as tall as the cell allows (a third of a tall cell's height).
  const d = Math.max(14, tall ? Math.min(inner.h * 0.36, inner.w * 0.4) : Math.min(inner.h * 0.8, inner.w * 0.3));
  drawLamp(g, ctx, inner.x + d / 2, inner.y + (tall ? d / 2 : Math.min(inner.h / 2, d / 2 + inner.h * 0.08)), d, lamp);
  const gap = d * 0.22;
  const head = { x: inner.x + d + gap, y: inner.y, w: inner.w - d - gap, h: tall ? d : inner.h };
  // Label big, state beside it if it fits, else under it.
  const labelSize0 = Math.min(head.h * (tall ? 0.62 : 0.34), head.w / Math.max(2.2, env.label.length * 0.68));
  const labelSize = Math.max(10, labelSize0);
  const stateSize = Math.max(9, labelSize * 0.48);
  const labelW = measure(g, ctx, env.label, labelSize, true);
  const wordW = measure(g, ctx, word, stateSize, true);
  const beside = labelW + stateSize * 0.7 + wordW <= head.w;
  // In a tall cell the lines have what the lamp leaves: they grow into it.
  const lineSize = Math.max(8, Math.min(stateSize * 0.95, tall ? inner.w / 11 : head.w / 15, 26), tall ? Math.min(inner.w / 15, (inner.h - d) / 5) : 0);
  // Lines that fit under the head (wide cell: in the text column; tall cell: under the lamp, the whole width).
  const headH = beside ? labelSize * 1.12 : labelSize * 1.05 + stateSize * 1.25;
  const body = tall ? { x: inner.x, y: inner.y + d + gap * 0.6, w: inner.w, h: inner.h - d - gap * 0.6 } : { x: head.x, y: head.y + headH, w: head.w, h: inner.h - headH };
  const fitLines = Math.max(0, Math.min(3, Math.floor(body.h / (lineSize * 1.32))));
  // Centre the head and the lines it keeps, in a wide cell; at the top, in a tall one.
  const used = headH + fitLines * lineSize * 1.32;
  const top = tall ? head.y + Math.max(0, (d - headH) / 2) : head.y + Math.max(0, (inner.h - Math.min(used, inner.h)) / 2);
  let y = top + labelSize * 0.92;
  const lw = text(g, ctx, env.label, head.x, y, { size: labelSize, bold: true, color: c.ink, maxW: head.w });
  if (beside) text(g, ctx, word, head.x + lw + stateSize * 0.7, y, { size: stateSize, bold: true, color: lamp === 'ok' ? c.ok : lamp === 'stopped' || lamp === 'unknown' ? c.inkDim : lamp === 'signed-out' ? c.info : lamp === 'down' ? c.alert : c.warn, maxW: head.w - lw - stateSize * 0.7 });
  else {
    y += stateSize * 1.25;
    text(g, ctx, word, head.x, y, { size: stateSize, bold: true, color: lamp === 'ok' ? c.ok : lamp === 'down' ? c.alert : lamp === 'warn' ? c.warn : lamp === 'signed-out' ? c.info : c.inkDim, maxW: head.w });
  }
  if (!fitLines || !lines.length) return;
  let ly = tall ? body.y + lineSize : top + headH + lineSize * 1.05;
  const showN = lines.length > fitLines ? Math.max(1, fitLines - 1) : lines.length;
  for (const l of lines.slice(0, showN)) {
    text(g, ctx, l.s, body.x, ly, { size: lineSize, color: l.color, maxW: body.w });
    ly += lineSize * 1.32;
  }
  if (lines.length > showN) text(g, ctx, fillT(T.more, ctx.locale, { n: nf(ctx.locale).format(lines.length - showN) }), body.x, ly, { size: lineSize * 0.9, color: c.inkFaint, maxW: body.w });
}

/** The footer: when it was checked, or what keeps it from being fresh. */
function paintFoot(g: Graphics, ctx: Ctx, data: StatusData, foot: number): void {
  if (!foot) return;
  const { box } = ctx;
  const c = ctx.theme.colors;
  const size = foot / 1.6;
  const y = box.y + box.h - size * 0.35;
  const problem = data.problem && !BLINDING.includes(data.problem) ? ctx.t(PROBLEMS[data.problem]) : '';
  const when = data.okAt ? (problem ? fillT(T.stale, ctx.locale, { ago: ctx.fmt.ago(data.okAt) }) : fillT(T.checked, ctx.locale, { time: ctx.fmt.time(data.okAt) })) : '';
  if (problem) {
    const w = text(g, ctx, problem, box.x, y, { size, color: c.warn, maxW: box.w * (when ? 0.6 : 1) });
    if (when) text(g, ctx, when, box.x + box.w, y, { size, color: c.inkFaint, align: 'right', maxW: box.w - w - size });
  } else if (when && ctx.options.showChecked) text(g, ctx, when, box.x, y, { size, color: c.inkFaint, maxW: box.w });
}

/* ---------- the detail of one environment (a tap) ---------- */

type Item = { kind: 'finding'; f: Finding } | { kind: 'app'; a: AppStatus };

function appLine(ctx: Ctx, a: AppStatus): string {
  const parts: string[] = [];
  const n = (x: number) => nf(ctx.locale).format(x);
  if (a.level === 'stopped') parts.push(ctx.t(STATE_WORDS.stopped));
  else {
    if (a.replicas !== undefined) parts.push(a.minReplicas ? `${n(a.replicas)}/${n(a.minReplicas)}` : n(a.replicas));
    if (a.errors) parts.push(`${n(a.errors)} 5xx`);
    if (a.restarts) parts.push(`${n(a.restarts)}↻`);
  }
  return parts.join(' · ');
}

function paintDetail(g: Graphics, ctx: Ctx, data: StatusData, env: EnvStatus): void {
  const { box } = ctx;
  const c = ctx.theme.colors;
  const lamp = lampOf(data, env);
  const head = Math.max(14, Math.min(34, box.h * 0.14, box.w * 0.09));
  // The halo of a red or amber lamp reaches 1.16 times its radius: inside the box too.
  const r = head * 0.58;
  drawLamp(g, ctx, box.x + r, box.y + r, head, lamp);
  const lx = box.x + r * 2 + head * 0.25;
  const lw = text(g, ctx, env.label, lx, box.y + head * 0.88, { size: head * 0.85, bold: true, color: c.ink });
  text(g, ctx, stateWord(ctx, data, lamp), lx + lw + head * 0.4, box.y + head * 0.88, { size: head * 0.5, bold: true, color: c.inkDim, maxW: box.x + box.w - lx - lw - head * 0.4 });
  const hint = ctx.touch ? head * 0.45 : 0;
  const area = { x: box.x, y: box.y + head * 1.45, w: box.w, h: box.h - head * 1.45 - (hint ? hint * 1.6 : 0) };
  const items: Item[] = [...env.findings.map((f): Item => ({ kind: 'finding', f })), ...env.apps.map((a): Item => ({ kind: 'app', a }))];
  if (!items.length) {
    text(g, ctx, ctx.t(T.allOk), area.x, area.y + head * 0.6, { size: head * 0.5, color: c.inkDim, maxW: area.w });
  } else {
    const plan = listLayout(area, items.length, { rows: 0 }, { sizes: { 'one-line': { min: 16, max: 34 } } });
    plan.rows.forEach((row, i) => {
      const it = items[i]!;
      const size = plan.textSize;
      const y = row.y + plan.rowH / 2 + size * 0.36;
      if (it.kind === 'finding') {
        drawDot(g, ctx, row.x + size * 0.4, row.y + plan.rowH / 2, size * 0.55, it.f.level);
        text(g, ctx, findingText(it.f, ctx.locale), row.x + size * 1.1, y, { size, color: it.f.level === 'info' ? c.inkDim : c.ink, maxW: row.w - size * 1.1 });
      } else {
        drawDot(g, ctx, row.x + size * 0.4, row.y + plan.rowH / 2, size * 0.55, it.a.level);
        const right = appLine(ctx, it.a);
        const rw = right ? text(g, ctx, right, row.x + row.w, y, { size: size * 0.9, color: c.inkDim, align: 'right', maxW: row.w * 0.5 }) : 0;
        text(g, ctx, it.a.short, row.x + size * 1.1, y, { size, bold: true, color: c.ink, maxW: row.w - size * 1.1 - rw - size });
      }
    });
    drawMore(g, ctx, plan, { indent: 0 });
  }
  if (hint) text(g, ctx, ctx.t(T.tapBack), box.x + box.w / 2, box.y + box.h - hint * 0.4, { size: hint, color: c.inkFaint, align: 'center', maxW: box.w });
}

export const status = defineWidget({
  id: 'status',
  name: L('Azure status', 'Estado de Azure', 'Azure-Status', 'Azure 状态', 'Azure 狀態'),
  description: L(
    'Is everything all right in Azure? A lamp per environment that reads from across the room (all good, attention, down, stopped, signed out) and the one to three things that are wrong.',
    '¿Está todo bien en Azure? Un semáforo por entorno que se lee desde lejos (todo bien, atención, caído, parado, sin sesión) y las una a tres cosas que fallan.',
    'Ist in Azure alles in Ordnung? Eine Ampel pro Umgebung, die man von Weitem liest (alles gut, Achtung, Ausfall, gestoppt, abgemeldet), und die ein bis drei Dinge, die nicht stimmen.',
    'Azure 一切正常吗？每个环境一个远处也能看清的指示灯（正常、需注意、故障、已停止、未登录），以及出问题的一到三件事。',
    'Azure 一切正常嗎？每個環境一個遠處也能看清的指示燈（正常、需注意、故障、已停止、未登入），以及出問題的一到三件事。',
  ),
  icon: 'cloud',
  category: 'dev',
  tags: ['azure', 'cloud', 'status', 'health', 'monitoring'],
  size: { min: { w: 160, h: 100 }, preferred: { w: 420, h: 240 } },
  options: statusOpts,
  sources: [STATUS],
  // "data from 5 min ago" moves on with the clock.
  redraw: 'minute',
  urgent: ({ sources, options }) => {
    const data = statusOf(sources);
    return !!data && !(data.problem && BLINDING.includes(data.problem)) && envsShown(data, options.environments).some((e) => e.important && e.state === 'down');
  },
  idle: ({ sources, options }) => {
    const data = statusOf(sources);
    return !!data && !data.problem && envsShown(data, options.environments).every((e) => e.state === 'ok' || e.state === 'stopped');
  },
  ...(can('touch')
    ? {
        viewMs: 60_000,
        tap: (ctx: sdk.TapContext<Opts, unknown, View>) => {
          if (ctx.view) return { view: null };
          const data = statusOf(ctx.sources);
          const envs = envsShown(data, ctx.options.environments);
          if (!data || !envs.length) return { pass: true };
          const { area } = split(ctx as unknown as Ctx, data);
          const i = cells(area, envs.length).findIndex((r) => ctx.event.x >= r.x && ctx.event.x < r.x + r.w && ctx.event.y >= r.y && ctx.event.y < r.y + r.h);
          const env = envs[Math.max(0, i)]!;
          return { view: { env: env.key } };
        },
      }
    : {}),
  render(g, ctx) {
    const data = statusOf(ctx.sources);
    if (!data) return;
    const c = ctx.theme.colors;
    const envs = envsShown(data, ctx.options.environments);
    const view = ctx.view as View;
    const chosen = view ? envs.find((e) => e.key === view.env) : undefined;
    if (chosen) return paintDetail(g, ctx, data, chosen);
    const { area, foot } = split(ctx, data);
    if (!envs.length) {
      // No environment to show: the sign-in's lamp if that is why, else a word.
      const blind = data.problem && BLINDING.includes(data.problem);
      const fake: EnvStatus = { key: '-', label: 'Azure', name: 'Azure', important: false, state: 'unknown', findings: [], apps: [], alerts: [], resources: 0, running: 0 };
      if (blind || data.problem) paintCell(g, ctx, data, fake, area);
      else text(g, ctx, ctx.t(T.noEnvs), area.x + area.w / 2, area.y + area.h / 2, { size: Math.max(10, Math.min(20, area.h * 0.12)), color: c.inkDim, align: 'center', maxW: area.w });
    } else {
      const rects = cells(area, envs.length);
      envs.forEach((e, i) => paintCell(g, ctx, data, e, rects[i]!));
    }
    paintFoot(g, ctx, data, foot);
  },
  demo: ({ now }) => ({ sources: { [STATUS]: demoStatus(now) } }),
});
