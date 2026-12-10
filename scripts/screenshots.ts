/**
 * The pictures of the README and the store (docs/*.png), painted by Kiosko's
 * own compositor with the sample data (two made-up environments: production
 * well, pre-production with a web app that restarted and Redis nearly full),
 * at the sizes panels have; a few more with production down, pre-production
 * stopped for the night, and the sign-in expired; and the «Azure» template
 * as a whole page.
 *
 *   node --conditions=source scripts/screenshots.ts
 *   SHOTS=status node --conditions=source scripts/screenshots.ts   # only those whose file starts so
 *   OUT=/tmp/x node --conditions=source scripts/screenshots.ts      # somewhere else than docs/
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Registry, composePage, composeWidget, normalize } from '@kiosko/core';
import { themeById, type PluginDefinition } from '@kiosko/sdk';
import core from '@kiosko/plugin-core';
import plugin from '../src/index.ts';
import { demoStatus, type DemoCase } from '../src/demo.ts';
import { STATUS } from '../src/source.ts';

const now = Date.parse('2026-12-09T11:42:00');
const out = process.env.OUT ?? new URL('../docs/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

/** The plugin with its widgets' sample data swapped for another case. */
function withCase(which: DemoCase): PluginDefinition {
  return { ...plugin, widgets: (plugin.widgets ?? []).map((w) => ({ ...w, demo: () => ({ sources: { [STATUS]: demoStatus(now, which) } }) })) };
}

const registries = new Map<DemoCase, Registry>();
const registryFor = (which: DemoCase) => {
  let r = registries.get(which);
  if (!r) {
    r = new Registry();
    r.add(core);
    r.add(which === 'mixed' ? plugin : withCase(which));
    registries.set(which, r);
  }
  return r;
};

const only = process.env.SHOTS;
// file, widget, width, height, locale, case, title, theme, options
const shots: [string, string, number, number, string, DemoCase, string?, string?, Record<string, unknown>?][] = [
  ['status.png', 'status', 420, 240, 'en', 'mixed', 'Azure'],
  ['status-small.png', 'status', 290, 250, 'es', 'mixed'],
  ['status-esp32.png', 'status', 172, 320, 'es', 'mixed'],
  ['status-bar.png', 'status', 1280, 308, 'en', 'mixed'],
  ['status-down.png', 'status', 420, 240, 'es', 'down', 'Azure'],
  ['status-asleep.png', 'status', 420, 240, 'de', 'asleep'],
  ['status-signed-out.png', 'status', 420, 240, 'en', 'signed-out'],
  ['status-kindle.png', 'status', 600, 800, 'es', 'mixed', undefined, 'ink'],
  ['status-detail.png', 'status', 420, 300, 'en', 'mixed', undefined, undefined, undefined],
  ['apps.png', 'apps', 440, 300, 'en', 'mixed', 'Container apps'],
  ['apps-small.png', 'apps', 240, 120, 'es', 'down'],
  ['alerts.png', 'alerts', 440, 200, 'en', 'down', 'Azure alerts'],
  ['alerts-small.png', 'alerts', 240, 100, 'zh-Hans', 'mixed'],
];
for (const [file, w, width, height, locale, which, title, themeId, options] of shots) {
  if (only && !file.startsWith(only)) continue;
  const theme = themeById(themeId ?? 'midnight');
  const cfg = normalize({ locale, theme: themeId ?? 'midnight' });
  const r =
    file === 'status-detail.png'
      ? detail(cfg, registryFor(which), theme, width, height)
      : composeWidget({ cfg, registry: registryFor(which), theme, type: `azure/${w}`, width, height, now, ...(options ? { options } : {}), ...(title ? { title } : {}) });
  writeFileSync(join(out, file), r.canvas.toBuffer('image/png'));
  console.log(join(out, file));
}

/** The status widget as a tap leaves it on a touch screen: pre-production in detail. */
function detail(cfg: ReturnType<typeof normalize>, registry: Registry, theme: ReturnType<typeof themeById>, width: number, height: number) {
  const inst = { id: 'w', type: 'azure/status', options: {} };
  const page = { id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, gravity: 'none' as const, background: { color: theme.colors.bg }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, widgets: [inst], rotateMs: 0, chrome: 'auto' as const }] };
  return composePage({ cfg, screen: { width, height, pixelShift: { enabled: false, amplitude: 0, periodMs: 1 } }, page: page as never, theme, registry, now, working: true, dataOf: () => undefined, sourcesOf: () => ({}), preview: true, demo: true, demoOptions: true, noShift: true, touch: true, viewOf: () => ({ env: '00000000-0000-4000-8000-0000000000b2' }) } as never);
}

if (only) process.exit(0);

// The «Azure» template, wide, on a 1280×480 panel.
const theme = themeById('midnight');
const cfg = normalize({ locale: 'en', theme: 'midnight' });
const [tpl] = plugin.templates!;
const GRID = 100;
const page = {
  id: 'azure',
  name: 'Azure',
  grid: { cols: GRID, rows: GRID, gap: 0, padding: 0 },
  gravity: 'none' as const,
  background: { color: theme.colors.bg },
  tiles: tpl!.wide.map((t, i) => ({
    id: `t${i}`,
    x: Math.round(t.x * GRID),
    y: Math.round(t.y * GRID),
    w: Math.round(t.w * GRID),
    h: Math.round(t.h * GRID),
    rotateMs: 0,
    chrome: t.chrome ?? ('auto' as const),
    widgets: t.widgets.slice(0, 1).map((x, j) => (typeof x === 'string' ? { id: `w${i}${j}`, type: `azure/${x}`, options: {} } : { id: `w${i}${j}`, type: `azure/${x[0]}`, options: x[1] })),
  })),
};
const r = composePage({ cfg, screen: { width: 1280, height: 480, pixelShift: { enabled: false, amplitude: 0, periodMs: 1 } }, page: page as never, theme, registry: registryFor('mixed'), now, working: true, dataOf: () => undefined, sourcesOf: () => ({}), preview: true, demo: true, noShift: true });
writeFileSync(join(out, 'azure.png'), r.canvas.toBuffer('image/png'));
console.log(join(out, 'azure.png'));
