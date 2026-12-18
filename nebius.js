// Optional Nebius Token Factory enrichment for FenBig Audit.
//
// The audit score itself is deterministic (engine.js) and never depends on
// a model. When NEBIUS_API_KEY is set, this module asks an open model on
// Nebius Token Factory to turn the measured gaps into a short plain-English
// explanation for the shop owner. Without a key (or on any API error) it
// falls back to the deterministic evidence text, so the product works
// end-to-end with zero model spend.
//
// Token Factory is OpenAI-compatible:
//   base URL  https://api.tokenfactory.nebius.com/v1
//   endpoint  POST /chat/completions, Authorization: Bearer <NEBIUS_API_KEY>
//   model     openai/gpt-oss-120b (override with NEBIUS_MODEL)
//
// Status: live in the Worker since 15/12/2026. The $25 Token Factory
// credit landed, NEBIUS_API_KEY is stored as a Worker secret, /health
// reports nebiusConfigured:true, and samples/nebius-hello-nails-128.json
// captures a real explanation response (source: nebius).

const NEBIUS_BASE_URL = 'https://api.tokenfactory.nebius.com/v1';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';

function fallbackText(result) {
  const lines = (result.gaps || []).map(
    (g, i) => `${i + 1}. ${g.name} (${g.score}/10) — ${g.evidence} Fix: ${g.fix}`,
  );
  return lines.join('\n');
}

async function explainGaps(result, { apiKey, model, fetchImpl = fetch, nowImpl = Date.now } = {}) {
  const key = apiKey !== undefined ? apiKey : ((typeof process !== 'undefined' && process.env && process.env.NEBIUS_API_KEY) || '');
  const modelId = model || (typeof process !== 'undefined' && process.env && process.env.NEBIUS_MODEL) || DEFAULT_MODEL;
  if (!key) return { source: 'fallback', model: null, text: fallbackText(result) };

  const gaps = (result.gaps || [])
    .map((g) => `- ${g.name}: ${g.score}/10. Evidence: ${g.evidence} Suggested fix: ${g.fix}`)
    .join('\n');
  const prompt = [
    `A local service shop (${result.shopName || 'unnamed shop'}) scored ${result.score}/100`,
    `(${result.band}${result.provisional ? ', provisional' : ''}) on a readiness audit.`,
    'Its biggest measured gaps are:',
    gaps,
    '',
    'Write a short, friendly explanation for the owner: what each gap costs them',
    'in missed bookings, and the first concrete step to fix it. Use only the',
    'evidence above — do not invent numbers, reviews, or facts about the shop.',
    'Plain text, under 180 words.',
  ].join('\n');

  try {
    const startedAt = nowImpl();
    const res = await fetchImpl(`${NEBIUS_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelId,
        messages: [
          { role: 'system', content: 'You explain audit results to small-business owners in plain English.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.3,
        max_tokens: 400,
      }),
    });
    if (!res.ok) throw new Error(`Nebius HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('Nebius returned no content');
    // Live badge metrics, measured on this call — never hardcoded.
    // latencyMs: wall time of the Token Factory request. tokensPerSec:
    // usage.completion_tokens from the API response over that latency;
    // null when the API returns no usage (badge omits it, no guessing).
    const latencyMs = Math.max(0, Math.round(nowImpl() - startedAt));
    const completionTokens = Number(data?.usage?.completion_tokens) || null;
    const tokensPerSec = completionTokens && latencyMs > 0
      ? Math.round((completionTokens / (latencyMs / 1000)) * 10) / 10
      : null;
    return { source: 'nebius', model: data?.model || modelId, text, latencyMs, completionTokens, tokensPerSec };
  } catch (e) {
    return { source: 'fallback', model: modelId, error: String(e.message || e), text: fallbackText(result) };
  }
}

module.exports = { NEBIUS_BASE_URL, DEFAULT_MODEL, explainGaps, fallbackText };
