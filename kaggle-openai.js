'use strict';

function normalizeEndpoint(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  if (/\/chat\/completions$/i.test(raw)) return raw;
  if (/\/(?:openapi|genai|v1)$/i.test(raw)) return raw + '/chat/completions';
  return raw + '/openapi/chat/completions';
}
function toOpenAIType(type) {
  const t = String(type || '').toLowerCase();
  return ({ object:'object', string:'string', integer:'integer', number:'number', boolean:'boolean', array:'array' })[t] || t || 'string';
}
function convertSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const out = { ...schema };
  if (out.type) out.type = toOpenAIType(out.type);
  if (out.properties && typeof out.properties === 'object')
    out.properties = Object.fromEntries(Object.entries(out.properties).map(([k,v]) => [k,convertSchema(v)]));
  if (out.items) out.items = convertSchema(out.items);
  delete out.nullable; delete out.example;
  return out;
}
function geminiToolsToOpenAI(tools) {
  const declarations = [];
  for (const group of (Array.isArray(tools) ? tools : []))
    for (const fn of (group.functionDeclarations || [])) if (fn && fn.name)
      declarations.push({ type:'function', function:{ name:String(fn.name), description:String(fn.description || ''), parameters:convertSchema(fn.parameters || {type:'OBJECT',properties:{}}) } });
  return declarations;
}
function geminiContentsToOpenAI(contents) {
  const messages = []; let sequence = 0;
  for (const item of (Array.isArray(contents) ? contents : [])) {
    const parts = Array.isArray(item.parts) ? item.parts : [];
    if (item.role === 'model' || item.role === 'assistant') {
      const text = parts.filter(p => typeof p.text === 'string').map(p => p.text).join('\n');
      const calls = parts.filter(p => p.functionCall).map(p => {
        const fc = p.functionCall;
        return { id:String(fc.id || 'kav_call_' + (++sequence)), type:'function', function:{name:String(fc.name),arguments:JSON.stringify(fc.args || {})} };
      });
      if (calls.length) messages.push({role:'assistant',content:'KAV_TOOL_CALLS: ' + JSON.stringify(calls)});
      else if (text) messages.push({role:'assistant',content:text});
      continue;
    }
    for (const p of parts.filter(p => p.functionResponse)) {
      const fr = p.functionResponse;
      const result = typeof fr.response === 'string' ? fr.response : JSON.stringify(fr.response ?? {});
      messages.push({role:'user',content:'KAV_TOOL_RESULT (' + String(fr.name || 'tool') + '):\n' + result});
    }
    const userText = parts.filter(p => typeof p.text === 'string').map(p => p.text).join('\n');
    if (userText) messages.push({role:'user',content:userText});
  }
  return messages;
}
function parseToolCalls(content, allowedNames) {
  const raw = String(content || '').trim();
  if (!raw) return null;
  const marker = raw.match(/KAV_TOOL_CALLS_JSON\s*:?\s*([\s\S]*)$/i);
  for (const candidate of [marker && marker[1], raw]) {
    if (!candidate) continue;
    const first = candidate.indexOf('{'), last = candidate.lastIndexOf('}');
    if (first < 0 || last <= first) continue;
    let parsed; try { parsed = JSON.parse(candidate.slice(first,last+1)); } catch (_) { continue; }
    const calls = Array.isArray(parsed) ? parsed : parsed.tool_calls || parsed.calls || (parsed.function_call ? [parsed.function_call] : []);
    if (!Array.isArray(calls) || !calls.length || calls.length > 5) continue;
    const out = [];
    for (const item of calls) {
      const fn = item && (item.function || item);
      const name = String((fn && (fn.name || item.name)) || '');
      if (!allowedNames.has(name)) return null;
      let args = fn && (fn.arguments ?? fn.args);
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch (_) { return null; } }
      if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
      out.push({functionCall:{id:String(item.id || 'kav_call_' + (out.length+1)),name,args}});
    }
    return out;
  }
  return null;
}
function buildToolProtocol(tools) {
  if (!tools.length) return '';
  const defs = tools.map(t => t.function);
  return [
    'You can call server-side functions. Available functions and JSON argument schemas are listed below.',
    'When a function is needed, return ONLY this exact format, with no Markdown or extra text:',
    'KAV_TOOL_CALLS_JSON: {"tool_calls":[{"id":"call_1","type":"function","function":{"name":"FUNCTION_NAME","arguments":"{\\"key\\":\\"value\\"}"}}]}',
    'The arguments field must be a JSON string containing an object. You may return up to 5 calls.',
    'After a KAV_TOOL_RESULT message arrives, use it as data and either call another function in the same format or answer normally.',
    'Never invent function results. Only call names from the available list.',
    'Available functions:', JSON.stringify(defs)
  ].join('\n');
}
function openAIMessageToGemini(message, allowedNames) {
  const parts = [];
  const content = typeof message.content === 'string' ? message.content : '';
  const calls = parseToolCalls(content, allowedNames || new Set());
  if (calls) return {role:'model',parts:calls};
  if (content) parts.push({text:content});
  else if (Array.isArray(message.content))
    for (const p of message.content) if (p && p.type === 'text' && p.text) parts.push({text:p.text});
  return {role:'model',parts};
}
function createKaggleTextGen(config) {
  const getCredentials = config && config.getCredentials;
  return async function kaggleTextGen(geminiBody, deadline, modelOverride) {
    if (typeof getCredentials !== 'function') throw new Error('Kaggle credential manager is not configured');
    const tools = geminiToolsToOpenAI(geminiBody && geminiBody.tools);
    const allowedNames = new Set(tools.map(t => t.function.name));
    const messages = [];
    const systemText = (((geminiBody || {}).systemInstruction || {}).parts || []).filter(p => typeof p.text === 'string').map(p => p.text).join('\n');
    const protocol = buildToolProtocol(tools);
    if (systemText || protocol) messages.push({role:'system',content:[systemText,protocol].filter(Boolean).join('\n\n')});
    messages.push(...geminiContentsToOpenAI(geminiBody && geminiBody.contents));
    if (!messages.length) throw new Error('Kaggle Proxy request has no messages');

    const remaining = () => deadline ? deadline - Date.now() : 40000;
    let response, raw = '', credentials;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (remaining() < 800) { const e = new Error('turn budget exhausted'); e.budget = true; throw e; }
      credentials = await getCredentials(attempt === 1);
      const endpoint = normalizeEndpoint(credentials.url);
      if (!endpoint) throw new Error('Kaggle Model Proxy URL is missing');
      const selectedModel = String(modelOverride || credentials.defaultModel || (credentials.models || [])[0] || '').trim();
      if (!selectedModel) throw new Error('Kaggle did not provide an available model');
      try {
        response = await fetch(endpoint, {
          method:'POST',
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+credentials.apiKey},
          body:JSON.stringify({model:selectedModel,messages,max_tokens:8192,stream:false}),
          signal:AbortSignal.timeout(Math.min(40000,remaining()))
        });
      } catch (error) {
        if (error && error.name === 'TimeoutError') error.status = 0;
        throw error;
      }
      raw = await response.text();
      if ((response.status === 401 || response.status === 403) && attempt === 0) continue;
      break;
    }
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch (_) {}
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      const error = new Error('Kaggle Model Proxy ' + status + ': ' + raw.replace(/\s+/g,' ').slice(0,350));
      error.status = status;
      throw error;
    }
    const message = data && data.choices && data.choices[0] && data.choices[0].message;
    if (!message) throw new Error('Kaggle Model Proxy returned no choices[0].message');
    return {candidates:[{content:openAIMessageToGemini(message,allowedNames)}]};
  };
}

module.exports = {createKaggleTextGen,normalizeEndpoint,convertSchema,geminiContentsToOpenAI,geminiToolsToOpenAI,parseToolCalls,buildToolProtocol,openAIMessageToGemini};
