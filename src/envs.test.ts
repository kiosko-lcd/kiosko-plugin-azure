import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessFromName, parseSubscriptions, resolveEnvs, type EnvOption } from './envs.ts';
import { fixture, PRE, PRO } from './test-helpers.ts';

test('a label and an importance from a subscription’s name', () => {
  assert.deepEqual(guessFromName('Contoso Production'), { label: 'PRO', important: true });
  // "Preproduction" contains "production": pre-production first.
  assert.deepEqual(guessFromName('Contoso Preproduction'), { label: 'PRE', important: false });
  assert.deepEqual(guessFromName('acme-pre-prod'), { label: 'PRE', important: false });
  assert.deepEqual(guessFromName('Acme Staging'), { label: 'PRE', important: false });
  assert.deepEqual(guessFromName('acme-prd'), { label: 'PRO', important: true });
  assert.deepEqual(guessFromName('Acme Producción'), { label: 'PRO', important: true });
  assert.equal(guessFromName('Acme Dev').label, 'DEV');
  assert.equal(guessFromName('Acme UAT').label, 'UAT');
  assert.equal(guessFromName('Acme Test').label, 'TEST');
  assert.deepEqual(guessFromName('Visual Studio Enterprise'), { label: 'VSE', important: false });
  assert.deepEqual(guessFromName('Pay-As-You-Go'), { label: 'PAY', important: false });
  assert.equal(guessFromName('Contoso').label, 'CONT');
});

test('with no environments listed: every enabled subscription, production first', () => {
  const subs = parseSubscriptions([...fixture('subscriptions').value].reverse());
  const envs = resolveEnvs([], [...subs, { id: 'x', name: 'Old Production', enabled: false }]);
  assert.deepEqual(envs.map((e) => [e.key, e.label, e.important, e.stopped]), [
    [PRO, 'PRO', true, 'warn'],
    [PRE, 'PRE', false, 'warn'],
  ]);
});

test('listed by name or by id, with their own labels and importance; one not found is kept, to be said', () => {
  const subs = parseSubscriptions(fixture('subscriptions').value);
  const opt = (o: Partial<EnvOption>): EnvOption => ({ subscription: '', label: '', importance: 'auto', stopped: 'warn', ...o });
  const envs = resolveEnvs([opt({ subscription: 'contoso preproduction', label: 'Staging', stopped: 'ok' }), opt({ subscription: PRO.toUpperCase(), importance: 'normal' }), opt({ subscription: 'Nope' }), opt({ subscription: PRO }), opt({ subscription: ' ' })], subs);
  assert.deepEqual(envs.map((e) => [e.key, e.id, e.label, e.important, e.stopped]), [
    [PRE, PRE, 'Staging', false, 'ok'],
    [PRO, PRO, 'PRO', false, 'warn'],
    ['nope', undefined, 'NOPE', false, 'warn'],
  ]);
});
