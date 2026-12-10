// Every widget paints with its demo data at several sizes, in every theme and
// language, without throwing; and its taps answer what its render can paint.
// `kiosko plugins check` shows the rest (spills, slow paints, conventions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPlugin, checkTaps } from '@kiosko/sdk/testing';
import plugin from './index.ts';

test('every widget paints with its demo data, at every size, theme and language, without throwing', () => {
  assert.deepEqual(checkPlugin(plugin).filter((i) => /threw|outside/.test(i.problem)), []);
});

test('every tap answers a view its widget can paint', async () => {
  assert.deepEqual(await checkTaps(plugin), []);
});
