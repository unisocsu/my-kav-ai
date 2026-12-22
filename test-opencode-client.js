'use strict';

const assert = require('node:assert/strict');
const { createOpenCodeClient } = require('./opencode-client');

async function main() {
  const unconfigured = createOpenCodeClient({ baseUrl: '', token: '' });
  assert.deepEqual(await unconfigured.health(), { ok: false, configured: false });
  await assert.rejects(() => unconfigured.createSession('test'), /OPENCODE_WORKER_URL/);

  const requests = [];
  const fakeFetch = async (url, init = {}) => {
    requests.push({ url, init });
    if (url.endsWith('/v1/sessions')) return new Response(JSON.stringify({ id: 'ses_test_123', title: 'test' }), { status: 201 });
    if (url.includes('/messages')) return new Response(JSON.stringify({ sessionId: 'ses_test_123', text: 'שלום' }), { status: 200 });
    if (url.includes('/permissions/')) return new Response(JSON.stringify({ ok: true, reply: JSON.parse(init.body).reply }), { status: 200 });
    if (url.endsWith('/wait')) return new Response(JSON.stringify({ sessionId: 'ses_test_123', text: 'הפעולה הושלמה' }), { status: 200 });
    if (url.includes('/interrupt')) return new Response(JSON.stringify({ interrupted: true }), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const originalFetch = global.fetch;
  global.fetch = fakeFetch;
  try {
    const client = createOpenCodeClient({ baseUrl: 'http://worker', token: 'secret' });
    const session = await client.createSession('test');
    assert.equal(session.id, 'ses_test_123');
    const reply = await client.sendMessage(session.id, 'שלום');
    assert.equal(reply.text, 'שלום');
    await client.replyPermission(session.id, 'per_test_123', 'once');
    const resumed = await client.waitMessage(session.id);
    assert.equal(resumed.text, 'הפעולה הושלמה');
    await client.interrupt(session.id);
    assert.equal(requests.length, 5);
    for (const request of requests) assert.equal(request.init.headers.authorization, 'Bearer secret');
    await assert.rejects(() => client.sendMessage('../bad', 'x'), /Invalid OpenCode session id/);
    await assert.rejects(() => client.replyPermission(session.id, 'per_test_123', 'maybe'), /Invalid OpenCode permission decision/);
  } finally {
    global.fetch = originalFetch;
  }
  console.log('OpenCode client tests passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
