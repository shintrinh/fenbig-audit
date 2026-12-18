# FenBig AI Readiness Audit

**Text your shop name, get your fix list.**

Local service shops (nail salons, HVAC, plumbing, dental) lose bookings every
day to fixable gaps: no website, no online booking, no after-hours answer,
a Google listing nobody can find. This tool measures 10 readiness checks
from real data, scores the shop out of 100, names the 3 biggest gaps, and
hands the owner a ready-to-use fix file (greeting script, missed-call
text-back, services + prices block, review replies, 7-day checklist).

Built during the Merry Shipmas hackathon (NERDCONF, 13–20 Dec 2026) as the
front door for [FenBig](https://fenbig.com), an AI receptionist for local
service businesses: the audit is free, the full fix pack is $12, and shops
that want the gaps answered for them can start a free FenBig trial number.

**Live demo:** https://audit.fenbig.com
(full report page at `/report?shopName=Hello+Nails+128&trade=nail`)

## The one rule: never invent points

Each of the 10 checks scores 0–10 from measured data (a server-side fetch of
the shop's website / Google listing link, plus two owner answers). Checks
that cannot be measured automatically — Google profile, reviews, missed
calls, after-hours booking — are marked `needs-owner`, excluded from the
score denominator, and the total is labelled **provisional**. A shop with no
website and unanswered questions gets an honest low score, not a padded one.

Sample runs in [`samples/`](samples/):

| Shop | Score | Band | Measured / pending |
|---|---|---|---|
| Hello Nails 128 (no website, owner questions unanswered) | **3/100** | Not ready yet | 6 / 4 (provisional) |
| Great Clips (website live, owner answers given) | **49/100** | Getting there | 8 / 2 (provisional) |

## Run locally

Zero dependencies. Node 20+ (developed/tested on Node 24) and `curl`
(the local engine fetches shop websites via curl; the Worker build uses
Workers `fetch` instead).

```bash
node server.js            # http://localhost:3210  (PORT env to change)
npm test                  # audit + linq + nebius + luxor test suites
```

Routes live today: `GET /` landing · `GET /report?...` shareable full report
(re-runs the audit live from the link params, never a stored score) ·
`POST /api/audit` JSON in/out · `GET /api/config` · `GET /health`
(`linqConfigured` / `nebiusConfigured` / `luxorConfigured`).

In this repo, pending the next Worker deploy (not live yet — they 404 on
audit.fenbig.com until deployed): `GET /api/health` (same payload as
`/health`) · `GET /api/turns` redacted 5-turn transcript of the real
15/12/2026 Linq test thread (no PII) · `POST /api/brain`
`{"message":"AUDIT Hello Nails 128"}` → `{reply}` from the same Linq brain
(keyword classification + audit engine, no send, no persistence) so the
texting loop can be tried over HTTP. Run `node server.js` locally to try
them today.

## Deploy the Cloudflare Worker

`worker/worker.js` is generated — do not hand-edit it.

```bash
node build-worker.js      # regenerate worker/worker.js from source
npx wrangler deploy worker/worker.js --name fenbig-audit \
  --compatibility-date 2026-12-01
```

The live deployment is uploaded via the Cloudflare API with
`worker/metadata.json`, which repeats every binding on each deploy:
PayPal link/price and `PAYWALL_MODE` as `plain_text`, plus the `LEADS`
KV namespace. Plain-text bindings are wiped when omitted from a deploy,
so never deploy with a trimmed metadata file. Secrets (`LINQ_*`,
`FIX_UNLOCK_CODE`, `ADMIN_TOKEN`, `NEBIUS_API_KEY`) are never in metadata
and persist when omitted. `audit.fenbig.com` is served by a tiny proxy
Worker (`audit-proxy-worker.js`) in the fenbig.com account forwarding to
this Worker.

## Configuration (all optional)

See [`.env.example`](.env.example). The audit runs end-to-end with none of
these set; each one switches on one extra surface.

| Variable | Effect when set |
|---|---|
| `PAYPAL_AUDIT_LINK` | Real $12 PayPal link on the report page. Empty/invalid/non-paypal.com → disabled "link coming soon" placeholder. Locally an env var; on the Worker a `plain_text` binding of the same name. |
| `NEBIUS_API_KEY` | Enables Nebius gap explanations (`nebius.js`, below). |
| `LUXOR_API_KEY` | Enables Luxor Sandbox execution (`luxor.js`, below). Workspace key starting `lx_`. |
| `LUXOR_AUDIT` | `1` = run a Luxor sandbox check on every audit (Node host). Default off; per-request opt-in with `luxorCheck:true`. |
| `NEBIUS_MODEL` | Model override; default `openai/gpt-oss-120b`. |
| `LINQ_API_KEY`, `LINQ_WEBHOOK_SECRET` | Linq iMessage loop credentials (`linq.js`, below). |
| `PAYWALL_MODE` | `demo` (default, Shipmas: full fix file free) or `paid` (preview free, full file locked). |
| `FIX_UNLOCK_CODE` | Secret code sent to the buyer after PayPal payment; unlocks `POST /api/fix-file` in paid mode. |
| `ADMIN_TOKEN` | Secret for `GET /api/stats` (`x-admin-token` header): lead/event/error counts. |
| `LEADS` (KV binding) | Lead capture + light analytics/error log: `lead:` (180d), `event:`/`error:` (90d) keys. Optional, best-effort. |

### Nebius Token Factory

The score is deterministic and never depends on a model. When
`NEBIUS_API_KEY` is set, `nebius.js` asks an open model on
[Nebius Token Factory](https://nebius.com/services/token-factory) to turn
the measured gaps into a short plain-English explanation for the owner —
prompted with measured evidence only, instructed not to invent facts.
Without a key, or on any API error, it falls back to the deterministic
evidence text.

Token Factory is OpenAI-compatible:

- Base URL: `https://api.tokenfactory.nebius.com/v1`
- Endpoint: `POST /chat/completions`, `Authorization: Bearer <NEBIUS_API_KEY>`
- Model IDs: `openai/gpt-oss-120b` (default), `openai/gpt-oss-20b`

```bash
NEBIUS_API_KEY=<your key> node -e \
  "require('./nebius').explainGaps(require('./samples/hello-nails-128.json')).then(console.log)"
```

On the Worker: `npx wrangler secret put NEBIUS_API_KEY`.

**Status: live** (15/12/2026). The $25 Token Factory credit landed
(org FenBig-fw9, no card attached), `NEBIUS_API_KEY` is stored as a
Worker secret, `/health` reports `nebiusConfigured:true`, and a real
audit returns `explanation.source: "nebius"` with model
`openai/gpt-oss-120b`. Captured proof:
[`samples/nebius-hello-nails-128.json`](samples/nebius-hello-nails-128.json)
(no key or lead ID stored). Mocked tests: `nebius.test.js`, 10/10.

Each live explanation also returns measured badge fields —
`explanation: {source, model, text, latencyMs, completionTokens,
tokensPerSec}` — where `latencyMs` is the wall time of that Token
Factory call and `tokensPerSec` is the response's
`usage.completion_tokens` over that latency (`null` when the API
returns no usage; nothing is hardcoded or estimated). The landing and
report pages render them as an "Explained by Nebius Token Factory ·
model · latency · tok/s" badge under the explanation. In this repo
pending the next Worker deploy, same as `/api/turns` above.

### Luxor Sandbox

The score is deterministic and never depends on a sandbox. When
`LUXOR_API_KEY` is set on a Node host, `luxor.js` boots a disposable
[Luxor Sandbox](https://luxor.ai/docs/sandbox/quickstart) microVM via
the official `@luxorai/sandbox` SDK and runs the website checks
(homepage status, `llms.txt`, `robots.txt`) **inside the VM**, returning
`result.luxor` with the session id, exit code and latency as proof of
real execution. Without a key, without the SDK, or on any error it
falls back cleanly and the audit still completes.

Why Node-only: the SDK drives the sandbox data plane (gRPC/HTTP2),
which Cloudflare Workers cannot run. The Worker only reports
`luxorConfigured` on `/health` once the `LUXOR_API_KEY` secret is set;
sandbox execution runs on the Node server or via the proof script.

Proof run (clones this public repo inside the VM and runs the real
audit engine there):

```bash
npm install @luxorai/sandbox
LUXOR_API_KEY=lx_... node luxor-proof.mjs https://www.greatclips.com "Great Clips"
# writes redacted samples/luxor-proof.json (session id, score, latency; no key)
```

`samples/luxor-proof.example.json` shows the proof shape — it is a
template, not evidence. Mocked tests: `luxor.test.js` 15/15.

**Status: real proof captured 18/12/2026** — session
`01a28960-8fa8-7363-a1a8-c9f59d926696`, exit code 0, latency 2,079 ms,
audit engine cloned into the VM scored Hello Nails 128 at 3/100
(provisional, 6 measured / 4 pending). Evidence:
`samples/luxor-proof.json` in this repo (no key stored; the key is never
committed, logged, or returned by the API). Live `/health` reports
`luxorConfigured:true`.

### Linq (iMessage)

`linq.js` is the inbound-first texting loop: the owner texts their shop
name (plus website if any) → message 1 is score + band + 3 biggest gaps
(no link in the first outbound) → message 2 is the full-report link.
Opt-out keywords (STOP, UNSUBSCRIBE, …) and an `OPTED_OUT` chat health
status block all sends; duplicate webhook `event_id`s are ignored;
Standard Webhooks signatures (`whsec_` secret, 5-minute replay window)
are verified before anything runs. Send path:
`POST https://api.linqapp.com/api/partner/v3/chats/{chat_id}/messages`
with `{message:{parts:[{type:"text",value}]}}` and a Bearer `LINQ_API_KEY`.

**Status: live** (15/12/2026). Sandbox line +1 (949) 695-7943 activated
(sandbox to 02/01/2027), webhook subscription `message.received` V3
pointing at `/webhooks/linq?version=2026-02-03`, secrets on the Worker.
Verified with real texts: `AUDIT Hello Nails 128` → 3/100 + 3 gaps +
report link; `YES` → free-trial setup steps; `START` → greeting;
`STOP` → no further sends. Inbound-first only: shops text us first; we
never cold-text. Audit/trial leads are stored in the `LEADS` KV.

## Files

| File | What it is |
|---|---|
| `engine.js` | 10-check audit engine; unmeasurable checks stay unscored |
| `fixes.js` | Trade-specific fix file (nail / HVAC / plumbing / dental) |
| `config.js` | PayPal config, report link, rate limiter, paywall/unlock helpers |
| `linq.js` | Linq iMessage reply loop (parse, opt-out, signature, send) |
| `nebius.js` | Optional Nebius Token Factory gap explanations + fallback |
| `luxor.js` | Optional Luxor Sandbox website checks inside a disposable VM + fallback |
| `luxor-proof.mjs` | Proof run: clone repo in a Luxor VM, run the audit engine there, write redacted proof JSON |
| `server.js` | Local zero-dependency server |
| `public/index.html`, `public/report.html` | Landing + full report page |
| `build-worker.js` | Generates `worker/worker.js` from the sources above |
| `audit.test.js`, `linq.test.js`, `nebius.test.js`, `luxor.test.js` | No-network test suites |
| `samples/` | Real runs: Hello Nails 128, Great Clips, fix-file sample, captured Nebius explanation proof, Luxor proof run |

## Verification status (18/12/2026)

- Live: https://audit.fenbig.com — `/health` reports
  `linqConfigured:true`, `leadsConfigured:true`,
  `nebiusConfigured:true`, `luxorConfigured:true`, `paywallMode:"demo"`.
- Luxor proof run 18/12/2026: session `01a28960-8fa8-7363-a1a8-c9f59d926696`,
  exit 0, 2,079 ms (`samples/luxor-proof.json`).
- Hello Nails 128 audit: **3/100 provisional**, 6 measured / 4 pending.
- Tests: audit 29/29, Linq 12/12 (including the 16/12 automated
  shortcode/boilerplate guard and the 18/12 redacted-turns/brain proof
  surface), Nebius mocked 10/10, Luxor mocked 15/15.
- HVAC inbound-first invite result at 16/12 check: 0/20 shops texted
  AUDIT yet; no cold texting.

## Known limits

- Homepage-only fetch; booking/prices on subpages can be missed.
- Google listing pages often block automated reading, so the Google
  profile/review checks stay "needs answer" unless the page is readable.
- PayPal checkout is a payment link ($0.01 Shipmas test price, $12
  regular); there is no PayPal webhook yet, so in `paid` paywall mode the
  unlock code is sent to the buyer after payment confirmation. Demo mode
  keeps the full fix file free for Shipmas judging.
- `/api/audit` is rate-limited (10/min/IP, in-memory per isolate) and
  only public http(s) URLs on standard ports are fetched (SSRF guard:
  localhost/private/metadata IPs, credentials-in-URL and odd ports are
  rejected and scored as a dead site).
- Nebius explanations are live (see above); the deterministic score
  never depends on the model, and any API error falls back to evidence
  text. Lead/event/error counts: `GET /api/stats` with `ADMIN_TOKEN`.
