/* ============================================================
   Tracklog — Finance
   ------------------------------------------------------------
   Les comptes des business (Redline Editions, Arro Designs, The File Drawer) :
   ventes, frais Etsy, production, taxes, par mois et par
   commande. Les chiffres ne se saisissent pas, ils se LISENT
   chez Etsy et Gelato par la fonction Edge `finance`, qui
   remplace à chaque synchro les tables `finance_lines` (une
   ligne d'argent, en HT et TVA) et `finance_orders` (le net de
   chaque commande). Ce qu'aucun service ne connaît (matériel,
   domaine, abonnement) vit dans `finance_extra`, rempli par
   Claude depuis les relevés : la page ne fait que lire. Arro, arrêté,
   n'a pas de boutique reliée : ses lignes ont été importées une
   fois (tableau des commandes Notion + relevés mensuels Etsy).

   Pas de statut TVA : la TVA payée sur les frais est un coût,
   le résultat se lit dans la colonne Total. La taxe de
   l'acheteur entre avec la vente et repart aussitôt (net 0).
   ============================================================ */

// Dans l'ordre où les business ont été lancés. `note` : un business sans boutique à relire
// (arrêté, ou sans boutique Etsy) — ses chiffres viennent des relevés, la carte Boutiques dit d'où.
const FIN_BUSINESSES = [
  { id:'dropshipping', label:'Dropshipping', note:'Arrêté · frais estimés, provisoires' },
  { id:'arro',    label:'Arro', note:'Arrêté · chiffres importés' },
  { id:'redline', label:'Redline' },
  { id:'atelier44', label:'Atelier 44', note:'Sans boutique · relevés bancaires' },
  { id:'filedrawer', label:'File Drawer' },
];
const finBizLabel = (id) => (FIN_BUSINESSES.find(b => b.id === id) || FIN_BUSINESSES[0]).label;
// Chaque ligne d'argent est rangée par nature, pas par service : c'est ce que le mouvement représente qui compte.
const FIN_ICON = (d) => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"
       strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={d} /></svg>
);
const FIN_FAMILIES = [
  { id:'commande',       label:'Par commande',    icon:FIN_ICON('M3 5.5h10l-.8 8H3.8zM5.5 5.5V4a2.5 2.5 0 0 1 5 0v1.5') },
  { id:'abonnement',     label:'Abonnements',     icon:FIN_ICON('M13 8a5 5 0 0 1-8.6 3.5M3 8a5 5 0 0 1 8.6-3.5M11.8 2v2.6H9.2M4.2 14v-2.6h2.6') },
  { id:'pub',            label:'Pub',             icon:FIN_ICON('M2.5 6.5v3h2.5l5 3v-9l-5 3zM12 6a2.5 2.5 0 0 1 0 4M5.5 9.5l1 4') },
  { id:'investissement', label:'Investissements', icon:FIN_ICON('M8 14V7.5M8 9C8 6 6 4.5 3 4.5c0 3 2 4.5 5 4.5zM8 7.5c0-2.5 1.7-4 4.5-4 0 2.5-1.7 4-4.5 4z') },
];
const FIN_POWER = FIN_ICON('M8 2v5.5M4.6 4.2a5 5 0 1 0 6.8 0');

/* Ce qui compte dans les chiffres, gardé au compte (`prefs.financeOff`) : une boutique
   éteinte disparaît partout, comme si elle n'avait jamais existé ; une famille éteinte
   sort du résultat. */
function useFinanceOff(){
  const accountPrefs = useContext(AccountPrefsContext) || LOCAL_ONLY_PREFS;
  const off = accountPrefs.prefs.financeOff || {};
  const shops = off.shops || [], families = off.families || [];
  const flip = (key, list, id) => accountPrefs.savePrefs({ financeOff: { ...off,
    [key]: list.includes(id) ? list.filter(x => x !== id) : [...list, id] } });
  return {
    shops, families,
    keep: (l) => !shops.includes(l.business) && (!l.famille || !families.includes(l.famille)),
    toggleShop: (id) => flip('shops', shops, id),
    toggleFamily: (id) => flip('families', families, id),
  };
}
const FIN_PUB_LINES = ['Pub Etsy Ads', 'Pub hors Etsy', 'Mise en ligne', 'Renouvellement après vente',
  'Crédit trafic vendeur', 'Pub et frais hors commandes'];
// Une ligne lue chez Etsy/Gelato n'a pas de famille en base : elle se déduit de son nom.
// Une ligne inconnue (nouveau frais Etsy) va dans « par commande » si elle dépend d'une vente, sinon dans « pub ».
const finFamille = (l) => l.section === 'Frais uniques' ? 'investissement'
  : FIN_PUB_LINES.includes(l.ligne) ? 'pub'
  : l.commande ? 'commande' : 'pub';
const FIN_LINE_ORDER = ['Ventes', 'Taxe acheteur reversée', 'Frais de transaction', 'Frais de paiement',
  'Frais réglementaires', 'Mise en ligne', 'Renouvellement après vente', 'Pub Etsy Ads', 'Pub hors Etsy',
  'Crédit trafic vendeur', 'Frais Etsy', 'Frais Webflow', 'Pub et frais hors commandes',
  'Production + livraison', 'Impression + emballage', 'Timbre', 'Dédouanement'];
const finEur = new Intl.NumberFormat('fr-FR', { style:'currency', currency:'EUR' });
const finMoney = (v) => finEur.format(v || 0);
// Dans un tableau, le « € » est dans l'en-tête : sans lui à chaque case, quatre colonnes tiennent sur un téléphone.
const finNum = new Intl.NumberFormat('fr-FR', { minimumFractionDigits:2, maximumFractionDigits:2 });
const finAmount = (v) => finNum.format(Math.abs(v) < 0.005 ? 0 : v);
const finSign = (v) => v < 0 ? 'fin-neg' : '';
const finSigned = new Intl.NumberFormat('fr-FR', { style:'currency', currency:'EUR', signDisplay:'exceptZero', maximumFractionDigits:0 });
// L'heure exacte lue chez Etsy/Gelato (`ts`) ; à défaut (frais externes, lignes d'avant la colonne), minuit du jour.
const finTs = (r) => r.ts != null ? Number(r.ts) : dayKeyToTs(String(r.day).slice(0, 10));
const finMonthLong = (m) => new Intl.DateTimeFormat('fr-FR', { month:'long', year:'numeric', timeZone:'UTC' })
  .format(new Date(m + '-15T00:00:00Z'));

/* Le chiffre d'affaires et le bénéfice vus comme des trackers, sur le modèle
   des graphes de Food (`useFoodCharts`) : même `ChartCard`, même engrenage,
   réglages dans `prefs.financeCharts`, jamais dans la table `trackers` — on ne
   les remplit pas, ils se lisent dans les lignes d'argent. CA = ventes HT,
   bénéfice = le Résultat de la page (Total de toutes les lignes) : leurs
   cumuls sur la période valent les chiffres clés juste en dessous.
   Ventes = articles vendus, lus dans les commandes (`orders`) : une commande
   de deux posters compte deux ventes, comme le compteur d'Etsy (un frais de
   transaction par article, moins ceux remboursés). */
const FIN_CHARTS = [
  { key:'ca',       label:'Chiffre d’affaires', color:'oklch(0.62 0.11 250)', of:(l) => l.ligne === 'Ventes' ? l.ht : 0 },
  { key:'benefice', label:'Bénéfice',           color:'oklch(0.62 0.14 150)', of:(l) => l.ht + l.tva },
  // Une commande importée sans le compte (Arro) vaut un article.
  { key:'ventes',   label:'Ventes', unit:'', orders:true, color:'oklch(0.66 0.13 60)',
    of:(o) => o.articles ?? 1 },
];

/* @atelier technique — Le CA, le bénéfice et les ventes vus comme des trackers, fabriqués à la volée. */
function useFinanceCharts(){
  const accountPrefs = useContext(AccountPrefsContext) || LOCAL_ONLY_PREFS;
  const saved = accountPrefs.prefs.financeCharts || {};
  const trackerFor = useCallback((spec) => ({
    id: 'fin:' + spec.key, name: spec.label, color: spec.color, type: 'number', unit: spec.unit ?? '€',
    daily: true, aggregate: 'avg', multiple: false, choices: null, members: null,
    windowEnabled: false, jokerEnabled: false, goodDirection: 'up', targetValue: null,
    // Cumulé par défaut : la courbe finit sur le total de la période.
    curveStyle: 'line', chartGrain: 'day', cumulative: true,
    ...(saved[spec.key] || {}),
  }), [saved]);
  const saveChart = useCallback((key, patch) => {
    accountPrefs.savePrefs({ financeCharts: { ...saved, [key]: { ...(saved[key] || {}), ...patch } } });
  }, [accountPrefs, saved]);
  return { trackerFor, saveChart };
}

// Une entrée par jour où l'argent a bougé, et seulement ceux-là : un cumul
// garde sa hauteur entre deux, et ne pose un point que là où quelque chose
// s'est passé (un point chaque jour faisait une ligne en pointillés épais).
// Midi comme horodatage, qu'un changement d'heure ne fasse pas glisser un jour.
function finEntries(lines, spec, startKey, endKey){
  const byDay = {};
  for (const l of lines){
    const d = String(l.day).slice(0, 10);
    if (d >= startKey && d <= endKey) byDay[d] = (byDay[d] || 0) + spec.of(l);
  }
  return Object.keys(byDay).filter(d => Math.abs(byDay[d]) >= 0.005).sort()
    .map(d => ({ id: `${spec.key}@${d}`, trackerId: 'fin:' + spec.key, value: +byDay[d].toFixed(2), ts: dayKeyToTs(d) + 43200000 }));
}

// Les frais externes sont des lignes comme les autres, saisies en positif, avec leur famille en base.
const finAllLines = (lines, extra) => [
  ...lines.map(l => ({ ...l, ht:Number(l.ht), tva:Number(l.tva), famille:finFamille(l) })),
  ...extra.map(x => ({ business:x.business, day:x.day, section:'Frais externes', famille:x.famille || 'abonnement',
                       ligne:x.libelle, commande:null, ht:-Math.abs(Number(x.ht)), tva:-Math.abs(Number(x.tva)) })),
];

/* Les graphes de Finance dans l'onglet Vues, parmi les cartes des
   trackers, sur la période de Vues : les boutiques et familles allumées dans Finance.
   Lecture seule — la synchro avec Etsy reste l'affaire de l'onglet Finance. */
/* @atelier organisme — Le CA, le bénéfice et les ventes parmi les cartes de l’onglet Vues. */
function FinanceVueCards({ rangeDays, endTs, all, perRow }){
  const [editKey, setEditKey] = useState(null);
  const { trackerFor, saveChart } = useFinanceCharts();
  const { keep } = useFinanceOff();
  const [raw, setRaw] = useState([]);
  const [rawOrders, setRawOrders] = useState([]);
  useEffect(() => {
    const read = async (q) => { const { data:d, error } = await q; return error ? [] : (d || []); };
    Promise.all([
      read(selectAll(() => supabase.from('finance_lines').select('business,day,section,ligne,commande,ht,tva').order('business').order('key'))),
      read(supabase.from('finance_extra').select('*')),
      read(selectAll(() => supabase.from('finance_orders').select('business,commande,day,statut,articles').order('business').order('commande'))),
    ]).then(([l, x, o]) => { setRaw(finAllLines(l, x)); setRawOrders(o); });
  }, []);
  // Les mêmes boutiques et familles que celles allumées dans l'onglet Finance.
  const lines = raw.filter(keep);
  const orders = rawOrders.filter(keep);
  if (!lines.length) return null;
  const endKey = dayKey(endTs);
  // « Tout » remonte à la première ligne d'argent, comme une carte de tracker à sa première entrée.
  const startKey = all
    ? lines.reduce((m, l) => { const d = String(l.day).slice(0, 10); return d < m ? d : m; }, endKey)
    : dayKey(startOfDay(endTs) - (rangeDays - 1) * 86400000);
  const days = Math.max(1, Math.round((dayKeyToTs(endKey) - dayKeyToTs(startKey)) / 86400000) + 1);
  return (
    <>
      {FIN_CHARTS.map(sp => (
        <ChartCard key={sp.key} perRow={perRow} tracker={trackerFor(sp)}
          entries={finEntries(sp.orders ? orders : lines, sp, startKey, endKey)} rangeDays={days} endTs={endTs}
          onEdit={()=>setEditKey(sp.key)} />
      ))}
      {editKey && (
        <TrackerModal scope="display" tracker={trackerFor(FIN_CHARTS.find(x => x.key === editKey))}
          onClose={()=>setEditKey(null)}
          onSave={(patch)=>{ saveChart(editKey, patch); setEditKey(null); }} />
      )}
    </>
  );
}

/* @atelier technique — Les données Finance du compte : lignes, commandes, frais externes, état des boutiques, et la synchro. */
function useFinanceData(){
  const [data, setData] = useState({ lines:[], orders:[], extra:[] });
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  // Une table manquante ne bloque jamais l'app : on lit en tolérant l'erreur.
  const load = useCallback(async () => {
    const read = async (q) => { const { data:d, error } = await q; return error ? [] : (d || []); };
    const [lines, orders, extra] = await Promise.all([
      read(selectAll(() => supabase.from('finance_lines').select('business,day,section,ligne,commande,ht,tva,ts').order('business').order('key'))),
      read(selectAll(() => supabase.from('finance_orders').select('*').order('business').order('commande'))),
      read(supabase.from('finance_extra').select('*').order('day', { ascending:false })),
    ]);
    setData({ lines, orders, extra });
  }, []);

  const refreshStatus = useCallback(async () => {
    try { const b = (await callFunction('finance', 'status', { method:'GET' })).businesses; setStatus(b); return b; }
    catch (e){ setMsg(String(e.message || e)); }
  }, []);

  // Relire Etsy et Gelato : à l'ouverture de l'onglet, et au bouton.
  const sync = useCallback(async (business) => {
    setBusy(true); setMsg('Lecture d’Etsy et Gelato…');
    try {
      const r = await callFunction('finance', 'sync', { body: business ? { business } : {} });
      const errs = (r.results || []).filter(x => x.error).map(x => x.error);
      setMsg(errs.join(' · '));
    } catch (e){ setMsg(String(e.message || e)); }
    await Promise.all([load(), refreshStatus()]);
    setBusy(false);
  }, [load, refreshStatus]);

  // À l'ouverture, ce qui est en base s'affiche aussitôt ; Etsy et Gelato ne sont relus
  // que si une boutique n'a pas été lue depuis 10 min (le bouton, lui, relit toujours).
  useEffect(() => {
    load();
    refreshStatus().then(b => {
      const stale = !b || Object.values(b).some(s => s.connected && (!s.syncedAt || Date.now() - s.syncedAt > 10 * 60000));
      if (stale) sync();
    });
  }, []);
  return { ...data, status, busy, msg, setMsg, load, sync, refreshStatus };
}

/* @atelier page — L’onglet Finance : bénéfice des business, par mois et par commande. */
function FinanceView(){
  const fin = useFinanceData();
  const [business, setBusiness] = useState('all');
  // Les mêmes périodes que l'onglet Vues, plus un mois précis.
  const [rangeMode, setRangeMode] = useState('all'); // '24h'|'today'|'7'|'30'|'90'|'365'|'ytd'|'all'|'month'|'custom'
  const [month, setMonth] = useState('');             // vide = le dernier mois
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');    // vide = maintenant
  const [withHours, setWithHours] = useState(true);   // éteint : jours entiers, du premier à 0 h au dernier à minuit
  const [pipWin, setPipWin] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [editKey, setEditKey] = useState(null);
  const { trackerFor, saveChart } = useFinanceCharts();
  const off = useFinanceOff();

  // Une boutique éteinte n'a plus d'onglet : si c'était celle affichée, on revient à Tout.
  const bizOn = FIN_BUSINESSES.filter(b => !off.shops.includes(b.id));
  const shown = bizOn.some(b => b.id === business) ? business : 'all';
  const inBiz = (r) => shown === 'all' || r.business === shown;
  const allLines = useMemo(() => finAllLines(fin.lines, fin.extra).filter(l => !off.shops.includes(l.business)),
    [fin.lines, fin.extra, off.shops]);

  const months = useMemo(() => [...new Set(allLines.filter(inBiz).map(l => String(l.day).slice(0, 7)))].sort(), [allLines, shown]);
  const today = dayKey(now);
  const firstDay = useMemo(() => allLines.filter(inBiz).reduce((m, l) => { const d = String(l.day).slice(0, 10); return d < m ? d : m; }, today),
    [allLines, shown, today]);
  const curMonth = month || months[months.length - 1] || today.slice(0, 7);
  // Une période = deux instants ; une borne « maintenant » avance avec `now`.
  const [startTs, endTs] = useMemo(() => {
    const dayEnd = (k) => dayKeyToTs(k) + 86400000 - 1;
    const back = (n) => startOfDay(now) - (n - 1) * 86400000;
    if (rangeMode === '24h') return [now - 86400000, now];
    if (rangeMode === 'today') return [startOfDay(now), now];
    if (rangeMode === 'all') return [dayKeyToTs(firstDay), now];
    if (rangeMode === 'ytd') return [dayKeyToTs(today.slice(0, 4) + '-01-01'), now];
    if (rangeMode === 'month'){
      const [y, m] = curMonth.split('-').map(Number);
      return [dayKeyToTs(curMonth + '-01'), Math.min(dayEnd(`${curMonth}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`), now)];
    }
    if (rangeMode === 'custom'){
      const s = customStart ? (withHours ? new Date(customStart).getTime() : dayKeyToTs(customStart.slice(0, 10))) : back(30);
      const e = customEnd ? (withHours ? new Date(customEnd).getTime() : dayEnd(customEnd.slice(0, 10))) : now;
      return [s, e];
    }
    return [back(parseInt(rangeMode, 10)), now];
  }, [rangeMode, curMonth, customStart, customEnd, withHours, firstDay, today, now]);
  const startKey = dayKey(startTs), endKey = dayKey(endTs);
  const inPeriod = (r) => { const t = finTs(r); return t >= startTs && t <= endTs; };
  const rangeDays = Math.max(1, Math.round((dayKeyToTs(endKey) - dayKeyToTs(startKey)) / 86400000) + 1);
  const periodLines = allLines.filter(l => inPeriod(l) && off.keep(l));
  const lines = periodLines.filter(inBiz);
  const orders = fin.orders.filter(o => inBiz(o) && inPeriod(o) && off.keep(o)).sort((a, b) => String(b.day).localeCompare(String(a.day)));

  const sum = (ls) => ls.reduce((s, l) => s + l.ht + l.tva, 0);
  const ventes = lines.filter(l => l.ligne === 'Ventes').reduce((s, l) => s + l.ht, 0);
  const net = sum(lines.filter(l => l.famille === 'commande'));
  const kpi = { ventes, net, hors: sum(lines) - net, result: sum(lines) };

  // Fenêtre flottante : le résultat de la période choisie ici, tous business confondus.
  const openPip = async () => {
    if (!PIP_SUPPORTED || pipWin) return;
    try {
      const win = await window.documentPictureInPicture.requestWindow({ width: 280, height: 190 });
      copyStylesTo(win);
      win.document.body.classList.add('fin-pip-body');
      win.addEventListener('pagehide', () => setPipWin(null));
      setPipWin(win);
    } catch { /* fenêtre refusée */ }
  };
  // Tant qu'elle est ouverte : la borne « maintenant » avance et la base se relit chaque minute ;
  // Etsy et Gelato tous les quarts d'heure (une synchro relit tout l'historique : pas plus souvent).
  useEffect(() => {
    if (!pipWin) return;
    const tick = setInterval(() => { setNow(Date.now()); fin.load(); }, 60000);
    const sync = setInterval(() => fin.sync(), 15 * 60000);
    return () => { clearInterval(tick); clearInterval(sync); };
  }, [pipWin]);

  return (
    <div className="fin">
      <FinShopsCard fin={fin} off={off} />
      <div className="log-subnav fin-bar">
        <Segmented size="compact">
          <button className={shown==='all'?'on':''} onClick={()=>{ setBusiness('all'); setMonth(''); }}>Tout</button>
          {bizOn.map(b => (
            <button key={b.id} className={shown===b.id?'on':''} onClick={()=>{ setBusiness(b.id); setMonth(''); }}>{b.label}</button>
          ))}
        </Segmented>
      </div>
      <div className="fin-bar range">
        <button className={rangeMode==='24h'?'on':''} onClick={()=>setRangeMode('24h')}>24h</button>
        <button className={rangeMode==='today'?'on':''} onClick={()=>setRangeMode('today')}>Auj.</button>
        {['7','30','90','365'].map(r => (
          <button key={r} className={rangeMode===r?'on':''} onClick={()=>setRangeMode(r)}>{r}j</button>
        ))}
        <button className={rangeMode==='ytd'?'on':''} onClick={()=>setRangeMode('ytd')}>YTD</button>
        <button className={rangeMode==='all'?'on':''} onClick={()=>setRangeMode('all')}>Tout</button>
        <button className={rangeMode==='month'?'on':''} onClick={()=>setRangeMode('month')}>Mois</button>
        <button className={rangeMode==='custom'?'on':''} onClick={()=>setRangeMode('custom')}>Personnalisé</button>
        {rangeMode === 'month' && (
          <select className="range-custom-date" aria-label="Mois" value={curMonth} onChange={e=>setMonth(e.target.value)}>
            {months.slice().reverse().map(m => <option key={m} value={m}>{finMonthLong(m)}</option>)}
          </select>
        )}
        {rangeMode === 'custom' && (
          <>
            {/* Les valeurs restent au format date + heure : rallumer les heures retrouve 0 h et 23 h 59. */}
            {withHours ? (
              <input type="datetime-local" className="range-custom-date" aria-label="Du"
                value={customStart} onChange={e=>setCustomStart(e.target.value)} />
            ) : (
              <input type="date" className="range-custom-date" aria-label="Du"
                value={customStart.slice(0, 10)} onChange={e=>setCustomStart(e.target.value && e.target.value + 'T00:00')} />
            )}
            <span className="range-custom-sep">→</span>
            {customEnd && (withHours ? (
              <input type="datetime-local" className="range-custom-date" aria-label="Au"
                value={customEnd} min={customStart} onChange={e=>setCustomEnd(e.target.value)} />
            ) : (
              <input type="date" className="range-custom-date" aria-label="Au"
                value={customEnd.slice(0, 10)} min={customStart.slice(0, 10)} onChange={e=>setCustomEnd(e.target.value && e.target.value + 'T23:59')} />
            ))}
            {/* Allumé, la fin suit l'heure : une vente qui arrive compte aussitôt. Éteint, une date fixe. */}
            <button className={!customEnd?'on':''} title="Fin = maintenant"
              onClick={()=>setCustomEnd(customEnd ? '' : new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 16))}>Maintenant</button>
            <button className={withHours?'on':''} title="Éteint : jours entiers"
              onClick={()=>setWithHours(!withHours)}>Heures</button>
          </>
        )}
        {PIP_SUPPORTED && (
          <button className={`fin-pip-open ${pipWin?'on':''}`} title="Le résultat de la période dans une fenêtre flottante"
            onClick={()=> pipWin ? pipWin.close() : openPip()}>⧉</button>
        )}
      </div>

      <div className="chart-grid-layout" data-per="3">
        {FIN_CHARTS.map(sp => (
          <ChartCard key={sp.key} perRow={3} tracker={trackerFor(sp)}
            entries={finEntries(sp.orders ? orders : lines, sp, startKey, endKey)}
            rangeDays={rangeDays} endTs={dayKeyToTs(endKey) + 86400000 - 1}
            onEdit={()=>setEditKey(sp.key)} />
        ))}
      </div>

      <div className="fin-kpis">
        <FinKpi label="Ventes HT" value={kpi.ventes} plain />
        <FinKpi label="Net des commandes" value={kpi.net} />
        <FinKpi label="Hors commandes" value={kpi.hors} />
        <FinKpi label="Résultat" value={kpi.result} strong />
      </div>

      <div className="fin-head fin-families-head">
        <p className="section-label">Gains et coûts</p>
        <div className="ctl-with-info">
          {FIN_FAMILIES.map(f => {
            const on = !off.families.includes(f.id);
            return (
              <button key={f.id} type="button" className={`icon-btn fin-tog ${on ? 'on' : ''}`} aria-pressed={on}
                aria-label={f.label} title={`${f.label} : ${on ? 'compté' : 'hors résultat'}`}
                onClick={()=>off.toggleFamily(f.id)}>{f.icon}</button>
            );
          })}
          <InfoBubble title="Gains et coûts">
            Chaque mouvement d’argent est rangé par nature : <span className="k">Par commande</span> (ventes,
            frais de vente, production, envoi), <span className="k">Abonnements</span> (ce qui se paie même sans
            vente), <span className="k">Pub</span> (pub, mises en ligne), <span className="k">Investissements</span> (ouverture
            de boutique, matériel). Chaque rond allume ou éteint sa famille dans le résultat.<br/>
            Sans statut TVA, la TVA payée sur les frais est un coût : le résultat se lit dans la colonne Total.
            La taxe de l’acheteur entre avec la vente et repart aussitôt.
          </InfoBubble>
        </div>
      </div>
      {FIN_FAMILIES.filter(f => !off.families.includes(f.id)).map(f => {
        const ls = lines.filter(l => l.famille === f.id);
        return <FinFold key={f.id} title={f.label} total={sum(ls)}><FinTable lines={ls} /></FinFold>;
      })}

      <div className="card fd-card">
        <p className="section-label">Par commande · {orders.length}</p>
        <p className="tc-empty-note fin-note">Net = prix HT moins frais Etsy (TVA comprise) et production + envoi. La taxe de l’acheteur, comprise dans le TTC, repart aussitôt. Pub, abonnements et investissements sont hors commandes.</p>
        {orders.length === 0
          ? <span className="tc-empty-note">Aucune commande sur cette période.</span>
          : <FinOrdersTable orders={orders} showBiz={shown==='all'} />}
      </div>

      {editKey && (
        <TrackerModal scope="display" tracker={trackerFor(FIN_CHARTS.find(x => x.key === editKey))}
          onClose={()=>setEditKey(null)}
          onSave={(patch)=>{ saveChart(editKey, patch); setEditKey(null); }} />
      )}
      {pipWin && ReactDOM.createPortal(<FinPip lines={periodLines} label={finPeriodLabel(rangeMode, curMonth, startTs, customEnd ? endTs : null, today, withHours)} />, pipWin.document.body)}
    </div>
  );
}

/* @atelier molecule — La fenêtre flottante de Finance : le résultat en grand, la part de chaque business au-dessus. */
function FinPip({ lines, label }){
  const by = {};
  for (const l of lines) by[l.business] = (by[l.business] || 0) + l.ht + l.tva;
  const total = Object.values(by).reduce((s, v) => s + v, 0);
  return (
    <div className="fin-pip">
      {FIN_BUSINESSES.filter(b => Math.abs(by[b.id] || 0) >= 0.5).map(b => (
        <div key={b.id} className="fin-pip-small">{finSigned.format(by[b.id])} {b.label}</div>
      ))}
      <div className={`fin-pip-total ${total < 0 ? 'neg' : ''}`}>{finSigned.format(total)}</div>
      <div className="fin-pip-small">{label}</div>
    </div>
  );
}

// La période en mots, sous le chiffre de la fenêtre flottante. `endTs` null = la fin suit l'heure.
function finPeriodLabel(mode, month, startTs, endTs, today, withHours = true){
  const when = (t) => new Intl.DateTimeFormat('en-GB', withHours ? { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' } : { day:'numeric', month:'short' }).format(t);
  if (mode === '24h') return 'over the last 24 hours';
  if (mode === 'today') return 'today';
  if (mode === 'ytd') return 'since January 1st';
  if (mode === 'all') return 'all time';
  if (mode === 'month'){
    const [y, m] = month.split('-').map(Number);
    const name = new Intl.DateTimeFormat('en-GB', { month:'long', timeZone:'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
    return `for the month of ${name}${String(y) === today.slice(0, 4) ? '' : ' ' + y}`;
  }
  if (mode === 'custom') return `from ${when(startTs)} to ${endTs ? when(endTs) : 'now'}`;
  return `over the last ${mode} days`;
}

/* @atelier molecule — Un chiffre clé de Finance, en rouge s’il est négatif. */
function FinKpi({ label, value, plain = false, strong = false }){
  return (
    <div className={`fin-kpi ${strong ? 'fin-strong' : ''}`}>
      <span className="fin-kpi-label">{label}</span>
      <span className={`fin-kpi-value ${plain ? '' : finSign(value)}`}>{finMoney(value)}</span>
    </div>
  );
}

/* @atelier molecule — Une carte qui se replie sur son titre, son total au bout de la ligne. */
function FinFold({ title, total = null, note = null, children }){
  const [open, setOpen] = useState(false);
  return (
    <div className={`card fd-card fin-fold ${open ? 'open' : ''}`}>
      <button type="button" className="fin-fold-head" aria-expanded={open} onClick={()=>setOpen(o=>!o)}>
        <span className="fin-fold-caret" aria-hidden="true"><ChevronDown /></span>
        <span className="section-label">{title}</span>
        {total != null && <span className={`fin-fold-total ${finSign(total)}`}>{finMoney(total)}</span>}
      </button>
      {/* Visible même replié : un message de lecture ou d'erreur ne doit pas se cacher. */}
      {note && <span className="tc-empty-note">{note}</span>}
      {open && <div className="fin-fold-body">{children}</div>}
    </div>
  );
}

/* @atelier organisme — Le tableau HT / TVA / Total d'une famille : une ligne par libellé. */
function FinTable({ lines }){
  const by = {};
  for (const l of lines){ const b = by[l.ligne] || (by[l.ligne] = { ht:0, tva:0 }); b.ht += l.ht; b.tva += l.tva; }
  const rows = Object.entries(by)
    .sort(([a, x], [b, y]) => ((FIN_LINE_ORDER.indexOf(a) + 1 || 99) - (FIN_LINE_ORDER.indexOf(b) + 1 || 99)) || (x.ht + x.tva) - (y.ht + y.tva))
    .map(([k, v]) => ({ key:k, label:k, ht:v.ht, tva:v.tva }));
  if (!rows.length) return <span className="tc-empty-note">Rien sur cette période.</span>;
  return (
    <div className="fin-table">
      <div className="fin-row fin-th"><span>€</span><span>HT</span><span>TVA</span><span>Total</span></div>
      {rows.map(r => (
        <div key={r.key} className="fin-row">
          <span className="fin-label">{r.label}</span>
          <span>{finAmount(r.ht)}</span>
          <span>{finAmount(r.tva)}</span>
          <span className={finSign(r.ht + r.tva)}>{finAmount(r.ht + r.tva)}</span>
        </div>
      ))}
    </div>
  );
}

/* @atelier organisme — Le tableau des commandes : date, produit, variante et net ; une ligne se déplie sur tout son détail. */
function FinOrdersTable({ orders, showBiz }){
  const [open, setOpen] = useState(null);
  const n = (v) => Number(v) || 0;
  return (
    <div className="fin-scroll">
      <table className="fin-otable">
        <thead><tr><th>Date</th><th className="fin-txt">Produit</th><th className="fin-txt">Variante</th><th>Net</th></tr></thead>
        <tbody>
          {orders.map(o => {
            const k = o.business + o.commande, isOpen = open === k;
            const ttc = n(o.prix_ht) + n(o.taxe_acheteur);
            return (
              <React.Fragment key={k}>
                <tr className={`fin-orow ${o.statut ? 'fin-cancel' : ''} ${isOpen ? 'open' : ''}`} onClick={()=>setOpen(isOpen ? null : k)}>
                  <td>{String(o.day)}</td>
                  <td className="fin-txt"><span className="fin-clamp">{o.produit || 'Commande'}</span>{showBiz ? <span className="fin-biz">{finBizLabel(o.business)}</span> : null}</td>
                  <td className="fin-txt fin-muted">{o.variante || '—'}</td>
                  <td className={`fin-strong ${finSign(n(o.net))}`}>{finAmount(n(o.net))}</td>
                </tr>
                {isOpen && (
                  <tr className="fin-odetail"><td colSpan={4}>
                    <div className="fin-kv"><span>Prix TTC payé</span><b>{finMoney(ttc)}</b></div>
                    <div className="fin-kv"><span>Taxe acheteur (reversée)</span><b>{finMoney(-n(o.taxe_acheteur))}</b></div>
                    <div className="fin-kv"><span>Prix HT</span><b>{finMoney(n(o.prix_ht))}</b></div>
                    <div className="fin-kv"><span>Frais Etsy (TVA comprise)</span><b>{finMoney(n(o.frais_etsy))}</b></div>
                    <div className="fin-kv"><span>Production + envoi</span><b>{finMoney(n(o.couts))}</b></div>
                    <div className="fin-kv fin-strong"><span>Net</span><b className={finSign(n(o.net))}>{finMoney(n(o.net))}</b></div>
                    {o.statut && <span className="tc-empty-note">{o.statut}</span>}
                    {/^[0-9]+$/.test(o.commande) && <span className="tc-empty-note">Commande n° {o.commande}</span>}
                  </td></tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* @atelier organisme — Les boutiques : les compter ou non, connecter un compte Etsy, relire, dernière lecture. */
function FinShopsCard({ fin, off }){
  const connect = async (id) => {
    try {
      const { url } = await callFunction('finance', 'start', { body:{ business:id } });
      // Un onglet à part : la page d'Etsy refuse d'être encadrée.
      window.open(url, '_blank', 'noopener');
      fin.setMsg('Autorisez Tracklog dans l’onglet ouvert (connecté au bon compte Etsy), puis revenez et touchez « Vérifier ».');
    } catch (e){ fin.setMsg(String(e.message || e)); }
  };
  const disconnect = async (id) => {
    if (!confirm('Oublier cette boutique ? Les chiffres déjà lus restent.')) return;
    try { await callFunction('finance', 'disconnect', { body:{ business:id } }); fin.refreshStatus(); }
    catch (e){ fin.setMsg(String(e.message || e)); }
  };
  return (
    <FinFold title="Boutiques" note={fin.msg}>
      <div className="fin-head">
        <button type="button" className="period-arch go" disabled={fin.busy} onClick={()=>fin.sync()}>{fin.busy ? 'Lecture…' : 'Actualiser'}</button>
      </div>
      {/* Une ligne par boutique, même sur un téléphone : le rond l'allume, l'état se coupe plutôt que de passer à la ligne. */}
      {FIN_BUSINESSES.map(b => {
        const s = b.note ? null : fin.status?.[b.id];
        const on = !off.shops.includes(b.id);
        const state = b.note || (!s ? '…' : s.connected
          ? `${s.shop || 'Connectée'}${s.syncedAt ? ' · lu ' + shortDate(s.syncedAt) : ''}` : 'Non connectée');
        return (
          <div key={b.id} className={`fin-shop-row ${on ? '' : 'off'}`}>
            <button type="button" className={`icon-btn fin-tog ${on ? 'on' : ''}`} aria-pressed={on}
              aria-label={`Compter ${b.label}`} title={on ? 'Comptée — toucher pour l’éteindre' : 'Éteinte — toucher pour la compter'}
              onClick={()=>off.toggleShop(b.id)}>{FIN_POWER}</button>
            <span className="fin-shop-name">{s?.label || b.label}</span>
            <span className="fin-shop-state" title={s?.note || state}>{state}</span>
            {s && !s.connected && <>
              <button type="button" className="period-arch go" onClick={()=>connect(b.id)}>Connecter</button>
              <button type="button" className="period-arch" onClick={fin.refreshStatus}>Vérifier</button>
            </>}
            {s?.connected && (
              <button type="button" className="icon-btn fin-shop-x" aria-label="Déconnecter" title="Déconnecter"
                onClick={()=>disconnect(b.id)}>{FIN_ICON('M5 5l6 6M11 5l-6 6')}</button>
            )}
          </div>
        );
      })}
    </FinFold>
  );
}
