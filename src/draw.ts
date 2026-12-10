/**
 * What the widgets paint alike: text cut to fit, the colour of each level
 * and state (from the theme), and the lamp: a disc with a sign in it, so
 * the state reads without colour too (on e-ink, for colour-blind eyes).
 */
import type { Graphics, RenderContext, Theme } from '@kiosko/sdk';
import type { AppStatus, EnvState, Level } from './types.ts';

type Ctx = RenderContext<any, any>;

export interface TextOpts {
  size: number;
  bold?: boolean;
  color?: string;
  align?: 'left' | 'right' | 'center';
  maxW?: number;
}

/** Text with the theme's fonts, cut to fit; returns its width. */
export function text(g: Graphics, ctx: Ctx, s: string, x: number, y: number, o: TextOpts): number {
  const family = o.bold ? ctx.theme.fonts.sansBold : ctx.theme.fonts.sans;
  const opts = { size: o.size, family, color: o.color ?? ctx.theme.colors.ink, ink: true, ...(o.align ? { align: o.align } : {}) };
  const t = o.maxW !== undefined ? ctx.kit.truncate(g, s, Math.max(0, o.maxW), opts) : s;
  if (o.maxW !== undefined && (t === '…' || t === '') && o.maxW < o.size * 1.5) return 0;
  return ctx.kit.drawTracked(g, t, x, y, opts);
}

export function measure(g: Graphics, ctx: Ctx, s: string, size: number, bold = false): number {
  return ctx.kit.measureTracked(g, s, { size, family: bold ? ctx.theme.fonts.sansBold : ctx.theme.fonts.sans, ink: true });
}

/** The colour of a finding's or an app's level. */
export function levelColor(theme: Theme, level: Level | AppStatus['level']): string {
  const c = theme.colors;
  return level === 'alert' ? c.alert : level === 'warn' ? c.warn : level === 'ok' ? c.ok : level === 'stopped' ? c.inkFaint : c.inkDim;
}

export type Lamp = EnvState | 'signed-out';

export function lampColor(theme: Theme, s: Lamp): string {
  const c = theme.colors;
  return s === 'ok' ? c.ok : s === 'warn' ? c.warn : s === 'down' ? c.alert : s === 'signed-out' ? c.info : c.inkFaint;
}

/**
 * A lamp `d` px across at (cx, cy): the state's colour with its sign cut
 * out of it in the background colour: ✓ all good, ! attention, × down,
 * ‖ stopped, ? no sign-in, … no data yet.
 */
export function drawLamp(g: Graphics, ctx: Ctx, cx: number, cy: number, d: number, s: Lamp): void {
  const c = ctx.theme.colors;
  const color = lampColor(ctx.theme, s);
  const r = d / 2;
  g.save();
  // A faint halo for the states that call for the eye, a ring for the calm ones.
  if (s === 'down' || s === 'warn') {
    g.fillStyle = color;
    g.globalAlpha = 0.18;
    g.beginPath();
    g.arc(cx, cy, r * 1.16, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
  }
  g.fillStyle = color;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  const ink = c.bg;
  g.strokeStyle = ink;
  g.fillStyle = ink;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const w = Math.max(1.5, d * 0.11);
  g.lineWidth = w;
  const k = r * 0.46;
  g.beginPath();
  switch (s) {
    case 'ok':
      g.moveTo(cx - k, cy + k * 0.05);
      g.lineTo(cx - k * 0.25, cy + k * 0.72);
      g.lineTo(cx + k, cy - k * 0.62);
      g.stroke();
      break;
    case 'down':
      g.moveTo(cx - k * 0.8, cy - k * 0.8);
      g.lineTo(cx + k * 0.8, cy + k * 0.8);
      g.moveTo(cx + k * 0.8, cy - k * 0.8);
      g.lineTo(cx - k * 0.8, cy + k * 0.8);
      g.stroke();
      break;
    case 'warn':
      g.moveTo(cx, cy - k);
      g.lineTo(cx, cy + k * 0.3);
      g.stroke();
      g.beginPath();
      g.arc(cx, cy + k * 0.9, w * 0.62, 0, Math.PI * 2);
      g.fill();
      break;
    case 'stopped':
      g.moveTo(cx - k * 0.4, cy - k * 0.7);
      g.lineTo(cx - k * 0.4, cy + k * 0.7);
      g.moveTo(cx + k * 0.4, cy - k * 0.7);
      g.lineTo(cx + k * 0.4, cy + k * 0.7);
      g.stroke();
      break;
    case 'signed-out':
      // A question mark: a hook and a dot.
      g.arc(cx, cy - k * 0.35, k * 0.55, Math.PI * 1.1, Math.PI * 2.25);
      g.lineTo(cx, cy + k * 0.25);
      g.stroke();
      g.beginPath();
      g.arc(cx, cy + k * 0.9, w * 0.62, 0, Math.PI * 2);
      g.fill();
      break;
    default:
      for (const dx of [-k * 0.7, 0, k * 0.7]) {
        g.moveTo(cx + dx + w * 0.62, cy);
        g.arc(cx + dx, cy, w * 0.62, 0, Math.PI * 2);
      }
      g.fill();
  }
  g.restore();
}

/** A small dot of a level's colour (rows of the lists). */
export function drawDot(g: Graphics, ctx: Ctx, cx: number, cy: number, d: number, level: Level | AppStatus['level']): void {
  g.save();
  g.fillStyle = levelColor(ctx.theme, level);
  g.beginPath();
  if (level === 'stopped') {
    // Hollow: stopped is not a colour of its own.
    g.strokeStyle = g.fillStyle;
    g.lineWidth = Math.max(1, d * 0.18);
    g.arc(cx, cy, d / 2 - g.lineWidth / 2, 0, Math.PI * 2);
    g.stroke();
  } else {
    g.arc(cx, cy, d / 2, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}
