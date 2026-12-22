'use strict';

const express = require('express');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const { buildPromptPayload } = require('./prompt-payload');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

const PORT = Number(process.env.OPENCODE_WORKER_PORT || 10001);
const API_TOKEN = String(process.env.OPENCODE_WORKER_TOKEN || '');
const INTERNAL_PORT = Number(process.env.OPENCODE_INTERNAL_PORT || 4096);
const INTERNAL_USER = String(process.env.OPENCODE_SERVER_USERNAME || 'opencode');
const INTERNAL_PASSWORD = String(process.env.OPENCODE_SERVER_PASSWORD || '');
const WORKSPACE = path.resolve(process.env.OPENCODE_WORKSPACE || '/var/lib/opencode/workspaces/default');
const OPENCODE_BIN = process.env.OPENCODE_BIN || 'opencode';
const TURN_TIMEOUT_MS = Math.min(300000, Math.max(15000, Number(process.env.OPENCODE_TURN_TIMEOUT_MS || 180000)));

let child;
let ready = false;
let startupError = '';
const busy = new Set();
const pendingWaits = new Map();

function equalSecret(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

app.use((req, res, next) => {
  if (req.path === '/health') return next();
  if (!API_TOKEN) return res.status(503).json({ error: 'worker_not_configured', message: 'OPENCODE_WORKER_TOKEN is required' });
  const auth = String(req.headers.authorization || '');
  const supplied = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!equalSecret(supplied, API_TOKEN)) return res.status(401).json({ error: 'unauthorized' });
  next();
});

async function internal(pathname, options = {}) {
  const { onResponse, ...requestOptions } = options;
  const auth = Buffer.from(INTERNAL_USER + ':' + INTERNAL_PASSWORD).toString('base64');
  const response = await fetch('http://127.0.0.1:' + INTERNAL_PORT + pathname, {
    ...requestOptions,
    headers: {
      authorization: 'Basic ' + auth,
      ...(requestOptions.body ? { 'content-type': 'application/json' } : {}),
      ...(requestOptions.headers || {})
    },
    signal: requestOptions.signal || AbortSignal.timeout(15000)
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = { raw: raw.slice(0, 2000) }; }
  if (typeof onResponse === 'function') {
    const bodyType = Array.isArray(data) ? 'array' : (data === null ? 'null' : typeof data);
    const keys = data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data).slice(0, 20) : [];
    const nestedKeys = {};
    for (const key of ['session', 'data', 'result']) {
      const value = data && typeof data === 'object' ? data[key] : undefined;
      if (value && typeof value === 'object' && !Array.isArray(value)) nestedKeys[key] = Object.keys(value).slice(0, 20);
    }
    onResponse({
      status: response.status,
      contentType: response.headers.get('content-type') || '',
      bodyType,
      keys,
      nestedKeys,
      hasTopLevelId: Boolean(data && typeof data.id === 'string'),
      hasTopLevelSessionID: Boolean(data && typeof data.sessionID === 'string')
    });
  }
  if (!response.ok) {
    const error = new Error((data && (data.message || data.error)) || ('OpenCode returned HTTP ' + response.status));
    error.status = response.status;
    error.details = data;
    throw error;
  }
  return data;
}

function startOpenCode() {
  if (child) return;
  if (!INTERNAL_PASSWORD) throw new Error('OPENCODE_SERVER_PASSWORD must be configured');
  child = spawn(OPENCODE_BIN, [
    'serve',
    '--hostname', '127.0.0.1',
    '--port', String(INTERNAL_PORT),
    '--print-logs'
  ], {
    cwd: WORKSPACE,
    env: {
      ...process.env,
      HOME: process.env.HOME || '/var/lib/opencode/home',
      OPENCODE_SERVER_USERNAME: INTERNAL_USER,
      OPENCODE_SERVER_PASSWORD: INTERNAL_PASSWORD
    },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  child.on('error', error => {
    startupError = error.message;
    ready = false;
    console.error('[opencode] process error:', error.message);
  });
  child.on('exit', (code, signal) => {
    ready = false;
    child = null;
    console.error('[opencode] process exited:', { code, signal });
  });
}

async function waitUntilReady() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (!child) startOpenCode();
    if (child && child.exitCode !== null) throw new Error('OpenCode exited during startup');
    try {
      await internal('/api/info', { signal: AbortSignal.timeout(2500) });
      ready = true;
      return;
    } catch (error) {
      if (error.status === 401) throw new Error('OpenCode internal authentication failed');
      await new Promise(resolve => setTimeout(resolve, 750));
    }
  }
  throw new Error(startupError || 'OpenCode server did not become ready within 60 seconds');
}

app.get('/health', (req, res) => {
  res.status(ready ? 200 : 503).json({
    ok: ready,
    service: 'opencode-worker',
    cli: OPENCODE_BIN,
    version: process.env.OPENCODE_VERSION || 'installed-at-build',
    startupError: startupError || undefined
  });
});

app.get('/v1/models', async (req, res) => {
  try {
    const models = await internal('/api/model');
    res.json(models);
  } catch (error) {
    res.status(error.status || 502).json({ error: 'opencode_unavailable', message: error.message, details: error.details });
  }
});

app.post('/v1/sessions', async (req, res) => {
  try {
    const title = String(req.body?.title || 'שיחת טלפון').slice(0, 100);
    const query = '?location%5Bdirectory%5D=' + encodeURIComponent(WORKSPACE);
    const session = await internal('/api/session' + query, {
      method: 'POST',
      body: JSON.stringify({ title }),
      onResponse: diagnostic => console.info('[opencode-worker] session create response:', diagnostic)
    });
    // OpenCode wraps successful resource responses in { data: ... }.
    // Keep compatibility with direct and alternate envelope shapes as well.
    const sessionPayload = session && typeof session === 'object'
      ? (session.data && typeof session.data === 'object' ? session.data
        : session.session && typeof session.session === 'object' ? session.session
          : session.result && typeof session.result === 'object' ? session.result
            : session)
      : null;
    const sessionId = typeof sessionPayload?.id === 'string' ? sessionPayload.id : '';
    if (!sessionId) {
      console.error('[opencode-worker] session create response did not contain a usable id');
      return res.status(502).json({ error: 'session_id_missing', message: 'OpenCode created no readable session id; inspect sanitized worker diagnostics' });
    }
    res.status(201).json({ id: sessionId, title: sessionPayload.title || title });
  } catch (error) {
    res.status(error.status || 502).json({ error: 'session_create_failed', message: error.message, details: error.details });
  }
});

app.post('/v1/sessions/:id/messages', async (req, res) => {
  const id = String(req.params.id || '');
  const message = String(req.body?.text || '').trim();
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(id)) return res.status(400).json({ error: 'invalid_session_id' });
  if (!message || message.length > 12000) return res.status(400).json({ error: 'invalid_message', maxLength: 12000 });
  if (busy.has(id)) return res.status(409).json({ error: 'session_busy' });
  busy.add(id);
  let awaitingPermission = false;
  try {
    await internal('/api/session/' + encodeURIComponent(id) + '/prompt', {
      method: 'POST',
      body: JSON.stringify(buildPromptPayload(message)),
      signal: AbortSignal.timeout(15000)
    });
    const waitPromise = internal('/api/experimental/session/' + encodeURIComponent(id) + '/wait', {
      method: 'POST',
      signal: AbortSignal.timeout(TURN_TIMEOUT_MS)
    });
    pendingWaits.set(id, waitPromise);
    let completed = false;
    while (!completed) {
      const pending = await internal('/api/session/' + encodeURIComponent(id) + '/permission');
      const requests = Array.isArray(pending) ? pending : (pending?.items || pending?.requests || (pending?.id ? [pending] : []));
      if (requests.length) {
        awaitingPermission = true;
        waitPromise.catch(() => {});
        return res.status(202).json({ sessionId: id, permission: requests[0] });
      }
      completed = await Promise.race([
        waitPromise.then(() => true),
        new Promise(resolve => setTimeout(() => resolve(false), 500))
      ]);
    }
    pendingWaits.delete(id);
    const result = await internal('/api/session/' + encodeURIComponent(id) + '/message?limit=30&order=desc&type=assistant');
    const messages = Array.isArray(result) ? result : (result?.items || result?.messages || []);
    const latest = messages.find(item => item?.info?.role === 'assistant' || item?.type === 'assistant' || item?.info?.type === 'assistant');
    const content = latest?.parts || latest?.content || latest?.info?.content || [];
    const text = Array.isArray(content)
      ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\\n').trim()
      : String(latest?.text || '');
    if (!text) return res.status(502).json({ error: 'empty_assistant_reply', message: 'OpenCode completed without a readable text reply' });
    res.json({ sessionId: id, text, model: latest?.info?.model || latest?.model || null });
  } catch (error) {
    const status = error.name === 'TimeoutError' ? 504 : (error.status || 502);
    res.status(status).json({ error: 'opencode_turn_failed', message: error.message, details: error.details });
  } finally {
    if (!awaitingPermission) busy.delete(id);
  }
});

app.post('/v1/sessions/:id/permissions/:requestId/reply', async (req, res) => {
  const id = String(req.params.id || '');
  const requestId = String(req.params.requestId || '');
  const reply = String(req.body?.reply || '');
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(id) || !/^[A-Za-z0-9_-]{4,128}$/.test(requestId)) return res.status(400).json({ error: 'invalid_permission_id' });
  if (!['once', 'always', 'reject'].includes(reply)) return res.status(400).json({ error: 'invalid_permission_reply' });
  try {
    await internal('/api/session/' + encodeURIComponent(id) + '/permission/' + encodeURIComponent(requestId) + '/reply', { method: 'POST', body: JSON.stringify({ reply }) });
    res.json({ ok: true, reply });
  } catch (error) {
    res.status(error.status || 502).json({ error: 'permission_reply_failed', message: error.message });
  }
});

app.post('/v1/sessions/:id/wait', async (req, res) => {
  const id = String(req.params.id || '');
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(id)) return res.status(400).json({ error: 'invalid_session_id' });
  try {
    const waiting = pendingWaits.get(id) || internal('/api/experimental/session/' + encodeURIComponent(id) + '/wait', { method: 'POST', signal: AbortSignal.timeout(TURN_TIMEOUT_MS) });
    await waiting;
    pendingWaits.delete(id);
    const result = await internal('/api/session/' + encodeURIComponent(id) + '/message?limit=30&order=desc&type=assistant');
    const messages = Array.isArray(result) ? result : (result?.items || result?.messages || []);
    const latest = messages.find(item => item?.info?.role === 'assistant' || item?.type === 'assistant' || item?.info?.type === 'assistant');
    const content = latest?.parts || latest?.content || latest?.info?.content || [];
    const text = Array.isArray(content) ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\\n').trim() : String(latest?.text || '');
    if (!text) return res.status(502).json({ error: 'empty_assistant_reply' });
    res.json({ sessionId: id, text, model: latest?.info?.model || latest?.model || null });
  } catch (error) {
    res.status(error.name === 'TimeoutError' ? 504 : (error.status || 502)).json({ error: 'opencode_wait_failed', message: error.message });
  } finally {
    pendingWaits.delete(id);
    busy.delete(id);
  }
});

app.post('/v1/sessions/:id/interrupt', async (req, res) => {
  const id = String(req.params.id || '');
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(id)) return res.status(400).json({ error: 'invalid_session_id' });
  try {
    const result = await internal('/api/session/' + encodeURIComponent(id) + '/interrupt', { method: 'POST' });
    const waiting = pendingWaits.get(id);
    if (waiting) waiting.finally(() => { pendingWaits.delete(id); busy.delete(id); }).catch(() => {});
    else busy.delete(id);
    res.json(result || { ok: true });
  } catch (error) {
    res.status(error.status || 502).json({ error: 'interrupt_failed', message: error.message });
  }
});

app.listen(PORT, '127.0.0.1', async () => {
  console.log('[opencode-worker] listening on port ' + PORT);
  try {
    await waitUntilReady();
    console.log('[opencode-worker] OpenCode server is ready');
  } catch (error) {
    startupError = error.message;
    console.error('[opencode-worker] startup failed:', error.message);
  }
});
