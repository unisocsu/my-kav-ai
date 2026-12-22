'use strict';

const DEFAULT_TIMEOUT_MS = 180000;

function createOpenCodeClient(options = {}) {
  const baseUrl = String(options.baseUrl || process.env.OPENCODE_WORKER_URL || '').replace(/\/+$/, '');
  const token = String(options.token || process.env.OPENCODE_WORKER_TOKEN || '');
  const timeoutMs = Number(options.timeoutMs || process.env.OPENCODE_CLIENT_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);

  async function request(path, init = {}) {
    if (!baseUrl) throw new Error('OpenCode is not configured: OPENCODE_WORKER_URL is empty');
    if (!token) throw new Error('OpenCode is not configured: OPENCODE_WORKER_TOKEN is empty');
    const response = await fetch(baseUrl + path, {
      ...init,
      headers: {
        authorization: 'Bearer ' + token,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers || {})
      },
      signal: init.signal || AbortSignal.timeout(timeoutMs)
    });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw.slice(0, 500) }; }
    if (!response.ok) {
      const error = new Error(String(data.message || data.error || ('OpenCode worker HTTP ' + response.status)));
      error.status = response.status;
      error.code = data.error;
      throw error;
    }
    return data;
  }

  return {
    async health() {
      if (!baseUrl) return { ok: false, configured: false };
      const response = await fetch(baseUrl + '/health', { signal: AbortSignal.timeout(5000) });
      const data = await response.json().catch(() => ({}));
      return { ...data, configured: true, httpStatus: response.status };
    },
    async createSession(title) {
      const data = await request('/v1/sessions', {
        method: 'POST',
        body: JSON.stringify({ title: String(title || 'שיחת טלפון').slice(0, 100) })
      });
      if (!data.id) throw new Error('OpenCode worker returned no session id');
      return data;
    },
    async sendMessage(sessionId, text) {
      if (!/^[A-Za-z0-9_-]{4,128}$/.test(String(sessionId || ''))) throw new Error('Invalid OpenCode session id');
      const message = String(text || '').trim();
      if (!message) throw new Error('OpenCode message is empty');
      return request('/v1/sessions/' + encodeURIComponent(sessionId) + '/messages', {
        method: 'POST',
        body: JSON.stringify({ text: message }),
        signal: AbortSignal.timeout(timeoutMs)
      });
    },
    async replyPermission(sessionId, requestId, reply) {
      if (!/^[A-Za-z0-9_-]{4,128}$/.test(String(sessionId || '')) || !/^[A-Za-z0-9_-]{4,128}$/.test(String(requestId || ''))) throw new Error('Invalid OpenCode permission id');
      if (!['once', 'always', 'reject'].includes(reply)) throw new Error('Invalid OpenCode permission decision');
      return request('/v1/sessions/' + encodeURIComponent(sessionId) + '/permissions/' + encodeURIComponent(requestId) + '/reply', {
        method: 'POST',
        body: JSON.stringify({ reply })
      });
    },
    async waitMessage(sessionId) {
      if (!/^[A-Za-z0-9_-]{4,128}$/.test(String(sessionId || ''))) throw new Error('Invalid OpenCode session id');
      return request('/v1/sessions/' + encodeURIComponent(sessionId) + '/wait', { method: 'POST', signal: AbortSignal.timeout(timeoutMs) });
    },
    async interrupt(sessionId) {
      if (!/^[A-Za-z0-9_-]{4,128}$/.test(String(sessionId || ''))) throw new Error('Invalid OpenCode session id');
      return request('/v1/sessions/' + encodeURIComponent(sessionId) + '/interrupt', { method: 'POST' });
    }
  };
}

module.exports = { createOpenCodeClient };
