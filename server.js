// AI Readiness Audit — local server, zero dependencies.
// Run: node server.js   (PORT env, default 3210)
// PayPal $12: set PAYPAL_AUDIT_LINK to the real link; empty = placeholder.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { runAudit } = require('./engine');
const { fixFile, previewFixFile } = require('./fixes');
const { explainGaps } = require('./nebius');
const { luxorConfigured, runLuxorCheck } = require('./luxor');
const { REDACTED_TURNS, brainReply } = require('./linq');
const { paypalConfig, reportPath, createRateLimiter, paywallMode, unlockCodeValid } = require('./config');
const auditRateOk = createRateLimiter(10, 60000);
const localLeads = []; const localEvents = []; const localErrors = [];
const mode = () => paywallMode(process.env.PAYWALL_MODE);

const PORT = process.env.PORT || 3210;
const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
const reportHtml = fs.readFileSync(path.join(__dirname, 'public', 'report.html'));

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (obj, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(indexHtml);
  }
  if (req.method === 'GET' && url.pathname === '/report') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(reportHtml);
  }
  if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/health')) {
    return json({ ok: true, service: 'fenbig-audit', leadsConfigured: true, paywallMode: mode(), nebiusConfigured: Boolean(process.env.NEBIUS_API_KEY), luxorConfigured: luxorConfigured(), proof: { turns: '/api/turns', brain: '/api/brain' } });
  }
  if (req.method === 'GET' && url.pathname === '/api/turns') {
    return json(REDACTED_TURNS);
  }
  if (req.method === 'POST' && url.pathname === '/api/brain') {
    if (!auditRateOk(req.socket.remoteAddress)) return json({ error: 'too many requests, please wait a minute' }, 429);
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 65536) req.destroy(); });
    req.on('end', async () => {
      try {
        const input = JSON.parse(body || '{}');
        if (!String(input.message || '').trim()) return json({ error: 'message is required' }, 400);
        json(await brainReply({ message: input.message, runAudit }));
      } catch (e) {
        json({ error: String(e.message || e) }, 500);
      }
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/config') {
    return json(paypalConfig(process.env.PAYPAL_AUDIT_LINK, process.env.PAYPAL_AUDIT_PRICE_USD));
  }
  if (req.method === 'GET' && url.pathname === '/api/stats') {
    if (!process.env.ADMIN_TOKEN) return json({ error: 'stats not configured (set ADMIN_TOKEN)' }, 503);
    if (!unlockCodeValid(req.headers['x-admin-token'], process.env.ADMIN_TOKEN)) return json({ error: 'unauthorized' }, 401);
    return json({ leads: localLeads.length, events: localEvents.length, errors: localErrors.length, note: 'local in-memory counts' });
  }
  if (req.method === 'POST' && (url.pathname === '/api/audit' || url.pathname === '/api/fix-file')) {
    if (!auditRateOk(req.socket.remoteAddress)) return json({ error: 'too many audits, please wait a minute' }, 429);
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 65536) req.destroy(); });
    req.on('end', async () => {
      try {
        const input = JSON.parse(body || '{}');
        if (url.pathname === '/api/fix-file') {
          if (mode() === 'paid' && !unlockCodeValid(input.unlockCode, process.env.FIX_UNLOCK_CODE)) return json({ error: 'invalid unlock code' }, 403);
          const full = await runAudit(input);
          return json({ fixFile: fixFile(full), fixFileLocked: false, paywallMode: mode() });
        }
        const result = await runAudit(input);
        result.paywallMode = mode();
        result.fixFileLocked = mode() === 'paid';
        result.fixFile = result.fixFileLocked ? previewFixFile(result) : fixFile(result);
        result.reportPath = reportPath(input);
        if (process.env.NEBIUS_API_KEY) result.explanation = await explainGaps(result, {});
        // Luxor Sandbox check runs inside a disposable VM (Node host only).
        // Opt-in per request (luxorCheck:true) or for every audit with
        // LUXOR_AUDIT=1, since each run boots a VM. Score never depends on it.
        if (luxorConfigured() && (input.luxorCheck === true || process.env.LUXOR_AUDIT === '1')) {
          result.luxor = await runLuxorCheck({ website: result.website || input.website });
        }
        localLeads.push({ ts: new Date().toISOString(), source: 'web', shopName: result.shopName, trade: result.trade, website: result.website, phone: result.phone, score: result.score });
        localEvents.push({ ts: new Date().toISOString(), type: 'audit', trade: result.trade, score: result.score });
        result.leadId = 'local-' + localLeads.length;
        json(result);
      } catch (e) {
        localErrors.push({ ts: new Date().toISOString(), where: url.pathname, error: String(e.message || e).slice(0, 300) });
        json({ error: String(e.message || e) }, 500);
      }
    });
    return;
  }
  res.writeHead(404); res.end('not found');
});

server.listen(PORT, () => console.log(`AI Readiness Audit running at http://localhost:${PORT}`));
