'use strict';

const assert = require('node:assert/strict');
const { parseOtpAuth, parseAccounts, totpAt, remainingSeconds } = require('./totp');

const uri = 'otpauth://totp/Google:account%40gmail.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Google';
const account = parseOtpAuth(uri);
assert.equal(account.issuer, 'Google');
assert.equal(account.account, 'account@gmail.com');
assert.equal(account.digits, 6);
assert.equal(account.period, 30);
assert.equal(totpAt({ ...account, digits: 8 }, 59000), '94287082'); // RFC 6238 SHA-1 test vector
assert.equal(remainingSeconds(account, 59000), 1);
assert.equal(parseAccounts(JSON.stringify([uri])).length, 1);
const newlineUris = uri + '\n' + 'otpauth://totp/GitHub:unisocsu?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';
assert.equal(parseAccounts(newlineUris).length, 2);
assert.throws(() => parseOtpAuth('https://example.com'), /otpauth/);
assert.throws(() => parseOtpAuth('otpauth://hotp/Test?secret=ABC'), /totp/);
assert.throws(() => parseOtpAuth('otpauth://totp/Test?issuer=Test'), /secret/);
assert.throws(() => parseAccounts(JSON.stringify(Array(10).fill(uri))), /up to 9/);
console.log('TOTP tests passed');
