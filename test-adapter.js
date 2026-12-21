'use strict';
const assert = require('node:assert/strict');
const { normalizeEndpoint, geminiContentsToOpenAI, geminiToolsToOpenAI, parseToolCalls } = require('./kaggle-openai');

assert.equal(normalizeEndpoint('https://example.trycloudflare.com'), 'https://example.trycloudflare.com/v1/chat/completions');
assert.equal(normalizeEndpoint('https://example.trycloudflare.com/v1'), 'https://example.trycloudflare.com/v1/chat/completions');
assert.equal(normalizeEndpoint('https://example.trycloudflare.com/v1/chat/completions'), 'https://example.trycloudflare.com/v1/chat/completions');

const tools=geminiToolsToOpenAI([{functionDeclarations:[{name:'lookup',parameters:{type:'OBJECT',properties:{q:{type:'STRING'}}}}]}]);
assert.equal(tools[0].function.parameters.type,'object');
assert.equal(tools[0].function.parameters.properties.q.type,'string');

const history=geminiContentsToOpenAI([
 {role:'user',parts:[{text:'find something'}]},
 {role:'model',parts:[{functionCall:{id:'call_1',name:'lookup',args:{q:'abc'}}}]},
 {role:'user',parts:[{functionResponse:{id:'call_1',name:'lookup',response:{ok:true}}}]}
]);
assert.equal(history[0].role,'user');
assert.match(history[1].content,/KAV_TOOL_CALLS:/);
assert.match(history[2].content,/KAV_TOOL_RESULT/);

const parsed=parseToolCalls('KAV_TOOL_CALLS_JSON: {"tool_calls":[{"id":"c1","function":{"name":"lookup","arguments":"{\\"q\\":\\"abc\\"}"}}]}',new Set(['lookup']));
assert.deepEqual(parsed[0].functionCall.args,{q:'abc'});
assert.equal(parseToolCalls('{"tool_calls":[{"function":{"name":"not_allowed","arguments":"{}"}}]}',new Set(['lookup'])),null);
console.log('Kaggle adapter unit tests passed');
