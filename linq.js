// Linq (iMessage) reply loop for FenBig Audit — Merry Shipmas, built 14/12/2026
// inbound-first loop, live on the sandbox line since 15/12/2026.
//
// Flow (inbound-first, per Linq best practices):
//   shop owner texts shop name (+ website if any)
//   -> msg 1 (no link): score + band + 3 biggest gaps, plain text
//   -> msg 2: link to full report + fix file download
// Whole-message keywords are never shop names: YES = free-trial lead
// (thank-you + setup steps, no audit), HI/HELLO/HEY/START = greeting
// asking for AUDIT + shop name. Opt-out keywords stop all outbound
// immediately. Duplicate webhook
// deliveries (same event_id) are ignored by the caller via seenEventIds.
//
// Docs verified 14/12/2026:
//   Send:    POST https://api.linqapp.com/api/partner/v3/chats/{chat_id}/messages
//            { message: { parts: [{ type: "text", value }] } } — parts MUST be
//            wrapped in `message` (verified docs.linqapp.com sending-messages
//            15/12/2026; flat {parts} was the no-reply bug), Bearer key
//   Webhook: subscription target_url pinned ?version=2026-02-03,
//            event message.received, Standard Webhooks signing
//            (webhook-id / webhook-timestamp / webhook-signature: v1,<base64>),
//            secret whsec_<base64>, signed content "{id}.{timestamp}.{body}".

const LINQ_API = 'https://api.linqapp.com/api/partner/v3';
const REPORT_URL = 'https://audit.fenbig.com';

// Exact, case-sensitive whole-message keywords (Linq spec); OPT OUT any casing.
const OPT_OUT_EXACT = new Set(['STOP', 'UNSUBSCRIBE', 'OPTOUT', 'CANCEL', 'END', 'QUIT']);
function isOptOut(text) {
  const t = String(text || '').trim();
  if (OPT_OUT_EXACT.has(t)) return true;
  if (/^opt[-\s]?out$/i.test(t)) return true;
  // Clear conversational intent is our job to catch.
  return /\b(stop messaging|stop texting|do not (text|message) me|leave me alone)\b/i.test(t);
}

// Automated senders must never enter the audit loop. Live incident
// 16/12/2026: a retail shortcode's marketing/opt-out boilerplate was
// parsed as shop names, so the bot and the shortcode auto-replied to
// each other 12 times in ~1 minute and polluted the lead store.
// Shop owners text from a normal phone number; shortcodes (<=6 digits)
// and alphanumeric sender IDs are machines. Automated boilerplate text
// is ignored even if it somehow arrives from a normal-looking number.
function isAutomatedSender(from) {
  const f = String(from || '').trim();
  if (!f) return false;
  if (/[a-z]/i.test(f)) return true; // alphanumeric sender ID
  const digits = f.replace(/\D/g, '');
  return digits.length > 0 && digits.length <= 6; // shortcode
}
function isAutomatedMessage(text) {
  const t = String(text || '');
  return /\b(reply stop to (cancel|unsubscribe|opt ?out)|you have been opted out|thanks for texting|didn'?t understand your message|msg ?& ?data rates|message and data rates)\b/i.test(t);
}

// Tolerate both payload versions: 2026-02-03 nests message at data with
// data.chat / sender_handle / parts[]; older shapes use flat fields.
function parseInbound(payload) {
  const type = payload && (payload.event_type || payload.type || payload.event);
  if (type !== 'message.received') return null;
  const d = payload.data || {};
  const msg = d.message || d;
  const parts = msg.parts || [];
  const text = parts.filter((p) => p && p.type === 'text').map((p) => p.value || p.text || '').join(' ').trim()
    || msg.text || '';
  return {
    eventId: payload.event_id || payload.id || null,
    chatId: d.chat?.id || msg.chat?.id || d.chat_id || msg.chat_id || d.thread_id || null,
    from: d.sender_handle?.handle || msg.sender_handle?.handle || d.from_handle?.handle || d.from || null,
    healthStatus: String(d.chat?.health_status || msg.chat?.health_status || '').toUpperCase() || null,
    direction: msg.direction || null,
    isFromMe: Boolean(msg.is_from_me || d.sender_handle?.is_me),
    text,
  };
}

// Whole-message keywords only (optional trailing punctuation, any casing):
// "YES" answers the trial CTA in the report message; greetings / START
// open the conversation. Neither is ever parsed as a shop name, so
// "Hello Nails 128" still audits while a bare "HELLO" does not.
function classifyKeyword(text) {
  const t = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[!.,]+$/, '').trim();
  if (t === 'yes' || t === 'yes please') return 'trial-yes';
  if (t === 'hi' || t === 'hello' || t === 'hey' || t === 'start') return 'greeting';
  return null;
}

function formatTrialLeadMessage() {
  return [
    "Thanks — you're in for the free FenBig trial. No card needed.",
    '',
    'To set up your trial number, reply with:',
    '1. Shop name + city',
    '2. Phone number we should forward calls to',
    '3. Opening hours',
    '',
    "We'll set it up within 1 business day, send your trial number, and do a short test call with you to confirm the greeting and transfer number.",
    'Text STOP to opt out.',
  ].join('\n');
}

function formatGreetingMessage() {
  return 'Hi! Text AUDIT + your shop name (and website if you have one) and we will run your free shop-readiness check right here. Example: AUDIT Hello Nails 128';
}

const TRADE_WORDS = [
  ['nail', /\b(nails?|manicure|pedicure|salon)\b/i],
  ['hvac', /\b(hvac|heating|cooling|air conditioning|furnace)\b/i],
  ['plumbing', /\b(plumbing|plumber|drain|sewer)\b/i],
  ['dental', /\b(dental|dentist|orthodont)/i],
];

// "Hello Nails 128" / "Great Clips greatclips.com" / "my shop is X, site Y"
function parseShopRequest(text) {
  const raw = String(text || '').trim();
  if (classifyKeyword(raw)) return { shopName: '', website: '', trade: 'other' };
  const urlMatch = raw.match(/(https?:\/\/[^\s]+|(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,}(?:\/[^\s]*)?|(?:www\.)?[a-z0-9-]+\.[a-z]{2,}(?:\/[^\s]*)?)/i);
  const website = urlMatch ? urlMatch[1].replace(/[.,)]$/, '') : '';
  let shopName = raw.replace(urlMatch ? urlMatch[0] : '', ' ').trim()
    .replace(/^(hi|hello|hey)[,!.\s]+/i, '')
    .replace(/^(my shop is|shop name is|audit( for)?|check|run (an? )?audit( for)?)[:\s]+/i, '')
    .replace(/\s+/g, ' ').replace(/^[-–—,.\s]+|[-–—,.\s]+$/g, '').trim();
  if (!shopName && website) shopName = website.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  const trade = (TRADE_WORDS.find(([, re]) => re.test(raw)) || ['other'])[0];
  return { shopName, website, trade };
}

function formatScoreMessage(result) {
  const lines = [
    `${result.shopName}: ${result.score}/100 — ${result.band}${result.provisional ? ' (provisional)' : ''}.`,
    '',
    'Your 3 biggest gaps:',
    ...result.gaps.map((g, i) => `${i + 1}. ${g.name} (${g.score}/10) — ${g.evidence}`),
  ];
  if (result.provisional) {
    lines.push('', `${result.pendingCount} check(s) still need your answers (Google listing, missed calls, after-hours booking) to finish the score.`);
  }
  lines.push('', 'Reply with your shop website if we missed it, or text STOP to opt out.');
  return lines.join('\n');
}

// Second message may carry the link (first outbound stays link-free).
function formatReportMessage(result) {
  return `Full report + ready-to-use fix file for ${result.shopName}: ${REPORT_URL}\n`
    + 'Want a free trial number that answers and books for you? Reply YES and we will set it up.';
}

async function sendText({ apiKey, chatId, text, fetchImpl = fetch }) {
  const res = await fetchImpl(`${LINQ_API}/chats/${encodeURIComponent(chatId)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { parts: [{ type: 'text', value: text }] } }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // 403 / code 2024 = recipient opted out: honor it, never retry.
    const err = new Error(`Linq send failed HTTP ${res.status}: ${body.slice(0, 200)}`);
    err.status = res.status;
    err.optedOut = res.status === 403 && /2024/.test(body);
    throw err;
  }
  return res.json().catch(() => ({}));
}

// Standard Webhooks verification (WebCrypto: works in Workers and Node 24).
async function verifySignature({ secret, rawBody, headers, nowSec = Math.floor(Date.now() / 1000) }) {
  const id = headers['webhook-id'];
  const ts = headers['webhook-timestamp'];
  const sig = headers['webhook-signature'];
  if (!secret || !id || !ts || !sig) return false;
  if (Math.abs(nowSec - Number(ts)) > 300) return false; // 5-min replay window
  const keyBytes = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${rawBody}`));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return sig.split(' ').some((s) => {
    if (!s.startsWith('v1,')) return false;
    const given = s.slice(3);
    if (given.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  });
}

// Orchestrates one inbound event. runAudit + send are injected for testing.
// Returns an action record; never sends to an opted-out chat.
async function handleInbound({ payload, runAudit, send, seenEventIds = new Set() }) {
  const inbound = parseInbound(payload);
  if (!inbound) return { action: 'ignored', reason: 'not message.received' };
  if (inbound.eventId && seenEventIds.has(inbound.eventId)) return { action: 'ignored', reason: 'duplicate event_id' };
  if (inbound.eventId) seenEventIds.add(inbound.eventId);
  if (!inbound.chatId) return { action: 'ignored', reason: 'no chat_id' };
  if (inbound.direction === 'outbound' || inbound.isFromMe) return { action: 'ignored', reason: 'outbound/from-me' };
  if (inbound.healthStatus === 'OPTED_OUT' || isOptOut(inbound.text)) {
    return { action: 'opted-out', chatId: inbound.chatId };
  }
  if (isAutomatedSender(inbound.from) || isAutomatedMessage(inbound.text)) {
    return { action: 'ignored', reason: 'automated sender/message', chatId: inbound.chatId };
  }
  const keyword = classifyKeyword(inbound.text);
  if (keyword === 'trial-yes') {
    await send(inbound.chatId, formatTrialLeadMessage());
    return { action: 'trial-lead', chatId: inbound.chatId, from: inbound.from, text: inbound.text };
  }
  if (keyword === 'greeting') {
    await send(inbound.chatId, formatGreetingMessage());
    return { action: 'greeting', chatId: inbound.chatId, from: inbound.from, text: inbound.text };
  }
  const shop = parseShopRequest(inbound.text);
  if (!shop.shopName) {
    await send(inbound.chatId, 'Hi! Text us your shop name (and website if you have one) and we will run your free shop-readiness check right here.');
    return { action: 'asked-shop-name', chatId: inbound.chatId, from: inbound.from, text: inbound.text };
  }
  const result = await runAudit({ shopName: shop.shopName, trade: shop.trade, website: shop.website });
  await send(inbound.chatId, formatScoreMessage(result));
  await send(inbound.chatId, formatReportMessage(result));
  return { action: 'audit-sent', chatId: inbound.chatId, from: inbound.from, text: inbound.text, shopName: shop.shopName, website: shop.website, trade: shop.trade, score: result.score, band: result.band };
}

// --- Shipmas proof surface (added 18/12/2026) -------------------------------
// GET /api/turns serves this redacted transcript of the real Linq test
// thread on 15/12/2026 (Asia/Saigon). Inbound texts, order and timestamps
// are from the project log; bot replies are the exact formatter output
// above for that audit (score/gaps match samples/hello-nails-128.json).
// Tester phone numbers are redacted; the sandbox line is the public one
// already printed on audit.fenbig.com. STOP got no reply by design.
const HELLO_NAILS_RESULT = {
  shopName: 'Hello Nails 128', score: 3, band: 'Not ready yet',
  provisional: true, pendingCount: 4,
  gaps: [
    { name: 'Online booking', score: 0, evidence: 'No website — customers cannot book online at all.' },
    { name: 'Opening hours clear', score: 0, evidence: 'No website — hours only exist on listings the shop may not control.' },
    { name: 'Services and prices listed', score: 0, evidence: 'No website — no service list or prices for customers to check before calling.' },
  ],
};
const REDACTED_TURNS = {
  ok: true,
  redacted: true,
  label: 'Redacted transcript of the real Linq test thread, 15/12/2026 (Asia/Saigon). Tester phone numbers removed; no other PII. Bot reply texts are the formatter output for that audit; STOP intentionally received no reply.',
  channel: 'Linq iMessage sandbox +1 (949) 695-7943',
  date: '2026-12-15',
  timezone: 'Asia/Saigon',
  turns: [
    {
      n: 1, at: '09:51', from: 'tester (number redacted)', inbound: 'Activate',
      outbound: ['Activated. You can now text [redacted] from your Linq sandbox number.'],
      note: 'Linq sandbox activation reply (system message, not the audit bot).',
    },
    {
      n: 2, at: '10:14', from: 'tester (number redacted)', inbound: 'AUDIT Hello Nails 128',
      outbound: [formatScoreMessage(HELLO_NAILS_RESULT), formatReportMessage(HELLO_NAILS_RESULT)],
      note: 'Real audit: 3/100 provisional, link only in the second message.',
    },
    {
      n: 3, at: '10:18', from: 'tester (number redacted)', inbound: 'STOP',
      outbound: [],
      note: 'Opt-out honoured: no reply sent.',
    },
    {
      n: 4, at: '10:20–10:21', from: 'tester (number redacted)', inbound: 'START',
      outbound: [formatGreetingMessage()],
      note: 'START and YES were tested in the 10:20–10:21 window.',
    },
    {
      n: 5, at: '10:20–10:21', from: 'tester (number redacted)', inbound: 'YES',
      outbound: [formatTrialLeadMessage()],
      note: 'YES = free-trial lead, never parsed as a shop name.',
    },
  ],
};

// POST /api/brain tester: same brain as the Linq webhook (keyword
// classification + parseShopRequest + runAudit + formatters) with no
// send, no webhook and no persistence, so judges can try it over HTTP.
async function brainReply({ message, runAudit }) {
  const text = String(message || '').trim().slice(0, 500);
  if (!text) throw new Error('message is required');
  if (isOptOut(text)) return { ok: true, action: 'opted-out', reply: '', note: 'Opt-out honoured: the live loop sends nothing.' };
  if (isAutomatedMessage(text)) return { ok: true, action: 'ignored', reply: '', note: 'Automated boilerplate is ignored by the live loop.' };
  const keyword = classifyKeyword(text);
  if (keyword === 'trial-yes') return { ok: true, action: 'trial-lead', reply: formatTrialLeadMessage() };
  if (keyword === 'greeting') return { ok: true, action: 'greeting', reply: formatGreetingMessage() };
  const shop = parseShopRequest(text);
  if (!shop.shopName) {
    return { ok: true, action: 'asked-shop-name', reply: 'Hi! Text us your shop name (and website if you have one) and we will run your free shop-readiness check right here.' };
  }
  const result = await runAudit({ shopName: shop.shopName, trade: shop.trade, website: shop.website });
  return {
    ok: true, action: 'audit-sent', shopName: shop.shopName, website: shop.website,
    trade: shop.trade, score: result.score, band: result.band,
    reply: formatScoreMessage(result) + '\n\n' + formatReportMessage(result),
  };
}

module.exports = {
  LINQ_API, REPORT_URL, isOptOut, isAutomatedSender, isAutomatedMessage, classifyKeyword, parseInbound, parseShopRequest,
  formatScoreMessage, formatReportMessage, formatTrialLeadMessage, formatGreetingMessage,
  sendText, verifySignature, handleInbound, REDACTED_TURNS, brainReply,
};
