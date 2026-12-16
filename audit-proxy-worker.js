// Proxy Worker for audit.fenbig.com (deploy in the vanphucfpt Cloudflare
// account that owns the fenbig.com zone). Forwards everything to the
// fenbig-audit Worker on Rosa Econnect, preserving method, body, headers,
// path and query — so report pages, /api/* and /webhooks/linq all work
// under the fenbig.com domain. Webhook signature stays valid (body intact).
const ORIGIN = 'https://fenbig-audit.rosavo.workers.dev';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = ORIGIN + url.pathname + url.search;
    // Nebius secret lives on this proxy (saved 15/12); forward it to the
    // origin Worker only for the audit + health paths. Always strip any
    // caller-supplied copy first so visitors cannot inject their own.
    const headers = new Headers(request.headers);
    headers.delete('x-fenbig-nebius-key');
    if (env && env.NEBIUS_API_KEY && (url.pathname === '/api/audit' || url.pathname === '/health')) {
      headers.set('x-fenbig-nebius-key', env.NEBIUS_API_KEY);
    }
    const init = {
      method: request.method,
      headers,
      redirect: 'manual',
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = request.body;
      init.duplex = 'half';
    }
    return fetch(target, init);
  },
};
