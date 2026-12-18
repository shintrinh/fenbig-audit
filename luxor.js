// Optional Luxor Sandbox execution for FenBig Audit (Shipmas Power-Up).
//
// The deterministic audit score (engine.js) never depends on Luxor. When
// LUXOR_API_KEY is set on a Node host, runLuxorCheck() boots a disposable
// Luxor Sandbox microVM via the official @luxorai/sandbox SDK, runs the
// website checks (homepage status, llms.txt, robots.txt) INSIDE the VM,
// and returns the measured result plus the session id as proof of real
// execution. Without a key, without the SDK, or on any error it falls
// back cleanly — the audit still completes.
//
// Why Node-only: the SDK drives the sandbox data plane (gRPC/HTTP2),
// which Cloudflare Workers cannot run. The Worker therefore only reports
// luxorConfigured on /health; sandbox execution runs on the Node server
// (server.js) or via luxor-proof.mjs. Same check script either way.
//
// Auth: workspace API key starting with lx_ (or legacy tk_), read from
// LUXOR_API_KEY. The key is never logged or returned.

const LUXOR_SDK_PACKAGE = '@luxorai/sandbox';

function luxorConfigured(apiKey) {
  const key = apiKey !== undefined
    ? apiKey
    : ((typeof process !== 'undefined' && process.env && process.env.LUXOR_API_KEY) || '');
  return typeof key === 'string' && (key.startsWith('lx_') || key.startsWith('tk_'));
}

// Only public http(s) URLs may be checked inside the sandbox. Mirrors the
// engine SSRF guard in spirit: no credentials, no localhost/private hosts.
function normalizeCheckUrl(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 2048 || /[\s'"]/.test(value)) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (/^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return null;
  return u.toString();
}

// Bash script executed inside the sandbox VM. Prints one JSON object.
// URL is validated above and single-quote escaped before interpolation.
function buildCheckScript(website) {
  const url = normalizeCheckUrl(website);
  if (!url) return null;
  const origin = new URL(url).origin;
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  return [
    'set -u',
    `URL=${q(url)}`,
    `ORIGIN=${q(origin)}`,
    'code() { curl -sL -o /dev/null --max-time 15 -A "Mozilla/5.0 (compatible; ReadinessAudit/1.0)" -w "%{http_code}" "$1" || echo 000; }',
    'HOME_CODE=$(code "$URL")',
    'LLMS_CODE=$(code "$ORIGIN/llms.txt")',
    'ROBOTS_CODE=$(code "$ORIGIN/robots.txt")',
    'printf "{\\"hostname\\":\\"%s\\",\\"kernel\\":\\"%s\\",\\"homepageStatus\\":%s,\\"llmsTxtStatus\\":%s,\\"robotsTxtStatus\\":%s}\\n" "$(hostname)" "$(uname -sr)" "$HOME_CODE" "$LLMS_CODE" "$ROBOTS_CODE"',
  ].join('\n');
}

function parseCheckOutput(stdout) {
  const line = String(stdout || '').trim().split('\n').filter(Boolean).pop();
  if (!line) return null;
  try {
    const parsed = JSON.parse(line);
    if (typeof parsed.homepageStatus !== 'number') return null;
    return parsed;
  } catch { return null; }
}

async function defaultSdkLoader() {
  return import(LUXOR_SDK_PACKAGE);
}

// Run the website checks inside a fresh Luxor Sandbox.
// sdkLoader is injectable for tests (mocked SDK, no network, no real key).
async function runLuxorCheck({ apiKey, website, sdkLoader = defaultSdkLoader } = {}) {
  const key = apiKey !== undefined
    ? apiKey
    : ((typeof process !== 'undefined' && process.env && process.env.LUXOR_API_KEY) || '');
  if (!luxorConfigured(key)) return { source: 'fallback', configured: false };
  const script = buildCheckScript(website);
  if (!script) return { source: 'fallback', configured: true, error: 'no public website URL to check' };

  const started = Date.now();
  let session = null;
  try {
    const sdk = await sdkLoader();
    const sandbox = new sdk.LuxorSandbox({ authToken: key });
    session = await sandbox.createAndWait({ name: 'fenbig-audit-check', cpuCores: 1, memoryMb: 2048 });
    const result = await session.exec('bash', { args: ['-lc', script], timeoutMs: 60000 });
    const stdout = typeof sdk.stdoutText === 'function' ? sdk.stdoutText(result) : String(result.stdout || '');
    const checks = parseCheckOutput(stdout);
    if (!checks) throw new Error(`sandbox check returned no parseable output (exit=${result.exitCode})`);
    return {
      source: 'luxor',
      configured: true,
      sessionId: session.id || null,
      exitCode: result.exitCode,
      latencyMs: Date.now() - started,
      website: normalizeCheckUrl(website),
      checks,
    };
  } catch (e) {
    return { source: 'fallback', configured: true, error: String(e.message || e).slice(0, 300) };
  } finally {
    if (session) {
      try { if (typeof session.close === 'function') await session.close(); } catch { /* best effort */ }
      try { if (typeof session.terminate === 'function') await session.terminate(); } catch { /* best effort */ }
    }
  }
}

module.exports = { LUXOR_SDK_PACKAGE, luxorConfigured, normalizeCheckUrl, buildCheckScript, parseCheckOutput, runLuxorCheck };
