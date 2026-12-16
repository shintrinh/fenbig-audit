// AI Readiness Audit engine — Merry Shipmas day 1 (13/12/2026)
// 10 checks, each 0-10. Measured from real data (server-side fetch via curl).
// Checks that cannot be measured automatically are marked "needs-owner"
// and excluded from the score denominator — never invent points.
const { execFile } = require('child_process');

function fetchUrl(url, timeoutSec = 20) {
  return new Promise((resolve) => {
    execFile('curl', ['-sL', '--max-time', String(timeoutSec), '-A',
      'Mozilla/5.0 (compatible; ReadinessAudit/1.0)', '-w', '\n__HTTP__%{http_code} %{url_effective}', url],
      { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
        if (err && !stdout) return resolve({ ok: false, status: 0, finalUrl: url, html: '', error: String(err.message || err) });
        const m = stdout.match(/\n__HTTP__(\d+) (\S+)\s*$/);
        const status = m ? Number(m[1]) : 0;
        const finalUrl = m ? m[2] : url;
        const html = m ? stdout.slice(0, m.index) : stdout;
        resolve({ ok: status >= 200 && status < 400, status, finalUrl, html });
      });
  });
}

// Light SSRF guard: only fetch public http(s) URLs on standard ports.
// Rejects credentials-in-URL, localhost/.local/.internal names and
// private/loopback/link-local IP literals. Returns normalized URL or null.
function normalizePublicUrl(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 2048 || /\s/.test(value)) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== '80' && u.port !== '443') return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) return null;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (v4.slice(1).some((p) => Number(p) > 255)) return null;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return null;
    if (a === 169 && b === 254) return null;
    if (a === 172 && b >= 16 && b <= 31) return null;
    if (a === 192 && b === 168) return null;
    if (a === 100 && b >= 64 && b <= 127) return null;
    return u.toString();
  }
  if (host.includes(':')) { // IPv6 literal: block loopback/link-local/ULA
    if (host === '::1' || host.startsWith('fe8') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb') || host.startsWith('fc') || host.startsWith('fd')) return null;
    return u.toString();
  }
  if (!host.includes('.') || !/^[a-z0-9.-]+$/.test(host) || host.startsWith('.') || host.startsWith('-') || host.includes('..')) return null;
  return u.toString();
}

const stripTags = (html) => html.replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const digits = (s) => String(s || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

function check(id, name, score, evidence, fix) {
  return { id, name, score, max: 10, status: score === null ? 'needs-owner' : 'measured', evidence, fix };
}

async function runAudit(input) {
  const { shopName = '', trade = 'other', website = '', phone = '', gbpUrl = '', owner = {} } = input;
  const hasWebsiteInput = Boolean(website && website.trim());
  const websiteUrl = hasWebsiteInput ? normalizePublicUrl(website) : null;
  const websiteRejected = hasWebsiteInput && !websiteUrl;
  let site = null, html = '', text = '', lower = '';
  if (websiteRejected) site = { ok: false, status: 0, finalUrl: String(website).trim(), html: '', error: 'invalid or non-public URL' };
  if (websiteUrl) {
    site = await fetchUrl(websiteUrl);
    html = site.html || ''; text = stripTags(html); lower = (html + ' ' + text).toLowerCase();
  }
  const siteLive = Boolean(site && site.ok && html.length > 200);
  const noSite = !hasWebsiteInput;
  const siteDead = hasWebsiteInput && !siteLive;

  // Extra signals (shown as evidence, folded into checks below)
  const signals = {
    websiteProvided: hasWebsiteInput,
    websiteLive: siteLive,
    httpStatus: site ? site.status : null,
    finalUrl: site ? site.finalUrl : null,
    https: site ? site.finalUrl.startsWith('https://') : null,
    mobileViewport: siteLive ? /name=["']viewport["']/i.test(html) : null,
    localBusinessSchema: siteLive ? /LocalBusiness|NailSalon|Dentist|HVACBusiness|Plumber/i.test(html) : null,
    clickToCall: siteLive ? /href=["']tel:/i.test(html) : null,
  };

  const checks = [];

  // 1. Online booking
  const bookingProviders = ['calendly', 'square.site', 'squareup', 'booksy', 'fresha', 'vagaro', 'acuity', 'schedulicity', 'mindbody', 'boulevard', 'setmore', 'simplybook'];
  const bookingHit = bookingProviders.find((p) => lower.includes(p));
  const bookingWords = /(book (now|online|an appointment)|schedule (now|online|an appointment|service)|online booking|request an appointment|check[- ]in online|online check[- ]in|join (the )?waitlist)/i.test(text);
  if (noSite) checks.push(check(1, 'Online booking', 0, 'No website — customers cannot book online at all.', 'Add online booking (even a simple form or a Booksy/Square link) so customers can book after hours.'));
  else if (siteDead) checks.push(check(1, 'Online booking', 0, `Website did not load (HTTP ${site.status}).`, 'Fix the website first — a dead site blocks every online booking.'));
  else checks.push(check(1, 'Online booking', bookingHit ? 10 : bookingWords ? 7 : 2,
    bookingHit ? `Booking provider found on site: ${bookingHit}.` : bookingWords ? 'Site mentions booking/appointments but no known booking provider detected.' : 'No booking link or booking wording found on the homepage.',
    'Put a clear "Book online" button above the fold, linked to a real booking calendar.'));

  // 2. Phone visible + click-to-call
  const phoneDigits = digits(phone);
  const phoneOnSite = phoneDigits.length >= 10 && digits(text).includes(phoneDigits);
  const anyPhone = /(\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4})/.test(text);
  if (noSite) checks.push(check(2, 'Phone number easy to find', 2, 'No website — phone only exists wherever the shop is listed elsewhere.', 'A simple one-page site with a tap-to-call number catches customers who search before calling.'));
  else if (siteDead) checks.push(check(2, 'Phone number easy to find', 0, `Website did not load (HTTP ${site.status}).`, 'Fix the website first.'));
  else checks.push(check(2, 'Phone number easy to find',
    (phoneOnSite || anyPhone) ? (signals.clickToCall ? 10 : 7) : 2,
    `${phoneOnSite ? 'Your phone number is on the homepage' : anyPhone ? 'A phone number is on the homepage' : 'No phone number found on the homepage'}${signals.clickToCall ? ', tap-to-call enabled.' : ', but not tap-to-call.'}`,
    'Show the number in the header on every page and make it tap-to-call (tel: link).'));

  // 3. Opening hours clear
  const hoursHit = /(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*[-–:].{0,30}\d{1,2}(:\d{2})?\s*(am|pm)/i.test(text)
    || /openinghours/i.test(html) || /(open|hours)[:\s].{0,40}\d{1,2}(:\d{2})?\s*(am|pm)/i.test(text);
  if (noSite) checks.push(check(3, 'Opening hours clear', 0, 'No website — hours only exist on listings the shop may not control.', 'Publish hours on your own page and keep them in sync with your Google listing.'));
  else if (siteDead) checks.push(check(3, 'Opening hours clear', 0, `Website did not load (HTTP ${site.status}).`, 'Fix the website first.'));
  else checks.push(check(3, 'Opening hours clear', hoursHit ? 10 : 3,
    hoursHit ? 'Opening hours found on the homepage.' : 'No clear opening hours found on the homepage.',
    'List day-by-day hours in the footer and in structured data so search engines read them correctly.'));

  // 4. Services + prices listed
  const priceCount = (text.match(/\$\s?\d{1,4}/g) || []).length;
  const serviceWords = /(services|menu|price list|pricing|rates)/i.test(text);
  if (noSite) checks.push(check(4, 'Services and prices listed', 0, 'No website — no service list or prices for customers to check before calling.', 'List services with starting prices; price questions are the #1 reason customers call instead of booking.'));
  else if (siteDead) checks.push(check(4, 'Services and prices listed', 0, `Website did not load (HTTP ${site.status}).`, 'Fix the website first.'));
  else checks.push(check(4, 'Services and prices listed', priceCount >= 3 ? 10 : priceCount >= 1 ? 7 : serviceWords ? 5 : 2,
    priceCount ? `${priceCount} price(s) found on the homepage.` : serviceWords ? 'Services mentioned but no prices found.' : 'No services or prices found on the homepage.',
    'Add a services section with starting prices ("from $X") — it answers the top question before the phone rings.'));

  // 5 + 6. Google Business Profile + reviews (only if URL provided and readable)
  let gbp = null;
  const gbpPublicUrl = gbpUrl && gbpUrl.trim() ? normalizePublicUrl(gbpUrl) : null;
  if (gbpUrl && gbpUrl.trim() && !gbpPublicUrl) gbp = { ok: false, status: 0, finalUrl: String(gbpUrl).trim(), html: '', error: 'invalid or non-public URL' };
  else if (gbpPublicUrl) gbp = await fetchUrl(gbpPublicUrl);
  const gbpText = gbp && gbp.ok ? stripTags(gbp.html) : '';
  const ratingMatch = gbpText.match(/(\d\.\d)\s*(stars?|★)/i) || gbpText.match(/rated\s*(\d\.\d)/i);
  if (!gbpUrl || !gbpUrl.trim()) {
    checks.push(check(5, 'Google Business Profile', null, 'No Google listing link provided — cannot verify. Add the link or answer in the owner questions.', 'Claim and complete your Google Business Profile: photos, services, hours, phone.'));
    checks.push(check(6, 'Reviews and replies', null, 'No Google listing link provided — rating and reply rate not measured.', 'Reply to every review within a day; unanswered reviews tell new customers nobody is listening.'));
  } else if (!gbp.ok || gbpText.length < 200) {
    checks.push(check(5, 'Google Business Profile', null, `Google listing link provided but the page could not be read automatically (HTTP ${gbp.status}). Needs a manual look.`, 'Check the listing manually: photos, services, hours, phone.'));
    checks.push(check(6, 'Reviews and replies', null, 'Review data could not be read automatically from the link provided.', 'Reply to every review within a day.'));
  } else {
    checks.push(check(5, 'Google Business Profile', 8, 'Google listing link works and the profile page is readable.', 'Keep photos, services and hours complete and current.'));
    checks.push(check(6, 'Reviews and replies', ratingMatch ? Math.round(Number(ratingMatch[1]) * 2) : null,
      ratingMatch ? `Average rating found: ${ratingMatch[1]} stars. Reply rate not measured automatically.` : 'Listing readable but no average rating detected automatically.',
      'Reply to every review within a day, especially the unhappy ones.'));
  }

  // 7. FAQ / answers common questions (+ schema signal)
  const faqHit = /(faq|frequently asked|common questions)/i.test(text);
  const qaHit = /(how much|how long|do you|warranty|guarantee|walk-?ins?)/i.test(text);
  if (noSite) checks.push(check(7, 'Answers common questions', 0, 'No website — every price/hours/walk-in question becomes a phone call.', 'A short FAQ (prices, walk-ins, parking, how long) cuts repeat calls.'));
  else if (siteDead) checks.push(check(7, 'Answers common questions', 0, `Website did not load (HTTP ${site.status}).`, 'Fix the website first.'));
  else checks.push(check(7, 'Answers common questions', faqHit ? 10 : qaHit ? 6 : 3,
    `${faqHit ? 'FAQ section found.' : qaHit ? 'Some customer questions answered in page copy, no FAQ section.' : 'No FAQ or answered questions found.'} LocalBusiness structured data: ${signals.localBusinessSchema ? 'present' : 'missing'}.`,
    'Add an FAQ with the 5 questions customers ask most, plus LocalBusiness structured data.'));

  // 8. Missed calls per week (owner question)
  const missed = owner.missedCalls; // 'none'|'few'|'many'|'unknown'
  if (!missed) checks.push(check(8, 'Missed calls', null, 'Owner question not answered: how many calls go unanswered in a typical week?', 'Every missed call is a customer who may book with the next shop.'));
  else checks.push(check(8, 'Missed calls', { none: 10, few: 6, many: 2, unknown: 4 }[missed] ?? null,
    { none: 'Owner reports almost no missed calls.', few: 'Owner reports a few missed calls a week.', many: 'Owner reports many missed calls a week.', unknown: 'Owner does not know how many calls are missed — that itself is a gap.' }[missed],
    'Answer or call back every missed call within 5 minutes; an automatic text-back covers busy hours.'));

  // 9. After-hours booking (owner + web form)
  const afterHours = owner.afterHours; // 'online'|'voicemail'|'nothing'
  const hasForm = /<form[\s>]/i.test(html);
  if (!afterHours) checks.push(check(9, 'After-hours booking', null, `Owner question not answered: how do customers book when the shop is closed?${siteLive ? (hasForm ? ' A form exists on the site.' : ' No form found on the site.') : ''}`, 'Customers decide in the evening; give them a way to book then.'));
  else checks.push(check(9, 'After-hours booking', { online: 10, voicemail: 5, nothing: 1 }[afterHours] ?? null,
    { online: 'Customers can book online after hours.', voicemail: 'After hours it is voicemail only.', nothing: 'No way to book after hours.' }[afterHours],
    'Online booking or an automatic text-back turns evening searches into morning appointments.'));

  // 10. Chat / SMS
  const chatHit = ['intercom', 'drift', 'tawk.to', 'crisp.chat', 'livechat', 'messenger.com', 'm.me/', 'podium', 'birdeye', 'text us', 'sms:'].find((p) => lower.includes(p));
  if (noSite) checks.push(check(10, 'Chat or text option', 0, 'No website — no chat or text option for customers who will not call.', 'A text-us option catches customers who never leave voicemail.'));
  else if (siteDead) checks.push(check(10, 'Chat or text option', 0, `Website did not load (HTTP ${site.status}).`, 'Fix the website first.'));
  else checks.push(check(10, 'Chat or text option', chatHit ? 10 : 3,
    chatHit ? `Chat/text option detected (${chatHit}).` : 'No chat widget or text-us option found.',
    'Add a text-us button; many customers will text when they will not call.'));

  const measured = checks.filter((c) => c.score !== null);
  const earned = measured.reduce((s, c) => s + c.score, 0);
  const possible = measured.length * 10;
  const score = possible ? Math.round((earned / possible) * 100) : 0;
  const band = score < 40 ? 'Not ready yet' : score < 60 ? 'Getting there' : score < 80 ? 'Ready' : 'Leading';
  const gaps = [...measured].sort((a, b) => a.score - b.score).slice(0, 3)
    .map((c) => ({ id: c.id, name: c.name, score: c.score, evidence: c.evidence, fix: c.fix }));

  return {
    shopName, trade, website: website || null, phone: phone || null,
    score, band, provisional: measured.length < 10,
    measuredCount: measured.length, pendingCount: 10 - measured.length,
    checks, gaps, signals,
    priceUsd: 12,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = { runAudit, normalizePublicUrl };
