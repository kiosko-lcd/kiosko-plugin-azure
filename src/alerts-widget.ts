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

function paintRow(g: Graphics, ctx: Ctx, r: Row, row: { x: number; y: number; w: number; h: number }, detailed: boolean, size: number, detail: number, showEnv: boolean): void {
  const c = ctx.theme.colors;
  const a = r.alert;
  const y1 = detailed ? row.y + size * 1.1 : row.y + row.h / 2 + size * 0.36;
  // The severity as a chip of its level's colour, the text in the background's.
  const sev = `Sev${a.severity}`;
  const cs = size * 0.72;
  const cw = measure(g, ctx, sev, cs, true) + cs * 0.8;
  const ch = cs * 1.35;
  g.save();
  g.fillStyle = a.level === 'info' ? c.surfaceEdge : levelColor(ctx.theme, a.level);
  g.beginPath();
  g.roundRect(row.x, y1 - size * 0.36 - ch / 2, cw, ch, ch * 0.3);
  g.fill();
  g.restore();
  text(g, ctx, sev, row.x + cw / 2, y1 - size * 0.36 + cs * 0.36, { size: cs, bold: true, color: a.level === 'info' ? c.inkDim : c.bg, align: 'center' });
  let x = row.x + cw + size * 0.5;
  if (showEnv) x += text(g, ctx, r.env, x, y1, { size: size * 0.78, bold: true, color: c.inkFaint }) + size * 0.45;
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
    const plan = listLayout(box, rows.length, ctx.options, {
      sizes: { 'one-line': { min: 20, max: 40 }, detailed: { min: 38, max: 68 } },
      auto: (b, n) => (b.h / n >= 44 && b.w >= 300 ? 'detailed' : 'one-line'),
    });
    const showEnv = new Set(rows.map((r) => r.env)).size > 1 || envsShown(data, ctx.options.environments).length > 1;
    plan.rows.forEach((row, i) => paintRow(g, ctx, rows[i]!, { ...row, h: plan.rowH }, plan.layout === 'detailed', plan.textSize, plan.detailSize, showEnv));
    drawMore(g, ctx, plan, { indent: 0 });
  },
  demo: ({ now }) => ({ sources: { [STATUS]: demoStatus(now) } }),
});
