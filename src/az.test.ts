import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armToken, AzError, classifyAzFailure, dropToken, forgetTokens, parseToken, RENEW_BEFORE_MS } from './az.ts';
import { FAKE_TOKEN, fakeAz } from './test-helpers.ts';

test('az’s answer: the token and when it expires', () => {
  const t = parseToken(JSON.stringify({ accessToken: 'abc', expires_on: 1796880319, expiresOn: '2026-12-10 06:25:19.000000' }), 0);
  assert.equal(t.token, 'abc');
  assert.equal(t.expiresAt, 1796880319_000);
  // Older az: only the local time.
  assert.equal(parseToken(JSON.stringify({ accessToken: 'abc', expiresOn: '2026-12-10 06:25:19.000000' }), 0).expiresAt, Date.parse('2026-12-10T06:25:19.000000'));
  assert.equal(parseToken(JSON.stringify({ accessToken: 'abc' }), 1000).expiresAt, 1000 + 30 * 60_000);
  assert.throws(() => parseToken('not json', 0), AzError);
  assert.throws(() => parseToken('{"accessToken":""}', 0), AzError);
});

test('what a failed az means: missing, signed out, or something else', () => {
  assert.equal(classifyAzFailure(Object.assign(new Error('spawn az ENOENT'), { code: 'ENOENT' })), 'no-az');
  assert.equal(classifyAzFailure({ code: 127, stderr: '/bin/sh: 1: az: not found' }), 'no-az');
  assert.equal(classifyAzFailure({ code: 1, stderr: "'az' is not recognized as an internal or external command" }), 'no-az');
  assert.equal(classifyAzFailure({ code: 1, stderr: 'ERROR: AADSTS700082: The refresh token has expired due to inactivity.' }), 'signed-out');
  assert.equal(classifyAzFailure({ code: 1, stderr: "ERROR: Please run 'az login' to setup account." }), 'signed-out');
  assert.equal(classifyAzFailure({ code: 1, stderr: 'ERROR: interaction_required' }), 'signed-out');
  assert.equal(classifyAzFailure({ code: 1, stderr: 'Traceback (most recent call last): …' }), 'az-failed');
});

test('one az run per token: kept in memory until five minutes before it expires', async () => {
  forgetTokens();
  let now = 1_000_000;
  const az = fakeAz({ now: () => now, ttlMs: 60 * 60_000 });
  const o = { bin: 'az', run: az.run };
  const [a, b] = await Promise.all([armToken({ ...o, now }), armToken({ ...o, now })]);
  assert.equal(a, b);
  assert.equal(az.runs.length, 1, 'two at once share one run');
  assert.deepEqual(az.runs[0], ['account', 'get-access-token', '--resource', 'https://management.azure.com/', '--output', 'json']);
  now += 50 * 60_000;
  assert.equal(await armToken({ ...o, now }), a);
  assert.equal(az.runs.length, 1);
  now += 10 * 60_000 - RENEW_BEFORE_MS + 1000;
  assert.notEqual(await armToken({ ...o, now }), a);
  assert.equal(az.runs.length, 2);
  // Refused by Azure: dropped, asked again.
  dropToken('az');
  await armToken({ ...o, now });
  assert.equal(az.runs.length, 3);
  // Another configuration folder is another sign-in.
  await armToken({ ...o, now, configDir: '/elsewhere' });
  assert.equal(az.runs.length, 4);
});

test('a failure says what happened and nothing az said: no account, no token', async () => {
  forgetTokens();
  const az = fakeAz({ fail: Object.assign(new Error('Command failed: az account get-access-token'), { code: 1, stderr: `ERROR: AADSTS50173: user someone@example.com ${FAKE_TOKEN}` }) });
  await assert.rejects(armToken({ bin: 'az', now: 0, run: az.run }), (e: unknown) => {
    assert.ok(e instanceof AzError);
    assert.equal(e.code, 'signed-out');
    assert.doesNotMatch(String(e.message), /example\.com|AADSTS|FAKE/);
    return true;
  });
});
