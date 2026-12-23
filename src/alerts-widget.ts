/**
 * `azure/alerts`: the Azure Monitor alerts firing now, the most severe
 * first: their severity, environment and rule, what they are about and for
 * how long. Stateless ones (logs, activity log), which stay "fired" until
 * someone closes them, only for as long as the source counts them.
 * Nothing to show when none fire: it passes its turn.
 */
import { defineWidget, drawEmpty, drawMore, listLayout, listOptions, t, type Graphics, type Infer, type RenderContext } from '@kiosko/sdk';
import { demoStatus } from './demo.ts';
import { levelColor, measure, text } from './draw.ts';
import { BLINDING, PROBLEMS, T } from './format.ts';
import { L } from './i18n.ts';
import { STATUS } from './source.ts';
import { envFilter, envsShown, statusOf } from './status-widget.ts';
import type { FiredAlert, StatusData } from './types.ts';

const alertsOpts = t.object({
  ...listOptions({ layouts: ['one-line', 'detailed'] }),
  environments: envFilter(),
});
type Opts = Infer<typeof alertsOpts>;
type Ctx = RenderContext<Opts, unknown>;

interface Row {
  env: string;
  alert: FiredAlert;
}

export function alertRows(data: StatusData | undefined, o: Pick<Opts, 'environments'>): Row[] {
  return envsShown(data, o.environments)
    .flatMap((e) => e.alerts.map((alert) => ({ env: e.label, alert })))
    .sort((a, b) => a.alert.severity - b.alert.severity || b.alert.since - a.alert.since);
}

/** The severity as a chip of its level's colour, the text in the background's. Returns its width. */
function paintChip(g: Graphics, ctx: Ctx, a: FiredAlert, x: number, cy: number, size: number): number {
  const c = ctx.theme.colors;
  const sev = `Sev${a.severity}`;
  const w = measure(g, ctx, sev, size, true) + size * 0.8;
  const h = size * 1.35;
  g.save();
  g.fillStyle = a.level === 'info' ? c.surfaceEdge : levelColor(ctx.theme, a.level);
  g.beginPath();
  g.roundRect(x, cy - h / 2, w, h, h * 0.3);
  g.fill();
  g.restore();
  text(g, ctx, sev, x + w / 2, cy + size * 0.36, { size, bold: true, color: a.level === 'info' ? c.inkDim : c.bg, align: 'center' });
  return w;
}

/** Rows this tall are cards: the rule on a line of its own, as big as fits. */
const CARD_H = 76;

/** Alerts with room to spare, all at the same size: severity, environment and how long; the rule; what it is about. */
function paintCards(g: Graphics, ctx: Ctx, rows: Row[], at: { x: number; y: number; w: number; h: number }[], showEnv: boolean): void {
  const c = ctx.theme.colors;
  const { w, h } = at[0]!;
  const widest = Math.max(...rows.map((r) => measure(g, ctx, r.alert.rule, 100, true))) / 100;
  // The rule shrinks to fit whole, down to a point where cutting it reads better.
  const size = Math.min(h * 0.3, Math.max(w / widest, w * 0.07));
  const head = Math.min(h * 0.17, w * 0.07);
  const detail = Math.min(h * 0.15, w * 0.06);
  const block = head * 1.35 + size * 1.25 + detail * 1.35;
  rows.forEach((r, i) => {
    const row = at[i]!;
    const a = r.alert;
    const top = row.y + (h - block) / 2;
    const cy = top + head * 0.675;
    const base = cy + head * 0.36;
    const x = row.x + paintChip(g, ctx, a, row.x, cy, head * 0.9) + head * 0.5;
    const ew = showEnv ? text(g, ctx, r.env, x, base, { size: head, bold: true, color: c.inkDim, maxW: w * 0.4 }) : 0;
    if (a.since) text(g, ctx, ctx.fmt.ago(a.since, { suffix: false }), row.x + w, base, { size: head, color: c.inkDim, align: 'right', maxW: row.x + w - x - ew - head * 0.5 });
    text(g, ctx, a.rule, row.x, top + head * 1.35 + size, { size, bold: true, color: c.ink, maxW: w });
    const line = [a.target, a.service].filter(Boolean).join(' · ');
    if (line) text(g, ctx, line, row.x, top + head * 1.35 + size * 1.25 + detail, { size: detail, color: c.inkDim, maxW: w });
  });
}

function paintRow(g: Graphics, ctx: Ctx, r: Row, row: { x: number; y: number; w: number; h: number }, detailed: boolean, size: number, detail: number, showEnv: boolean): void {
  const c = ctx.theme.colors;
  const a = r.alert;
  const y1 = detailed ? row.y + size * 1.1 : row.y + row.h / 2 + size * 0.36;
  const cw = paintChip(g, ctx, a, row.x, y1 - size * 0.36, size * 0.72);
  let x = row.x + cw + size * 0.5;
  // The environment, unless it would leave the rule with a letter or two.
  const envW = showEnv ? measure(g, ctx, r.env, size * 0.78, true) + size * 0.45 : 0;
  if (showEnv && row.x + row.w - x - envW >= Math.min(measure(g, ctx, a.rule, size, true), size * 4)) x += text(g, ctx, r.env, x, y1, { size: size * 0.78, bold: true, color: c.inkFaint }) + size * 0.45;
  // How long, at the right, unless the rule's name needs the room.
  const ago = a.since ? ctx.fmt.ago(a.since, { suffix: false }) : '';
  const agoW = ago ? measure(g, ctx, ago, size * 0.85) : 0;
  const room = row.x + row.w - x;
  const showAgo = ago && room - agoW - size * 0.6 >= Math.min(measure(g, ctx, a.rule, size, true), size * 6);
  if (showAgo) text(g, ctx, ago, row.x + row.w, y1, { size: size * 0.85, color: c.inkDim, align: 'right' });
  text(g, ctx, a.rule, x, y1, { size, bold: true, color: c.ink, maxW: room - (showAgo ? agoW + size * 0.6 : 0) });
  if (detailed) {
    const line = [a.target, a.service].filter(Boolean).join(' · ');
    if (line) text(g, ctx, line, row.x + cw + size * 0.5, y1 + detail * 1.35, { size: detail, color: c.inkDim, maxW: row.w - cw - size * 0.5 });
  }
}

export const alerts = defineWidget({
  id: 'alerts',
  name: L('Azure alerts', 'Alertas de Azure', 'Azure-Alarme', 'Azure 警报', 'Azure 警報'),
  description: L(
    'The Azure Monitor alerts firing now, the most severe first: severity, environment, rule, what it is about and for how long.',
    'Las alertas de Azure Monitor disparadas ahora, las más graves primero: severidad, entorno, regla, sobre qué y desde hace cuánto.',
    'Die gerade ausgelösten Azure-Monitor-Alarme, die schwersten zuerst: Schweregrad, Umgebung, Regel, worum es geht und seit wann.',
    '当前触发的 Azure Monitor 警报，最严重的排在前面：严重级别、环境、规则、涉及对象和持续时间。',
    '目前觸發的 Azure Monitor 警報，最嚴重的排在前面：嚴重等級、環境、規則、涉及對象和持續時間。',
  ),
  icon: 'bell-ring',
  category: 'dev',
  tags: ['azure', 'cloud', 'alerts', 'monitoring'],
  size: { min: { w: 220, h: 80 }, preferred: { w: 440, h: 200 } },
  options: alertsOpts,
  sources: [STATUS],
  // "for 12 min" moves on with the clock.
  redraw: 'minute',
  empty: ({ sources, options }) => {
    const data = statusOf(sources);
    return !!data && !(data.problem && BLINDING.includes(data.problem)) && alertRows(data, options).length === 0;
  },
  render(g, ctx) {
    const data = statusOf(ctx.sources);
    if (!data) return;
    const { box } = ctx;
    const rows = alertRows(data, ctx.options);
    if (!rows.length) return drawEmpty(g, ctx, data.problem && BLINDING.includes(data.problem) ? ctx.t(PROBLEMS[data.problem]) : ctx.t(T.noAlerts));
    // One or two alerts fill the tile, in its middle, short of a tower.
    const n = ctx.options.rows || rows.length;
    const max = Math.max(68, box.w * 0.6);
    const h = ctx.options.layout === 'one-line' ? box.h : Math.min(box.h, n * max);
    const y = box.y + (n <= 2 ? (box.h - h) / 2 : 0);
    const plan = listLayout({ ...box, y, h }, rows.length, ctx.options, {
      sizes: { 'one-line': { min: 20, max: 40 }, detailed: { min: 38, max } },
      auto: (b, k) => ((b.h / k >= 44 && b.w >= 300) || b.h / k >= CARD_H ? 'detailed' : 'one-line'),
    });
    const showEnv = new Set(rows.map((r) => r.env)).size > 1 || envsShown(data, ctx.options.environments).length > 1;
    if (plan.layout === 'detailed' && plan.rowH >= CARD_H) {
      paintCards(g, ctx, rows.slice(0, plan.shown), plan.rows, showEnv);
      return drawMore(g, ctx, plan, { indent: 0 });
    }
    plan.rows.forEach((row, i) => paintRow(g, ctx, rows[i]!, { ...row, h: plan.rowH }, plan.layout === 'detailed', plan.textSize, plan.detailSize, showEnv));
    drawMore(g, ctx, plan, { indent: 0 });
  },
  demo: ({ now }) => ({ sources: { [STATUS]: demoStatus(now) } }),
});
