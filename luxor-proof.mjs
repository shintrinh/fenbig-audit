// Luxor Sandbox proof run for FenBig Audit (Merry Shipmas Power-Up).
//
// Boots a disposable Luxor Sandbox microVM, clones this public repo
// INSIDE the VM, runs the real audit engine there against a shop
// website, and prints a redacted proof JSON (session id, exit code,
// latency, audit score). The API key is read from the environment and
// never printed or written to disk.
//
// Run (Node 20+):
//   npm install @luxorai/sandbox
//   LUXOR_API_KEY=lx_... node luxor-proof.mjs [website] [shopName]
// Example:
//   LUXOR_API_KEY=lx_... node luxor-proof.mjs https://www.greatclips.com "Great Clips"
//
// Save the printed JSON as samples/luxor-proof.json (no key inside)
// and link it from the Shipmas project as Power-Up evidence.

import { writeFileSync } from 'node:fs';

const apiKey = process.env.LUXOR_API_KEY || '';
if (!apiKey.startsWith('lx_') && !apiKey.startsWith('tk_')) {
  console.error('LUXOR_API_KEY is not set (expected a workspace key starting with lx_).');
  console.error('Create one in the Luxor dashboard (API Keys), then:');
  console.error('  LUXOR_API_KEY=lx_... node luxor-proof.mjs');
  process.exit(2);
}

const website = process.argv[2] === 'none' ? '' : (process.argv[2] || 'https://www.greatclips.com');
const shopName = process.argv[3] || 'Great Clips';
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

let sdk;
try {
  sdk = await import('@luxorai/sandbox');
} catch {
  console.error('Missing @luxorai/sandbox. Run: npm install @luxorai/sandbox');
  process.exit(2);
}

const started = Date.now();
const sandbox = new sdk.LuxorSandbox({ authToken: apiKey });
const session = await sandbox.createAndWait({
  name: 'fenbig-audit-proof',
  cpuCores: 2,
  memoryMb: 4096,
});

try {
  // Real task inside the product: clone the public audit repo into the
  // VM and run the deterministic audit engine there.
  const script = [
    'set -e',
    'cd /home/tenki 2>/dev/null || cd ~',
    'rm -rf fenbig-audit',
    'git clone --depth 1 https://github.com/shintrinh/fenbig-audit.git',
    'cd fenbig-audit',
    `node -e "require('./engine').runAudit({shopName:${q(shopName)},trade:'other',website:${q(website)}}).then(r=>console.log(JSON.stringify({shopName:r.shopName,website:r.website,score:r.score,band:r.band,provisional:r.provisional,measuredCount:r.measuredCount,pendingCount:r.pendingCount,gaps:r.gaps.map(g=>g.name)})))"`,
    website ? `curl -sL -o /dev/null --max-time 15 -w "llms.txt status: %{http_code}\\n" ${q(new URL(website).origin + '/llms.txt')} || true` : 'echo "no website (real shop case)"',
    'hostname; uname -sr',
  ].join('\n');

  const result = await session.exec('bash', { args: ['-lc', script], timeoutMs: 180000 });
  const stdout = sdk.stdoutText(result);
  const auditLine = stdout.split('\n').find((l) => l.startsWith('{"shopName"'));
  const proof = {
    source: 'luxor',
    ranAt: new Date().toISOString(),
    sessionId: session.id || null,
    exitCode: result.exitCode,
    latencyMs: Date.now() - started,
    website,
    audit: auditLine ? JSON.parse(auditLine) : null,
    vmOutputTail: stdout.trim().split('\n').slice(-4),
  };
  console.log(JSON.stringify(proof, null, 2));
  if (result.exitCode !== 0 || !proof.audit) {
    console.error('Proof run did not complete cleanly; see output above.');
    process.exitCode = 1;
  } else {
    writeFileSync(new URL('./samples/luxor-proof.json', import.meta.url), JSON.stringify(proof, null, 2) + '\n');
    console.error('Wrote samples/luxor-proof.json (redacted, no key).');
  }
} finally {
  try { if (typeof session.close === 'function') await session.close(); } catch { /* best effort */ }
  try { if (typeof session.terminate === 'function') await session.terminate(); } catch { /* best effort */ }
}
