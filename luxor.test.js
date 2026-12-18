// node luxor.test.js — mocked SDK, no network, no real key.
const assert = require('assert');
const { luxorConfigured, buildCheckScript, parseCheckOutput, runLuxorCheck } = require('./luxor');

(async () => {
  let n = 0;
  const ok = (name, cond) => { assert.ok(cond, name); console.log('PASS', name); n++; };

  // 1. Key shape: only lx_/tk_ workspace keys count as configured.
  ok('lx_ key configured', luxorConfigured('lx_testplaceholder'));
  ok('empty key not configured', !luxorConfigured(''));
  ok('wrong prefix not configured', !luxorConfigured('sk-testplaceholder'));

  // 2. No key -> fallback, SDK never loaded.
  let loaded = false;
  const noKey = await runLuxorCheck({
    apiKey: '', website: 'https://www.greatclips.com',
    sdkLoader: async () => { loaded = true; throw new Error('must not load'); },
  });
  ok('no key = fallback, no SDK load', noKey.source === 'fallback' && !noKey.configured && !loaded);

  // 3. Private/invalid URLs are rejected before any sandbox work.
  ok('localhost rejected', buildCheckScript('http://localhost:3210') === null);
  ok('private IP rejected', buildCheckScript('https://192.168.1.1') === null);
  const badUrl = await runLuxorCheck({ apiKey: 'lx_testplaceholder', website: 'http://127.0.0.1' });
  ok('bad URL = fallback with error', badUrl.source === 'fallback' && /no public/.test(badUrl.error));

  // 4. Check script targets homepage + llms.txt + robots.txt.
  const script = buildCheckScript('https://www.greatclips.com');
  ok('script checks llms.txt', script.includes('/llms.txt') && script.includes('/robots.txt'));

  // 5. Mocked SDK: session created, script exec'd in VM, proof returned.
  let seen = null; let closed = false;
  const mockLoader = async () => ({
    stdoutText: (r) => r.stdout,
    LuxorSandbox: class {
      constructor(opts) { seen = { opts }; }
      async createAndWait(opts) {
        seen.create = opts;
        return {
          id: 'sess-test-123',
          exec: async (cmd, opts) => {
            seen.exec = { cmd, opts };
            return {
              exitCode: 0,
              stdout: '{"hostname":"sandbox-vm","kernel":"Linux 6.x","homepageStatus":200,"llmsTxtStatus":404,"robotsTxtStatus":200}\n',
            };
          },
          close: async () => { closed = true; },
        };
      }
    },
  });
  const live = await runLuxorCheck({ apiKey: 'lx_testplaceholder', website: 'https://www.greatclips.com', sdkLoader: mockLoader });
  ok('luxor source + session id', live.source === 'luxor' && live.sessionId === 'sess-test-123');
  ok('checks parsed from VM output', live.checks.homepageStatus === 200 && live.checks.llmsTxtStatus === 404);
  ok('auth token passed to SDK, never returned', seen.opts.authToken === 'lx_testplaceholder' && !JSON.stringify(live).includes('lx_testplaceholder'));
  ok('exec ran bash check script', seen.exec.cmd === 'bash' && seen.exec.opts.args[1].includes('llms.txt'));
  ok('session closed after check', closed);

  // 6. SDK/API error -> fallback, never breaks the audit.
  const degraded = await runLuxorCheck({
    apiKey: 'lx_testplaceholder', website: 'https://www.greatclips.com',
    sdkLoader: async () => { throw new Error('Cannot find package @luxorai/sandbox'); },
  });
  ok('sdk missing = fallback with error', degraded.source === 'fallback' && degraded.configured && /luxorai/.test(degraded.error));

  // 7. Output parser rejects garbage.
  ok('garbage output rejected', parseCheckOutput('not json') === null);

  console.log(`${n}/${n} PASS`);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
