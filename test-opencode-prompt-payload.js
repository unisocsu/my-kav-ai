'use strict';

const assert = require('node:assert/strict');
const { buildPromptPayload } = require('./opencode-worker/prompt-payload');

assert.deepEqual(buildPromptPayload('  שלום, מה נשמע?  '), { text: 'שלום, מה נשמע?' });
assert.equal(Object.hasOwn(buildPromptPayload('בדיקה'), 'parts'), false);
assert.throws(() => buildPromptPayload('   '), /Invalid OpenCode prompt text/);
assert.throws(() => buildPromptPayload('א'.repeat(12001)), /Invalid OpenCode prompt text/);

console.log('OpenCode prompt payload tests passed');
