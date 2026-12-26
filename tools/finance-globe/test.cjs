/* ============================================================
   Banc d'essai de la route /globe de `supabase/functions/finance`,
   lue par Atlas, et de la synchro (le grand livre Etsy → des lignes). Même principe que tools/tracklog-mcp : doublures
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
const receipts = [{ ...receipt(1, 1000), transactions: [{ transaction_id: 't1' }] }, receipt(2, 5000), receipt(3, 6000, 'Canceled')];
const tables = {
  service_connections: [{ user_id: USER, service: 'etsy:redline', external_id: '77', access_token: 'etsy', expires_at: Date.now() + 9e6 }],
  finance_sync: [{ business: 'redline', synced_at: 123 }],
  finance_lines: [{ business: 'redline', day: '2026-12-01', ligne: 'Ventes', ht: '20.00', tva: '4.00' },
                  { business: 'redline', day: '2026-12-01', ligne: 'Frais de transaction', ht: '-1.30', tva: '-0.20' },
                  { business: 'arro', day: '2026-11-30', ligne: 'Frais Webflow', ht: '-5.00', tva: '0' },
                  { business: 'arro', day: '2026-12-01', ligne: 'Ventes', ht: '9.00', tva: '0' },
                  { business: 'dropshipping', day: '2026-12-01', ligne: 'Ventes', ht: '9.00', tva: '0' }],
  finance_extra: [{ business: 'redline', day: '2026-12-02', ht: '10', tva: '2' }],
  finance_orders: [{ business: 'redline', day: '2026-12-01', articles: 2 }],
  // Une boutique arrêtée : plus de connexion, ses commandes sont archivées. 1796122800 = le 1er décembre 2026 à midi.
  finance_receipts: [{ business: 'arro', commande: '9', at: 1796122800, country: 'FR', zip: '59000', city: 'Lille', value: '9.00' }],
};
let etsy = [], writes = [], posted = {};

/* Le grand livre d'une synchro, recopié de vraies séquences (montants en centimes) :
   une vente avec port payant et `buyer_fee`, une vente digitale (`vat_tax_ep`), un
   renouvellement, puis des remboursements dont la TVA arrive AVANT son frais. */
const now = Math.floor(Date.now() / 1000);
const ledger = [
  ['PAYMENT_GROSS', 3698, 'p1'], ['PAYMENT_PROCESSING_FEE', -178, 'p1'], ['sales_tax', -179, '1'], ['buyer_fee', -29, '1'],
  ['transaction', -202, 't1'], ['shipping_transaction', -25, '1'], ['vat_seller_services', -40, '0'],
  ['regulatory_operating_fee', -40, '1'], ['vat_seller_services', -5, '0'], ['vat_seller_services', -8, '0'], ['vat_on_processing_fees', -36, '1'],
  ['PAYMENT_GROSS', 179, 'p2'], ['vat_tax_ep', -30, '2'],
  ['auto_renew_expired', -18, 'l1'], ['vat_seller_services', -4, '0'],
  ['REFUND_PROCESSING_FEE', 52, 'p1'], ['vat_seller_services_refund', 10, '0'],
  ['vat_seller_services_refund', 4, '0'], ['listing_refund', 19, 'l1'],
  ['DISBURSE2', -1000, '0'],
].map(([ledger_type, amount, reference_id], i) => ({ entry_id: i + 1, sequence_number: i + 1, ledger_type, amount, reference_id, create_date: now - 3600, payment_adjustments: [] }));
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
  if (u.hostname === 'openapi.etsy.com'){
    etsy.push(u.pathname + u.search);
    if (u.pathname.endsWith('/shops/77')) return ok({ create_date: now - 86400 });
    if (u.pathname.endsWith('/ledger-entries')) return ok({ results: ledger });
    if (u.pathname.endsWith('/payments')) return ok({ results: [{ payment_id: 'p1', receipt_id: 1 }, { payment_id: 'p2', receipt_id: 2 }] });
    const from = Number(u.searchParams.get('min_created') || 0);
    return ok({ results: receipts.filter(r => r.created_timestamp >= from) });
  }
  const table = u.pathname.split('/').pop();
  if ((init.method || 'GET') !== 'GET') writes.push(table);
  if (init.method === 'POST'){
    const rows = [JSON.parse(init.body)].flat();
    assert.ok(rows.every(r => r.user_id === USER), `${table} écrite sans compte`);
    (posted[table] ??= []).push(...rows);
    return new Response('', { status: 201 });
  }
  assert.equal(u.searchParams.get('user_id'), `eq.${USER}`, `${table} lue sans filtre de compte`);
  const service = (u.searchParams.get('service') || '').replace(/^eq\./, '');
  const business = table === 'finance_receipts' && (u.searchParams.get('business') || '').replace(/^eq\./, '');
  return ok((tables[table] ?? []).filter(r => !business || r.business === business).filter(r => !service || service.startsWith('like.') || r.service === service));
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
  const [archived, ...live] = totals.shops.toSorted((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(live, [{ id: 'redline', label: 'Redline Editions', syncedAt: 123 }]);
  assert.ok(archived.id === 'arro' && Date.now() - archived.syncedAt < 2000, 'une boutique archivée est toujours à jour');
  assert.deepEqual(totals.days, [['redline', '2026-12-01', 2, 20, 22.5], ['arro', '2026-12-01', 0, 9, 9], ['redline', '2026-12-02', 0, 0, -12]],
    'une boutique archivée commence à sa première commande');
  const kept = await ask({ business: 'arro' });
  assert.deepEqual(JSON.parse(kept.text), { calls: 0, orders: [{ id: '9', at: 1796122800, country: 'FR', zip: '59000', city: 'Lille', value: 9 }] });
  assert.equal(etsy.length, 0, 'une archive ne coûte aucun appel Etsy');
  assert.deepEqual(JSON.parse((await ask({ business: 'arro', since: 1796122801 })).text).orders, []);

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

  assert.equal((await ask({ business: 'redline', sync: true })).status, 200);
  assert.doesNotMatch(posted.finance_sync[0].error ?? '', /ignorés/, 'aucun type Etsy ignoré');
  const cents = (rows, f = () => true) => Math.round(rows.filter(f).reduce((s, l) => s + l.ht + l.tva, 0) * 100);
  const lines = posted.finance_lines, of = (ligne) => lines.filter(l => l.ligne === ligne);
  assert.equal(cents(lines), ledger.filter(e => e.ledger_type !== 'DISBURSE2').reduce((s, e) => s + e.amount, 0),
    'les lignes valent le grand livre au centime : ni frais ni TVA perdus');
  assert.deepEqual(of('Ventes').map(l => [l.commande, l.ht, l.tva]), [['1', 34.9, 2.08], ['2', 1.49, 0.3]], 'CA sans les taxes de l’acheteur');
  assert.deepEqual(of('Frais de transaction').map(l => [l.commande, l.ht, l.tva]), [['1', -2.02, -0.4], ['1', -0.25, -0.05]]);
  assert.deepEqual(of('Mise en ligne').map(l => [l.commande, l.ht, l.tva]), [[null, -0.18, -0.04], [null, 0.19, 0.04]]);
  assert.deepEqual(of('Frais de paiement').map(l => l.tva), [-0.36, 0.1]);
  assert.equal(posted.finance_orders.find(o => o.commande === '1').articles, 1, 'le port n’est pas un article');
  console.log('Route /globe et synchro vérifiées.');
})().catch((e) => { console.error(e); process.exit(1); });
