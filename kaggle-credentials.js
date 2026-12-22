'use strict';

const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const REFRESH_MARGIN_MS = 180000;
const FALLBACK_LIFETIME_MS = 6 * 60 * 60 * 1000;
const PYTHON = process.env.PYTHON_BIN || 'python3';
let current = null;
let refreshPromise = null;
let refreshTimer = null;

function parseExpiry(value) {
  if (!value) return 0;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  if (!current) return;
  const target = (current.expiresAt || (Date.now() + FALLBACK_LIFETIME_MS)) - REFRESH_MARGIN_MS;
  const delay = Math.max(1000, Math.min(target - Date.now(), 0x7fffffff));
  refreshTimer = setTimeout(() => {
    getKaggleCredentials(true).catch(error => {
      console.error('[kaggle] automatic credential refresh failed:', error.message);
    });
  }, delay);
  if (refreshTimer.unref) refreshTimer.unref();
}

function scheduleRetry(delayMs = 30000) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    getKaggleCredentials(true).catch(error => {
      console.error('[kaggle] credential refresh retry failed:', error.message);
    });
  }, delayMs);
  if (refreshTimer.unref) refreshTimer.unref();
}

async function refreshCredentials() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const script = path.join(__dirname, 'kaggle_credentials.py');
    const { stdout } = await execFileAsync(PYTHON, [script], {
      cwd: __dirname,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      timeout: 260000,
      maxBuffer: 1024 * 1024
    });
    let result;
    try { result = JSON.parse(String(stdout || '').trim()); }
    catch (_) { throw new Error('Kaggle credential helper returned invalid JSON'); }
    if (!result || !result.ok || !result.url || !result.apiKey) {
      throw new Error((result && result.error) || 'Kaggle did not return Model Proxy credentials');
    }
    const expiresAt = parseExpiry(result.expiry) || (Date.now() + FALLBACK_LIFETIME_MS);
    current = {
      url: String(result.url),
      apiKey: String(result.apiKey),
      expiresAt,
      expiry: result.expiry || '',
      models: Array.isArray(result.models) ? result.models.map(String) : [],
      defaultModel: String(result.defaultModel || '')
    };
    scheduleRefresh();
    console.log('[kaggle] Model Proxy credentials initialized; available models:', current.models.length);
    return current;
  })();
  try { return await refreshPromise; }
  finally { refreshPromise = null; }
}

async function getKaggleCredentials(forceRefresh = false) {
  if (!process.env.KAGGLE_API_TOKEN) throw new Error('KAGGLE_API_TOKEN is not configured');
  const freshEnough = current && current.expiresAt - Date.now() > REFRESH_MARGIN_MS;
  if (!forceRefresh && freshEnough) return current;
  try {
    return await refreshCredentials();
  } catch (error) {
    // A still-valid credential may continue serving while a proactive refresh is retried.
    if (current && current.expiresAt - Date.now() > 30000 && !forceRefresh) {
      console.error('[kaggle] refresh failed; continuing with the still-valid proxy key:', error.message);
      scheduleRetry(30000);
      return current;
    }
    scheduleRetry(30000);
    throw error;
  }
}

function proxyRoot(url) {
  return String(url || '').trim().replace(/\/(?:openapi|genai|v1)\/?$/i, '').replace(/\/+$/, '');
}

async function fetchModels(credentials) {
  const root = proxyRoot(credentials.url);
  const response = await fetch(root + '/openapi/models', {
    headers: { Authorization: 'Bearer ' + credentials.apiKey },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) {
    const error = new Error('Kaggle model list HTTP ' + response.status);
    error.status = response.status;
    throw error;
  }
  const data = await response.json();
  return (Array.isArray(data.data) ? data.data : [])
    .map(item => String(item && item.id || '').trim()).filter(Boolean);
}

async function getKaggleModels() {
  let credentials = await getKaggleCredentials();
  try {
    const catalog = await fetchModels(credentials);
    return [...new Set([...(credentials.models || []), ...catalog])];
  } catch (error) {
    if (error.status !== 401 && error.status !== 403) {
      if (credentials.models && credentials.models.length) return credentials.models;
      throw error;
    }
    credentials = await getKaggleCredentials(true);
    const catalog = await fetchModels(credentials);
    return [...new Set([...(credentials.models || []), ...catalog])];
  }
}

// Bootstrap in the background so the HTTP server can bind and pass health checks.
if (process.env.KAGGLE_API_TOKEN) {
  setTimeout(() => {
    getKaggleCredentials().catch(error => {
      console.error('[kaggle] initial credential setup failed:', error.message);
    });
  }, 1000).unref();
}

module.exports = { getKaggleCredentials, getKaggleModels };
