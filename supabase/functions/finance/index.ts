/* ============================================================
   finance — les comptes des business, lus chez Etsy et Gelato.
   ------------------------------------------------------------
   Une fonction et pas la page, pour les mêmes raisons qu'avant :
   Etsy ne répond pas aux navigateurs (pas de CORS), et un jeton
   de boutique ou une clé Gelato ne descendent jamais dans la page.

   Un business = une boutique Etsy, reliée par OAuth (une ligne
   `service_connections`, service `etsy:<business>`). Redline a en
   plus Gelato, qui imprime et livre : sa clé est un secret.

   La synchro relit TOUT l'historique et remplace ce qui était en
   base pour ce business : ~500 lignes, et c'est ce qui garantit
   qu'un remboursement ou une correction d'Etsy après coup se
   retrouve dans les chiffres sans logique de rattrapage.

   Secrets : ETSY_CLIENT_ID (keystring de l'app Etsy), ETSY_SECRET
   (son « shared secret », pour l'en-tête x-api-key « key:secret »),
   GELATO_API_KEY. Le redirect URI de l'app Etsy doit être
   `${SUPABASE_URL}/functions/v1/finance/callback`.

   Déploiement : supabase functions deploy finance --no-verify-jwt
   (/callback est ouvert par Etsy sans session ; les autres routes
   vérifient la session elles-mêmes).

   Routes :
     POST /start      {business} → { url } à ouvrir pour autoriser
     GET  /callback   → Etsy y renvoie ; range les jetons
     GET  /status     → { businesses: { id: {connected, label, syncedAt, error} } }
     POST /disconnect {business}
     POST /sync       {business?} → relit et réécrit ; sans business, tous
     POST /globe      le globe des commandes d'Atlas, ouvert par un jeton et non
                      par une session (secret ATLAS_GLOBE_TOKEN ; le compte est
                      celui de TRACKLOG_MCP_USER_ID). Lecture seule :
                      {} → boutiques et totaux par jour, sans appeler Etsy
                      {business, since} → commandes créées depuis `since` (s) :
                      date, montant et lieu, jamais de nom, de rue ni d'e-mail
                      {business, sync:true} → la même synchro que /sync
                      Les deux derniers rendent `calls`, les appels Etsy faits.
                      {alerts:true} → { at, line } : la dernière alerte d'Etsy
                      reçue, et la ligne Realtime où la suivante sera poussée
     POST /etsy       ouvert par Etsy (webhook `order.paid`) : une commande vient
                      d'être payée. L'alerte ne dit que la boutique ; on note
                      l'heure (`finance_sync.alerted_at`), on pousse, Atlas relit. Signée
                      avec le secret de l'app, ETSY_WEBHOOK_SECRET[_<BUSINESS>].
   ============================================================ */

const ETSY_CLIENT_ID = Deno.env.get('ETSY_CLIENT_ID') ?? '';
const ETSY_SECRET = Deno.env.get('ETSY_SECRET') ?? '';
const GELATO_API_KEY = Deno.env.get('GELATO_API_KEY') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ATLAS_GLOBE_TOKEN = Deno.env.get('ATLAS_GLOBE_TOKEN') ?? '';
const ATLAS_USER_ID = Deno.env.get('TRACKLOG_MCP_USER_ID') ?? '';

const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/finance/callback`;
const ETSY_SCOPES = 'transactions_r shops_r billing_r';
const ETSY_API = 'https://openapi.etsy.com/v3/application';
const ETSY_TOKEN = 'https://api.etsy.com/v3/public/oauth/token';
const GELATO_ORDER = 'https://order.gelatoapis.com/v4';
/* Une app Etsy par boutique : tant qu'elle n'a pas l'accès commercial, seul le
   compte qui l'a créée peut l'autoriser (« Only the app owner may authorize »).
   ETSY_CLIENT_ID_<BUSINESS> / ETSY_SECRET_<BUSINESS> (ex. _FILEDRAWER) si posés,
   sinon l'app par défaut (Redline). */
type App = { id: string; key: string; calls: number };   // `calls` : les appels Etsy faits avec cet objet
const appOf = (service: string): App => {
  const sfx = `_${service.replace(/^etsy:/, '').toUpperCase()}`;
  const id = Deno.env.get(`ETSY_CLIENT_ID${sfx}`) || ETSY_CLIENT_ID;
  const secret = Deno.env.get(`ETSY_CLIENT_ID${sfx}`) ? (Deno.env.get(`ETSY_SECRET${sfx}`) ?? '') : ETSY_SECRET;
  return { id, key: secret ? `${id}:${secret}` : id, calls: 0 };
};

/* Les business connus. `gelato` : ses commandes Gelato sont le coût de
   production. `unitCosts` : un business qui produit lui-même (Arro, impression
   3D) — coût par taille, timbre par défaut, corrigeables commande par commande
   dans la page (table `finance_order_costs`). */
const BUSINESSES: Record<string, { label: string; gelato?: boolean; unitCosts?: boolean }> = {
  redline: { label: 'Redline Editions', gelato: true },
  arro: { label: 'Arro Designs', unitCosts: true },
  filedrawer: { label: 'The File Drawer' },   // fichiers digitaux : ni Gelato ni production, que les frais Etsy
};

// Le fuseau qui découpe les journées (une vente de 23 h 40 reste ce jour-là).
const dayFmt = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = (sec: number) => dayFmt.format(new Date(sec * 1000));

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/* ---- La base, en clé de service : chaque requête porte son user_id ---- */
const db = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json',
               Prefer: 'return=representation', ...(init.headers || {}) },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`base: ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
};

// PostgREST rend au plus 1000 lignes par réponse : lire par pages (`path` porte son tri).
const dbAll = async (path: string) => {
  const out: any[] = [];
  for (let off = 0; ; off += 1000){
    const page = await db(`${path}&limit=1000&offset=${off}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
};

// Au plus `n` appels à la fois : on n'attend plus chaque réponse, sans dépasser les limites d'Etsy et de Gelato.
const pool = async <T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length){ const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
};

// Au-delà de 60 jours, ni Etsy ni Gelato ne réécrivent plus rien : on le reprend en base au lieu de le redemander.
const FROZEN_MS = 60 * 86400_000;

const whoami = async (req: Request): Promise<string | null> => {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: auth, apikey: SUPABASE_ANON_KEY } });
  if (!r.ok) return null;
  return (await r.json())?.id || null;
};

/* ---- OAuth Etsy (PKCE) ---- */
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const challengeOf = async (v: string) => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))));

const etsyToken = async (body: Record<string, string>) => {
  const r = await fetch(ETSY_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                                      body: new URLSearchParams(body).toString() });
  const text = await r.text();
  if (!r.ok) throw new Error(`etsy oauth: ${r.status} ${text}`);
  return JSON.parse(text);
};

type Conn = { user_id: string; service: string; external_id: string | null; label: string | null;
              access_token: string; refresh_token: string | null; expires_at: number | null };

const connOf = async (userId: string, business: string): Promise<Conn | null> =>
  (await db(`service_connections?user_id=eq.${userId}&service=eq.etsy:${business}&select=*`))?.[0] || null;

// Un jeton Etsy vit une heure : renouvelé une minute avant l'échéance.
const freshToken = async (c: Conn) => {
  if (c.expires_at && c.expires_at > Date.now() + 60_000) return c.access_token;
  if (!c.refresh_token) return c.access_token;
  const t = await etsyToken({ grant_type: 'refresh_token', client_id: appOf(c.service).id, refresh_token: c.refresh_token });
  const patch = { access_token: t.access_token, refresh_token: t.refresh_token || c.refresh_token,
                  expires_at: Date.now() + (Number(t.expires_in) || 3600) * 1000 };
  await db(`service_connections?user_id=eq.${c.user_id}&service=eq.${c.service}`, { method: 'PATCH', body: JSON.stringify(patch) });
  return patch.access_token;
};

const etsyGet = async (app: App, token: string, path: string) => {
  app.calls++;
  const r = await fetch(`${ETSY_API}${path}`, { headers: { Authorization: `Bearer ${token}`, 'x-api-key': app.key } });
  const text = await r.text();
  if (!r.ok) throw new Error(`etsy ${path.split('?')[0]}: ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
};
const etsyAll = async (app: App, token: string, path: string) => {
  const out: any[] = [];
  for (let off = 0; off < 20000; off += 100){
    const page = await etsyGet(app, token,`${path}${path.includes('?') ? '&' : '?'}limit=100&offset=${off}`);
    out.push(...(page?.results || []));
    if ((page?.results || []).length < 100) break;
  }
  return out;
};
const money = (m: any) => (m && typeof m.amount === 'number') ? m.amount / (m.divisor || 100) : 0;
const r2 = (v: number) => Math.round(v * 100) / 100;

/* ---- Le grand livre Etsy → des lignes HT / TVA ------------------------------
   Même logique que l'export Redline (etsy/finances.py), qui a été vérifiée au
   centime contre la page « Bénéfices » d'une commande sur Etsy. */
const LABEL: Record<string, [string, string]> = {   // type → [section, ligne]
  PAYMENT_GROSS: ['Etsy', 'Ventes'], REFUND_GROSS: ['Etsy', 'Ventes'],   // une annulation s'annule dans les ventes
  PAYMENT_PROCESSING_FEE: ['Etsy', 'Frais de paiement'], REFUND_PROCESSING_FEE: ['Etsy', 'Frais de paiement'],
  transaction: ['Etsy', 'Frais de transaction'], transaction_quantity: ['Etsy', 'Frais de transaction'],
  transaction_refund: ['Etsy', 'Frais de transaction'], shipping_transaction: ['Etsy', 'Frais de transaction'],   // la commission sur le port payé
  listing: ['Etsy', 'Mise en ligne'], listing_refund: ['Etsy', 'Mise en ligne'], auto_renew_expired: ['Etsy', 'Mise en ligne'],
  renew_sold_auto: ['Etsy', 'Renouvellement après vente'], renew_sold_auto_refund: ['Etsy', 'Renouvellement après vente'],
  renew_sold: ['Etsy', 'Renouvellement après vente'], renew_expired: ['Etsy', 'Mise en ligne'], renew: ['Etsy', 'Mise en ligne'],
  prolist: ['Etsy', 'Pub Etsy Ads'], offsite_ads_fee: ['Etsy', 'Pub hors Etsy'], offsite_ads_fee_refund: ['Etsy', 'Pub hors Etsy'],
  regulatory_operating_fee: ['Etsy', 'Frais réglementaires'], regulatory_operating_fee_refund: ['Etsy', 'Frais réglementaires'],
  seller_onboarding_fee: ['Frais uniques', 'Ouverture de la boutique Etsy'],
  SELLER_DRIVEN_TRAFFIC_CREDIT: ['Etsy', 'Crédit trafic vendeur'],
  shipping_labels: ['Etsy', 'Étiquettes d’envoi'],
};
// Des mouvements d'argent, pas des gains ni des coûts.
const MOVES = new Set(['DISBURSE2', 'DISBURSE', 'billing_payment', 'seller_onboarding_fee_payment', 'DEPOSIT_FEE']);
const VAT_SERVICES = new Set(['vat_seller_services', 'vat_seller_services_refund']);
/* Ce que l'acheteur paie en plus et qu'Etsy reverse : dans l'encaissé, jamais dans le CA. `vat_tax_ep` : la TVA
   des fichiers digitaux. `buyer_fee` : une taxe fixe de l'acheteur (la commission d'Etsy ne porte pas dessus). */
const BUYER_TAXES: Record<string, string[]> = { PAYMENT_GROSS: ['sales_tax', 'vat_tax_ep', 'buyer_fee'], REFUND_GROSS: ['sales_tax_refund'] };
const TAXES = new Set([...Object.values(BUYER_TAXES).flat(), 'vat_on_processing_fees']);
// Les frais qui n'ont pas de TVA de service Etsy attachée.
const NO_SERVICE_VAT = new Set(['PAYMENT_GROSS', 'REFUND_GROSS', 'PAYMENT_PROCESSING_FEE', 'SELLER_DRIVEN_TRAFFIC_CREDIT']);
// Ce qui se rattache à une commande (sinon : hors commandes).
const ORDER_TYPES = /^(PAYMENT_|REFUND_|transaction|shipping_transaction|regulatory|offsite_ads)/;

type Line = { key: string; day: string; section: string; ligne: string; commande: string | null; ht: number; tva: number; ts?: number; _t?: string; _ref?: string };

/* Le grand livre ne fait que s'allonger : un remboursement y AJOUTE une ligne,
   il ne réécrit pas l'ancienne. Les mouvements bruts sont gardés en base
   (`finance_ledger`) et seuls les 60 derniers jours sont redemandés à Etsy ;
   les lignes sont recalculées sur le tout, comme avant. Sans cache : tout depuis `since`. */
const ledgerLines = async (app: App, token: string, shopId: string, since: number, cached: any[]) => {
  const now = Math.floor(Date.now() / 1000);
  const seen = new Map<number, any>(cached.map(e => [Number(e.entry_id), e]));
  const from = cached.length ? Math.max(since, now - FROZEN_MS / 1000) : since;
  const windows: number[] = [];
  for (let t = from; t < now; t += 2_600_000) windows.push(t);   // l'API refuse plus de 31 jours par fenêtre
  const fresh = (await pool(windows, 4, t => etsyAll(app, token,
    `/shops/${shopId}/payment-account/ledger-entries?min_created=${t}&max_created=${Math.min(t + 2_600_000, now)}`))).flat();
  for (const e of fresh) seen.set(Number(e.entry_id), e);
  const entries = [...seen.values()].sort((a, b) => a.sequence_number - b.sequence_number);

  const lines: Line[] = [];
  const open: Line[] = [];                                  // frais sans leur TVA de service encore
  let early = 0;                                            // TVA arrivée avant son frais : elle va au suivant, jamais perdue
  const taxes = new Map<string, Record<string, number>>();  // référence → taxes à rattacher
  const unknown = new Set<string>();
  for (const e of entries){
    const k = String(e.ledger_type), amt = Number(e.amount) / 100, ref = String(e.reference_id);
    if (MOVES.has(k)) continue;
    if (TAXES.has(k)){ const m = taxes.get(ref) || {}; m[k] = (m[k] || 0) + amt; taxes.set(ref, m); continue; }
    if (VAT_SERVICES.has(k)){
      // La TVA d'un service Etsy n'a pas de référence : elle suit son frais
      // dans le registre, et vaut 20 % de lui (arrondi au centime).
      const cand = open.filter(l => Math.round(Math.abs(l.ht) * 20) === Math.round(Math.abs(amt) * 100));
      const l = (cand.length ? cand : open).at(-1);
      if (l){ l.tva = r2(l.tva + amt); open.splice(open.indexOf(l), 1); }
      else early = r2(early + amt);
      continue;
    }
    const lab = LABEL[k];
    if (!lab){ unknown.add(k); continue; }
    const l: Line = { key: `e${e.entry_id}`, day: dayOf(Number(e.create_date)), section: lab[0], ligne: lab[1],
                      commande: null, ht: amt, tva: 0, ts: Number(e.create_date) * 1000, _t: k, _ref: ref };
    if (k === 'REFUND_GROSS' && e.payment_adjustments?.[0]) l._ref = String(e.payment_adjustments[0].payment_id);
    if (!NO_SERVICE_VAT.has(k)){
      if (early){ l.tva = early; early = 0; } else open.push(l);
    }
    lines.push(l);
  }
  // Remboursement de frais de paiement : sa référence est l'ajustement → le paiement d'origine.
  const adj = new Map<string, string>();
  for (const e of entries) for (const a of (e.payment_adjustments || [])) adj.set(String(a.payment_adjustment_id), String(a.payment_id));
  for (const l of lines) if (l._t === 'REFUND_PROCESSING_FEE' && adj.has(l._ref!)) l._ref = adj.get(l._ref!);
  return { lines, taxes, unknown: [...unknown], fresh };
};

/* ---- Gelato : le coût d'impression + livraison de chaque commande ---- */
const gelato = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${GELATO_ORDER}${path}`, { ...init, headers: { 'X-API-KEY': GELATO_API_KEY, 'Content-Type': 'application/json',
    'User-Agent': 'Tracklog/1.0', ...(init.headers || {}) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`gelato ${path}: ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
};
// Commandes Gelato passées à la main, avant que la boutique soit reliée → leur vente Etsy.
const MANUAL: Record<string, string> = { 'G-260729221155': '4120993204' };

/* ---- Coûts d'un business qui produit lui-même (Arro) ----
   Valeurs de la page Notion « Arro Designs » → Finance : coût unitaire par
   taille (filament + carton + pochette + papier bulle + fournitures), socle en
   plus ; le timbre est une valeur par défaut, corrigée commande par commande. */
const ARRO_COSTS = { small: { base: 2.49, plain: 2.14, stamp: 4.8 }, large: { base: 5.20, plain: 4.00, stamp: 15.5 } };
const arroDefaults = (variant: string) => {
  const big = /18/.test(variant);
  const c = big ? ARRO_COSTS.large : ARRO_COSTS.small;
  const withBase = /socle|base|stand|avec/i.test(variant) && !/sans|without|no /i.test(variant);
  return { production: withBase ? c.base : c.plain, postage: c.stamp };
};

const syncBusiness = async (userId: string, business: string) => {
  const conf = BUSINESSES[business];
  const conn = await connOf(userId, business);
  if (!conn) throw new Error(`${conf.label} : boutique Etsy non connectée.`);
  const token = await freshToken(conn);
  const app = appOf(conn.service);
  const shopId = conn.external_id!;
  const shop = await etsyGet(app, token, `/shops/${shopId}`);
  const since = Number(shop.create_date || shop.created_timestamp || 0) - 86400;

  const cached = (await dbAll(`finance_ledger?user_id=eq.${userId}&business=eq.${business}&select=data&order=entry_id`)).map((r: any) => r.data);
  const [{ lines, taxes, unknown, fresh }, receipts] = await Promise.all([
    ledgerLines(app, token, shopId, since, cached),
    etsyAll(app, token, `/shops/${shopId}/receipts`),
  ]);

  // Références Etsy → numéro de commande : paiement (ventes, frais de paiement), transaction (frais de transaction).
  const pays = [...new Set(lines.filter(l => /^(PAYMENT_|REFUND_)/.test(l._t!)).map(l => l._ref!))];
  const payToReceipt = new Map<string, string>();
  const batches: string[][] = [];
  for (let i = 0; i < pays.length; i += 100) batches.push(pays.slice(i, i + 100));
  for (const r of await pool(batches, 4, b => etsyGet(app, token, `/shops/${shopId}/payments?payment_ids=${b.join(',')}`)))
    for (const p of r.results || []) payToReceipt.set(String(p.payment_id), String(p.receipt_id));
  const txToReceipt = new Map<string, string>();
  for (const rc of receipts) for (const t of rc.transactions || []) txToReceipt.set(String(t.transaction_id), String(rc.receipt_id));
  const receiptIds = new Set(receipts.map((r: any) => String(r.receipt_id)));
  for (const l of lines){
    if (!ORDER_TYPES.test(l._t!)) continue;
    const ref = l._ref!;
    l.commande = payToReceipt.get(ref) || txToReceipt.get(ref) || (receiptIds.has(ref) ? ref : null);
  }
  // Taxes : taxe acheteur → ligne de vente (+ sa ligne « reversée »), TVA des frais de paiement → frais de paiement.
  const byReceipt = new Map<string, Record<string, number>>();
  for (const [ref, t] of taxes){
    const m = byReceipt.get(ref) || {}; for (const [k, v] of Object.entries(t)) m[k] = (m[k] || 0) + v; byReceipt.set(ref, m);
  }
  const extra: Line[] = [];
  for (const l of lines){
    const t = l.commande ? byReceipt.get(l.commande) : null;
    if (!t) continue;
    if (l._t === 'PAYMENT_GROSS' || l._t === 'REFUND_GROSS'){
      let tax = 0;
      for (const k of BUYER_TAXES[l._t]){ tax = r2(tax - (t[k] || 0)); delete t[k]; }
      if (tax){
        l.tva = r2(tax); l.ht = r2(l.ht - tax);
        // Comme sur Etsy : la taxe de l'acheteur entre avec la vente et repart aussitôt.
        extra.push({ key: `${l.key}t`, day: l.day, section: 'Etsy', ligne: 'Taxe acheteur reversée', commande: l.commande, ht: 0, tva: -tax, ts: l.ts });
      }
    } else if (l._t === 'PAYMENT_PROCESSING_FEE'){
      l.tva = r2(l.tva + (t.vat_on_processing_fees || 0)); delete t.vat_on_processing_fees;
    }
  }
  lines.push(...extra);

  // Commandes : une ligne par commande Etsy, coûts de production compris.
  const prodLines: Line[] = [];
  if (conf.gelato && GELATO_API_KEY){
    const orders: any[] = [];
    for (let off = 0; ; off += 100){
      const r = await gelato('/orders:search', { method: 'POST', body: JSON.stringify({ limit: 100, offset: off }) });
      orders.push(...(r.orders || []));
      if ((r.orders || []).length < 100) break;
    }
    /* Le détail (prix HT) coûte un appel par commande : une commande expédiée,
       ou de plus de 60 jours, a un coût figé — on reprend celui déjà en base. */
    const known = new Map((await dbAll(`finance_lines?user_id=eq.${userId}&business=eq.${business}&key=like.g*&select=key,ht,tva&order=key`))
      .map((r: any) => [r.key, r]));
    const done = new Set(['shipped', 'in_transit', 'delivered']);
    const live = orders.filter(o => o.fulfillmentStatus !== 'canceled');
    prodLines.push(...(await pool(live, 5, async (o: any): Promise<Line[]> => {
      const key = `g${o.id}`, at = Date.parse(o.createdAt), old = known.get(key);
      // Colis groupé passé à la main pour plusieurs ventes : référence « 4263692749+4263666209 ».
      const refs = (MANUAL[o.orderReferenceId] || o.orderReferenceId).split('+');
      let ht: number, tva: number;
      // Un remboursement Gelato (retard, défaut) peut tomber après l'expédition : une commande remboursée n'est jamais figée.
      if (old && refs.length === 1 && !/refund/.test(o.financialStatus || '') && (done.has(o.fulfillmentStatus) || Date.now() - at > FROZEN_MS)){
        ht = Number(old.ht); tva = Number(old.tva);
      } else {
        const d = await gelato(`/orders/${o.id}`);
        // Les remboursements (reçus `refund`, montants négatifs, versés sur le wallet) baissent le coût de la commande.
        const refunds = (d.receipts || []).filter((r: any) => r.transactionType === 'refund');
        const h = (d.items || []).reduce((s: number, i: any) => s + Number(i.price || 0), 0) + Number(d.shipment?.price || 0)
          + refunds.reduce((s: number, r: any) => s + Number(r.total || 0), 0);
        const ttc = Number(o.totalInclVat || 0) + refunds.reduce((s: number, r: any) => s + Number(r.totalInclVat || 0), 0);
        ht = -r2(h); tva = -r2(ttc - h);
      }
      const n = refs.every(r => /^\d+$/.test(r)) ? refs.length : 1;
      // Parts égales au centime, le reste sur la première : la somme des parts = la commande Gelato.
      const part = (v: number, i: number) => { const c = Math.round(v * 100), b = Math.trunc(c / n); return (b + (i ? 0 : c - b * n)) / 100; };
      return Array.from({ length: n }, (_, i): Line => ({ key: i ? `${key}-${i}` : key, day: dayOf(at / 1000), section: 'Gelato',
        ligne: 'Production + livraison', commande: n > 1 ? refs[i] : /^\d+$/.test(refs[0]) && refs.length === 1 ? refs[0] : null, ht: part(ht, i), tva: part(tva, i), ts: at }));
    })).flat());
  }
  let overrides = new Map<string, any>();
  if (conf.unitCosts){
    const rows = await db(`finance_order_costs?user_id=eq.${userId}&business=eq.${business}&select=*`);
    overrides = new Map((rows || []).map((r: any) => [r.commande, r]));
  }

  const orders = receipts.map((rc: any) => {
    const k = String(rc.receipt_id), t = rc.transactions?.[0] || {};
    const ts = Number(rc.created_timestamp ?? rc.create_timestamp) * 1000, day = dayOf(ts / 1000);
    const variante = (t.variations || []).map((v: any) => v.formatted_value).join(' · ');
    const canceled = rc.status === 'Canceled';
    if (conf.unitCosts && !canceled){
      const ov = overrides.get(k), def = (rc.transactions || []).reduce((s: any, tr: any) => {
        const d = arroDefaults((tr.variations || []).map((v: any) => v.formatted_value).join(' '));
        return { production: s.production + d.production * (tr.quantity || 1), postage: Math.max(s.postage, d.postage) };
      }, { production: 0, postage: 0 });
      const production = ov?.production ?? def.production, postage = ov?.postage ?? def.postage;
      prodLines.push({ key: `p${k}`, day, section: 'Production', ligne: 'Impression + emballage', commande: k, ht: -r2(production), tva: 0, ts });
      prodLines.push({ key: `s${k}`, day, section: 'Production', ligne: 'Timbre', commande: k, ht: -r2(postage), tva: 0, ts });
    }
    return { commande: k, day, ts, produit: String(t.title || '').split('|')[0].trim() + ((rc.transactions || []).length > 1 ? ` +${rc.transactions.length - 1}` : ''),
             variante, statut: canceled ? 'Annulée' : '', edited: overrides.has(k) };
  });
  lines.push(...prodLines);
  for (const o of orders){
    const mine = lines.filter(l => l.commande === o.commande);
    const sum = (f: (l: Line) => boolean, v: (l: Line) => number) => r2(mine.filter(f).reduce((s, l) => s + v(l), 0));
    Object.assign(o, {
      prix_ht: sum(l => l.ligne === 'Ventes', l => l.ht),
      taxe_acheteur: sum(l => l.ligne === 'Ventes', l => l.tva),
      frais_etsy: sum(l => l.section === 'Etsy' && l.ligne !== 'Ventes' && l.ligne !== 'Taxe acheteur reversée', l => l.ht + l.tva),
      couts: sum(l => l.section === 'Gelato' || l.section === 'Production', l => l.ht + l.tva),
      net: sum(() => true, l => l.ht + l.tva),
      // Les ventes au sens d'Etsy : un frais de transaction par article facturé, moins ceux remboursés.
      articles: mine.filter(l => l._t === 'transaction').length - mine.filter(l => l._t === 'transaction_refund').length,
    });
  }

  // Remplacer ce business en entier : effacer puis écrire.
  const rows = lines.map(l => ({ user_id: userId, business, key: l.key, day: l.day, section: l.section, ligne: l.ligne,
                                 commande: l.commande, ht: r2(l.ht), tva: r2(l.tva), ts: l.ts ?? null }));
  await db(`finance_lines?user_id=eq.${userId}&business=eq.${business}`, { method: 'DELETE' });
  for (let i = 0; i < rows.length; i += 500) await db('finance_lines', { method: 'POST', body: JSON.stringify(rows.slice(i, i + 500)) });
  await db(`finance_orders?user_id=eq.${userId}&business=eq.${business}`, { method: 'DELETE' });
  if (orders.length) await db('finance_orders', { method: 'POST', body: JSON.stringify(orders.map((o: any) => ({ user_id: userId, business, ...o }))) });
  // Les mouvements relus rejoignent le cache, une fois le reste écrit.
  for (let i = 0; i < fresh.length; i += 500)
    await db('finance_ledger', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(fresh.slice(i, i + 500).map((e: any) => ({ user_id: userId, business, entry_id: e.entry_id, data: e }))) });
  const note = unknown.length ? `Types Etsy ignorés : ${unknown.join(', ')}` : (conf.gelato && !GELATO_API_KEY ? 'Gelato non lu (secret GELATO_API_KEY absent).' : null);
  await db('finance_sync', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: userId, business, synced_at: Date.now(), error: note }) });
  return { business, lines: rows.length, orders: orders.length, note, calls: app.calls };
};

/* ---- Le globe des commandes d'Atlas ---- */
// Comparaison à temps constant, comme dans tracklog-mcp.
const sameToken = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};
// Les mêmes chiffres que la page Finance : CA = `ht` des ventes, bénéfice = `ht + tva` de tout, frais externes déduits.
const globeTotals = async (userId: string) => {
  const mine = `user_id=eq.${userId}`;
  const [conns, kept, syncs, lines, extra, orders] = await Promise.all([
    db(`service_connections?${mine}&service=like.etsy:*&select=service`),
    dbAll(`finance_receipts?${mine}&select=business,at&order=at,commande`),
    db(`finance_sync?${mine}&select=business,synced_at`),
    dbAll(`finance_lines?${mine}&select=business,day,ligne,ht,tva&order=business,key`),
    dbAll(`finance_extra?${mine}&select=business,day,ht,tva&order=id`),
    dbAll(`finance_orders?${mine}&select=business,day,articles&order=business,commande`),
  ]);
  const days = new Map<string, { sales: number; revenue: number; profit: number }>();
  const at = (r: any) => {
    const k = `${r.business}|${String(r.day).slice(0, 10)}`;
    if (!days.has(k)) days.set(k, { sales: 0, revenue: 0, profit: 0 });
    return days.get(k)!;
  };
  for (const l of lines){ const d = at(l); d.profit += Number(l.ht) + Number(l.tva); if (l.ligne === 'Ventes') d.revenue += Number(l.ht); }
  for (const x of extra) at(x).profit -= Math.abs(Number(x.ht)) + Math.abs(Number(x.tva));
  for (const o of orders) at(o).sales += o.articles ?? 1;
  // Une boutique arrêtée n'est plus reliée : ses commandes sont archivées, ses chiffres toujours à jour, et le globe
  // la montre à partir de sa première commande archivée.
  const isLive = (id: string) => conns.some((c: any) => c.service === `etsy:${id}`);
  const opening = (id: string) => { const first = kept.find((k: any) => k.business === id); return first && dayOf(Number(first.at)); };
  const linked = Object.entries(BUSINESSES).filter(([id]) => isLive(id) || opening(id));
  return {
    shops: linked.map(([id, b]) => ({ id, label: b.label,
      syncedAt: isLive(id) ? syncs.find((s: any) => s.business === id)?.synced_at ?? null : Date.now() })),
    days: [...days].map(([k, d]) => [...k.split('|'), d.sales, r2(d.revenue), r2(d.profit)])
      .filter(([id, day]) => linked.some(([known]) => known === id) && (isLive(id as string) || day >= opening(id as string)!)),
  };
};
const globeOrders = async (userId: string, business: string, since: number) => {
  const conn = await connOf(userId, business);
  if (!conn){
    const kept = await dbAll(`finance_receipts?user_id=eq.${userId}&business=eq.${business}&select=commande,at,country,zip,city,value&order=commande`);
    if (!kept.length) throw new Error(`${BUSINESSES[business].label} : boutique Etsy non connectée.`);
    return { calls: 0, orders: kept.map((k: any) => ({ id: k.commande, at: Number(k.at), country: k.country, zip: k.zip, city: k.city, value: Number(k.value) }))
      .filter((o: any) => o.at >= since) };
  }
  const app = appOf(conn.service), token = await freshToken(conn);
  const receipts = await etsyAll(app, token, `/shops/${conn.external_id}/receipts${since > 0 ? `?min_created=${since}` : ''}`);
  return {
    calls: app.calls,
    orders: receipts.filter((rc: any) => rc.status !== 'Canceled').map((rc: any) => ({
      id: String(rc.receipt_id), at: Number(rc.created_timestamp ?? rc.create_timestamp),
      country: rc.country_iso ?? null, zip: rc.zip ?? null, city: rc.city ?? null,
      value: r2(money(rc.grandtotal) - money(rc.total_tax_cost) - money(rc.total_vat_cost)),
    })),
  };
};

/* ---- Les alertes d'Etsy ---- */
// HMAC-SHA256 de « id.heure.corps », clé en base64 après `whsec_`. L'en-tête peut porter plusieurs signatures, avec
// ou sans version devant (« v1,… »).
const signedByEtsy = async (req: Request, raw: string) => {
  const id = req.headers.get('webhook-id') || '', at = req.headers.get('webhook-timestamp') || '';
  if (!id || !(Math.abs(Date.now() / 1000 - Number(at)) <= 300)) return false;
  const given = (req.headers.get('webhook-signature') || '').split(/\s+/).map((s) => s.replace(/^v\d+a?,/, '')).filter(Boolean);
  const names = ['ETSY_WEBHOOK_SECRET', ...Object.keys(BUSINESSES).map((b) => `ETSY_WEBHOOK_SECRET_${b.toUpperCase()}`)];
  for (const secret of names.map((n) => (Deno.env.get(n) ?? '').trim()).filter(Boolean)){
    const bytes = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${at}.${raw}`)));
    const want = btoa(String.fromCharCode(...mac));
    if (given.some((s) => sameToken(s, want))) return true;
  }
  return false;
};
// Un canal public au nom impossible à deviner, tiré du jeton d'Atlas ; il ne porte aucune donnée.
const alertTopic = async () => {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`alertes:${ATLAS_GLOBE_TOKEN}`));
  return `alertes-${b64url(new Uint8Array(hash))}`;
};
const noteAlert = async (raw: string) => {
  const { event_type, shop_id } = JSON.parse(raw);
  if (event_type !== 'order.paid' || !/^\d+$/.test(String(shop_id))) return false;
  const conns = await db(`service_connections?external_id=eq.${shop_id}&service=like.etsy:*&select=user_id,service`);
  for (const c of conns) await db('finance_sync', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: c.user_id, business: c.service.replace(/^etsy:/, ''), alerted_at: Date.now() }) });
  // Le PC de Louis n'est pas joignable : Atlas garde une ligne ouverte. Si l'envoi rate, l'heure notée suffit.
  if (conns.some((c: any) => c.user_id === ATLAS_USER_ID))
    await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, { method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ topic: await alertTopic(), event: 'paid', payload: {} }] }) }).catch(() => null);
  return conns.length > 0;
};

const page = (title: string, body: string) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
   <style>body{font:16px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#111;color:#eee;padding:24px;text-align:center}p{max-width:32em;color:#aaa}</style>
   <div><h1>${title}</h1><p>${body}</p></div>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);
  const route = url.pathname.replace(/^.*\/finance/, '') || '/';
  if (!ETSY_CLIENT_ID){
    const msg = "La fonction n'a pas de clé Etsy (secret ETSY_CLIENT_ID).";
    return route === '/callback' ? page('Configuration manquante', msg) : json({ error: msg }, 500);
  }
  try {
    if (route === '/callback'){
      const code = url.searchParams.get('code'), state = url.searchParams.get('state') || '';
      if (url.searchParams.get('error')) return page('Connexion annulée', "Aucun accès n'a été donné à Tracklog.");
      if (!code || !state) return page('Lien incomplet', 'Recommencez depuis Tracklog.');
      const p = (await db(`oauth_pending?state=eq.${encodeURIComponent(state)}&select=*`))?.[0];
      if (!p) return page('Demande expirée', 'Recommencez depuis Tracklog.');
      await db(`oauth_pending?state=eq.${encodeURIComponent(state)}`, { method: 'DELETE' });
      const app = appOf(p.service);
      const t = await etsyToken({ grant_type: 'authorization_code', client_id: app.id, redirect_uri: REDIRECT_URI,
                                  code, code_verifier: p.verifier });
      const etsyUser = String(t.access_token).split('.')[0];
      const shops = await etsyGet(app, t.access_token,`/users/${etsyUser}/shops`);
      const shop = shops?.results?.[0] || shops;
      if (!shop?.shop_id) return page('Pas de boutique', "Ce compte Etsy n'a pas de boutique.");
      await db('service_connections', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ user_id: p.user_id, service: p.service, external_id: String(shop.shop_id), label: shop.shop_name || null,
          access_token: t.access_token, refresh_token: t.refresh_token || null,
          expires_at: Date.now() + (Number(t.expires_in) || 3600) * 1000, connected_at: Date.now() }) });
      return page('Boutique connectée', `${shop.shop_name || ''} — fermez cet onglet et revenez dans Tracklog.`);
    }

    if (route === '/etsy'){
      const raw = await req.text();
      if (!(await signedByEtsy(req, raw))) return json({ error: 'Signature refusée.' }, 401);
      // Une boutique inconnue (l'essai du portail) est acceptée : Etsy renverrait l'alerte pendant un jour.
      return json({ noted: await noteAlert(raw) });
    }

    if (route === '/globe'){
      const auth = req.headers.get('Authorization') || '';
      if (!ATLAS_GLOBE_TOKEN || !ATLAS_USER_ID || !sameToken(auth, `Bearer ${ATLAS_GLOBE_TOKEN}`)) return json({ error: 'Non autorisé.' }, 401);
      const ask = await req.json().catch(() => ({})), business = String(ask?.business || '');
      if (ask?.alerts === true){
        const last = await db(`finance_sync?user_id=eq.${ATLAS_USER_ID}&alerted_at=not.is.null&select=alerted_at&order=alerted_at.desc&limit=1`);
        return json({ at: last[0]?.alerted_at ?? null, line: { topic: await alertTopic(),
          url: `${SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${SUPABASE_ANON_KEY}&vsn=1.0.0` } });
      }
      if (!business) return json(await globeTotals(ATLAS_USER_ID));
      if (!Object.hasOwn(BUSINESSES, business)) return json({ error: 'Business inconnu.' }, 400);
      if (ask.sync === true) return json({ calls: (await syncBusiness(ATLAS_USER_ID, business)).calls });
      const since = Math.trunc(Number(ask.since));
      return json(await globeOrders(ATLAS_USER_ID, business, since > 0 ? since : 0));
    }

    const userId = await whoami(req);
    if (!userId) return json({ error: 'Non authentifié.' }, 401);
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    const business = String(body?.business || '');
    if (business && !BUSINESSES[business]) return json({ error: 'Business inconnu.' }, 400);

    if (route === '/start'){
      if (!business) return json({ error: 'Quel business ?' }, 400);
      const verifier = randomToken(), state = randomToken();
      await db('oauth_pending', { method: 'POST', body: JSON.stringify({ state, user_id: userId, service: `etsy:${business}`, verifier, created_at: Date.now() }) });
      const q = new URLSearchParams({ response_type: 'code', client_id: appOf(business).id, redirect_uri: REDIRECT_URI, scope: ETSY_SCOPES,
        state, code_challenge: await challengeOf(verifier), code_challenge_method: 'S256' });
      return json({ url: `https://www.etsy.com/oauth/connect?${q}` });
    }
    if (route === '/status'){
      const conns = await db(`service_connections?user_id=eq.${userId}&service=like.etsy:*&select=service,label`);
      const syncs = await db(`finance_sync?user_id=eq.${userId}&select=*`);
      const out: Record<string, unknown> = {};
      for (const [id, b] of Object.entries(BUSINESSES)){
        const c = (conns || []).find((x: any) => x.service === `etsy:${id}`), s = (syncs || []).find((x: any) => x.business === id);
        out[id] = { label: b.label, connected: !!c, shop: c?.label || null, syncedAt: s?.synced_at || null, note: s?.error || null };
      }
      return json({ businesses: out });
    }
    if (route === '/disconnect'){
      if (!business) return json({ error: 'Quel business ?' }, 400);
      await db(`service_connections?user_id=eq.${userId}&service=eq.etsy:${business}`, { method: 'DELETE' });
      return json({ ok: true });
    }
    if (route === '/sync'){
      const ids = business ? [business] : Object.keys(BUSINESSES);
      // Les business en même temps : chacun a sa boutique, rien de partagé.
      const results = (await Promise.all(ids.map(async (id) => {
        if (!business && !(await connOf(userId, id))) return null;
        try { return await syncBusiness(userId, id); }
        catch (e){ return { business: id, error: String((e as Error).message || e) }; }
      }))).filter(Boolean);
      return json({ results });
    }
    return json({ error: 'Route inconnue.' }, 404);
  } catch (e){
    const msg = String((e as Error)?.message || e);
    return route === '/callback' ? page('Ça a raté', msg) : json({ error: msg }, 502);
  }
});
