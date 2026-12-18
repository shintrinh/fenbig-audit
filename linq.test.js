// Simulated Linq webhook tests — no network, no real sends.
// Run: node linq.test.js
const assert = require('assert');
const { runAudit } = require('./engine');
const linq = require('./linq');

const evt = (text, id = 'evt_1', extra = {}) => ({
  event_type: 'message.received',
  event_id: id,
  webhook_version: '2026-02-03',
  data: {
    id: 'msg_1',
    chat: { id: 'chat_123', health_status: 'HEALTHY' },
    sender_handle: { handle: '+12125550123' },
    parts: [{ type: 'text', value: text }],
    ...extra,
  },
});

(async () => {
  let passed = 0;
  const ok = (name) => { passed++; console.log('PASS', name); };

  // 1. Hello Nails 128 (no website) -> score msg without link, then report msg with link
  const sent = [];
  const send = async (chatId, text) => sent.push({ chatId, text });
  const r1 = await linq.handleInbound({ payload: evt('Hello Nails 128'), runAudit, send });
  assert.strictEqual(r1.action, 'audit-sent');
  assert.strictEqual(r1.score, 3);
  assert.strictEqual(sent.length, 2);
  assert.ok(sent[0].text.includes('3/100'), sent[0].text);
  assert.ok(!/https?:\/\//.test(sent[0].text), 'first message must be link-free');
  assert.ok(sent[1].text.includes('audit.fenbig.com'));
  ok('hello-nails audit reply loop (3/100, link only in msg 2)');

  // 2. Duplicate delivery ignored
  const seen = new Set(['evt_dup']);
  const r2 = await linq.handleInbound({ payload: evt('Hello Nails 128', 'evt_dup'), runAudit, send, seenEventIds: seen });
  assert.strictEqual(r2.action, 'ignored');
  ok('duplicate event_id ignored');

  // 3. Opt-out: exact keyword, opt out variant, conversational, health status
  for (const t of ['STOP', 'opt out', 'Opt-Out', 'please stop messaging me']) {
    const before = sent.length;
    const r = await linq.handleInbound({ payload: evt(t, 'evt_' + t), runAudit, send });
    assert.strictEqual(r.action, 'opted-out', t);
    assert.strictEqual(sent.length, before, 'no send after opt-out: ' + t);
  }
  const rHealth = await linq.handleInbound({
    payload: evt('Hello Nails 128', 'evt_health', { chat: { id: 'chat_123', health_status: 'OPTED_OUT' } }),
    runAudit, send,
  });
  assert.strictEqual(rHealth.action, 'opted-out');
  ok('opt-out keywords + OPTED_OUT health status block all sends');

  // 4. Shop parsing: name+website+trade, greeting stripped
  assert.deepStrictEqual(
    linq.parseShopRequest('Hi, audit for BrightSmile Dental brightsmile.example.com'),
    { shopName: 'BrightSmile Dental', website: 'brightsmile.example.com', trade: 'dental' });
  assert.strictEqual(linq.parseShopRequest('FixIt HVAC').trade, 'hvac');
  assert.strictEqual(linq.parseShopRequest('AUDIT Hello Nails 128').shopName, 'Hello Nails 128');
  ok('shop name / website / trade parsing');

  // 5. Empty text asks for shop name instead of auditing nothing
  const r5 = await linq.handleInbound({ payload: evt('', 'evt_empty'), runAudit, send });
  assert.strictEqual(r5.action, 'asked-shop-name');
  ok('empty message asks for shop name');

  // 6. Non-message events ignored
  const r6 = await linq.handleInbound({ payload: { event_type: 'message.delivered', data: {} }, runAudit, send });
  assert.strictEqual(r6.action, 'ignored');
  ok('non message.received ignored');

  // 7. Signature verification: valid passes, tampered body + stale ts fail
  const secret = 'whsec_' + Buffer.from('test-signing-key-0123456789').toString('base64');
  const body = JSON.stringify(evt('Hello Nails 128'));
  const ts = String(Math.floor(Date.now() / 1000));
  const keyBytes = Buffer.from('test-signing-key-0123456789');
  const sig = 'v1,' + require('crypto').createHmac('sha256', keyBytes).update(`msg_9.${ts}.${body}`).digest('base64');
  const headers = { 'webhook-id': 'msg_9', 'webhook-timestamp': ts, 'webhook-signature': sig };
  assert.strictEqual(await linq.verifySignature({ secret, rawBody: body, headers }), true);
  assert.strictEqual(await linq.verifySignature({ secret, rawBody: body + 'x', headers }), false);
  assert.strictEqual(await linq.verifySignature({
    secret, rawBody: body,
    headers: { ...headers, 'webhook-timestamp': String(Number(ts) - 3600) },
  }), false);
  ok('Standard Webhooks signature verify / tamper / replay window');

  // 8. Send body wraps parts in `message` (V3 schema; flat {parts} = no reply)
  let captured = null;
  await linq.sendText({
    apiKey: 'test', chatId: 'chat_123', text: 'hi',
    fetchImpl: async (url, opts) => { captured = { url, body: JSON.parse(opts.body) }; return { ok: true, json: async () => ({}) }; },
  });
  assert.ok(captured.url.endsWith('/chats/chat_123/messages'));
  assert.deepStrictEqual(captured.body, { message: { parts: [{ type: 'text', value: 'hi' }] } });
  ok('sendText body = {message:{parts:[...]}}');

  // 9. Keywords are never shop names: YES = trial lead (no audit),
  // HI/HELLO/HEY/START = greeting asking for AUDIT + shop name.
  const noAudit = async () => { throw new Error('runAudit must not run for keywords'); };
  for (const t of ['YES', 'yes', 'Yes please!']) {
    const kwSent = [];
    const r = await linq.handleInbound({
      payload: evt(t, 'evt_kw_' + t), runAudit: noAudit,
      send: async (chatId, text) => kwSent.push({ chatId, text }),
    });
    assert.strictEqual(r.action, 'trial-lead', t);
    assert.strictEqual(kwSent.length, 1, t);
    assert.ok(/free FenBig trial/i.test(kwSent[0].text), kwSent[0].text);
    assert.ok(/Shop name \+ city/.test(kwSent[0].text), kwSent[0].text);
    assert.ok(/1 business day/.test(kwSent[0].text), kwSent[0].text);
    assert.ok(!/\/100/.test(kwSent[0].text), 'no audit score for YES: ' + t);
    assert.strictEqual(linq.parseShopRequest(t).shopName, '', t);
  }
  for (const t of ['HI', 'hi!', 'HELLO', 'hey', 'START', 'start.']) {
    const kwSent = [];
    const r = await linq.handleInbound({
      payload: evt(t, 'evt_kw_' + t), runAudit: noAudit,
      send: async (chatId, text) => kwSent.push({ chatId, text }),
    });
    assert.strictEqual(r.action, 'greeting', t);
    assert.strictEqual(kwSent.length, 1, t);
    assert.ok(/AUDIT \+ your shop name/.test(kwSent[0].text), kwSent[0].text);
    assert.ok(!/\/100/.test(kwSent[0].text), 'no audit score for greeting: ' + t);
    assert.strictEqual(linq.parseShopRequest(t).shopName, '', t);
  }
  // ...but a greeting prefix on a real shop name still audits.
  assert.strictEqual(linq.classifyKeyword('Hello Nails 128'), null);
  assert.strictEqual(linq.classifyKeyword('AUDIT Hello Nails 128'), null);
  ok('YES trial-lead + HI/HELLO/HEY/START greeting, never audited as shop names');

  // 10. Automated senders never enter the loop (live incident 16/12/2026:
  // retail shortcode boilerplate parsed as shop names, 12 auto-replies).
  const autoTexts = [
    "Chico's: TODAY ONLY! EXTRA 50% OFF our merriest markdowns. Shop now: https://example.com/x",
    "Chico's: Thanks for texting! We didn't understand your message. Reply HELP for help. Reply STOP to cancel.",
    "Chico's: You have been opted out and will no longer receive messages unless you resubscribe.",
  ];
  for (const [i, t] of autoTexts.entries()) {
    const autoSent = [];
    const r = await linq.handleInbound({
      payload: evt(t, 'evt_auto_' + i, { sender_handle: { handle: '12345' } }),
      runAudit: noAudit,
      send: async (chatId, text) => autoSent.push({ chatId, text }),
    });
    assert.strictEqual(r.action, 'ignored', t);
    assert.strictEqual(autoSent.length, 0, 'no reply to shortcode: ' + t);
  }
  // Boilerplate from a normal-looking number is ignored too...
  const boilerSent = [];
  const rBoiler = await linq.handleInbound({
    payload: evt('You have been opted out. Reply STOP to cancel.', 'evt_boiler'),
    runAudit: noAudit,
    send: async (chatId, text) => boilerSent.push({ chatId, text }),
  });
  assert.strictEqual(rBoiler.action, 'ignored');
  assert.strictEqual(boilerSent.length, 0);
  // ...while a real shop owner on a normal number still audits.
  assert.strictEqual(linq.isAutomatedSender('+12125550123'), false);
  assert.strictEqual(linq.isAutomatedSender('12345'), true);
  assert.strictEqual(linq.isAutomatedSender('CHICOS'), true);
  ok('shortcode/automated boilerplate ignored, no auto-reply loop');

  // 11. Redacted proof turns: real 15/12 thread, 5 turns, no PII.
  const turns = linq.REDACTED_TURNS;
  assert.strictEqual(turns.redacted, true);
  assert.ok(/redacted/i.test(turns.label));
  assert.strictEqual(turns.turns.length, 5);
  assert.deepStrictEqual(turns.turns.map((t) => t.inbound),
    ['Activate', 'AUDIT Hello Nails 128', 'STOP', 'START', 'YES']);
  assert.ok(turns.turns[1].outbound[0].includes('3/100'));
  assert.ok(!/https?:\/\//.test(turns.turns[1].outbound[0]), 'score msg link-free');
  assert.ok(turns.turns[1].outbound[1].includes('audit.fenbig.com'));
  assert.deepStrictEqual(turns.turns[2].outbound, [], 'STOP got no reply');
  const turnsJson = JSON.stringify(turns);
  assert.ok(!/929/.test(turnsJson), 'tester number must be redacted');
  assert.ok(!/@/.test(turnsJson), 'no email/PII in turns');
  ok('redacted 5-turn proof transcript (15/12, no PII, STOP silent)');

  // 12. /api/brain tester brain: same classification + audit, no send.
  const bStart = await linq.brainReply({ message: 'START', runAudit: noAudit });
  assert.strictEqual(bStart.action, 'greeting');
  assert.ok(/AUDIT \+ your shop name/.test(bStart.reply));
  const bAudit = await linq.brainReply({ message: 'AUDIT Hello Nails 128', runAudit });
  assert.strictEqual(bAudit.action, 'audit-sent');
  assert.strictEqual(bAudit.score, 3);
  assert.ok(bAudit.reply.includes('3/100') && bAudit.reply.includes('audit.fenbig.com'));
  const bYes = await linq.brainReply({ message: 'YES', runAudit: noAudit });
  assert.strictEqual(bYes.action, 'trial-lead');
  const bStop = await linq.brainReply({ message: 'STOP', runAudit: noAudit });
  assert.strictEqual(bStop.action, 'opted-out');
  assert.strictEqual(bStop.reply, '');
  await assert.rejects(() => linq.brainReply({ message: '  ', runAudit }), /message is required/);
  ok('brainReply tester (START/AUDIT/YES/STOP, empty rejected)');

  console.log(`\n${passed}/12 PASS`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
