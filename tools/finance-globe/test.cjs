/* ============================================================
   Banc d'essai de la route /globe de `supabase/functions/finance`,
   lue par Atlas. Même principe que tools/tracklog-mcp : doublures
   de Deno, de PostgREST et d'Etsy, aucun réseau, aucune base.

   Depuis la racine du dépôt :
     npx --yes esbuild supabase/functions/finance/index.ts \
       --format=cjs --platform=node --outfile=/tmp/finance.cjs
     node tools/finance-globe/test.cjs /tmp/finance.cjs
   ============================================================ */
const assert = require('node:assert/strict');
const path = require('node:path');

const TOKEN = 'jeton-de-test-tres-long-0123456789', USER = '00000000-1111-2222-3333-444444444444';
const env = { SUPABASE_URL: 'https://projet.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', ETSY_CLIENT_ID: 'app',
              ATLAS_GLOBE_TOKEN: TOKEN, TRACKLOG_MCP_USER_ID: USER };
let handler; globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } };

const eur = (amount) => ({ amount, divisor: 100 });
const receipt = (id, at, status = 'Paid') => ({ receipt_id: id, status, created_timestamp: at, country_iso: 'FR', zip: '75011', city: 'Paris',
  name: 'Camille Secret', first_line: '1 rue Cachée', formatted_address: 'Camille Secret, 1 rue Cachée', buyer_email: 'camille@secret.fr',
  message_from_buyer: 'message secret', grandtotal: eur(2400), total_tax_cost: eur(300), total_vat_cost: eur(100) });
const receipts = [receipt(1, 1000), receipt(2, 5000), receipt(3, 6000, 'Canceled')];
const tables = {
  service_connections: [{ user_id: USER, service: 'etsy:redline', external_id: '77', access_token: 'etsy', expires_at: Date.now() + 9e6 }],
  finance_sync: [{ business: 'redline', synced_at: 123 }],
  finance_lines: [{ business: 'redline', day: '2026-12-01', ligne: 'Ventes', ht: '20.00', tva: '4.00' },
                  { business: 'redline', day: '2026-12-01', ligne: 'Frais de transaction', ht: '-1.30', tva: '-0.20' },
                  { business: 'arro', day: '2026-12-01', ligne: 'Ventes', ht: '9.00', tva: '0' }],
  finance_extra: [{ business: 'redline', day: '2026-12-02', ht: '10', tva: '2' }],
  finance_orders: [{ business: 'redline', day: '2026-12-01', articles: 2 }],
};
let etsy = [], writes = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
  if (u.hostname === 'openapi.etsy.com'){
    etsy.push(u.pathname + u.search);
    const from = Number(u.searchParams.get('min_created') || 0);
    return ok({ results: receipts.filter(r => r.created_timestamp >= from) });
  }
  const table = u.pathname.split('/').pop();
  if ((init.method || 'GET') !== 'GET') writes.push(table);
  assert.equal(u.searchParams.get('user_id'), `eq.${USER}`, `${table} lue sans filtre de compte`);
  const service = (u.searchParams.get('service') || '').replace(/^eq\./, '');
  return ok((tables[table] ?? []).filter(r => !service || service.startsWith('like.') || r.service === service));
};
require(path.resolve(process.argv[2]));

const ask = async (body, token = TOKEN) => {
  etsy = [];
  const r = await handler(new Request('https://projet.supabase.co/functions/v1/finance/globe', { method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));
  return { status: r.status, text: await r.text() };
};
(async () => {
  assert.equal((await ask({}, null)).status, 401);
  assert.equal((await ask({}, TOKEN.slice(0, -1) + 'x')).status, 401);

  const totals = JSON.parse((await ask({})).text);
  assert.equal(etsy.length, 0, 'les totaux ne coûtent aucun appel Etsy');
  assert.deepEqual(totals.shops, [{ id: 'redline', label: 'Redline Editions', syncedAt: 123 }]);
  assert.deepEqual(totals.days, [['redline', '2026-12-01', 2, 20, 22.5], ['redline', '2026-12-02', 0, 0, -12]]);

  const all = await ask({ business: 'redline' });
  assert.doesNotMatch(all.text, /secret|cachée/i, 'ni nom, ni rue, ni e-mail, ni message');
  const { orders, calls } = JSON.parse(all.text);
  assert.equal(calls, 1);
  assert.deepEqual(orders.map(o => o.id), ['1', '2'], 'sans les annulées');
  assert.deepEqual(orders[0], { id: '1', at: 1000, country: 'FR', zip: '75011', city: 'Paris', value: 20 });
  assert.deepEqual(JSON.parse((await ask({ business: 'redline', since: 4000 })).text).orders.map(o => o.id), ['2']);
  assert.match(etsy[0], /min_created=4000/);

  assert.equal((await ask({ business: 'inconnu' })).status, 400);
  assert.equal((await ask({ business: 'constructor' })).status, 400);
  assert.equal((await ask({ business: 'filedrawer' })).status, 502, 'boutique non reliée');
  assert.deepEqual(writes, [], 'lire n’écrit rien');
  console.log('Route /globe vérifiée.');
})().catch((e) => { console.error(e); process.exit(1); });
