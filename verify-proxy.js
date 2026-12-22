'use strict';

const { getKaggleCredentials, getKaggleModels } = require('./kaggle-credentials');
const { normalizeEndpoint } = require('./kaggle-openai');

(async () => {
  const credentials = await getKaggleCredentials(true);
  const models = await getKaggleModels();
  const model = String(process.env.KAGGLE_TEST_MODEL || credentials.defaultModel || models[0] || '').trim();
  if (!model) throw new Error('Kaggle returned no available models; check the Kaggle account permissions');

  const response = await fetch(normalizeEndpoint(credentials.url), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + credentials.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'ענה בעברית בשתי מילים: החיבור תקין.' }],
      max_tokens: 40,
      stream: false
    }),
    signal: AbortSignal.timeout(180000)
  });
  const raw = await response.text();
  if (!response.ok) throw new Error('Kaggle chat/completions HTTP ' + response.status + ': ' + raw.slice(0, 400));
  const answer = JSON.parse(raw)?.choices?.[0]?.message?.content;
  if (!String(answer || '').trim()) throw new Error('Empty model response');
  console.log('Kaggle Model Proxy verified; models:', models.length, '; selected:', model, '; sample:', String(answer).slice(0, 160));
})().catch(error => {
  console.error('Kaggle verification failed:', error.message);
  process.exitCode = 1;
});
