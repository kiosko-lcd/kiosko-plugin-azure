/**
 * `azure/apps`: the container apps of each environment, the ones in trouble
 * first: a dot of their state, the environment, the app, and its replicas,
 * 5xx answers and restarts of the last 15 minutes; with room, its state,
 * its revision's health and how many answers it gave.
 */
import { defineWidget, drawEmpty, drawMore, listLayout, listOptions, t, type Graphics, type Infer, type RenderContext } from '@kiosko/sdk';
import { demoStatus } from './demo.ts';
import { drawDot, measure, text } from './draw.ts';
import { BLINDING, PROBLEMS, STATE_WORDS, T } from './format.ts';
import { L, nf } from './i18n.ts';
import { STATUS } from './source.ts';
import { envFilter, envsShown, statusOf } from './status-widget.ts';
import type { AppStatus, StatusData } from './types.ts';

const appsOpts = t.object({
  ...listOptions({ layouts: ['one-line', 'detailed'] }),
  environments: envFilter(),
  onlyProblems: t.boolean({ default: false, label: L('Only the ones in trouble', 'Solo las que tienen problemas', 'Nur die mit Problemen', '只显示有问题的', '只顯示有問題的') }),
});
type Opts = Infer<typeof appsOpts>;
type Ctx = RenderContext<Opts, unknown>;

interface Row {
  env: string;
  app: AppStatus;
}

const RANK: Record<AppStatus['level'], number> = { alert: 0, warn: 1, info: 2, ok: 3, stopped: 4 };

export function appRows(data: StatusData | undefined, o: Pick<Opts, 'environments' | 'onlyProblems'>): Row[] {
  const envs = envsShown(data, o.environments);
  const rows = envs.flatMap((e) => e.apps.map((app) => ({ env: e.label, app })));
  return rows.filter((r) => !o.onlyProblems || r.app.level === 'alert' || r.app.level === 'warn').sort((a, b) => RANK[a.app.level] - RANK[b.app.level]);
}

const W = {
  requests: L('{n} requests', '{n} peticiones', '{n} Anfragen', '{n} 个请求', '{n} 個請求'),
  revision: L('revision {s}', 'revisión {s}', 'Revision {s}', '修订版 {s}', '修訂版 {s}'),
};

function paintRow(g: Graphics, ctx: Ctx, r: Row, row: { x: number; y: number; w: number; h: number }, detailed: boolean, size: number, detail: number, showEnv: boolean): void {
  const c = ctx.theme.colors;
  const a = r.app;
  const n = (x: number) => nf(ctx.locale).format(x);
  const y1 = detailed ? row.y + size * 1.1 : row.y + row.h / 2 + size * 0.36;
  drawDot(g, ctx, row.x + size * 0.4, y1 - size * 0.36, size * 0.62, a.level);
  let x = row.x + size * 1.15;
  if (showEnv) x += text(g, ctx, r.env, x, y1, { size: size * 0.78, bold: true, color: c.inkFaint }) + size * 0.45;
  // Right: the numbers that matter, coloured only when they are wrong.
  const bits: { s: string; color: string }[] = [];
  if (a.level === 'stopped') bits.push({ s: ctx.t(STATE_WORDS.stopped), color: c.inkFaint });
  else {
    if (a.restarts) bits.push({ s: `${n(a.restarts)}↻`, color: a.level === 'ok' ? c.inkDim : c.warn });
    if (a.errors) bits.push({ s: `${n(a.errors)} 5xx`, color: a.level === 'alert' ? c.alert : a.level === 'warn' ? c.warn : c.inkDim });
    if (a.replicas !== undefined) bits.push({ s: a.minReplicas ? `${n(a.replicas)}/${n(a.minReplicas)}` : n(a.replicas), color: a.minReplicas && a.replicas < a.minReplicas ? c.warn : c.inkDim });
  }
  let right = row.x + row.w;
  for (const b of bits) {
    const w = measure(g, ctx, b.s, size * 0.9);
    if (right - w < x + size * 3) break;
    text(g, ctx, b.s, right, y1, { size: size * 0.9, color: b.color, align: 'right' });
    right -= w + size * 0.7;
  }
  text(g, ctx, a.short, x, y1, { size, bold: true, color: a.level === 'stopped' ? c.inkDim : c.ink, maxW: right - x - size * 0.4 });
  if (detailed) {
    const parts: string[] = [];
    if (a.running) parts.push(a.running);
    if (a.revisionHealth) parts.push(ctx.t(W.revision).replace('{s}', a.revisionHealth));
    if (a.requests !== undefined) parts.push(ctx.t(W.requests).replace('{n}', n(a.requests)));
    const line = parts.join(' · ');
    if (line) text(g, ctx, line, row.x + size * 1.15, y1 + detail * 1.35, { size: detail, color: c.inkDim, maxW: row.w - size * 1.15 });
  }
}

export const apps = defineWidget({
  id: 'apps',
  name: L('Container apps', 'Container apps', 'Container Apps', '容器应用', '容器應用程式'),
  description: L(
    'The container apps of each Azure environment, the ones in trouble first: replicas, 5xx errors and restarts in the last 15 minutes.',
    'Las container apps de cada entorno de Azure, primero las que tienen problemas: réplicas, errores 5xx y reinicios de los últimos 15 minutos.',
    'Die Container Apps jeder Azure-Umgebung, die mit Problemen zuerst: Replikate, 5xx-Fehler und Neustarts der letzten 15 Minuten.',
    '各个 Azure 环境中的容器应用，有问题的排在前面：副本数、最近 15 分钟的 5xx 错误和重启次数。',
    '各個 Azure 環境中的容器應用程式，有問題的排在前面：副本數、最近 15 分鐘的 5xx 錯誤和重啟次數。',
  ),
  icon: 'boxes',
  category: 'dev',
  tags: ['azure', 'cloud', 'container-apps', 'monitoring'],
  size: { min: { w: 200, h: 90 }, preferred: { w: 440, h: 300 } },
  options: appsOpts,
  sources: [STATUS],
  empty: ({ sources, options }) => {
    const data = statusOf(sources);
    return !!data && !data.problem && appRows(data, options).length === 0;
  },
  render(g, ctx) {
    const data = statusOf(ctx.sources);
    if (!data) return;
    const c = ctx.theme.colors;
    const { box } = ctx;
    const rows = appRows(data, ctx.options);
    const small = Math.max(8, Math.min(13, box.h * 0.055));
    const note = data.problem ? ctx.t(PROBLEMS[data.problem]) : '';
    const foot = note ? small * 1.5 : 0;
    if (!rows.length) {
      if (data.problem && BLINDING.includes(data.problem)) drawEmpty(g, ctx, note);
      else drawEmpty(g, ctx, ctx.t(T.noApps));
      return;
    }
    const showEnv = new Set(rows.map((r) => r.env)).size > 1;
    const h = box.h - foot;
    // On a wide bar, side by side: rows across all of it leave the numbers far from their app.
    const cols = ctx.options.rows ? 1 : Math.max(1, Math.min(rows.length, Math.floor(box.w / 400), Math.round(box.w / (h * 1.6))));
    const per = Math.ceil(rows.length / cols);
    const gutter = cols > 1 ? h * 0.12 : 0;
    const w = (box.w - gutter * (cols - 1)) / cols;
    for (let k = 0; k < cols; k++) {
      const list = rows.slice(k * per, (k + 1) * per);
      const plan = listLayout({ x: box.x + k * (w + gutter), y: box.y, w, h }, list.length, ctx.options, {
        sizes: { 'one-line': { min: 20, max: 42 }, detailed: { min: 38, max: 72 } },
        auto: (b, n) => (b.h / (cols > 1 ? per : n) >= 46 && b.w >= 300 ? 'detailed' : 'one-line'),
        minRows: cols > 1 ? per : 1,
      });
      plan.rows.forEach((row, i) => paintRow(g, ctx, list[i]!, { ...row, h: plan.rowH }, plan.layout === 'detailed', plan.textSize, plan.detailSize, showEnv));
      drawMore(g, ctx, plan, { indent: 0 });
    }
    if (note) text(g, ctx, note, box.x, box.y + box.h - small * 0.3, { size: small, color: c.warn, maxW: box.w });
  },
  demo: ({ now }) => ({ sources: { [STATUS]: demoStatus(now) } }),
});
