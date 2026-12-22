'use strict';

function buildPromptPayload(text) {
  const value = String(text || '').trim();
  if (!value || value.length > 12000) throw new Error('Invalid OpenCode prompt text');
  // The installed OpenCode server validates a top-level "text" field.
  return { text: value };
}

module.exports = { buildPromptPayload };
