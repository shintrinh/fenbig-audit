// Shared public config for the audit report.
// PayPal $12 link is configured by the operator only (env PAYPAL_AUDIT_LINK locally,
// plain_text binding PAYPAL_AUDIT_LINK on the Worker). Empty/invalid = the
// report shows a disabled placeholder button. Never invent a payment link.
function paypalConfig(raw, rawPrice) {
  const value = String(raw || '').trim();
  const parsed = Number(rawPrice);
  const priceUsd = Number.isFinite(parsed) && parsed > 0 ? parsed : 12;
  const base = { priceUsd, regularPriceUsd: 12, testPrice: priceUsd !== 12 };
  if (!value) return { ...base, paypalConfigured: false, paypalUrl: null };
  try {
    const u = new URL(value);
    const hostOk = u.hostname === 'paypal.com' || u.hostname === 'www.paypal.com';
    if (u.protocol !== 'https:' || !hostOk) {
      return { ...base, paypalConfigured: false, paypalUrl: null, paypalError: 'configured link is not an https paypal.com URL' };
    }
    return { ...base, paypalConfigured: true, paypalUrl: u.toString() };
  } catch {
    return { ...base, paypalConfigured: false, paypalUrl: null, paypalError: 'configured link is not a valid URL' };
  }
}

// Shareable report link: the report page re-runs the same audit from these
// params, so a link always shows fresh measured data, never a stored score.
function reportPath(input) {
  const p = new URLSearchParams();
  const put = (k, v) => { if (v !== undefined && v !== null && String(v).trim() !== '') p.set(k, String(v).trim()); };
  put('shopName', input.shopName);
  put('trade', input.trade || 'other');
  put('website', input.website);
  put('phone', input.phone);
  put('gbpUrl', input.gbpUrl);
  const owner = input.owner || {};
  put('missedCalls', owner.missedCalls);
  put('afterHours', owner.afterHours);
  return '/report?' + p.toString();
}

// Light in-memory rate limiter (per process/isolate): allow(key) -> bool.
// Enough to blunt casual abuse of /api/audit without any storage/binding.
function createRateLimiter(limit = 10, windowMs = 60000) {
  const hits = new Map();
  return function allow(key, now = Date.now()) {
    const k = String(key || 'unknown');
    const recent = (hits.get(k) || []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) { hits.set(k, recent); return false; }
    recent.push(now);
    hits.set(k, recent);
    if (hits.size > 5000) { for (const [key2, v] of hits) if (!v.length || now - v[v.length - 1] >= windowMs) hits.delete(key2); }
    return true;
  };
}

// Paywall: 'demo' (Shipmas) = full fix file free; 'paid' = preview free,
// full file after PayPal + unlock code (FIX_UNLOCK_CODE secret, sent to the
// buyer after payment until a PayPal webhook is wired). Default demo so the
// live demo never breaks by accident.
function paywallMode(raw) { return String(raw || '').trim().toLowerCase() === 'paid' ? 'paid' : 'demo'; }

function unlockCodeValid(given, expected) {
  const g = String(given || ''); const e = String(expected || '');
  if (!g || !e || g.length !== e.length) return false;
  let diff = 0;
  for (let i = 0; i < g.length; i++) diff |= g.charCodeAt(i) ^ e.charCodeAt(i);
  return diff === 0;
}

module.exports = { paypalConfig, reportPath, createRateLimiter, paywallMode, unlockCodeValid };
