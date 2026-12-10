import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import type { Field } from '@kiosko/sdk';
import plugin from './index.ts';
import { AGENT, VERSION } from './version.ts';

const json = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));

test('one version everywhere: package.json, the manifest, the plugin and its User-Agent', () => {
  const pkg = json('package.json');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(plugin.version, pkg.version);
  assert.equal(json('kiosko-manifest.json').version, pkg.version);
  assert.equal(VERSION, pkg.version);
  assert.equal(AGENT, `kiosko-plugin-azure/${pkg.version}`);
  assert.equal(pkg.kiosko.id, plugin.id);
  assert.equal(pkg.kiosko.sdk, plugin.sdk);
  assert.deepEqual(pkg.kiosko.languages, plugin.languages);
});

test('it runs az (for the token) and talks to Azure Resource Manager, and to the URLs the user types; nothing else', () => {
  assert.deepEqual(plugin.permissions, { network: ['management.azure.com', 'user'], exec: ['az'] });
  assert.deepEqual(plugin.languages, ['en', 'es', 'de', 'zh-Hant', 'zh-Hans']);
});

test('what the user types that reaches out is marked so; the alerts watch only when the user says', () => {
  const [st, watch] = plugin.sources ?? [];
  const props = (st!.options as { props: Record<string, Field & { risk?: unknown; advanced?: boolean; item?: { props?: Record<string, Field & { risk?: unknown }> } }> }).props;
  assert.equal(props.azBin?.risk, 'exec');
  assert.equal(props.azBin?.advanced, true);
  assert.equal(props.azConfigDir?.advanced, true);
  assert.ok(props.azConfigDir?.risk, 'a path of the user’s');
  assert.equal(props.probes?.item?.props?.url?.risk, 'network');
  assert.equal(st!.background, undefined, 'the status runs only while something shows it');
  assert.equal(st!.alerts, undefined);
  assert.equal(watch!.background, true);
  assert.ok(watch!.alerts);
  for (const w of plugin.widgets ?? []) {
    assert.deepEqual(w.sources, ['azure/status'], 'no widget reads the watch: it would keep it running');
    assert.equal(w.alerts, undefined);
  }
});

test('the Azure template is made of the plugin’s own widgets and covers the page', () => {
  const ids = new Set((plugin.widgets ?? []).map((w) => w.id));
  const [tpl] = plugin.templates ?? [];
  assert.equal(tpl?.id, 'azure');
  for (const layout of [tpl!.wide, tpl!.square ?? [], tpl!.tall ?? []]) {
    for (const tile of layout) for (const w of tile.widgets) assert.ok(ids.has(typeof w === 'string' ? w : w[0]), JSON.stringify(w));
    const area = layout.reduce((a, t) => a + t.w * t.h, 0);
    assert.ok(Math.abs(area - 1) < 1e-9, `covers the page: ${area}`);
  }
});

test('the sample data and the recorded answers name no one: made-up names, made-up GUIDs, no domain', () => {
  const demo = JSON.stringify([...(plugin.widgets ?? []).map((w) => w.demo?.({ options: {} as never, now: 0, locale: 'en' })), ...(plugin.sources ?? []).map((s) => s.demo?.({ now: 0, locale: 'en' } as never))]);
  // (Azure's own provider names, Microsoft.AlertsManagement, are not domains.)
  assert.deepEqual([...demo.matchAll(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi)].map((m) => m[0]).filter((d) => !/^Microsoft\./.test(d)), []);
  const fixtures = readdirSync(new URL('./fixtures/', import.meta.url)).map((f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
  for (const text of [demo, ...fixtures]) {
    // Every GUID one of the made-up ones.
    for (const [g] of text.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)) assert.match(g, /^00000000-0000-4000-8000-0{4}/, 'a GUID that is not made up');
    assert.doesNotMatch(text, /"(?:tenantId|homeTenantId|user|managedByTenants)"/, 'no tenant or user');
  }
});
