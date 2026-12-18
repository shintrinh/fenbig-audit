// node nebius.test.js — mocked fetch, no network, no real key.
const assert = require('assert');
const { explainGaps, DEFAULT_MODEL } = require('./nebius');

const result = {
  shopName: 'Hello Nails 128', score: 3, band: 'Not ready yet', provisional: true,
  gaps: [{ name: 'Website', score: 0, evidence: 'No website found.', fix: 'Publish a one-page site.' }],
};

(async () => {
  let n = 0;
  const ok = (name, cond) => { assert.ok(cond, name); console.log('PASS', name); n++; };

  // 1. No key -> deterministic fallback, no network.
  const noKey = await explainGaps(result, { apiKey: '' });
  ok('no key = fallback', noKey.source === 'fallback' && noKey.text.includes('No website found.'));

  // 2. With key -> Token Factory chat completions, correct model + auth.
  let seen = null;
  const mockFetch = async (url, opts) => {
    seen = { url, opts, body: JSON.parse(opts.body) };
    return { ok: true, json: async () => ({ model: 'openai/gpt-oss-120b', choices: [{ message: { content: 'Plain-English explanation.' } }], usage: { completion_tokens: 50 } }) };
  };
  const clock = [1000, 2000];
  const live = await explainGaps(result, { apiKey: 'test-key-placeholder', fetchImpl: mockFetch, nowImpl: () => clock.shift() });
  ok('nebius source + text', live.source === 'nebius' && live.text === 'Plain-English explanation.');
  ok('endpoint is Token Factory /v1/chat/completions',
    seen.url === 'https://api.tokenfactory.nebius.com/v1/chat/completions');
  ok('default model openai/gpt-oss-120b', seen.body.model === 'openai/gpt-oss-120b' && DEFAULT_MODEL === seen.body.model);
  ok('bearer auth header sent', seen.opts.headers.Authorization === 'Bearer test-key-placeholder');
  ok('prompt carries measured evidence only', seen.body.messages[1].content.includes('No website found.'));
  ok('badge latencyMs measured from the call', live.latencyMs === 1000);
  ok('badge tokensPerSec = completion_tokens / latency', live.completionTokens === 50 && live.tokensPerSec === 50);

  // 2b. No usage in the API response -> tokensPerSec null, never invented.
  const noUsage = await explainGaps(result, {
    apiKey: 'test-key-placeholder',
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Text.' } }] }) }),
  });
  ok('no usage = tokensPerSec null', noUsage.source === 'nebius' && noUsage.tokensPerSec === null && typeof noUsage.latencyMs === 'number');

  // 3. API error -> fallback, never breaks the audit.
  const failing = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const degraded = await explainGaps(result, { apiKey: 'test-key-placeholder', fetchImpl: failing });
  ok('api error = fallback with error noted', degraded.source === 'fallback' && /500/.test(degraded.error));

  console.log(`${n}/${n} PASS`);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
