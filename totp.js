'use strict';

const crypto = require('node:crypto');
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(input) {
  const value = String(input || '').toUpperCase().replace(/[\s=-]/g, '');
  if (!value || !/^[A-Z2-7]+$/.test(value)) throw new Error('Invalid Base32 secret');
  let bits = '';
  for (const ch of value) bits += BASE32.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  if (!bytes.length) throw new Error('Invalid Base32 secret');
  return Buffer.from(bytes);
}

function decodeURIComponentSafe(value) {
  try { return decodeURIComponent(value); } catch (_) { return value; }
}

function parseOtpAuth(uri) {
  const u = new URL(String(uri));
  if (u.protocol !== 'otpauth:' || u.hostname.toLowerCase() !== 'totp') throw new Error('Only otpauth://totp URIs are supported');
  const secret = u.searchParams.get('secret');
  const issuerParam = u.searchParams.get('issuer') || '';
  const label = decodeURIComponentSafe(u.pathname.replace(/^\//, ''));
  const parts = label.split(':');
  const labelIssuer = parts.length > 1 ? parts.shift() : '';
  const issuer = issuerParam || labelIssuer;
  const account = parts.join(':') || label;
  if (!secret) throw new Error('Missing TOTP secret');
  decodeBase32(secret);
  const algorithm = String(u.searchParams.get('algorithm') || 'SHA1').toUpperCase();
  if (!['SHA1', 'SHA256', 'SHA512'].includes(algorithm)) throw new Error('Unsupported TOTP algorithm');
  const digits = Number(u.searchParams.get('digits') || 6);
  const period = Number(u.searchParams.get('period') || 30);
  if (![6, 8].includes(digits) || !Number.isInteger(period) || period < 10 || period > 120) throw new Error('Invalid TOTP parameters');
  return { issuer: issuer.slice(0, 50), account: account.slice(0, 80), secret, algorithm, digits, period };
}

function parseAccounts(raw) {
  const value = String(raw || '').trim();
  if (!value) return [];

  // Accept either a JSON array or one otpauth:// URI per line.
  let parsed;
  if (value.startsWith('otpauth://')) {
    parsed = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  } else {
    parsed = JSON.parse(value);
  }

  if (!Array.isArray(parsed)) throw new Error('TOTP_ACCOUNTS must be a JSON array or newline-separated otpauth:// URIs');
  if (parsed.length > 9) throw new Error('TOTP_ACCOUNTS supports up to 9 accounts');
  return parsed.map(item => parseOtpAuth(typeof item === 'string' ? item : item && item.uri));
}

function totpAt(account, timestamp = Date.now()) {
  const counter = BigInt(Math.floor(timestamp / 1000 / account.period));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(counter);
  const digest = crypto.createHmac(account.algorithm.toLowerCase(), decodeBase32(account.secret)).update(msg).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | ((digest[offset + 1] & 0xff) << 16) | ((digest[offset + 2] & 0xff) << 8) | (digest[offset + 3] & 0xff);
  return String(binary % (10 ** account.digits)).padStart(account.digits, '0');
}

function remainingSeconds(account, timestamp = Date.now()) {
  return account.period - (Math.floor(timestamp / 1000) % account.period);
}

module.exports = { decodeBase32, parseOtpAuth, parseAccounts, totpAt, remainingSeconds };
