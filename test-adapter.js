'use strict';
const assert = require('node:assert/strict');
const { normalizeEndpoint, geminiContentsToOpenAI, geminiToolsToOpenAI, parseToolCalls, createKaggleTextGen } = require('./kaggle-openai');

assert.equal(normalizeEndpoint('https://example.trycloudflare.com'), 'https://example.trycloudflare.com/openapi/chat/completions');
assert.equal(normalizeEndpoint('https://example.trycloudflare.com/openapi'), 'https://example.trycloudflare.com/openapi/chat/completions');
assert.equal(normalizeEndpoint('https://example.trycloudflare.com/openapi/chat/completions'), 'https://example.trycloudflare.com/openapi/chat/completions');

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
(async () => {
  const originalFetch = global.fetch;
  let sent;
  try {
    global.fetch = async (url, options) => {
      assert.equal(url, 'https://example.test/openapi/chat/completions');
      assert.equal(options.headers.Authorization, 'Bearer test-key');
      sent = JSON.parse(options.body);
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'works' } }] }) };
    };
    const generate = createKaggleTextGen({ getCredentials: async () => ({ url: 'https://example.test', apiKey: 'test-key', defaultModel: 'default-model', models: ['default-model'] }) });
    const result = await generate({ contents: [{ role: 'user', parts: [{ text: 'hello' }] }] }, Date.now() + 10000, 'chosen-model');
    assert.equal(sent.model, 'chosen-model');
    assert.equal(result.candidates[0].content.parts[0].text, 'works');
    let refreshes = 0, requests = 0;
    const retryGenerate = createKaggleTextGen({ getCredentials: async force => {
      if (force) refreshes++;
      return { url: 'https://example.test', apiKey: force ? 'fresh-key' : 'expired-key', defaultModel: 'default-model', models: ['default-model'] };
    }});
    global.fetch = async (_url, options) => {
      requests++;
      if (options.headers.Authorization === 'Bearer expired-key')
        return { ok: false, status: 401, text: async () => 'expired' };
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'retried' } }] }) };
    };
    const retried = await retryGenerate({ contents: [{ role: 'user', parts: [{ text: 'hello' }] }] }, Date.now() + 10000);
    assert.equal(requests, 2);
    assert.equal(refreshes, 1);
    assert.equal(retried.candidates[0].content.parts[0].text, 'retried');
  } finally {
    global.fetch = originalFetch;
  }
  console.log('Kaggle adapter unit tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
