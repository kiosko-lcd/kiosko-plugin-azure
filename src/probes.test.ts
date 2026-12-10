import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failureOf, labelOf, probe } from './probes.ts';

const P = { url: 'https://status.example.com/health/', label: '', env: ' PRO ', expect: 200, slowMs: 2000 };

test('a URL’s short name: its host and path', () => {
  assert.equal(labelOf('https://status.example.com/health/'), 'status.example.com/health');
  assert.equal(labelOf('https://www.example.com/'), 'www.example.com');
  assert.equal(labelOf('not a url'), 'not a url');
});

test('one GET, no redirects followed, the time to the answer; the body left unread', async () => {
  let t = 1000;
  let init: RequestInit | undefined;
  const r = await probe(P, {
    now: () => t,
    fetch: (async (_u: unknown, i?: RequestInit) => {
      init = i;
      t += 340;
      return new Response('a body', { status: 302 });
    }) as typeof fetch,
  });
  assert.deepEqual(r, { label: 'status.example.com/health', env: 'PRO', expect: 200, slowMs: 2000, ms: 340, status: 302 });
  assert.equal(init?.redirect, 'manual');
  assert.equal(init?.method, 'GET');
  assert.match((init?.headers as Record<string, string>)['User-Agent']!, /^kiosko-plugin-azure\/\d/);
});

test('why it failed, in a word', async () => {
  const fail = (cause: object, name = 'TypeError') => Object.assign(new Error('fetch failed', { cause }), { name });
  assert.equal(failureOf(fail({ code: 'ENOTFOUND' })), 'dns');
  assert.equal(failureOf(fail({ code: 'ECONNREFUSED' })), 'refused');
  assert.equal(failureOf(fail({ code: 'ECONNRESET' })), 'reset');
  assert.equal(failureOf(fail({ code: 'CERT_HAS_EXPIRED' })), 'tls');
  assert.equal(failureOf(fail({}, 'TimeoutError')), 'timeout');
  assert.equal(failureOf(new Error('x')), 'error');
  const r = await probe(P, { fetch: (async () => { throw fail({ code: 'ECONNREFUSED' }); }) as typeof fetch });
  assert.deepEqual([r.error, r.status], ['refused', undefined]);
});
