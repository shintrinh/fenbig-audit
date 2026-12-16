// node audit.test.js — no network (Hello Nails has no website).
const assert = require('assert');
const { runAudit, normalizePublicUrl } = require('./engine');
const { fixFile, previewFixFile } = require('./fixes');
const { paypalConfig, reportPath, createRateLimiter, paywallMode, unlockCodeValid } = require('./config');

(async () => {
  let n = 0; const ok = (name, cond) => { assert.ok(cond, name); console.log('PASS', name); n++; };

  const r = await runAudit({ shopName: 'Hello Nails 128', trade: 'nail', phone: '(212) 995-2288' });
  ok('Hello Nails still 3/100', r.score === 3);
  ok('provisional 6 measured / 4 pending', r.provisional && r.measuredCount === 6 && r.pendingCount === 4);
  ok('pending checks unscored', r.checks.filter((c) => c.score === null).length === 4);
  ok('3 gaps', r.gaps.length === 3);

  const fix = fixFile({ ...r, trade: 'hvac', shopName: 'Test HVAC' });
  ok('fix file has all 10 checks', fix.includes('ALL 10 CHECKS'));
  ok('fix file lists waiting, not scored', fix.includes('WAITING ON YOU / GOOGLE'));
  ok('fix file is trade-specific (HVAC faq)', fix.includes('no heat / no cooling'));
  ok('fix file has 7-day checklist', fix.includes('7-DAY CHECKLIST'));

  ok('paypal empty = placeholder', paypalConfig('').paypalConfigured === false && paypalConfig('').paypalUrl === null);
  ok('paypal fake host rejected', paypalConfig('https://example.com/pay').paypalConfigured === false);
  ok('paypal http rejected', paypalConfig('http://www.paypal.com/ncp/payment/X').paypalConfigured === false);
  const good = paypalConfig('https://www.paypal.com/ncp/payment/EXAMPLE');
  ok('paypal real host accepted', good.paypalConfigured === true && good.priceUsd === 12);
  const test = paypalConfig('https://www.paypal.com/ncp/payment/DZPLXHXCY97LS', '0.01');
  ok('paypal test price', test.paypalConfigured === true && test.priceUsd === 0.01 && test.testPrice === true && test.regularPriceUsd === 12);

  const rp = reportPath({ shopName: 'A & B HVAC', trade: 'hvac', website: 'ab.example', owner: { missedCalls: 'few' } });
  ok('report path encodes params', rp.startsWith('/report?') && rp.includes('shopName=A+%26+B+HVAC') && rp.includes('missedCalls=few'));

  ok('public url normalized', normalizePublicUrl('greatclips.com') === 'https://greatclips.com/');
  ok('public url https kept', normalizePublicUrl('https://www.example.com/menu') === 'https://www.example.com/menu');
  ok('localhost rejected', normalizePublicUrl('http://localhost:3210/admin') === null);
  ok('private ip rejected', normalizePublicUrl('http://192.168.1.1/') === null && normalizePublicUrl('http://10.0.0.5/') === null && normalizePublicUrl('http://172.16.0.9/') === null);
  ok('metadata ip rejected', normalizePublicUrl('http://169.254.169.254/latest/meta-data/') === null);
  ok('credentials + odd port rejected', normalizePublicUrl('https://user:pass@example.com/') === null && normalizePublicUrl('https://example.com:8080/') === null);
  ok('non-http + bare word rejected', normalizePublicUrl('file:///etc/passwd') === null && normalizePublicUrl('hellonails') === null);
  const rejected = await runAudit({ shopName: 'Bad URL', trade: 'nail', website: 'http://127.0.0.1:3210/' });
  ok('rejected website scored dead, no fetch', rejected.signals.websiteLive === false && rejected.signals.httpStatus === 0);

  const allow = createRateLimiter(3, 60000);
  ok('rate limiter allows up to limit', allow('1.2.3.4', 1000) && allow('1.2.3.4', 1001) && allow('1.2.3.4', 1002));
  ok('rate limiter blocks over limit, other ip ok', allow('1.2.3.4', 1003) === false && allow('5.6.7.8', 1003) === true);
  ok('rate limiter window resets', allow('1.2.3.4', 1000 + 60001) === true);

  ok('paywall defaults demo, paid only explicit', paywallMode('') === 'demo' && paywallMode('demo') === 'demo' && paywallMode('paid') === 'paid' && paywallMode('PAID') === 'paid');
  ok('unlock code exact only', unlockCodeValid('ABC-123', 'ABC-123') && !unlockCodeValid('ABC-124', 'ABC-123') && !unlockCodeValid('', 'ABC-123') && !unlockCodeValid('ABC-123', ''));
  const preview = previewFixFile(r);
  ok('preview has gaps, locks scripts', preview.includes('YOUR 3 BIGGEST GAPS') && preview.includes('LOCKED IN THE FULL FIX PACK') && !preview.includes('Phone greeting (30 seconds)'));
  ok('full fix file still complete', fixFile(r).includes('READY-TO-USE FIXES') && fixFile(r).includes('7-DAY CHECKLIST'));

  console.log(`${n}/${n} PASS`);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
