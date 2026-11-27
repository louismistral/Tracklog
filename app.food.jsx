/* ============================================================
   Tracklog — Food
   ------------------------------------------------------------
   Une page à part, avec ses propres données. Les trackers
   génériques (Tracker/Entry) ne peuvent pas porter un repas :
   une ligne de food c'est (jour, repas, aliment, quantité),
   pas une valeur scalaire. D'où trois tables dédiées :

     foods            = la bibliothèque d'aliments, valeurs
                        pour 100 g/ml. Source 'off' (scanné sur
                        Open Food Facts) ou 'custom' (saisi).
     food_logs        = ce qui a été mangé. Chaque ligne garde
                        un SNAPSHOT de ses valeurs : si une fiche
                        produit est corrigée plus tard, l'historique
                        ne se réécrit pas tout seul.
     nutrition_goals  = les objectifs du jour (kcal + macros).

   Ce fichier est chargé après app.core.jsx, app.ui.jsx,
   app.charts.jsx et app.jsx : tout ce qu'ils déclarent au premier
   niveau (supabase, uid, dayKey, useState, Segmented, ChartCard…)
   est visible ici, et le montage de React est déclenché une fois
   tous les fichiers en place (mountTracklog).

   Le seul pont avec le reste de l'app : les 4 compteurs du jour
   (kcal, protéines, glucides, lipides) affichés dans Log → Jour
   comme une troisième catégorie, à côté des quotidiens et des
   « plusieurs par jour ». Rien d'autre n'est partagé.
   ============================================================ */

/* ---- Repas ---------------------------------------------------------------- */
const MEALS = [
  { id:'matin',     label:'Petit-déjeuner' },
  { id:'midi',      label:'Déjeuner' },
  { id:'soir',      label:'Dîner' },
  { id:'collation', label:'Collation' },
];
const MEAL_LABEL = Object.fromEntries(MEALS.map(m => [m.id, m.label]));

/* ---- Les items et leur origine ---------------------------------------------
   Tout ce qu'on peut verser dans une journée est un ITEM : une ligne de la
   table Ciqual, un produit Open Food Facts, un aliment ou un repas qu'on a
   créé soi-même, une analyse IA. Ils étaient déjà rangés dans des tiroirs
   séparés par le code (`food.source`), mais nulle part cette distinction
   n'était posée, nommée, ni lisible sur l'item lui-même : quatre origines,
   quatre façons d'arriver dans la bibliothèque, un seul registre pour les
   dire — et une pastille (`OriginTag`) que porte tout item, partout où il
   apparaît, pour qu'on sache d'où il vient sans ouvrir sa fiche.

   `source` reste le champ persisté (colonne `foods.source`, `meals.source`) ;
   ce registre en est la lecture. Une valeur inconnue retombe sur 'custom'
   plutôt que de faire disparaître la pastille — un item sans origine lisible
   serait pire qu'un item mal étiqueté.

   Les sous-catégories, elles, existaient déjà et ne sont pas refaites : le
   groupe Ciqual pour un aliment simple, la marque pour un produit à code, la
   provenance de l'analyse pour un item IA. `itemSub()` va les chercher là où
   chaque origine les range.                                                  */
const ITEM_ORIGINS = [
  { id:'ref',    label:'Aliment simple', tag:'simple', hint:'Table Ciqual (ANSES) — un aliment officiel sans étiquette : poulet, riz, framboise.' },
  { id:'off',    label:'Aliment à code', tag:'code',   hint:'Open Food Facts — un produit emballé, reconnu à son code-barres.' },
  { id:'ai',     label:'Item IA',        tag:'ia',     hint:'Décomposé par l’analyse IA à partir d’un texte ou d’une photo.' },
  { id:'custom', label:'Personnel',      tag:'perso',  hint:'Créé à la main, ici, par toi.' },
];
const ORIGIN_BY_ID = Object.fromEntries(ITEM_ORIGINS.map(o => [o.id, o]));
const FALLBACK_ORIGIN = ORIGIN_BY_ID.custom;

// L'origine d'un item, quoi qu'il arrive : un aliment, un repas, ou une ligne
// de journal (qui n'en porte pas et retombe donc sur « personnel »).
function itemOrigin(x){
  return (x && ORIGIN_BY_ID[x.source]) || FALLBACK_ORIGIN;
}
// La sous-catégorie, là où chaque origine la range déjà. Un aliment simple
// perd son groupe Ciqual en rejoignant la bibliothèque (la table `foods` n'a
// pas de colonne pour ça) : il garde en revanche son code `ciqual:…`, ce qui
// suffit à le retrouver dans la table — le même détour que `foodSourceUrl`.
function itemSub(x, refByBarcode){
  if (!x) return '';
  if (x.source === 'ref'){
    if (x.sub || x.group) return x.sub || x.group;
    const ref = refByBarcode && refByBarcode[x.barcode];
    return ref ? (ref.sub || ref.group || '') : '';
  }
  if (x.source === 'ai')  return Array.isArray(x.items) ? 'analyse d’un repas' : 'analyse';
  return x.brand || '';
}
// La pastille d'origine — le même objet visuel partout où un item se montre :
// résultat de recherche, carte de bibliothèque, carte de repas.
/* @atelier atome — D’où vient un item — quatre origines, largeur fixe pour que les icônes suivantes s’alignent. */
function OriginTag({ item, origin }){
  const o = origin || itemOrigin(item);
  return <span className={`item-tag o-${o.id}`} title={o.hint}>{o.tag}</span>;
}

/* ---- Les icônes de la page ------------------------------------------------
   Trois glyphes qui reviennent à plusieurs endroits chacun. Recopiés à la main
   là où on en avait besoin, ils auraient dérivé — c'est déjà arrivé à
   l'engrenage, qui s'était transformé en soleil ; ils sont donc définis une
   fois, comme GearIcon.                                                      */
/* @atelier atome — Le viseur du scanner de code-barres. */
function ScanIcon({ size = 15 }){
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
         strokeWidth="1.4" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M2 5.2V3.4A1.4 1.4 0 0 1 3.4 2h1.8M10.8 2h1.8A1.4 1.4 0 0 1 14 3.4v1.8M14 10.8v1.8a1.4 1.4 0 0 1-1.4 1.4h-1.8M5.2 14H3.4A1.4 1.4 0 0 1 2 12.6v-1.8" />
      <path d="M4.6 8h6.8" />
    </svg>
  );
}
/* @atelier atome — L’étoile des favoris, pleine ou vide — la même pour un aliment et pour un repas. */
function StarIcon({ size = 13, filled = false }){
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'}
         stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />
    </svg>
  );
}
/* @atelier atome — Le « plus » d’ajout. */
function PlusIcon({ size = 15 }){
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
         strokeWidth="1.4" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}
// « Modifier cette chose » quand ce n'est pas un réglage mais un contenu : un
// crayon, là où l'engrenage dirait « réglages ».
/* @atelier atome — Le crayon : modifier ce qu’on regarde. */
function PencilIcon({ size = 12 }){
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor"
         strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M9.1 2.3l2.6 2.6M2 12l.5-2.4 7-7 2.6 2.6-7 7L2 12z" />
    </svg>
  );
}
// Oublier un item : le retirer de ce qui est à soi, comme si on ne l'avait
// jamais utilisé. Une corbeille, parce que ce n'est pas « masquer ».
/* @atelier atome — La corbeille : supprimer. */
function TrashIcon({ size = 12 }){
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor"
         strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2.5 3.6h9M5.6 3.6V2.4h2.8v1.2M3.6 3.6l.5 7.4h5.8l.5-7.4M5.9 5.9v3M8.1 5.9v3" />
    </svg>
  );
}
// Trier une liste. Trois barres décroissantes : l'ordre, pas le contenu.
/* @atelier atome — Les barres du tri. */
function SortIcon({ size = 12 }){
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor"
         strokeWidth="1.3" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M2 3.5h10M2 7h6.5M2 10.5h3.5" />
    </svg>
  );
}
// Montrer ou cacher les vignettes d'une liste.
/* @atelier atome — Le repère d’une photo — présente ou attendue. */
function ImageIcon({ size = 12 }){
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor"
         strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="1.8" y="2.8" width="10.4" height="8.4" rx="1.4" />
      <circle cx="5" cy="5.9" r="0.9" /><path d="M2.4 9.6l2.9-2.5 3 2.4 1.6-1.3 1.7 1.5" />
    </svg>
  );
}
// La flèche « ça sort de l'app » — fiche Ciqual, fiche Open Food Facts.
/* @atelier atome — La flèche d’un lien qui sort de l’app. */
function ExternalIcon({ size = 12 }){
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor"
         strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4.6 9.4L9.4 4.6"/><path d="M5.4 4.6h4v4"/>
    </svg>
  );
}

// Une ligne de champ numérique — label à gauche, saisie et unité à droite —
// la même rangée dense que tout `.field` de l'app. Trois formulaires posaient
// chacun leur propre variante (une grille 4 colonnes ici, un style en ligne
// là) pour dire la même chose ; ils partagent maintenant celle-ci plutôt que
// de continuer à dériver chacun de son côté.
/* @atelier molecule — La seule rangée numérique : un intitulé, un nombre, son unité, et une bulle facultative. */
function NumField({ label, unit, value, onChange, onKeyDown, placeholder = '—', info = null }){
  return (
    <div className={`field ${info ? 'field-info' : ''}`}>
      <label>{label}</label>
      <div className="field-num">
        <input type="number" step="any" min="0" inputMode="decimal" placeholder={placeholder}
               value={value ?? ''} onChange={e=>onChange(e.target.value)} onKeyDown={onKeyDown} />
        <span className="unit">{unit}</span>
      </div>
      {/* Le « i » est posé sur la rangée, pas dans l'intitulé : c'est la rangée
          entière qui accueille le cadre d'explication en dessous. */}
      {info && <InfoBubble title={label}>{info}</InfoBubble>}
    </div>
  );
}

/* ---- Ce qu'on compte -----------------------------------------------------
   Les 4 macros sont les compteurs de tête : ce sont elles qui remontent dans
   la page Log, elles qui ont un objectif, elles qui ont un graphe.
   Tout le reste (sucres, sel, vitamines…) est du détail affiché quand
   l'étiquette le porte. */
/* Une couleur par macro, prises dans le nuancier de l'app (mêmes paliers de
   luminosité, même chroma que les couleurs de tracker) : rouge les protéines,
   bleu les glucides, jaune les lipides — et les calories en encre neutre, parce
   que ce n'est pas une quatrième macro mais leur somme. Elles ne suivent
   pas l'accent — ce sont quatre repères qu'on apprend une fois, et qui doivent
   rester les mêmes quelle que soit la couleur choisie pour l'app. */
/* La couleur d'une macro se règle (Vues de Food → engrenage d'un graphe), et
   doit alors valoir PARTOUT : compteurs du jour, colonnes d'une carte d'item,
   barre de composition, légendes, graphes. D'où deux champs, pas un :
     · `color` — ce que tout le monde lit, une variable CSS ;
     · `defaultColor` — ce qu'elle vaut tant que rien n'a été choisi.
   La variable est posée sur la racine par `useMacroColorVars`, comme la couleur
   d'accent. Sans elle il aurait fallu faire descendre les préférences jusqu'à
   six composants, dont trois qui n'en connaissent aucune. */
const FOOD_MACROS = [
  { key:'kcal',    label:'Calories',  short:'kcal', unit:'kcal', color:'var(--macro-kcal)',    defaultColor:'var(--muted-foreground)' },
  { key:'protein', label:'Protéines', short:'prot', unit:'g',    color:'var(--macro-protein)', defaultColor:'oklch(0.60 0.13 25)'  },
  { key:'carbs',   label:'Glucides',  short:'gluc', unit:'g',    color:'var(--macro-carbs)',   defaultColor:'oklch(0.62 0.11 250)' },
  { key:'fat',     label:'Lipides',   short:'lip',  unit:'g',    color:'var(--macro-fat)',     defaultColor:'oklch(0.75 0.12 90)'  },
];
// Ce que la page Food range dans les préférences pour un graphe de macro finit
// donc ici, en variable CSS, et tout ce qui affiche cette macro suit.
/* @atelier technique — Les couleurs des macros, posées en variables CSS. */
function useMacroColorVars(){
  const accountPrefs = useContext(AccountPrefsContext) || LOCAL_ONLY_PREFS;
  const charts = accountPrefs.prefs.foodCharts || {};
  const chosen = FOOD_MACROS.map(m => (charts[m.key] && charts[m.key].color) || m.defaultColor);
  const key = chosen.join('|');
  useEffect(() => {
    const root = document.documentElement.style;
    FOOD_MACROS.forEach((m, i) => root.setProperty(`--macro-${m.key}`, chosen[i]));
  }, [key]);
}
/* Dépasser sa cible calorique de quelques calories n'est pas un écart : c'est
   la précision de l'estimation. Au-delà de 2,5 %, c'en est un, et le chiffre
   comme la barre passent au rouge. Seules les calories : une macro au-dessus de
   sa cible n'est pas une mauvaise nouvelle en soi (des protéines, par exemple). */
const KCAL_OVER_TOLERANCE = 0.025;
const kcalOverrun = (key, v, goal) => key === 'kcal' && goal > 0 && v > goal * (1 + KCAL_OVER_TOLERANCE);
const MACRO_BY_KEY = Object.fromEntries(FOOD_MACROS.map(m => [m.key, m]));

// Le reste de l'étiquette réglementaire — toujours en grammes pour 100 g/ml.
const FOOD_DETAILS = [
  { key:'sugars', label:'dont sucres',  unit:'g', off:'sugars' },
  { key:'sat',    label:'dont saturés', unit:'g', off:'saturated-fat' },
  { key:'fiber',  label:'Fibres',       unit:'g', off:'fiber' },
  { key:'salt',   label:'Sel',          unit:'g', off:'salt' },
];

/* Micronutriments. `off` = clé Open Food Facts (leurs valeurs _100g sont
   normalisées en grammes) ; `unit` = l'unité dans laquelle on stocke et affiche,
   d'où le facteur de conversion depuis le gramme. `rda` = repère nutritionnel
   journalier européen (VNR), pour afficher un % qui veut dire quelque chose.

   Attention : la couverture des micros sur les produits emballés est faible.
   Un aliment perso saisi à la main, ou plus tard une table CIQUAL, est la
   seule façon d'en avoir sur l'essentiel de ce qu'on mange. */
/* Deux noms que la ligne de détail écrit court et qu'une carte de graphe ou un
   formulaire doit écrire en entier. Posé ici, avec les listes qu'il complète. */
const MICRO_LABELS = { sugars:'Sucres', sat:'Acides gras saturés' };
const FOOD_MICROS = [
  { key:'calcium',    label:'Calcium',      unit:'mg', off:'calcium',     rda:1000 },
  { key:'iron',       label:'Fer',          unit:'mg', off:'iron',        rda:14 },
  { key:'magnesium',  label:'Magnésium',    unit:'mg', off:'magnesium',   rda:375 },
  { key:'potassium',  label:'Potassium',    unit:'mg', off:'potassium',   rda:2000 },
  { key:'phosphorus', label:'Phosphore',    unit:'mg', off:'phosphorus',  rda:700 },
  { key:'zinc',       label:'Zinc',         unit:'mg', off:'zinc',        rda:10 },
  { key:'sodium',     label:'Sodium',       unit:'mg', off:'sodium',      rda:2400 },
  { key:'vitaminA',   label:'Vitamine A',   unit:'µg', off:'vitamin-a',   rda:800 },
  { key:'vitaminC',   label:'Vitamine C',   unit:'mg', off:'vitamin-c',   rda:80 },
  { key:'vitaminD',   label:'Vitamine D',   unit:'µg', off:'vitamin-d',   rda:5 },
  { key:'vitaminE',   label:'Vitamine E',   unit:'mg', off:'vitamin-e',   rda:12 },
  { key:'vitaminB6',  label:'Vitamine B6',  unit:'mg', off:'vitamin-b6',  rda:1.4 },
  { key:'vitaminB9',  label:'Vitamine B9',  unit:'µg', off:'vitamin-b9',  rda:200 },
  { key:'vitaminB12', label:'Vitamine B12', unit:'µg', off:'vitamin-b12', rda:2.5 },
];
const UNIT_FROM_GRAM = { g:1, mg:1000, 'µg':1e6 };

// Objectifs par défaut tant que rien n'est réglé — un ordre de grandeur, pas une
// prescription : la page pousse à les remplacer dès la première ouverture.
const DEFAULT_GOALS = { kcal:2200, protein:130, carbs:250, fat:70 };

/* ---- Objectifs de macros : trois façons d'arriver au même gramme ---------
   Un objectif de macro n'est pas toujours pensé en grammes : « 2 g/kg de
   protéines » ou « 30 % des calories en lipides » sont des règles qu'on fixe
   une fois et qui doivent suivre le poids ou l'objectif calorique quand ils
   changent, pas un nombre à recalculer à la main à chaque fois. `mode` +
   `ratio` sont donc la source de vérité (`ratio` = un pourcentage pour
   'percent', un g/kg pour 'perkg', ignoré pour 'grams') ; les grammes qui en
   sortent sont ce que le reste de l'app lit — rien d'autre n'a besoin de
   savoir qu'un objectif vient d'un ratio plutôt que d'un chiffre posé. */
const GOAL_MODES = [
  { id:'grams',   label:'Grammes', unit:(m)=>m.unit },
  { id:'percent', label:'% kcal',  unit:()=>'%' },
  { id:'perkg',   label:'g/kg',    unit:()=>'g/kg' },
];
// 4 kcal/g pour les protéines et les glucides, 9 pour les lipides.
const MACRO_KCAL_FACTOR = { protein:4, carbs:4, fat:9 };

function macroGramsFromRatio(macroKey, mode, ratio, kcalTarget, weightKg){
  if (ratio == null || isNaN(ratio)) return null;
  if (mode === 'percent'){
    if (!kcalTarget) return null;
    return (kcalTarget * (ratio / 100)) / MACRO_KCAL_FACTOR[macroKey];
  }
  if (mode === 'perkg'){
    if (!weightKg) return null;
    return ratio * weightKg;
  }
  return ratio; // 'grams' : le ratio EST le grammage.
}

/* ============================================================
   Lignes ↔ objets
   ============================================================ */
function foodFromRow(r){
  return { id:r.id, source:r.source || 'custom', barcode:r.barcode || null, name:r.name,
           brand:r.brand || '', basis:r.basis === 'ml' ? 'ml' : 'g', servingG:r.serving_g != null ? Number(r.serving_g) : null,
           imageUrl:r.image_url || '', nutriments:r.nutriments || {}, favorite:!!r.favorite,
           lastUsedAt:r.last_used_at ? Number(r.last_used_at) : null, createdAt:Number(r.created_at) };
}
function foodToRow(f, userId){
  return { id:f.id, user_id:userId, source:f.source || 'custom', barcode:f.barcode || null, name:f.name,
           brand:f.brand || null, basis:f.basis === 'ml' ? 'ml' : 'g', serving_g:f.servingG ?? null,
           image_url:f.imageUrl || null, nutriments:f.nutriments || {}, favorite:!!f.favorite,
           last_used_at:f.lastUsedAt ?? null, created_at:f.createdAt };
}
/* Un repas enregistré = un preset : une liste d'ingrédients pesés qu'on rajoute
   d'un coup, plus une recette facultative (juste des étapes, pas un objet à
   part). Les ingrédients portent leurs valeurs POUR 100 g et leur poids
   séparément — corriger un poids recalcule les macros sans rien redemander. */
/* Une étape de recette : un texte, un état coché, et un identifiant stable —
   le glisser-déposer désigne une ligne, pas son rang, et le rang change
   justement à chaque réordonnancement. Les repas enregistrés avant portaient
   de simples chaînes : elles sont relues telles quelles plutôt que perdues. */
function mkStep(partial = {}){ return { id: uid('st_'), text:'', done:false, mins:null, ...partial }; }
function stepsFromRows(raw){
  return (Array.isArray(raw) ? raw : []).map(s => typeof s === 'string'
    ? mkStep({ text: s })
    : mkStep({ ...s, text: String(s.text || ''), done: !!s.done,
               mins: Number(s.mins) > 0 ? Number(s.mins) : null }));
}

/* Combien de portions la recette produit. La recette entière reste la vérité —
   les ingrédients sont pesés pour elle — et une portion s'en déduit par
   division. L'inverse (tout stocker par portion) obligerait à remultiplier
   partout, et à retoucher chaque ingrédient dès qu'on change le nombre. */
const mealPortions = (m) => { const n = Number(m && m.portions); return n > 0 ? n : 1; };

function mealFromRow(r){
  return { id:r.id, name:r.name, source:r.source || 'custom', items:Array.isArray(r.items) ? r.items : [],
           steps:stepsFromRows(r.steps), favorite:!!r.favorite, portions:mealPortions(r),
           createdAt:Number(r.created_at), lastUsedAt:r.last_used_at ? Number(r.last_used_at) : null };
}
function mealToRow(m, userId){
  return { id:m.id, user_id:userId, name:m.name, source:m.source || 'custom',
           items:m.items || [], steps:stepsFromRows(m.steps), favorite:!!m.favorite,
           portions:mealPortions(m),
           created_at:m.createdAt, last_used_at:m.lastUsedAt ?? null };
}

/* Un objectif et sa date de prise d'effet. `fromDay` fait partie de la clé :
   deux consignes ne peuvent pas se disputer le même jour, et l'ordre des dates
   est celui des chaînes 'AAAA-MM-JJ', donc trier et comparer se font sans rien
   convertir. Les lignes d'avant la datation portent la date plancher — elles
   valaient « depuis toujours », et continuent. */
function goalFromRow(r){
  return { fromDay: r.from_day || '1970-01-01',
           kcal:r.kcal ?? null, protein:r.protein_g ?? null, carbs:r.carbs_g ?? null, fat:r.fat_g ?? null,
           weightKg:r.weight_kg ?? null,
           proteinMode:r.protein_mode || 'grams', proteinRatio:r.protein_ratio ?? null,
           carbsMode:r.carbs_mode || 'grams', carbsRatio:r.carbs_ratio ?? null,
           fatMode:r.fat_mode || 'grams', fatRatio:r.fat_ratio ?? null };
}
function goalToRow(g, userId, fromDay){
  return { user_id:userId, from_day:fromDay, kcal:g.kcal ?? null, protein_g:g.protein ?? null,
           carbs_g:g.carbs ?? null, fat_g:g.fat ?? null, weight_kg:g.weightKg ?? null,
           protein_mode:g.proteinMode || 'grams', protein_ratio:g.proteinRatio ?? null,
           carbs_mode:g.carbsMode || 'grams', carbs_ratio:g.carbsRatio ?? null,
           fat_mode:g.fatMode || 'grams', fat_ratio:g.fatRatio ?? null,
           updated_at:Date.now() };
}
const sortGoals = (rows) => [...rows].sort((a, b) => a.fromDay < b.fromDay ? -1 : a.fromDay > b.fromDay ? 1 : 0);

function foodLogFromRow(r){
  return { id:r.id, day:r.day, meal:r.meal || 'autre', foodId:r.food_id || null, name:r.name,
           brand:r.brand || '', qty:Number(r.qty), unit:r.unit || 'g', grams:Number(r.grams),
           nutriments:r.nutriments || {}, ts:Number(r.ts),
           groupId:r.group_id || null, groupName:r.group_name || '', groupQty:r.group_qty != null ? Number(r.group_qty) : null };
}
function foodLogToRow(l, userId){
  return { id:l.id, user_id:userId, day:l.day, meal:l.meal || 'autre', food_id:l.foodId || null, name:l.name,
           brand:l.brand || null, qty:l.qty, unit:l.unit || 'g', grams:l.grams,
           nutriments:l.nutriments || {}, ts:l.ts,
           group_id:l.groupId || null, group_name:l.groupName || null, group_qty:l.groupQty ?? null };
}

/* ============================================================
   Calculs
   ============================================================ */
// Les valeurs d'un aliment sont pour 100 g/ml ; une ligne de log les porte en
// absolu (ce qui a été réellement avalé).
function scaleNutriments(per100, grams){
  const f = (Number(grams) || 0) / 100;
  const out = {};
  for (const k in per100){
    const v = per100[k];
    if (typeof v === 'number' && isFinite(v)) out[k] = v * f;
  }
  return out;
}
function sumNutriments(list){
  const out = {};
  for (const n of list){
    if (!n) continue;
    for (const k in n){
      const v = n[k];
      if (typeof v === 'number' && isFinite(v)) out[k] = (out[k] || 0) + v;
    }
  }
  return out;
}
/* Un ajout rapide n'a pas de quantité. Ce qu'on tape EST ce qu'on a mangé : le
   « 100 g » que la ligne portait était une convention interne (elle donne au
   snapshot un « pour 100 » cohérent), pas un poids constaté — affiché, il
   racontait un pesage qui n'a pas eu lieu. La ligne le dit donc par son unité,
   et n'affiche plus rien. */
const UNIT_NONE = 'aucune';

/* Comment ranger « Mes items ». Un registre plutôt que des `if` répartis :
   aliments et repas se trient par les mêmes questions, et une liste qui se
   range autrement selon l'onglet demanderait de retenir laquelle fait quoi.
   `key` sert au tri des aliments (qui ont des calories) ; les repas retombent
   sur le nom quand la clé ne veut rien dire pour eux. */
const ITEM_SORTS = [
  { id:'recent', label:'Récents' },
  { id:'az',     label:'A → Z'   },
  { id:'za',     label:'Z → A'   },
  { id:'kcal-',  label:'kcal ↓'  },
  { id:'kcal+',  label:'kcal ↑'  },
];
const sortItems = (arr, mode, { name, kcal, used }) => {
  const by = (f) => [...arr].sort(f);
  switch (mode){
    case 'az':    return by((a,b) => name(a).localeCompare(name(b), 'fr'));
    case 'za':    return by((a,b) => name(b).localeCompare(name(a), 'fr'));
    case 'kcal-': return by((a,b) => (kcal(b) || 0) - (kcal(a) || 0));
    case 'kcal+': return by((a,b) => (kcal(a) || 0) - (kcal(b) || 0));
    default:      return by((a,b) => used(b) - used(a));
  }
};

// Combien de grammes vaut la quantité saisie, selon l'unité choisie.
function resolveGrams(qty, unit, food){
  const q = Number(qty) || 0;
  if (unit === 'portion') return q * (food?.servingG || 0);
  return q; // 'g' et 'ml' : on compte 1 ml = 1 g, comme toutes les étiquettes
}
function fmtNum(v, d = 0){
  if (v == null || !isFinite(v)) return '—';
  const r = Number(v).toFixed(d);
  return d > 0 ? String(parseFloat(r)) : r;
}
// Un total de macro : arrondi au gramme, sauf sous 10 g où le dixième compte.
function fmtMacro(v){
  if (v == null || !isFinite(v)) return '—';
  return v < 10 ? fmtNum(v, 1) : fmtNum(v, 0);
}
function shiftDayKey(dk, n){
  const [y, m, d] = dk.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  return dayKey(dt.getTime());
}
function dayKeyToTs(dk){
  const [y, m, d] = dk.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}
// Le nom d'un aliment tel qu'on veut le lire dans une liste.
function foodLabel(f){
  return f.brand ? `${f.name} · ${f.brand}` : f.name;
}

/* ---- Ingrédients ----------------------------------------------------------
   La monnaie commune entre l'analyse IA et les repas enregistrés : un nom, un
   poids, et des valeurs pour 100 g. Les deux fonctionnalités manipulent
   exactement la même chose, donc un seul éditeur les sert toutes les deux, et
   un repas peut naître d'une analyse sans conversion. */
function mkItem(partial = {}){
  return { id: uid('it_'), name:'', grams:100, per100:{}, foodId:null, note:'', ...partial };
}
// Un ingrédient de la bibliothèque garde son lien : la ligne de journal qu'il
// produira pointera vers la fiche, comme un ajout normal.
function itemFromFood(food, grams){
  return mkItem({ name: food.name, grams: grams ?? (food.servingG || 100),
                  per100: food.nutriments || {}, foodId: food.id || null });
}
const itemNutriments = (it) => scaleNutriments(it.per100 || {}, Number(it.grams) || 0);
const itemsTotals = (items) => sumNutriments((items || []).map(itemNutriments));

/* ============================================================
   Open Food Facts — le seul appel réseau de la page
   ------------------------------------------------------------
   Gratuit, sans clé, CORS ouvert, et de loin la meilleure
   couverture des produits vendus en France. En échange :
   qualité inégale, beaucoup de fiches sans valeurs
   nutritionnelles — d'où le chemin « compléter à la main »
   partout où un produit revient vide — et des quotas serrés
   côté recherche, d'où le cache et le limiteur plus bas.
   ============================================================ */
const OFF_BASE   = 'https://world.openfoodfacts.org';
const OFF_FR     = 'https://fr.openfoodfacts.org';
const OFF_SEARCH = 'https://search.openfoodfacts.org';   // « search-a-licious », le moteur actuel
const OFF_FIELDS = [
  'code','product_name','product_name_fr','generic_name_fr','brands','quantity',
  'serving_size','serving_quantity','image_small_url','image_front_small_url','nutriments',
].join(',');

// Liens publics, pour pouvoir toujours aller vérifier la source à la main.
const offProductUrl = (code) => code ? `${OFF_FR}/produit/${encodeURIComponent(String(code))}` : null;
const offSearchUrl  = (q) => `${OFF_FR}/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process`;
// Le formulaire public de création, code déjà rempli : de quoi rendre à la base
// ce qu'on vient d'y chercher en vain.
const offAddProductUrl = (code) => `${OFF_FR}/cgi/product.pl?type=add&code=${encodeURIComponent(String(code || ''))}`;

async function offJson(url, { timeoutMs = 12000, signal, notFoundOk = false } = {}){
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const relay = () => ctrl.abort();
  if (signal){
    if (signal.aborted) ctrl.abort();
    signal.addEventListener('abort', relay);
  }
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    // 429/503 = quota ou surcharge côté OFF : le dire tel quel plutôt que « erreur réseau ».
    if (r.status === 429) throw new Error('Trop de requêtes d’un coup — Open Food Facts nous met en pause une minute.');
    // 404 sur une fiche produit = « ce code est inconnu », pas une panne. C'est
    // une réponse, et l'appelant sait quoi en faire ; la traiter en erreur rendait
    // injoignable tout le chemin « produit inconnu » prévu en face.
    if (notFoundOk && r.status === 404) return null;
    if (!r.ok) throw new Error(`Open Food Facts a répondu ${r.status}.`);
    return await r.json();
  } catch(e){
    // Safari dit « Load failed », Chrome « Failed to fetch » : ni l'un ni l'autre
    // n'aide, alors qu'ici la cause est presque toujours la même.
    if (e && e.name === 'AbortError') throw e;
    if (e instanceof TypeError) throw new Error('Open Food Facts injoignable (réseau, blocage ou quota).');
    throw e;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', relay);
  }
}

// null = code inconnu de la base (≠ erreur réseau, qui remonte en exception).
async function offFetchProduct(barcode){
  const path = `/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${OFF_FIELDS}`;
  let last;
  for (const base of [OFF_BASE, OFF_FR]){          // le miroir fr sert de repli
    try {
      const j = await offJson(base + path, { notFoundOk: true });
      const p = j && j.product;
      if (!p || j.status === 0 || j.status === 'failure') return null;
      return offToFood(p, barcode);
    } catch(e){
      if (e.name === 'AbortError') throw e;
      last = e;
    }
  }
  throw last || new Error('Recherche impossible.');
}

/* ---- Recherche plein texte ------------------------------------------------
   OFF impose un quota serré sur la recherche (de l'ordre de 10 requêtes par
   minute et par IP) et répond 429 au-delà — c'est ce qui, côté Safari,
   s'affiche en « Load failed ». Trois garde-fous, dans cet ordre :
     · un cache par requête, pour que revenir en arrière ne coûte rien ;
     · un seau à jetons, qui espace les appels sous le quota ;
     · deux moteurs, le nouveau puis l'ancien, avant de rendre les armes.   */

const searchCache = new Map();                  // requête normalisée → résultats
const SEARCH_BUCKET = { tokens: 6, max: 6, refillMs: 6500, last: Date.now() };
function takeSearchToken(){
  const now = Date.now();
  const gained = Math.floor((now - SEARCH_BUCKET.last) / SEARCH_BUCKET.refillMs);
  if (gained > 0){
    SEARCH_BUCKET.tokens = Math.min(SEARCH_BUCKET.max, SEARCH_BUCKET.tokens + gained);
    SEARCH_BUCKET.last = now;
  }
  if (SEARCH_BUCKET.tokens < 1) return false;
  SEARCH_BUCKET.tokens -= 1;
  return true;
}
// Combien de temps avant le prochain jeton — pour l'annoncer plutôt que d'échouer.
function searchCooldownMs(){
  return Math.max(0, SEARCH_BUCKET.refillMs - (Date.now() - SEARCH_BUCKET.last));
}

const SEARCH_FIELDS = 'code,product_name,generic_name,brands,quantity,serving_size,serving_quantity,nutriments,image_url';

// L'index de recherche est multilingue : un champ y est soit une chaîne,
// soit un objet { fr: …, en: …, main: … }.
function pickLang(v){
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object'){
    for (const k of ['fr','main','en']) if (typeof v[k] === 'string' && v[k]) return v[k];
    for (const k in v) if (typeof v[k] === 'string' && v[k]) return v[k];
  }
  return '';
}

// search-a-licious → la même forme de fiche que l'API produit.
function searchHitToFood(h){
  return offToFood({
    code: h.code,
    product_name_fr: pickLang(h.product_name),
    product_name: pickLang(h.product_name),
    generic_name_fr: pickLang(h.generic_name),
    brands: Array.isArray(h.brands) ? h.brands.join(', ') : (h.brands || ''),
    quantity: pickLang(h.quantity),
    serving_size: pickLang(h.serving_size),
    serving_quantity: h.serving_quantity,
    image_front_small_url: h.image_url || '',
    nutriments: h.nutriments || {},
  }, h.code);
}

async function searchViaSearchalicious(q, signal, withFields){
  const url = `${OFF_SEARCH}/search?q=${encodeURIComponent(q)}&langs=fr,en&page_size=25`
            + (withFields ? `&fields=${encodeURIComponent(SEARCH_FIELDS)}` : '');
  const j = await offJson(url, { timeoutMs: 12000, signal });
  const hits = (j && j.hits) || [];
  return hits.map(searchHitToFood).filter(f => f && f.name);
}

async function searchViaCgi(base, q, signal){
  const url = `${base}/cgi/search.pl?search_terms=${encodeURIComponent(q)}`
            + `&search_simple=1&action=process&json=1&page_size=25&fields=${OFF_FIELDS}`;
  const j = await offJson(url, { timeoutMs: 15000, signal });
  const list = (j && j.products) || [];
  return list.map(p => offToFood(p, p.code)).filter(f => f && f.name);
}

// Les moteurs sont essayés dans l'ordre ; on s'arrête au premier qui répond,
// même les mains vides — sinon un mot rare consommerait tout le quota.
const SEARCH_ENGINES = [
  { label:'moteur OFF',        run:(q,s) => searchViaSearchalicious(q, s, true) },
  { label:'moteur OFF (brut)', run:(q,s) => searchViaSearchalicious(q, s, false) },
  { label:'ancien moteur',     run:(q,s) => searchViaCgi(OFF_BASE, q, s) },
  { label:'ancien moteur fr',  run:(q,s) => searchViaCgi(OFF_FR, q, s) },
];

// Renvoie { list, via, cached }. Lève une erreur seulement si *tous* les
// moteurs ont échoué — le message dit alors lequel a dit quoi.
async function offSearchFoods(query, { signal, force = false } = {}){
  const q = query.trim();
  const key = q.toLowerCase();
  if (!force && searchCache.has(key)) return { ...searchCache.get(key), cached:true };
  if (!takeSearchToken()){
    const s = Math.ceil(searchCooldownMs() / 1000);
    throw new Error(`Pause de ${s} s — Open Food Facts limite le nombre de recherches par minute.`);
  }
  const errors = [];
  for (const engine of SEARCH_ENGINES){
    try {
      const list = await engine.run(q, signal);
      const out = { list, via: engine.label };
      searchCache.set(key, out);
      return out;
    } catch(e){
      if (e.name === 'AbortError') throw e;
      errors.push(`${engine.label} — ${e.message}`);
    }
  }
  throw new Error(errors.join(' · '));
}

const offNum = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
};

// Une fiche OFF → un aliment de la bibliothèque. Tout est ramené « pour 100 »,
// les micros convertis du gramme vers leur unité d'affichage.
function offToFood(p, fallbackCode){
  const n = p.nutriments || {};
  const nutriments = {};

  let kcal = offNum(n['energy-kcal_100g']);
  if (kcal == null){
    const kj = offNum(n['energy-kj_100g'])
            ?? (String(n.energy_unit || '').toLowerCase() === 'kj' ? offNum(n.energy_100g) : null);
    if (kj != null) kcal = kj / 4.184;
  }
  if (kcal != null) nutriments.kcal = Math.round(kcal);

  const macro = { protein:'proteins', carbs:'carbohydrates', fat:'fat' };
  for (const key in macro){
    const v = offNum(n[`${macro[key]}_100g`]);
    if (v != null) nutriments[key] = v;
  }
  for (const d of FOOD_DETAILS){
    const v = offNum(n[`${d.off}_100g`]);
    if (v != null) nutriments[d.key] = v;
  }
  for (const m of FOOD_MICROS){
    const v = offNum(n[`${m.off}_100g`]);   // en grammes chez OFF
    if (v != null) nutriments[m.key] = v * (UNIT_FROM_GRAM[m.unit] || 1);
  }

  const qty = String(p.quantity || '');
  const serving = String(p.serving_size || '');
  const basis = /(^|\s|\d)(ml|cl|l)\b/i.test(qty) || /\bml\b/i.test(serving) ? 'ml' : 'g';

  let servingG = offNum(p.serving_quantity);
  if (servingG == null){
    const m = serving.match(/([\d.,]+)\s*(g|ml)/i);
    if (m) servingG = parseFloat(m[1].replace(',', '.'));
  }

  const name = (p.product_name_fr || p.product_name || p.generic_name_fr || '').trim();
  const brand = String(p.brands || '').split(',')[0].trim();

  return {
    id: uid('f_'),
    source: 'off',
    barcode: String(p.code || fallbackCode || '') || null,
    name: name || (brand ? brand : `Produit ${p.code || fallbackCode || ''}`.trim()),
    brand,
    basis,
    servingG: servingG && servingG > 0 ? servingG : null,
    imageUrl: p.image_front_small_url || p.image_small_url || '',
    nutriments,
    favorite: false,
    lastUsedAt: null,
    createdAt: Date.now(),
  };
}

// Une fiche sans calories n'est pas exploitable telle quelle.
const foodIsUsable = (f) => !!f && typeof f.nutriments?.kcal === 'number';

/* ============================================================
   La table des aliments simples
   ------------------------------------------------------------
   Open Food Facts référence des produits emballés : très bon
   pour un paquet de biscuits, muet sur un blanc de poulet, une
   pomme de terre ou des framboises — qui n'ont pas d'étiquette.
   D'où cette table, livrée avec l'app : la table Ciqual 2025 de
   l'ANSES, 3 341 aliments français, crus et cuits, avec leurs
   micronutriments — que les étiquettes n'affichent presque
   jamais.

   Le fichier est colonnaire (une liste de clés, un tableau de
   valeurs par aliment) : répéter « protein » 3 341 fois coûtait
   300 Ko pour rien. Il est servi depuis le même domaine que
   l'app, donc sans dépendre du réseau de personne, et il tient
   en cache une fois chargé.
   ============================================================ */
const REF_URL = 'foods-ref.json';
const CIQUAL_FOOD_URL = 'https://ciqual.anses.fr/#/aliments/';

const deburr = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Ciqual nomme ses aliments au singulier — « Lentille, cuite » — alors qu'on
// cherche « lentilles ». Les deux côtés perdent donc leur pluriel avant
// comparaison, sinon la moitié des recherches passent à côté de l'essentiel
// et ne ramènent que des plats préparés.
const stem = (s) => deburr(s).replace(/([a-z])[sx](?![a-z])/g, '$1');

let refCache = null, refLoader = null;
function loadRefFoods(){
  if (refCache) return Promise.resolve(refCache);
  if (refLoader) return refLoader;
  refLoader = fetch(REF_URL)
    .then(r => r.ok ? r.json() : Promise.reject(new Error(`table des aliments : ${r.status}`)))
    .then(doc => { refCache = expandRefTable(doc); return refCache; })
    .catch(e => { refLoader = null; throw e; });
  return refLoader;
}

// Le fichier colonnaire → des aliments de la même forme que les autres.
// `hay` est calculé ici une fois pour toutes : la recherche tape dessus à
// chaque lettre, sur 3 341 lignes, et ne peut pas se permettre de
// re-normaliser les accents à chaque fois.
function expandRefTable(doc){
  const keys = doc.keys || [];
  const groups = doc.groups || [];
  return (doc.foods || []).map(row => {
    const [code, name, groupIdx, basis, sub, vals] = row;
    const nutriments = {};
    for (let i = 0; i < keys.length; i++){
      if (vals[i] != null) nutriments[keys[i]] = vals[i];
    }
    const group = groups[groupIdx] || '';
    return {
      id: 'ref_' + code, source:'ref', barcode: 'ciqual:' + code,
      name, brand:'', basis: basis === 'ml' ? 'ml' : 'g', servingG:null, imageUrl:'',
      nutriments, ciqual: code, group, sub: sub || '',
      hay: stem(name + ' ' + (sub || '') + ' ' + group),
      nameHay: stem(name),
      nameRaw: deburr(name),
      favorite:false, lastUsedAt:null, createdAt: Date.now(),
    };
  });
}

// Recherche locale, instantanée, insensible aux accents.
function searchRefFoods(list, query, limit = 12){
  const words = stem(query).split(/\s+/).filter(Boolean);
  // Sans pluriel ni accent, « pâtes » et « pâté » deviennent le même mot. Le
  // filtre reste large (c'est lui qui trouve « Lentille » depuis « lentilles »),
  // mais le mot tel qu'il a été tapé rapporte un bonus au classement : les
  // vraies pâtes repassent devant le pâté breton.
  const rawWords = deburr(query).split(/\s+/).filter(Boolean);
  if (!words.length || !list) return [];
  const scored = [];
  for (const f of list){
    if (!words.every(w => f.hay.includes(w))) continue;
    // Trois niveaux, du plus au moins parlant : l'aliment *est* ce qu'on cherche
    // (« Banane, chair sans peau, crue » — le nom, puis une virgule, puis la
    // préparation), le nom commence par le mot (« Banane plantain »), le mot est
    // quelque part. À score égal, le nom le plus court gagne : « Framboise,
    // crue » avant « Framboise, surgelée, non cuite, avec sucre ajouté ».
    const name = f.nameHay;
    let score = 0;
    for (const w of words){
      if (name === w || name.startsWith(w + ',')) score += 5;
      else if (name.startsWith(w)) score += 3;
      else if (name.includes(w)) score += 2;
    }
    for (const w of rawWords){
      if (f.nameRaw.includes(w)) score += 2;
    }
    scored.push({ f, score: score * 200 - f.name.length });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map(x => x.f);
}

// D'où vient la fiche : produit Open Food Facts, ou aliment de la table.
function foodSourceUrl(food, refByBarcode){
  if (!food) return null;
  if (food.source === 'off' && food.barcode) return offProductUrl(food.barcode);
  const code = food.ciqual
    || (String(food.barcode || '').startsWith('ciqual:') ? food.barcode.slice(7) : null)
    || (refByBarcode && refByBarcode[food.barcode] && refByBarcode[food.barcode].ciqual);
  return code ? CIQUAL_FOOD_URL + encodeURIComponent(code) : null;
}

/* ============================================================
   Le décodeur de codes-barres
   ------------------------------------------------------------
   Ouvrir la caméra est facile ; décoder ne l'est pas. Ce qui
   fait la différence sur un téléphone, dans l'ordre :
     · ne donner au décodeur que la bande centrale du cadre —
       un EAN qui occupe 20 % de l'image passe rarement, le même
       recadré passe presque toujours ;
     · retenter la même image pivotée d'un quart de tour, parce
       qu'un code tenu à la verticale est invisible pour un
       décodeur 1D qui ne balaie que des lignes horizontales ;
     · et garder deux moteurs : BarcodeDetector, natif et
       instantané mais absent de Safari (donc de tout iPhone),
       et ZXing, chargé à la demande depuis un CDN.
   Le scanner ne fait plus que scanner : il n'a ni photo de
   secours ni champ à lui. Un code qui ne se lit pas se tape
   dans le champ à côté — la barre de recherche, ou le champ
   code-barres de l'ajout rapide — qui reconnaissent une suite
   de chiffres pour ce qu'elle est. Une seule façon d'entrer un
   code au clavier, au lieu de trois selon l'endroit.
   ============================================================ */
const ZXING_SRCS = [
  'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js',
  'https://unpkg.com/@zxing/library@0.21.3/umd/index.min.js',
];
let zxingLoader = null;
function loadZXing(){
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (zxingLoader) return zxingLoader;
  const one = (src) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => window.ZXing ? resolve(window.ZXing) : reject(new Error('vide'));
    s.onerror = () => reject(new Error('réseau'));
    document.head.appendChild(s);
  });
  zxingLoader = ZXING_SRCS.reduce(
    (chain, src) => chain.catch(() => one(src)),
    Promise.reject(new Error('init'))
  ).catch(e => {
    zxingLoader = null;
    throw new Error('Le décodeur n’a pas pu se charger (réseau ou bloqueur).');
  });
  return zxingLoader;
}

// Un décodeur = un nom + une fonction qui rend un code (ou null) pour un canvas.
async function makeNativeDecoder(){
  if (!('BarcodeDetector' in window)) return null;
  const wanted = ['ean_13','ean_8','upc_a','upc_e','code_128'];
  let formats = wanted;
  try {
    const supported = await window.BarcodeDetector.getSupportedFormats();
    const keep = wanted.filter(f => supported.includes(f));
    if (!keep.length) return null;                 // caméra sans format produit
    formats = keep;
  } catch {}
  let det;
  try { det = new window.BarcodeDetector({ formats }); }
  catch { try { det = new window.BarcodeDetector(); } catch { return null; } }
  return {
    name: 'natif',
    decode: async (canvas) => {
      const found = await det.detect(canvas);
      return found && found.length ? found[0].rawValue : null;
    },
  };
}

async function makeZXingDecoder(){
  const ZX = await loadZXing();
  const formats = [
    ZX.BarcodeFormat.EAN_13, ZX.BarcodeFormat.EAN_8,
    ZX.BarcodeFormat.UPC_A, ZX.BarcodeFormat.UPC_E, ZX.BarcodeFormat.CODE_128,
  ];
  // Deux jeux d'options, parce que l'écart de coût est énorme : une image sans
  // code se rejette en ~10 ms, ou en ~240 ms si on demande à ZXing d'insister.
  // Balayer beaucoup d'images vite bat largement en insister sur chacune —
  // la main bouge, la mise au point cherche, et une seule image nette suffit.
  const hintsFast = new Map([[ZX.DecodeHintType.POSSIBLE_FORMATS, formats]]);
  const hintsHard = new Map(hintsFast);
  hintsHard.set(ZX.DecodeHintType.TRY_HARDER, true);
  const reader = new ZX.MultiFormatReader();
  reader.setHints(hintsFast);
  return {
    name: 'zxing',
    decode: async (canvas, hard) => {
      // La rotation intégrée à ZXing modifie la source sur place sans corriger
      // ses dimensions : on lui donne des images déjà orientées (rotateCanvas).
      const src = new ZX.HTMLCanvasElementLuminanceSource(canvas);
      try {
        const res = reader.decode(new ZX.BinaryBitmap(new ZX.HybridBinarizer(src)), hard ? hintsHard : hintsFast);
        return res ? res.getText() : null;
      } catch {                 // NotFoundException : rien sur cette image
        return null;
      } finally { reader.reset(); }
    },
  };
}

// Le quart de tour, fait à la main : un code tenu à la verticale est invisible
// pour un décodeur 1D, qui ne balaie que des lignes horizontales.
function rotateCanvas(src, dst){
  dst.width = src.height;
  dst.height = src.width;
  const ctx = dst.getContext('2d', { willReadFrequently: true });
  ctx.save();
  ctx.translate(dst.width / 2, dst.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  ctx.restore();
  return dst;
}

// Recopie une région de la source dans le canvas de travail. `tight` = la bande
// centrale (là où l'utilisateur vise), sinon l'image entière.
function drawRegion(source, canvas, tight, srcW, srcH, maxW = 900){
  const vw = srcW, vh = srcH;
  if (!vw || !vh) return false;
  const cw = Math.round(vw * (tight ? 0.92 : 1));
  const ch = Math.round(vh * (tight ? 0.46 : 1));
  const sx = Math.round((vw - cw) / 2), sy = Math.round((vh - ch) / 2);
  // Plafonner la largeur de travail : au-delà, le décodage coûte cher sans rien
  // gagner — un EAN reste lisible bien en dessous de la résolution du capteur.
  const scale = Math.min(1, maxW / cw);
  canvas.width = Math.max(2, Math.round(cw * scale));
  canvas.height = Math.max(2, Math.round(ch * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, sx, sy, cw, ch, 0, 0, canvas.width, canvas.height);
  return true;
}

// Le tour de rôle des tentatives. Trois passes rapides — le cas courant, le
// code tenu à la verticale, le code hors du réticule — puis une passe lente
// qui insiste, pour l'image un peu floue ou un peu de travers.
const PASSES = [
  { tight:true,  rotate:false, hard:false },
  { tight:true,  rotate:true,  hard:false },
  { tight:false, rotate:false, hard:false },
  { tight:true,  rotate:false, hard:true  },
];

const cleanCode = (raw) => String(raw || '').replace(/\D/g, '');
const codeLooksValid = (c) => c.length === 8 || c.length === 12 || c.length === 13 || c.length === 14;

function cameraErrorMessage(e){
  const n = e && e.name;
  if (!window.isSecureContext) return 'La caméra n’est accessible qu’en HTTPS.';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Accès à la caméra refusé. Autorise-le dans les réglages du navigateur, puis réessaie.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Aucune caméra utilisable sur cet appareil.';
  if (n === 'NotReadableError') return 'La caméra est déjà utilisée par une autre application.';
  return (e && e.message) || 'La caméra n’a pas pu démarrer.';
}

// La caméra est un interrupteur, pas un effet de bord de l'ouverture de l'onglet :
// tant qu'il est éteint, aucun flux n'est demandé (donc aucune pastille
// « enregistrement » ni aucune consommation de batterie). Le choix suit le compte
// (useSyncedPref, app.jsx) avec un miroir local : allumé une fois, le scanner
// démarre seul à chaque ouverture, sur cet appareil comme sur l'autre.
// L'autorisation du navigateur, elle, reste évidemment propre à chaque appareil :
// ce qu'on synchronise est l'intention « je veux la caméra », pas la permission.
const CAMERA_KEY = 'tracklog.cameraOn';

/* @atelier organisme — La caméra du scanner de code-barres, et le chrome sombre qui se pose dessus. */
function FoodScanner({ onCode }){
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const stopRef = useRef(null);
  const doneRef = useRef(false);
  const accountPrefs = useContext(AccountPrefsContext) || LOCAL_ONLY_PREFS;
  const [camOn, setCamOn] = useSyncedPref(accountPrefs, 'cameraOn', CAMERA_KEY, false);
  const [status, setStatus] = useState('init'); // init | live | error
  const [err, setErr] = useState('');
  const [engine, setEngine] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [canTorch, setCanTorch] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoom, setZoom] = useState(null);       // { min, max, step, value } si l'appareil le permet

  // onCode change à chaque rendu du parent ; le passer en dépendance
  // relancerait la caméra en boucle.
  const onCodeRef = useRef(onCode);
  useEffect(() => { onCodeRef.current = onCode; }, [onCode]);

  const hit = useCallback((raw) => {
    if (doneRef.current) return false;
    const code = cleanCode(raw);
    if (!codeLooksValid(code)) return false;
    doneRef.current = true;
    try { navigator.vibrate && navigator.vibrate(60); } catch {}
    onCodeRef.current(code);
    return true;
  }, []);

  const toggleCamera = () => {
    const next = !camOn;
    if (!next){ setStatus('init'); setErr(''); setAttempts(0); }
    setCamOn(next);
  };

  useEffect(() => {
    let cancelled = false;
    let timer = 0;

    (async () => {
      if (!camOn) return;             // interrupteur éteint : aucun flux demandé
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
        setStatus('error');
        setErr('Ce navigateur ne donne pas accès à la caméra. Tape le code dans le champ à côté.');
        return;
      }
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal:'environment' }, width:{ ideal:1920 }, height:{ ideal:1080 } },
          audio: false,
        });
      } catch(e){
        if (!cancelled){ setStatus('error'); setErr(cameraErrorMessage(e)); }
        return;
      }
      if (cancelled){ stream.getTracks().forEach(t => t.stop()); return; }
      streamRef.current = stream;

      const video = videoRef.current;
      if (!video){ stream.getTracks().forEach(t => t.stop()); return; }
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');   // iOS : sans ça, la vidéo passe en plein écran
      try { await video.play(); } catch {}
      if (cancelled) return;
      setStatus('live');

      const track = stream.getVideoTracks()[0];
      let caps = {};
      try { caps = (track.getCapabilities && track.getCapabilities()) || {}; } catch {}
      setCanTorch(!!caps.torch);
      if (caps.zoom && caps.zoom.max > caps.zoom.min){
        let value = caps.zoom.min;
        try { value = track.getSettings().zoom ?? caps.zoom.min; } catch {}
        setZoom({ min:caps.zoom.min, max:caps.zoom.max, step:caps.zoom.step || 0.1, value });
      }
      // Mise au point continue quand l'appareil l'expose — un code net se lit, un code flou non.
      try { await track.applyConstraints({ advanced:[{ focusMode:'continuous' }] }); } catch {}

      const decoders = [];
      const native = await makeNativeDecoder();
      if (native) decoders.push(native);
      if (!decoders.length){
        try { decoders.push(await makeZXingDecoder()); }
        catch(e){
          if (!cancelled){ setStatus('error'); setErr(e.message || 'Décodeur indisponible.'); }
          return;
        }
      }
      if (cancelled) return;
      setEngine(decoders.map(d => d.name).join(' + '));

      const canvas = canvasRef.current || document.createElement('canvas');
      canvasRef.current = canvas;
      const rot = document.createElement('canvas');
      let n = 0;
      let secondTried = false;

      const tryAll = async (c, hard) => {
        for (const d of decoders){
          try {
            const code = await d.decode(c, hard);
            if (code) return code;
          } catch {}
        }
        return null;
      };

      const tick = async () => {
        if (cancelled || doneRef.current) return;
        const v = videoRef.current;
        if (v && v.videoWidth){
          // Le cas courant — code horizontal dans le réticule — passe seul et
          // souvent ; le quart de tour et l'image entière ne coûtent leur temps
          // qu'un tour sur trois chacun.
          const pass = PASSES[n % PASSES.length];
          if (drawRegion(v, canvas, pass.tight, v.videoWidth, v.videoHeight)){
            let code = await tryAll(canvas, pass.hard);
            if (!code && pass.rotate) code = await tryAll(rotateCanvas(canvas, rot), pass.hard);
            if (code && hit(code)) return;
          }
          n += 1;
          if (n % 5 === 0) setAttempts(n);
          // Le natif a eu sa chance : on lui adjoint ZXing plutôt que de s'entêter.
          if (!secondTried && n > 45 && decoders.length === 1 && decoders[0].name === 'natif'){
            secondTried = true;
            makeZXingDecoder().then(d => {
              if (cancelled || doneRef.current) return;
              decoders.push(d);
              setEngine(decoders.map(x => x.name).join(' + '));
            }).catch(()=>{});
          }
        }
        if (!cancelled && !doneRef.current) timer = setTimeout(tick, 40);
      };
      tick();
      stopRef.current = () => clearTimeout(timer);
    })();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      try { stopRef.current && stopRef.current(); } catch {}
      const s = streamRef.current;
      if (s) s.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    };
  }, [hit, camOn]);

  const toggleTorch = async () => {
    const track = streamRef.current && streamRef.current.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced:[{ torch: !torchOn }] });
      setTorchOn(v => !v);
    } catch { setCanTorch(false); }
  };

  const applyZoom = async (value) => {
    const track = streamRef.current && streamRef.current.getVideoTracks()[0];
    if (!track) return;
    setZoom(z => z ? { ...z, value } : z);
    try { await track.applyConstraints({ advanced:[{ zoom: value }] }); } catch {}
  };

  return (
    <div className="fd-scan">
      <div className={`fd-scan-view ${camOn ? status : 'off'}`}>
        <video ref={videoRef} muted playsInline autoPlay />
        {camOn && status !== 'error' && <div className="fd-reticle" aria-hidden="true"><span/><span/><span/><span/></div>}
        {!camOn && <div className="fd-scan-overlay">Caméra éteinte</div>}
        {camOn && status === 'init' && <div className="fd-scan-overlay">Démarrage de la caméra…</div>}
        {camOn && status === 'error' && <div className="fd-scan-overlay err">{err}</div>}
        {camOn && status === 'live' && canTorch && (
          <button className={`fd-torch ${torchOn?'on':''}`} onClick={toggleTorch} title="Lampe">
            {torchOn ? 'Lampe ●' : 'Lampe ○'}
          </button>
        )}
        <button
          className={`fd-cam-toggle ${camOn?'on':''}`}
          onClick={toggleCamera}
          aria-pressed={camOn}
          title={camOn ? 'Éteindre la caméra' : 'Allumer la caméra'}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
            <path d="M2 5.5h2.4l1-1.6h5.2l1 1.6H14v7H2z" />
            <circle cx="8" cy="9" r="2.2" />
          </svg>
          <span>{camOn ? 'Caméra' : 'Allumer'}</span>
        </button>
      </div>

      {camOn && status === 'live' && zoom && (
        <div className="fd-zoom">
          <label>Zoom</label>
          <input
            type="range" min={zoom.min} max={zoom.max} step={zoom.step} value={zoom.value}
            onChange={e => applyZoom(Number(e.target.value))}
          />
        </div>
      )}

      {camOn ? status === 'live' && (
        <p className="fd-scan-hint serif">
          Cadre le code dans la bande, à plat, à une quinzaine de centimètres.
          {engine && <span className="fd-scan-diag mono"> {engine} · {attempts} essais</span>}
        </p>
      ) : (
        <p className="fd-scan-hint serif">
          Allume la caméra pour scanner. Le choix est retenu sur cet appareil : la prochaine fois
          elle démarrera toute seule, sans redemander l'autorisation.
        </p>
      )}

    </div>
  );
}

/* ============================================================
   Le magasin — foods / food_logs / nutrition_goals
   ------------------------------------------------------------
   Vit dans App (un seul chargement), pour que la page Food et
   les compteurs de la page Log lisent la même chose.
   ============================================================ */
/* @atelier technique — Tout l’état de Food : aliments, repas, journal, objectifs. */
function useFoodStore(userId){
  // Les couleurs des macros se posent ici parce que le magasin est le seul
  // morceau de Food toujours monté : le Log affiche des macros sans que la page
  // Food ait jamais été ouverte.
  useMacroColorVars();
  const [foods, setFoods] = useState([]);
  const [logs, setLogs] = useState([]);
  const [meals, setMeals] = useState([]);     // presets d'ingrédients
  // Les objectifs sont datés : une ligne par date de prise d'effet, triées du
  // plus ancien au plus récent. Un jour lit la dernière consigne posée à cette
  // date ou avant — changer d'objectif vaut donc pour ce jour-là et les
  // suivants, et l'histoire d'avant garde la sienne. C'est la seule façon
  // qu'un graphe sur 90 jours dise la vérité : la cible d'il y a deux mois
  // n'était pas celle d'aujourd'hui.
  const [goalRows, setGoalRows] = useState([]);
  const [ready, setReady] = useState(false);
  // La table des aliments simples : un fichier statique, chargé une fois, jamais
  // bloquant — si elle manque, tout le reste marche pareil.
  const [refFoods, setRefFoods] = useState(null);
  useEffect(() => {
    let cancelled = false;
    loadRefFoods().then(list => { if (!cancelled) setRefFoods(list); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const refByBarcode = useMemo(
    () => Object.fromEntries((refFoods || []).map(f => [f.barcode, f])), [refFoods]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [f, l, g, m] = await Promise.all([
        supabase.from('foods').select('*'),
        selectAll(() => supabase.from('food_logs').select('*').order('ts', { ascending:false }).order('id')),
        supabase.from('nutrition_goals').select('*'),
        supabase.from('meals').select('*'),
      ]);
      if (cancelled) return;
      if (!f.error && f.data) setFoods(f.data.map(foodFromRow));
      if (!l.error && l.data) setLogs(l.data.map(foodLogFromRow));
      // Les repas sont arrivés après les autres tables : si la migration n'a pas
      // encore été passée, l'erreur est ignorée et le reste de la page marche.
      if (!m.error && m.data) setMeals(m.data.map(mealFromRow));
      // Les colonnes sont sur g.data, pas sur g (qui est la réponse { data, error }).
      // Les lire sur g rendait quatre null : les objectifs étaient bien enregistrés
      // en base, mais revenaient vides à chaque ouverture — et comme l'objet était
      // quand même là, `goalsSet` répondait « oui, ils sont réglés ».
      if (!g.error && g.data) setGoalRows(sortGoals(g.data.map(goalFromRow)));
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [userId]);

  /* ---- Écrire d'abord dans l'écran, envoyer ensuite -------------------------
     Attendre la base avant de refermer une page, c'est faire porter à
     l'utilisateur un aller-retour réseau qu'il n'a aucune raison de voir : ce
     qu'il vient de saisir est déjà connu, la base ne fait que le confirmer.
     L'état local est donc posé tout de suite et l'écriture part derrière.

     La contrepartie est qu'un échec n'a plus de « return » pour l'arrêter : il
     doit défaire ce qu'il a affiché ET le dire. Un échec muet serait pire que
     l'attente — c'est exactement ce qui laissait croire un objectif enregistré
     alors qu'il ne l'était pas. */
  const writeFailed = (what, error) => {
    console.error('tracklog: écriture refusée —', what, error);
    alert(`Impossible d'enregistrer ${what} : ${(error && error.message) || 'la base a refusé.'}`);
  };

  // Un produit scanné deux fois ne fait qu'une ligne : le code-barres est unique
  // par compte (index côté base), on met donc à jour la fiche existante.
  const saveFood = (food) => {
    const known = food.barcode ? foods.find(f => f.barcode === food.barcode) : null;
    const merged = known ? { ...known, ...food, id:known.id, createdAt:known.createdAt } : food;
    setFoods(s => known ? s.map(f => f.id === merged.id ? merged : f) : [merged, ...s]);
    supabase.from('foods').upsert(foodToRow(merged, userId)).then(({ error }) => {
      if (!error) return;
      setFoods(s => known ? s.map(f => f.id === merged.id ? known : f) : s.filter(f => f.id !== merged.id));
      writeFailed(`« ${merged.name} »`, error);
    });
    return merged;
  };
  const updateFood = (id, patch) => {
    const current = foods.find(f => f.id === id);
    if (!current) return null;
    const updated = { ...current, ...patch };
    setFoods(s => s.map(f => f.id === id ? updated : f));
    supabase.from('foods').update(foodToRow(updated, userId)).eq('id', id).then(({ error }) => {
      if (!error) return;
      setFoods(s => s.map(f => f.id === id ? current : f));
      writeFailed(`« ${current.name} »`, error);
    });
    return updated;
  };
  const removeFood = (id) => {
    const current = foods.find(f => f.id === id);
    setFoods(s => s.filter(f => f.id !== id));
    supabase.from('foods').delete().eq('id', id).then(({ error }) => {
      if (!error) return;
      if (current) setFoods(s => [current, ...s]);
      writeFailed('la suppression', error);
    });
  };

  /* Une ligne de journal peut pointer vers un item — c'est un simple raccourci
     vers sa fiche, jamais la source des valeurs (chaque ligne garde son propre
     instantané). Mais Postgres, lui, exige que ce pointeur désigne un item qui
     existe : un ingrédient venu d'une recherche Open Food Facts, ou d'un item
     oublié depuis, porte un `foodId` qui n'est dans aucune table, et toute
     l'insertion échouait sur la clé étrangère — un repas entier refusé pour un
     lien décoratif. On ne garde donc le lien que s'il mène quelque part. */
  const knownFoodId = (id) => (id && foods.some(f => f.id === id)) ? id : null;

  const addLog = (log) => {
    const l = { id: uid('fl_'), ts: Date.now(), unit:'g', ...log, foodId: knownFoodId(log.foodId) };
    setLogs(s => [l, ...s]);
    if (l.foodId) updateFood(l.foodId, { lastUsedAt: Date.now() });
    supabase.from('food_logs').insert(foodLogToRow(l, userId)).then(({ error }) => {
      if (!error) return;
      setLogs(s => s.filter(x => x.id !== l.id));
      writeFailed(`« ${l.name} »`, error);
    });
    return l;
  };
  const updateLog = (id, patch) => {
    const current = logs.find(l => l.id === id);
    if (!current) return;
    const updated = { ...current, ...patch };
    setLogs(s => s.map(l => l.id === id ? updated : l));
    supabase.from('food_logs').update(foodLogToRow(updated, userId)).eq('id', id).then(({ error }) => {
      if (!error) return;
      setLogs(s => s.map(l => l.id === id ? current : l));
      writeFailed(`« ${current.name} »`, error);
    });
  };
  const removeLog = (id) => {
    const current = logs.find(l => l.id === id);
    setLogs(s => s.filter(l => l.id !== id));
    supabase.from('food_logs').delete().eq('id', id).then(({ error }) => {
      if (!error) return;
      if (current) setLogs(s => [current, ...s]);
      writeFailed('la suppression', error);
    });
  };

  const toggleFavorite = (id) => {
    const f = foods.find(x => x.id === id);
    if (f) updateFood(id, { favorite: !f.favorite });
  };

  /* ---- Repas enregistrés ---- */
  const saveMeal = (meal) => {
    const m = { steps:[], items:[], source:'custom', favorite:false, portions:1,
                createdAt:Date.now(), lastUsedAt:null, ...meal,
                id: meal.id || uid('m_') };
    const known = meals.find(x => x.id === m.id) || null;
    setMeals(s => known ? s.map(x => x.id === m.id ? m : x) : [m, ...s]);
    supabase.from('meals').upsert(mealToRow(m, userId)).then(({ error }) => {
      if (!error) return;
      setMeals(s => known ? s.map(x => x.id === m.id ? known : x) : s.filter(x => x.id !== m.id));
      writeFailed(`le repas « ${m.name} »`, error);
    });
    return m;
  };
  // Un repas se met en favori exactement comme un aliment : ce sont deux items,
  // l'étoile ne peut pas vouloir dire deux choses.
  const toggleMealFavorite = (id) => {
    const m = meals.find(x => x.id === id);
    if (m) saveMeal({ ...m, favorite: !m.favorite });
  };
  const removeMeal = (id) => {
    const current = meals.find(m => m.id === id);
    setMeals(s => s.filter(m => m.id !== id));
    supabase.from('meals').delete().eq('id', id).then(({ error }) => {
      if (!error) return;
      if (current) setMeals(s => [current, ...s]);
      writeFailed('la suppression', error);
    });
  };
  // Verser un repas au journal : une ligne par ingrédient, comme si on les avait
  // ajoutés un à un — chacune reste corrigeable et supprimable seule ensuite.
  // `share` est la fraction de la recette réellement mangée (une demi-portion
  // d'une recette qui en fait quatre = 0.125) : elle pèse chaque ingrédient,
  // plutôt que d'ajouter une ligne « ×0,5 » que personne ne saurait relire.
  //
  // Les lignes partent en UNE insertion, pas une par ingrédient : une recette de
  // huit composants faisait huit allers-retours réseau à la suite avant de
  // rendre la main, et c'est ça qu'on sentait en refermant la page.
  const addMealToDay = (mealObj, day, mealSlot, share = 1, portions = null) => {
    const now = Date.now();
    /* Les lignes d'un même versement portent le même `groupId` : c'est ce qui
       fait d'elles un ensemble qu'on peut replier, supprimer ou re-doser d'un
       geste. Un identifiant NEUF à chaque fois — ajouter deux fois le même
       repas dans la journée fait deux ensembles, ce qui est bien ce qui s'est
       passé. Le nom est un instantané, comme les valeurs : renommer la recette
       plus tard ne réécrit pas l'histoire. */
    const groupId = uid('g_');
    const group = { groupId, groupName: mealObj.name || 'Repas',
                    groupQty: portions != null ? portions : share };
    const rows = (mealObj.items || [])
      .map(it => ({ it, grams: (Number(it.grams) || 0) * share }))
      .filter(x => x.grams > 0)
      .map(({ it, grams }, i) => ({
        id: uid('fl_'), ts: now + i, day, meal: mealSlot, foodId: knownFoodId(it.foodId),
        // Les valeurs se pèsent sur les grammes RÉELLEMENT versés, pas sur ceux
        // de la recette entière : `it` porte encore le poids du plat complet,
        // et l'oublier ici faisait une ligne de 250 g qui comptait pour 1 kg.
        name: it.name, brand:'', qty: grams, unit:'g', grams,
        nutriments: itemNutriments({ ...it, grams }),
        ...group,
      }));
    if (rows.length){
      setLogs(s => [...rows, ...s]);
      supabase.from('food_logs').insert(rows.map(l => foodLogToRow(l, userId))).then(({ error }) => {
        if (!error) return;
        const ids = new Set(rows.map(l => l.id));
        setLogs(s => s.filter(l => !ids.has(l.id)));
        writeFailed(`le repas « ${mealObj.name || 'sans nom'} »`, error);
      });
    }
    if (mealObj.id) saveMeal({ ...mealObj, lastUsedAt: now });
  };

  /* ---- Ce qu'on fait à un ensemble ------------------------------------------
     Supprimer le repas supprime tout le monde, et changer sa part change tout
     le monde : c'est la promesse du groupe. Le re-dosage se fait par un RAPPORT
     entre l'ancienne part et la nouvelle, appliqué aux lignes telles qu'elles
     sont — pas en repartant de la recette. La recette a pu être modifiée, ou
     supprimée, depuis ; les lignes, elles, portent leur instantané, et c'est
     lui qui fait foi (même règle que partout ailleurs dans le journal). */
  const removeGroup = (groupId) => {
    const before = logs.filter(l => l.groupId === groupId);
    if (!before.length) return;
    setLogs(s => s.filter(l => l.groupId !== groupId));
    supabase.from('food_logs').delete().eq('group_id', groupId).then(({ error }) => {
      if (!error) return;
      setLogs(s => [...before, ...s]);
      writeFailed(`le repas « ${before[0].groupName || 'sans nom'} »`, error);
    });
  };
  const setGroupQty = (groupId, qty) => {
    const before = logs.filter(l => l.groupId === groupId);
    if (!before.length) return;
    const from = Number(before[0].groupQty) || 1;
    const to = Number(qty) || 0;
    if (to <= 0) return removeGroup(groupId);       // zéro portion = ne l'avoir pas mangé
    const k = to / from;
    if (k === 1) return;
    const next = before.map(l => ({
      ...l, groupQty: to,
      qty: +(l.qty * k).toFixed(3), grams: +(l.grams * k).toFixed(3),
      nutriments: scaleNutriments(l.nutriments, 100 * k),   // « pour 100 » : ×k
    }));
    const byId = Object.fromEntries(next.map(l => [l.id, l]));
    setLogs(s => s.map(l => byId[l.id] || l));
    Promise.all(next.map(l =>
      supabase.from('food_logs').update(foodLogToRow(l, userId)).eq('id', l.id)
    )).then(res => {
      const err = res.find(r => r.error);
      if (!err) return;
      const prev = Object.fromEntries(before.map(l => [l.id, l]));
      setLogs(s => s.map(l => prev[l.id] || l));
      writeFailed('la part du repas', err.error);
    });
  };

  // Régler un objectif, c'est le poser À PARTIR d'un jour — celui qu'on
  // regardait en ouvrant la fenêtre. Les jours d'avant ne bougent pas ; ceux
  // d'après suivent, jusqu'à la prochaine consigne.
  const saveGoals = (g, fromDay) => {
    const day = fromDay || dayKey(Date.now());
    const before = goalRows;
    setGoalRows(rows => sortGoals([...rows.filter(r => r.fromDay !== day), { ...g, fromDay: day }]));
    supabase.from('nutrition_goals')
      .upsert(goalToRow(g, userId, day), { onConflict: 'user_id,from_day' })
      .then(({ error }) => {
        if (!error) return;
        setGoalRows(before);
        writeFailed('les objectifs', error);
      });
  };

  // Index jour → lignes, refait une seule fois par changement de log.
  const logsByDay = useMemo(() => {
    const m = {};
    for (const l of logs) (m[l.day] = m[l.day] || []).push(l);
    return m;
  }, [logs]);

  const totalsForDay = useCallback((dk) => sumNutriments((logsByDay[dk] || []).map(l => l.nutriments)), [logsByDay]);

  // La consigne qui s'applique à un jour : la dernière posée à cette date ou
  // avant. Rien avant elle → rien, et c'est aux valeurs par défaut de répondre.
  const goalsAt = useCallback((dk) => {
    let found = null;
    for (const g of goalRows){ if (g.fromDay <= dk) found = g; else break; }
    return found;
  }, [goalRows]);

  // Un objectif laissé vide retombe sur sa valeur par défaut plutôt que sur zéro :
  // régler ses calories sans toucher aux macros ne doit pas effacer les trois autres cibles.
  // Seules les 4 macros comptent pour « un objectif est réglé » — le poids et
  // les modes/ratios ne sont que la manière dont ces grammes ont été obtenus.
  const effectiveGoalsAt = useCallback((dk) => {
    const g = goalsAt(dk);
    const set = Object.fromEntries(
      FOOD_MACROS.map(m => m.key).filter(k => g && g[k] != null).map(k => [k, g[k]]));
    return { ...DEFAULT_GOALS, ...set };
  }, [goalsAt]);

  const goalsSetAt = useCallback(
    (dk) => { const g = goalsAt(dk); return !!g && FOOD_MACROS.some(m => g[m.key] != null); }, [goalsAt]);

  return { ready, foods, logs, logsByDay, meals, goalRows, goalsAt, effectiveGoalsAt, goalsSetAt,
           refFoods, refByBarcode,
           saveFood, updateFood, removeFood, toggleFavorite,
           saveMeal, removeMeal, addMealToDay, toggleMealFavorite,
           addLog, updateLog, removeLog, removeGroup, setGroupQty, saveGoals, totalsForDay };
}

/* ============================================================
   Analyse IA — le seul appel qui sort vers autre chose qu'Open
   Food Facts. La clé API vit dans une Edge Function Supabase
   (supabase/functions/analyse-repas) : le navigateur n'envoie
   que sa session, et ne reçoit que la décomposition.
   ============================================================ */
const ANALYSE_URL = `${SUPABASE_URL}/functions/v1/analyse-repas`;

// Les micros que l'app sait ranger. Ce qui revient de l'analyse est filtré sur
// cette liste plutôt que recopié tel quel : une clé inventée par le modèle
// n'aurait aucune ligne où s'afficher, et se promènerait dans les snapshots.
const AI_MICRO_KEYS = [...FOOD_DETAILS, ...FOOD_MICROS].map(d => d.key);

async function analyseRepas(description, { signal, image, mode } = {}){
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error('Session expirée — reconnecte-toi.');

  let r;
  try {
    r = await fetch(ANALYSE_URL, {
      method: 'POST',
      signal,
      headers: { 'Content-Type':'application/json', Authorization:`Bearer ${token}`, apikey: SUPABASE_ANON_KEY },
      // La photo voyage en base64 dans le même corps que la description — une
      // seule requête, le modèle voit les deux ensemble plutôt que de recouper
      // deux réponses séparées.
      body: JSON.stringify({ description, ...(image ? { image } : {}), ...(mode ? { mode } : {}) }),
    });
  } catch(e){
    if (e.name === 'AbortError') throw e;
    throw new Error("Service d'analyse injoignable (réseau, ou fonction non déployée).");
  }

  let body = null;
  try { body = await r.json(); } catch {}
  if (!r.ok){
    // 404 = la fonction n'existe pas encore côté Supabase : c'est le cas au
    // premier lancement, et le message doit le dire plutôt que « erreur 404 ».
    if (r.status === 404) throw new Error("La fonction d'analyse n'est pas déployée sur ce projet Supabase.");
    throw new Error((body && body.error) || `Le service d'analyse a répondu ${r.status}.`);
  }

  // Les valeurs du modèle sont pour 100 g ; on les range dans la même forme que
  // tout le reste de la page, pour que l'éditeur d'ingrédients n'ait rien à savoir
  // de leur provenance.
  const items = (body.ingredients || []).map(ing => mkItem({
    name: String(ing.nom || '').trim() || 'Ingrédient',
    grams: Math.max(0, Number(ing.grammes) || 0),
    note: String(ing.hypothese || '').trim(),
    per100: {
      kcal: Number(ing.kcal) || 0,
      protein: Number(ing.proteines) || 0,
      carbs: Number(ing.glucides) || 0,
      fat: Number(ing.lipides) || 0,
      // Le mode approfondi rend en plus les micros, dans les mêmes unités que
      // le reste de l'app (g pour le détail, mg/µg pour les micros) : ils se
      // rangent donc dans le même `per100`, et se mettent à l'échelle du poids
      // comme les macros sans que rien d'autre ait à savoir d'où ils viennent.
      ...Object.fromEntries(AI_MICRO_KEYS
        .filter(k => ing.micros && Number(ing.micros[k]) > 0)
        .map(k => [k, Number(ing.micros[k])])),
    },
  }));
  return { plat: body.plat || '', items, marge: body.marge || '', question: body.question || '',
           sources: Array.isArray(body.sources) ? body.sources : [] };
}

/* ============================================================
   Page Food
   ============================================================ */
/* @atelier page — La page Food et ses sous-écrans. */
function FoodPage({ store, sub, onSub }){
  const [addOpen, setAddOpen] = useState(null);      // { meal, day } | null
  // Un aliment ne se corrige pas après coup : ce qu'on garde est la fiche
  // telle qu'elle vient de Ciqual, d'Open Food Facts ou de sa création. Il n'y
  // a donc qu'un brouillon de création, jamais d'édition en cours.
  const [newFood, setNewFood] = useState(null);
  // Régler des objectifs se fait toujours DEPUIS un jour : celui qu'on
  // regardait. C'est cette date qui devient la prise d'effet, donc on la garde
  // plutôt qu'un simple booléen ouvert/fermé.
  const [goalsDay, setGoalsDay] = useState(null);
  const [mealDraft, setMealDraft] = useState(null);   // repas en cours de création/édition
  const [day, setDay] = useState(() => dayKey(Date.now()));

  return (
    <div>
      <div className="log-subnav">
        <Segmented size="compact">
          <button className={sub==='jour'?'on':''} onClick={()=>onSub('jour')}>Jour</button>
          <button className={sub==='vues'?'on':''} onClick={()=>onSub('vues')}>Vues</button>
        </Segmented>
      </div>

      {!store.ready ? (
        <div className="empty"><span className="em-serif">Chargement…</span></div>
      ) : sub === 'jour' ? (
        <FoodDayView
          store={store} day={day} onDay={setDay}
          onAdd={(meal)=>setAddOpen({ meal, day })}
          onGoals={(d)=>setGoalsDay(d || dayKey(Date.now()))}
          onNewMeal={(draft)=>setMealDraft(draft)}
        />
      ) : (
        /* Plus d'onglet « Aliments » : ce qui est à soi se gère dans la page
           d'ajout, onglet « Mes items » — c'est là qu'on le cherche pour s'en
           servir, et une seconde liste ailleurs demandait de retenir laquelle
           des deux savait quoi. */
        <FoodVuesView store={store} />
      )}

      <FoodSources />

      {addOpen && (
        <AddFoodModal
          store={store}
          day={addOpen.day}
          meal={addOpen.meal}
          onClose={()=>setAddOpen(null)}
          onNeedsFood={(draft)=>{ setAddOpen(null); setNewFood(draft); }}
        />
      )}
      {newFood && (
        <FoodEditModal
          food={newFood}
          onClose={()=>setNewFood(null)}
          onSave={(f)=>{ store.saveFood(f); setNewFood(null); }}
        />
      )}
      {goalsDay && (
        <GoalsModal
          // effectiveGoalsAt ne porte que les 4 grammes (avec repli sur les
          // valeurs par défaut) ; le mode/ratio/poids qui ont produit ces
          // grammes ne vivent que sur la consigne — la modale a besoin des
          // deux : les grammes pour afficher quelque chose de sensé la
          // première fois, et le mode/ratio pour se rouvrir tel qu'on l'a laissé.
          goals={{ ...store.effectiveGoalsAt(goalsDay), ...(store.goalsAt(goalsDay) || {}) }}
          isSet={store.goalsSetAt(goalsDay)}
          fromDay={goalsDay}
          onClose={()=>setGoalsDay(null)}
          onSave={(g)=>{ store.saveGoals(g, goalsDay); setGoalsDay(null); }}
        />
      )}
      {mealDraft && (
        <MealEditModal
          /* Le brouillon est passé tel quel, id ou pas : un repas fabriqué à
             partir d'une sélection de la journée arrive avec ses ingrédients
             déjà pesés, et `meal={null}` les aurait jetés. C'est l'existence en
             base, pas l'existence d'un id, qui décide s'il y a quelque chose à
             supprimer. */
          meal={mealDraft}
          store={store}
          onClose={()=>setMealDraft(null)}
          onSave={(m)=>{ store.saveMeal({ ...mealDraft, ...m }); setMealDraft(null); }}
          onDelete={store.meals.some(m => m.id === mealDraft.id)
            ? ()=>{ store.removeMeal(mealDraft.id); setMealDraft(null); } : null}
        />
      )}
    </div>
  );
}

/* ---- Les sources ----------------------------------------------------------
   Aucune valeur affichée dans cette page ne vient de nulle part : soit d'une
   fiche Open Food Facts, soit d'un aliment saisi à la main. Les liens sont là
   pour pouvoir aller vérifier la fiche d'origine plutôt que nous croire.     */
/* @atelier organisme — Le crédit des sources de données nutritionnelles, imposé par leurs licences. */
function FoodSources(){
  return (
    <div className="fd-sources">
      {/* Le crédit reste écrit — la licence d'Open Food Facts le demande, et il
          tient sur une ligne. Ce qui passe derrière la bulle, c'est ce qui
          l'explique : quinze lignes de texte au bas de chaque journée se
          lisaient une fois et encombraient ensuite. Les bulles sont posées
          `always` : elles ne portent pas une explication de réglage, elles
          portent l'attribution elle-même. */}
      <span className="fd-src-credit serif">
        Open Food Facts <span className="fd-src-lic mono">ODbL</span>
        <InfoBubble title="Open Food Facts" always>
          Les produits scannés et cherchés viennent d'<a href={OFF_FR} target="_blank" rel="noopener noreferrer">Open
          Food Facts</a>, base collaborative et ouverte (licence ODbL) — les valeurs y sont saisies par ses
          contributeurs, donc parfois incomplètes ou fausses. Chaque produit garde son lien « ↗ » vers sa
          fiche d'origine ; une fiche qui ne te convient pas s'oublie, et l'onglet Créer fabrique la tienne.
        </InfoBubble>
      </span>
      <span className="fd-src-credit serif">
        Ciqual 2025 — ANSES <span className="fd-src-lic mono">Licence Ouverte</span>
        <InfoBubble title="Table Ciqual" always>
          Les aliments simples — ceux qui n'ont pas d'étiquette : un blanc de poulet, une pomme de terre,
          des framboises — viennent de la <b>table Ciqual 2025</b> de l'ANSES, livrée avec l'app et
          consultable hors ligne : 3 341 aliments français, crus et cuits, avec leurs micronutriments.
          Ce sont des moyennes de référence, pas un produit précis : le poulet que tu as acheté n'est pas
          exactement celui-là, mais l'ordre de grandeur est juste.
        </InfoBubble>
      </span>
      <span className="fd-src-credit serif">
        Liens
        <InfoBubble title="Liens" always>
          <span className="fd-source-links mono">
            <a href="https://ciqual.anses.fr/" target="_blank" rel="noopener noreferrer">table ciqual ↗</a>
            <a href={OFF_FR} target="_blank" rel="noopener noreferrer">fr.openfoodfacts.org ↗</a>
            <a href={OFF_SEARCH} target="_blank" rel="noopener noreferrer">moteur de recherche ↗</a>
            <a href="https://openfoodfacts.github.io/openfoodfacts-server/api/" target="_blank" rel="noopener noreferrer">l'API utilisée ↗</a>
            <a href="https://world.openfoodfacts.org/data" target="_blank" rel="noopener noreferrer">la base complète ↗</a>
          </span>
        </InfoBubble>
      </span>
    </div>
  );
}

/* ---- Jour ----------------------------------------------------------------- */
// Les lignes d'un jour, dans l'ordre où la page les montre.
const dayLogsOf = (store, day) => store.logsByDay[day] || [];

/* @atelier page — La journée alimentaire : les quatre repas et leurs lignes. */
function FoodDayView({ store, day, onDay, onAdd, onGoals, onNewMeal }){
  const [showMicros, setShowMicros] = useState(false);
  const [editLog, setEditLog] = useState(null);
  /* ---- Sélectionner plusieurs lignes ---------------------------------------
     Un mode, pas une case sur chaque ligne : une case permanente ajouterait du
     bruit à un journal qu'on lit dix fois par jour pour un geste qu'on fait
     rarement. Tant qu'il est éteint, la journée se comporte exactement comme
     avant ; allumé, taper une ligne la coche au lieu de l'ouvrir, et le
     glisser-supprimer se met en retrait — deux gestes destructeurs sur la même
     surface se marcheraient dessus. */
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [copyOpen, setCopyOpen] = useState(false);
  const selCount = sel.size;
  const toggleSel = (id) => setSel(s => {
    const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n;
  });
  // L'en-tête d'un repas coche ou décoche tout le monde d'un coup : c'est ce
  // que « prendre ce repas » veut dire quand on sélectionne.
  const toggleRows = (rows) => setSel(s => {
    const n = new Set(s);
    const all = rows.every(l => n.has(l.id));
    for (const l of rows) all ? n.delete(l.id) : n.add(l.id);
    return n;
  });
  const stopSel = () => { setSel(new Set()); setSelecting(false); };
  const selected = useMemo(() => dayLogsOf(store, day).filter(l => sel.has(l.id)), [store.logs, day, sel]);

  const deleteSelected = () => {
    if (!selCount) return;
    if (!confirm(`Supprimer ${selCount} ligne${selCount > 1 ? 's' : ''} du journal ?`)) return;
    for (const l of selected) store.removeLog(l.id);
    stopSel();
  };
  /* Copier ailleurs : de nouvelles lignes, avec leur instantané tel quel — on
     copie ce qui a été mangé, pas un lien vers une fiche qui pourrait changer.
     Un ensemble copié reste un ensemble, sous un identifiant NEUF : c'est un
     autre repas pris un autre jour, pas le même vu deux fois. */
  const copySelected = ({ day: toDay, meal: toMeal }) => {
    const remap = {};
    for (const l of selected){
      const g = l.groupId ? (remap[l.groupId] = remap[l.groupId] || uid('g_')) : null;
      // Les propriétés recopiées une à une, et surtout pas un `{ id, ts, ...rest }` :
      // dans un fichier chargé après app.ui.jsx, un reste d'objet écrase le
      // `_excluded` de Babel et fait recopier ses propres propriétés sur le
      // <div> de `Segmented` (voir le piège du reste d'objet dans pieges.md).
      // `id` et `ts` sont simplement omis — `addLog` les pose lui-même, et un
      // `undefined` explicite les écraserait par du vide.
      store.addLog({
        day: toDay, meal: toMeal, groupId: g,
        groupName: l.groupName, groupQty: l.groupQty,
        foodId: l.foodId, name: l.name, brand: l.brand,
        qty: l.qty, unit: l.unit, grams: l.grams, nutriments: l.nutriments,
      });
    }
    setCopyOpen(false); stopSel();
  };
  /* En faire un repas : les lignes deviennent des ingrédients. Une ligne porte
     ses valeurs en absolu, un ingrédient les porte POUR 100 g — la conversion
     se fait ici, sinon la recette dirait n'importe quoi dès qu'on change un
     poids. Le brouillon n'est pas enregistré : l'éditeur s'ouvre, on décide. */
  /* Ce qu'une ligne reçoit, selon le mode. Écrit une fois : les deux endroits
     qui rendent des lignes (les quatre repas, et « Autre ») doivent se
     comporter exactement pareil. */
  const rowProps = (l) => selecting
    ? { selecting: true, selected: sel.has(l.id), onToggle: ()=>toggleSel(l.id) }
    : { onEdit: ()=>setEditLog(l), onDelete: ()=>store.removeLog(l.id) };

  const mealFromSelected = () => {
    const items = selected.filter(l => l.grams > 0).map(l => mkItem({
      name: l.name, grams: l.grams, foodId: l.foodId || null,
      per100: scaleNutriments(l.nutriments, (100 / l.grams) * 100),
    }));
    if (!items.length) return;
    stopSel();
    onNewMeal({ id: uid('m_'), name:'', items, steps:[], source:'custom',
                favorite:false, portions:1, createdAt: Date.now(), lastUsedAt: null });
  };
  const dayLogs = store.logsByDay[day] || [];
  const totals = useMemo(() => sumNutriments(dayLogs.map(l => l.nutriments)), [dayLogs]);
  const goals = store.effectiveGoalsAt(day);
  const today = dayKey(Date.now());
  const isToday = day === today;

  const byMeal = useMemo(() => {
    const m = {};
    for (const meal of MEALS) m[meal.id] = [];
    m.autre = [];
    for (const l of dayLogs) (m[l.meal] || m.autre).push(l);
    for (const k in m) m[k].sort((a,b) => a.ts - b.ts);
    return m;
  }, [dayLogs]);

  return (
    <div className="fd-day">
      <div className="fd-datebar">
        <button className="icon-btn cal-nav" onClick={()=>onDay(shiftDayKey(day,-1))} aria-label="Jour précédent">‹</button>
        <div className="fd-date">
          <span className="fd-date-main">{dayLabel(dayKeyToTs(day))}</span>
          <span className="fd-date-sub mono">{day}</span>
        </div>
        <button className="icon-btn cal-nav" onClick={()=>onDay(shiftDayKey(day,1))} disabled={isToday} aria-label="Jour suivant">›</button>
        {!isToday && <button className="de-today" onClick={()=>onDay(today)}>Aujourd'hui</button>}
      </div>

      {/* Les calories prennent toute la largeur — c'est le chiffre qu'on vient
          lire — et les trois macros se partagent la ligne suivante. L'engrenage
          n'est que sur la carte calories : il ouvre les objectifs des quatre,
          alors le poser sur chacune répéterait la même porte quatre fois. */}
      <div className="fd-totals">
        {FOOD_MACROS.map(m => {
          const v = totals[m.key] || 0;
          const goal = goals[m.key] || 0;
          const pct = goal > 0 ? Math.min(100, (v / goal) * 100) : 0;
          const bad = kcalOverrun(m.key, v, goal);
          const lead = m.key === 'kcal';
          const amount = (n) => lead ? `${fmtNum(n, 0)} kcal` : `${fmtMacro(n)}g`;
          return (
            <div className={`fd-total ${lead?'lead':''} ${bad?'bad':''}`} key={m.key}>
              <span className="fd-total-head">
                {/* Le nom porte la couleur de sa macro, comme le nom d'un tracker
                    porte la sienne : la jauge ne la montre qu'une fois remplie,
                    et une journée à zéro n'apprendrait rien. */}
                <span className="fd-total-label" style={{color:m.color}}>{m.label}</span>
                {lead && (
                  <button className="icon-btn chart-edit-btn" onClick={()=>onGoals(day)}
                          aria-label="Régler les objectifs" title="Régler les objectifs">
                    <GearIcon />
                  </button>
                )}
              </span>
              <span className="fd-total-v">
                {lead ? fmtNum(v, 0) : fmtMacro(v)}
                <span className="u">{m.unit}</span>
              </span>
              <span className="fd-meter"><span className={`fd-fill ${bad?'over':''}`} style={{width:`${pct}%`, background:m.color}} /></span>
              {/* Ce qu'il reste, pas ce qu'on a mangé : le chiffre au-dessus dit
                  déjà ce qui est passé, et la question qu'on se pose devant un
                  frigo est « combien puis-je encore ». Au-delà de la cible, la
                  ligne dit le dépassement plutôt qu'un « 0 restant » qui
                  cacherait de combien on est parti trop loin. */}
              <span className="fd-total-goal mono">
                {goal > 0
                  ? (v > goal
                      ? `${amount(v - goal)} de trop sur ${amount(goal)}`
                      : `${amount(goal - v)} restant sur ${amount(goal)}`)
                  : 'sans objectif'}
              </span>
            </div>
          );
        })}
      </div>

      {!store.goalsSetAt(day) && (
        <p className="fd-note serif">
          Objectifs par défaut, à ajuster : <button className="fd-link" onClick={()=>onGoals(day)}>régler mes objectifs</button>.
        </p>
      )}

      {/* Le bouton principal de la page n'est plus « scanner » : le scan est une
          façon d'ajouter parmi quatre, pas la porte d'entrée. Il ouvre l'ajout,
          qui range les quatre dans le même endroit. */}
      <div className="fd-scan-cta">
        <button className="fd-primary" onClick={()=>onAdd(defaultMealForNow())}>
          <PlusIcon />
          Ajouter
        </button>
      </div>

      {/* L'entrée du mode sélection : un lien discret, à côté de rien. Un
          bouton plein l'aurait mis au même niveau qu'« Ajouter », alors qu'on
          s'en sert cent fois moins souvent. */}
      {dayLogs.length > 0 && !selecting && (
        <div className="fd-sel-entry">
          <button className="fd-link" onClick={()=>setSelecting(true)}>Sélectionner</button>
        </div>
      )}

      {MEALS.map(meal => {
        const rows = byMeal[meal.id] || [];
        const kcal = rows.reduce((s, l) => s + (l.nutriments.kcal || 0), 0);
        return (
          /* Une carte par repas, comme partout ailleurs dans l'app : les quatre
             moments de la journée sont quatre choses distinctes, et un simple
             titre suivi de lignes les laissait couler les uns dans les autres. */
          <div className="card fd-card fd-meal" key={meal.id}>
            <div className="fd-meal-head">
              <p className="section-label" style={{margin:0}}>{meal.label}</p>
              <span className="fd-meal-kcal mono">{rows.length ? `${fmtNum(kcal,0)} kcal` : '—'}</span>
            </div>
            {groupBlocks(rows).map(b => b.kind === 'row' ? (
              <FoodLogRow key={b.row.id} log={b.row} {...rowProps(b.row)} />
            ) : (
              <FoodGroupBlock key={b.id} group={b}
                onQty={selecting ? null : (q)=>store.setGroupQty(b.id, q)}
                onDelete={selecting ? null : ()=>store.removeGroup(b.id)}
                selecting={selecting}
                selected={b.rows.every(l => sel.has(l.id))}
                onToggle={()=>toggleRows(b.rows)}>
                {b.rows.map(l => <FoodLogRow key={l.id} log={l} {...rowProps(l)} />)}
              </FoodGroupBlock>
            ))}
            <button className="fd-add" onClick={()=>onAdd(meal.id)}>+ Ajouter</button>
          </div>
        );
      })}

      {(byMeal.autre || []).length > 0 && (
        <div className="card fd-card fd-meal">
          <div className="fd-meal-head"><p className="section-label" style={{margin:0}}>Autre</p></div>
          {groupBlocks(byMeal.autre).map(b => b.kind === 'row' ? (
            <FoodLogRow key={b.row.id} log={b.row} {...rowProps(b.row)} />
          ) : (
            <FoodGroupBlock key={b.id} group={b}
              onQty={selecting ? null : (q)=>store.setGroupQty(b.id, q)}
              onDelete={selecting ? null : ()=>store.removeGroup(b.id)}
              selecting={selecting}
              selected={b.rows.every(l => sel.has(l.id))}
              onToggle={()=>toggleRows(b.rows)}>
              {b.rows.map(l => <FoodLogRow key={l.id} log={l} {...rowProps(l)} />)}
            </FoodGroupBlock>
          ))}
        </div>
      )}

      {/* Collée en bas tant que le mode dure : les lignes à cocher peuvent être
          n'importe où dans la page, les actions doivent rester sous le pouce. */}
      {selecting && <div className="fd-selbar-space" aria-hidden="true" />}
      {selecting && (
        <div className="fd-selbar">
          <span className="fd-selbar-n mono">{selCount || 'aucune'} {selCount > 1 ? 'lignes' : 'ligne'}</span>
          <div className="fd-selbar-acts">
            <button className="period-arch go" disabled={!selCount} onClick={()=>setCopyOpen(true)}>Copier</button>
            <button className="period-arch go" disabled={!selCount} onClick={mealFromSelected}>En faire un repas</button>
            <button className="period-arch" disabled={!selCount} onClick={deleteSelected}>Supprimer</button>
            <button className="period-arch go" onClick={stopSel}>Terminé</button>
          </div>
        </div>
      )}

      {copyOpen && (
        <CopyToModal day={day} onClose={()=>setCopyOpen(false)} onSubmit={copySelected} n={selCount} />
      )}

      <div className="fd-micros-block">
        <button className="fd-link" onClick={()=>setShowMicros(v=>!v)}>
          {showMicros ? 'Masquer' : 'Voir'} le détail et les micronutriments
        </button>
        {showMicros && <MicroPanel totals={totals} />}
      </div>

      {editLog && (
        <QuantityModal
          title="Modifier la quantité"
          food={foodForLog(store, editLog)}
          initialQty={editLog.qty}
          initialUnit={editLog.unit}
          initialMeal={editLog.meal}
          /* Seulement si la ligne pointe encore vers un item : régler la
             portion d'un aliment oublié n'aurait nulle part où atterrir. */
          onServing={editLog.foodId && store.foods.some(f => f.id === editLog.foodId)
            ? (g)=>store.saveFood({ ...store.foods.find(f => f.id === editLog.foodId), servingG: g })
            : null}
          onClose={()=>setEditLog(null)}
          onDelete={()=>{ store.removeLog(editLog.id); setEditLog(null); }}
          onSubmit={({ qty, unit, grams, meal, nutriments })=>{
            store.updateLog(editLog.id, { qty, unit, grams, meal, nutriments });
            setEditLog(null);
          }}
        />
      )}
    </div>
  );
}

// Le repas proposé par défaut selon l'heure — un raccourci, jamais un verrou.
function defaultMealForNow(){
  const h = new Date().getHours();
  if (h < 11) return 'matin';
  if (h < 15) return 'midi';
  if (h < 18) return 'collation';
  return 'soir';
}

// Une ligne de log garde son propre snapshot : si l'aliment a été supprimé de la
// bibliothèque, on reconstruit un aliment « pour 100 » à partir de ce snapshot.
function foodForLog(store, log){
  const known = log.foodId ? store.foods.find(f => f.id === log.foodId) : null;
  if (known) return known;
  const per100 = scaleNutriments(log.nutriments, log.grams > 0 ? (100 / log.grams) * 100 : 100);
  return { id:log.foodId || 'orphan', name:log.name, brand:log.brand, basis:log.unit === 'ml' ? 'ml' : 'g',
           // Une portion valait 100 g en interne dans l'ancienne saisie à la main :
           // sans ça, rouvrir une telle ligne donnerait une quantité nulle.
           servingG: log.unit === 'portion' ? 100 : null,
           nutriments: log.grams > 0 ? per100 : {}, source:'custom' };
}

/* Glisser vers la droite pour supprimer -------------------------------------
     Un geste, pas trois taps (ouvrir la fenêtre, viser Supprimer, confirmer).
     Le rouge est DERRIÈRE la ligne et se découvre à mesure qu'elle s'écarte :
     on voit ce qui va arriver pendant qu'on le fait, et lâcher avant le seuil
     la remet en place — le geste s'annule tout seul.

     Trois précautions :
       · `touch-action:pan-y` : tant qu'on n'a pas décidé que le geste est
         horizontal, le doigt doit encore pouvoir faire défiler la page.
       · La direction se décide au bout de 8 px, en comparant les deux axes.
         Décider plus tôt volerait un défilement à chaque effleurement.
       · Un glisser ne doit pas ouvrir la fenêtre d'édition au relâchement,
         d'où le même garde-fou que les pastilles du rail (`moved`).

   Un hook et pas un composant : une ligne et l'en-tête d'un repas se
   supprimeront du même geste sans partager leur mise en page. */
/* @atelier technique — Le glisser-supprimer d’une ligne. */
function useSwipeAway(onDelete){
  const [dx, setDx] = useState(0);
  const [out, setOut] = useState(false);
  const g = useRef({ x:0, y:0, w:1, axis:null, moved:false });

  const down = (e) => {
    if (!onDelete) return;
    const el = e.currentTarget;
    g.current = { x:e.clientX, y:e.clientY, w:el.offsetWidth || 1, axis:null, moved:false };
  };
  const move = (e) => {
    if (!onDelete || out) return;
    const s = g.current;
    const ddx = e.clientX - s.x, ddy = e.clientY - s.y;
    if (!s.axis){
      if (Math.abs(ddx) < 8 && Math.abs(ddy) < 8) return;
      s.axis = Math.abs(ddx) > Math.abs(ddy) ? 'x' : 'y';
      if (s.axis === 'x') e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (s.axis !== 'x') return;
    s.moved = true;
    // Vers la droite seulement, et jamais au-delà de sa propre largeur.
    setDx(Math.max(0, Math.min(ddx, s.w)));
  };
  const up = (e) => {
    if (!onDelete) return;
    const s = g.current;
    if (s.axis === 'x'){
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
      if (dx > s.w * 0.42){ setOut(true); setDx(s.w); setTimeout(onDelete, 220); return; }
    }
    setDx(0);
  };

  return {
    out,
    // Ce qu'on pose sur l'élément qui glisse…
    handlers: { onPointerDown:down, onPointerMove:move, onPointerUp:up, onPointerCancel:up },
    style: { transform: dx ? `translateX(${dx}px)` : undefined,
             transition: dx && !out ? 'none' : undefined },
    // …et le garde-fou du clic.
    tap: (fn) => () => { if (!g.current.moved) fn(); },
  };
}

// Le rouge qui se découvre derrière ce qui glisse.
/* @atelier atome — Le fond rouge découvert en glissant une ligne vers la gauche. */
const SwipeDel = () => (
  <span className="fd-row-del" aria-hidden="true"><TrashIcon size={13} /> Supprimer</span>
);

/* Une ligne de journal : la ligne entière ouvre sa fenêtre de modification, et
   c'est là-dedans qu'on la supprime. Deux mots d'action au bout de chaque ligne
   répétaient « modifier » et « suppr. » autant de fois qu'il y avait de lignes,
   pour un geste qu'on fait rarement. */
/* @atelier organisme — Une portion mangée : son nom, ses macros, et le glisser-supprimer. */
function FoodLogRow({ log, onEdit, onDelete, selecting = false, selected = false, onToggle }){
  const n = log.nutriments || {};
  const sw = useSwipeAway(onDelete);
  return (
    <div className={`fd-row-swipe ${sw.out ? 'gone' : ''}`}>
      {/* Pas de rouge derrière une ligne qu'on coche : le glisser est en
          retrait pendant la sélection, et le fond translucide de l'état choisi
          l'aurait laissé transparaître. */}
      {!selecting && <SwipeDel />}
    <button className={`fd-row ${selecting ? 'picking' : ''} ${selected ? 'picked' : ''}`}
      title={selecting ? 'Choisir cette ligne' : 'Modifier cette ligne'}
      aria-pressed={selecting ? selected : undefined}
      style={sw.style} {...(selecting ? {} : sw.handlers)}
      onClick={selecting ? onToggle : sw.tap(onEdit)}>
      {selecting && <span className="fd-tick" aria-hidden="true">{selected ? '✓' : ''}</span>}
      <span className="fd-row-main">
        <span className="fd-row-name">{log.name}</span>
        {log.brand && <span className="fd-row-brand">{log.brand}</span>}
        {log.unit !== UNIT_NONE && (
          <span className="fd-row-qty mono">{fmtNum(log.qty, 1)} {log.unit === 'portion' ? (log.qty > 1 ? 'portions' : 'portion') : log.unit}</span>
        )}
      </span>
      <span className="fd-row-macros mono">
        <span>{fmtMacro(n.protein)}<i>P</i></span>
        <span>{fmtMacro(n.carbs)}<i>G</i></span>
        <span>{fmtMacro(n.fat)}<i>L</i></span>
      </span>
      <span className="fd-row-kcal">{fmtNum(n.kcal, 0)}<i>kcal</i></span>
    </button>
    </div>
  );
}

/* ---- Un repas versé dans la journée ---------------------------------------
   Ses lignes restent des lignes de journal ordinaires — corrigeables et
   supprimables une par une, chacune avec son instantané. Ce qui change est
   qu'on peut aussi les prendre ENSEMBLE : les replier, les supprimer d'un coup,
   ou changer la part mangée, ce qui repèse tout le monde.

   Pas de tabulation : décaler les lignes vers la droite les sortirait de
   l'alignement des colonnes de macros, et il faudrait relire deux grilles au
   lieu d'une. C'est un filet vertical à gauche qui dit l'appartenance — le même
   procédé que le cadre d'une bulle d'explication, et il tient à n'importe
   quelle profondeur si un jour un repas en contient un autre. */
/* @atelier organisme — Les lignes d’un repas versé d’un coup, repliables et re-dosables comme un tout. */
function FoodGroupBlock({ group, children, onQty, onDelete, selecting = false, selected = false, onToggle }){
  const [open, setOpen] = useState(true);
  const sw = useSwipeAway(onDelete);
  const kcal = group.rows.reduce((s, l) => s + (l.nutriments.kcal || 0), 0);
  const n = group.rows.length;
  const q = Number(group.qty) || 0;
  return (
    <div className={`fd-group ${open ? 'open' : ''}`}>
      <div className={`fd-row-swipe ${sw.out ? 'gone' : ''}`}>
        {!selecting && <SwipeDel />}
        <button className={`fd-row fd-group-head ${selecting ? 'picking' : ''} ${selected ? 'picked' : ''}`}
                style={sw.style} {...(selecting ? {} : sw.handlers)}
                onClick={selecting ? onToggle : sw.tap(()=>setOpen(o=>!o))}
                aria-expanded={selecting ? undefined : open}
                title={selecting ? 'Choisir tout le repas' : (open ? 'Replier le repas' : 'Dérouler le repas')}>
          {selecting && <span className="fd-tick" aria-hidden="true">{selected ? '✓' : ''}</span>}
          <span className="fd-row-main">
            {!selecting && <span className="fd-group-caret" aria-hidden="true"><ChevronDown /></span>}
            <span className="fd-row-name">{group.name}</span>
            <span className="fd-row-qty mono">
              {q ? `${fmtNum(q, q % 1 ? 1 : 0)} portion${q > 1 ? 's' : ''} · ` : ''}
              {n} ingrédient{n > 1 ? 's' : ''}
            </span>
          </span>
          {/* La part se règle au bout de la ligne, pas dans une fenêtre : c'est
              le seul réglage d'un ensemble, il n'a pas besoin d'une page. */}
          <span className="fd-row-kcal">{fmtNum(kcal, 0)}<i>kcal</i></span>
        </button>
      </div>
      {open && (
        <div className="fd-group-body">
          {children}
          {onQty && (
            <div className="fd-group-foot">
              <span className="fd-group-lab">Portions</span>
              <div className="fd-group-qty">
                <button type="button" className="icon-btn sm" aria-label="Une portion de moins"
                        onClick={()=>onQty(Math.max(0, +(q - 0.5).toFixed(2)))}>−</button>
                <span className="mono">{fmtNum(q, q % 1 ? 1 : 0)}</span>
                <button type="button" className="icon-btn sm" aria-label="Une portion de plus"
                        onClick={()=>onQty(+(q + 0.5).toFixed(2))}>+</button>
              </div>
              <span className="tc-empty-note">chaque ingrédient suit</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* Copier une sélection ailleurs. Deux questions et pas une de plus : quel
   jour, quel repas. Le jour se choisit dans un champ de date natif — c'est un
   saut ponctuel vers une date quelconque, pas une navigation, et sortir le
   calendrier de l'Historique ici serait deux fois plus de page pour la même
   réponse. */
/* @atelier modale — Copier des lignes vers un autre jour ou un autre repas. */
function CopyToModal({ day, n, onClose, onSubmit }){
  const [toDay, setToDay] = useState(day);
  const [toMeal, setToMeal] = useState(defaultMealForNow());
  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal fd-modal" onClick={e=>e.stopPropagation()} style={{maxWidth:420}}>
        <h2>Copier ailleurs</h2>
        <div className="modal-sub">
          {n} ligne{n > 1 ? 's' : ''} — les valeurs partent telles quelles, l'original reste.
        </div>
        <div className="field">
          <label>Jour</label>
          <input type="date" className="range-custom-date" value={toDay}
                 onChange={e=>setToDay(e.target.value || day)} />
        </div>
        <div className="field" style={{borderBottom:'none'}}>
          <label>Repas</label>
          <Segmented size="small" scrollx>
            {MEALS.map(m => (
              <button key={m.id} className={toMeal===m.id?'on':''} onClick={()=>setToMeal(m.id)}>{m.label}</button>
            ))}
          </Segmented>
        </div>
        <div className="modal-actions">
          <button className="ghost" onClick={onClose}>Annuler</button>
          <button className="primary" onClick={()=>onSubmit({ day: toDay, meal: toMeal })}>Copier</button>
        </div>
      </div>
    </div>
  );
}

/* Les lignes d'une carte de repas, rangées en blocs : soit une ligne seule,
   soit un ensemble et ses lignes. L'ordre suit celui d'arrivée — un ensemble se
   place là où sa première ligne se serait trouvée, donc rien ne saute. */
function groupBlocks(rows){
  const out = [], seen = {};
  for (const l of rows){
    if (!l.groupId){ out.push({ kind:'row', row:l }); continue; }
    if (seen[l.groupId]){ seen[l.groupId].rows.push(l); continue; }
    const block = { kind:'group', id:l.groupId, name:l.groupName || 'Repas',
                    qty:l.groupQty, rows:[l] };
    seen[l.groupId] = block;
    out.push(block);
  }
  return out;
}

// Détail réglementaire + micros, avec le % du repère journalier européen quand
// on en a un. Rien n'est inventé : ce qui manque sur l'étiquette reste vide.
/* @atelier organisme — Les micronutriments d’une journée, en regard des apports de référence. */
function MicroPanel({ totals }){
  const details = FOOD_DETAILS.filter(d => totals[d.key] != null);
  const micros = FOOD_MICROS.filter(m => totals[m.key] != null);
  if (!details.length && !micros.length){
    return (
      <p className="fd-note serif">
        Rien à afficher : les produits d'aujourd'hui ne portent pas ce détail.
        C'est la limite d'Open Food Facts — un aliment saisi à la main peut, lui, tout porter.
      </p>
    );
  }
  return (
    <div className="fd-micros">
      {details.map(d => (
        <div className="fd-micro" key={d.key}>
          <span className="fd-micro-label">{d.label}</span>
          <span className="fd-micro-v mono">{fmtMacro(totals[d.key])} {d.unit}</span>
        </div>
      ))}
      {micros.map(m => {
        const v = totals[m.key];
        const pct = m.rda ? Math.round((v / m.rda) * 100) : null;
        return (
          <div className="fd-micro" key={m.key}>
            <span className="fd-micro-label">{m.label}</span>
            <span className="fd-micro-v mono">
              {fmtNum(v, v < 10 ? 1 : 0)} {m.unit}
              {pct != null && <i className="fd-micro-rda">{pct}% AJR</i>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* ============================================================
   Éditeur d'ingrédients
   ------------------------------------------------------------
   Le même objet sert deux fonctionnalités : ce que l'IA a
   décomposé, et ce qu'un repas enregistré contient. Les deux
   sont une liste de {nom, poids, valeurs pour 100 g}, donc un
   seul éditeur — et un résultat d'analyse devient un repas
   sans la moindre conversion.

   Chaque ligne est corrigeable jusqu'au bout : le poids (le
   geste courant), mais aussi les valeurs pour 100 g, parce
   qu'une estimation d'IA reste une estimation et qu'il faut
   pouvoir la reprendre sans repartir de zéro.
   ============================================================ */
/* Un ingrédient n'est pas un brouillon : son nom et ses valeurs sont ceux de
   l'aliment d'où il vient, et les retoucher ici ferait dire à « riz » deux
   choses différentes selon la recette. Seul le POIDS se règle — ce n'est pas
   une propriété de l'aliment mais la quantité qu'on en met. Pour autre chose,
   l'onglet Créer fabrique l'aliment qu'on veut vraiment. */
/* @atelier molecule — Un ingrédient d’un repas : son nom, son poids, ses valeurs pour 100 g. */
function IngredientRow({ item, onPatch, onRemove, onDragStart, dragging }){
  const n = itemNutriments(item);
  return (
    <div className={`fd-ing ${dragging ? 'dragging' : ''}`}>
      <div className="fd-ing-main">
        {/* La même poignée que partout ailleurs — les étapes de la recette
            juste en dessous se réordonnent déjà comme ça. L'ordre des
            ingrédients est celui de la liste enregistrée : rien à stocker de
            plus, une recette se relit dans l'ordre où on l'a rangée. */}
        {onDragStart && <DragHandle onPointerDown={onDragStart} dragging={dragging} />}
        <span className="fd-ing-name">{item.name || 'Ingrédient'}</span>
        <span className="fd-ing-qty">
          <input type="number" step="any" min="0" inputMode="decimal" value={item.grams}
                 onChange={e=>onPatch({ grams: e.target.value })} aria-label={`Poids de ${item.name}`} />
          <i>g</i>
        </span>
        <span className="fd-ing-kcal mono">{fmtNum(n.kcal, 0)}<i>kcal</i></span>
        <button className="icon-btn fd-ing-btn del" onClick={onRemove} title="Retirer">−</button>
      </div>
      <div className="fd-ing-macros mono">
        <span>{fmtMacro(n.protein)}<i>P</i></span>
        <span>{fmtMacro(n.carbs)}<i>G</i></span>
        <span>{fmtMacro(n.fat)}<i>L</i></span>
        {item.note && <em className="fd-ing-note">{item.note}</em>}
      </div>
    </div>
  );
}

// Ajouter un ingrédient sans quitter l'éditeur : la bibliothèque et la table
// Ciqual sont toutes deux locales, donc la recherche est instantanée et marche
// hors ligne. Ce qui n'est dans ni l'une ni l'autre se saisit en ligne vide.
/* @atelier molecule — Le choix d’un ingrédient à ajouter — dans la bibliothèque, ou à blanc. */
function IngredientPicker({ store, onPick, onBlank }){
  const [q, setQ] = useState('');
  const query = q.trim();
  const mine = useMemo(() => {
    if (query.length < 2) return [];
    const needle = query.toLowerCase();
    return store.foods.filter(f => foodLabel(f).toLowerCase().includes(needle))
      .sort((a,b) => (b.lastUsedAt || b.createdAt) - (a.lastUsedAt || a.createdAt)).slice(0, 5);
  }, [store.foods, query]);
  const ref = useMemo(
    () => query.length >= 2 ? searchRefFoods(store.refFoods, query, 6) : [], [store.refFoods, query]);

  return (
    <div className="fd-ing-picker">
      <div className="fd-search-bar">
        <input value={q} onChange={e=>setQ(e.target.value)}
               placeholder="ajouter un ingrédient — riz, poulet, huile…" />
        <button className="primary sm" onClick={()=>{ onBlank(query); setQ(''); }}>À la main</button>
      </div>
      {(mine.length > 0 || ref.length > 0) && (
        <div className="fd-list">
          {mine.map(f => (
            <FoodPickRow key={'m_'+f.id} food={f} onPick={()=>{ onPick(f); setQ(''); }} />
          ))}
          {ref.map(f => (
            <FoodPickRow key={f.id} food={f} onPick={()=>{ onPick(f); setQ(''); }} />
          ))}
        </div>
      )}
    </div>
  );
}

/* `onAdd` décide de la façon d'ajouter une ligne, parce que les deux endroits
   qui utilisent cet éditeur ne demandent pas la même chose. Un repas envoie
   vers la page d'ajout entière (on peut y verser un aliment, une analyse IA,
   un autre repas) : une ligne pleine largeur suffit à y aller. L'analyse IA,
   elle, est déjà DANS cette page — la renvoyer sur elle-même n'aurait pas de
   sens, donc elle garde la recherche en ligne. */
/* @atelier organisme — La liste d’ingrédients d’un repas — réordonnable, partagée par l’analyse IA et l’éditeur. */
function IngredientEditor({ items, onChange, store, onAdd, children }){
  const totals = itemsTotals(items);
  const patch = (id, p) => onChange(items.map(it => it.id === id ? { ...it, ...p } : it));
  const byId = useMemo(() => Object.fromEntries(items.map(it => [it.id, it])), [items]);
  const ids = useMemo(() => items.map(it => it.id), [items]);
  const { order, dragId, startDrag, setNodeRef } = useDragReorder(
    ids, (next) => onChange(next.map(id => byId[id]).filter(Boolean)));
  return (
    <div className="fd-ing-editor">
      {items.length === 0
        ? <p className="fd-note serif">Aucun ingrédient pour l'instant.</p>
        : order.map(id => byId[id] ? (
            <div key={id} ref={setNodeRef(id)}>
              <IngredientRow item={byId[id]}
                onPatch={p=>patch(id, p)}
                onRemove={()=>onChange(items.filter(x => x.id !== id))}
                onDragStart={startDrag(id)} dragging={dragId===id} />
            </div>
          ) : null)}

      {onAdd
        ? <button className="fd-add full" onClick={onAdd}>＋ Ajouter un ingrédient</button>
        : <IngredientPicker
            store={store}
            onPick={f=>onChange([...items, itemFromFood(f)])}
            onBlank={name=>onChange([...items, mkItem({ name: name || 'Ingrédient' })])}
          />}

      {items.length > 0 && (
        <div className="fd-ing-total">
          <span className="fd-ing-total-l">Total</span>
          <span className="mono">{fmtNum(totals.kcal, 0)}<i>kcal</i></span>
          <span className="mono">{fmtMacro(totals.protein)}<i>P</i></span>
          <span className="mono">{fmtMacro(totals.carbs)}<i>G</i></span>
          <span className="mono">{fmtMacro(totals.fat)}<i>L</i></span>
        </div>
      )}
      {children}
    </div>
  );
}

/* ============================================================
   Analyse IA — décrire un repas, le récupérer décomposé
   ------------------------------------------------------------
   Le chemin pour tout ce qui n'a ni code-barres ni fiche : un
   plat maison, une assiette au restaurant, un reste. Ce qui
   revient est une hypothèse chiffrée, pas une vérité — d'où
   l'éditeur en dessous, la marge affichée telle quelle, et la
   question que le modèle pose quand une précision resserrerait
   nettement l'estimation.
   ============================================================ */
const AI_PHOTO_MAX_BYTES = 5 * 1024 * 1024; // 5 Mo — large marge avant l'encodage base64

/* @atelier organisme — Décrire un repas en texte ou en photo, et récupérer sa décomposition pesée. */
function AiAnalyseTab({ store, day, initialMeal, pickMode, onPickItems, onDone, onEditAsMeal }){
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState(null);   // { dataUrl, base64, mediaType }
  const [photoErr, setPhotoErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);   // { plat, items, marge, question }
  const [items, setItems] = useState([]);
  const [mealSlot, setMealSlot] = useState(initialMeal || defaultMealForNow());
  // Deux façons de demander, pas deux réglages : le mode normal estime de tête
  // et répond vite ; le mode approfondi laisse le modèle chercher sur le web
  // (la carte d'un restaurant nommé, la fiche d'un produit) et remplir les
  // micronutriments — plus juste, plus lent, plus cher.
  const [advanced, setAdvanced] = useState(false);
  // Ce qui sort d'une analyse peut devenir un item, mais ça se demande : une
  // assiette de resto qu'on ne remangera jamais n'a rien à faire dans Mes
  // items. Même drapeau `keep` que l'ajout rapide, même intention.
  const [keep, setKeep] = useState(true);
  const abortRef = useRef(null);

  useEffect(() => () => { try { abortRef.current && abortRef.current.abort(); } catch {} }, []);

  const pickPhoto = (file) => {
    setPhotoErr('');
    if (!file) return;
    if (!file.type.startsWith('image/')){ setPhotoErr("Ce fichier n'est pas une image."); return; }
    if (file.size > AI_PHOTO_MAX_BYTES){ setPhotoErr('Photo trop lourde (5 Mo max).'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.split(',')[1] || '';
      const mediaType = (dataUrl.match(/^data:([^;]+);base64/) || [])[1] || file.type;
      setPhoto({ dataUrl, base64, mediaType });
    };
    reader.onerror = () => setPhotoErr('Photo illisible.');
    reader.readAsDataURL(file);
  };

  const canRun = (description.trim().length >= 3 || !!photo) && !busy;

  const run = async () => {
    const d = description.trim();
    if ((d.length < 3 && !photo) || busy) return;
    setBusy(true); setErr('');
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const image = photo ? { data: photo.base64, mediaType: photo.mediaType } : null;
      const out = await analyseRepas(d, { signal: ctrl.signal, image, mode: advanced ? 'advanced' : 'normal' });
      setResult(out);
      setItems(out.items);
      if (!out.items.length) setErr("L'analyse n'a rien pu décomposer. Reformule en détaillant le plat, ou précise la photo.");
    } catch(e){
      if (e.name !== 'AbortError') setErr(e.message || 'Analyse impossible.');
    }
    setBusy(false);
  };

  const totals = itemsTotals(items);
  const canAdd = items.some(it => (Number(it.grams) || 0) > 0);
  const aiName = () => (result && result.plat) || description.trim().slice(0, 60) || 'Analyse IA';

  // Ce qui sort d'ici est un item, pas seulement des lignes de journal : le
  // repas analysé est enregistré tel quel, marqué `source:'ai'`, et se retrouve
  // dans Mes items › Repas avec sa pastille. Sans ça, une analyse qu'on refait
  // deux fois par semaine serait à redemander au modèle deux fois par semaine.
  const addToJournal = () => {
    // Ouverte depuis un repas en cours d'écriture, l'analyse ne note rien et
    // n'enregistre pas un second item : elle rend ses ingrédients à la recette
    // qui les a demandés.
    if (onPickItems){ onPickItems(items); return; }
    if (keep) store.saveMeal({ name: aiName(), items, steps: [], source: 'ai' });
    store.addMealToDay({ items }, day, mealSlot);
    onDone();
  };

  return (
    <div className="fd-ai">
      {/* La photo d'abord, en grand : c'est elle qui porte la composition
          visible, le texte ne sert qu'à dire ce qu'elle ne montre pas.
          Deux rectangles pleine largeur, l'un au-dessus de l'autre — deux
          façons de décrire la même assiette, pas deux réglages d'un formulaire. */}
      <div className="fd-ai-input">
        {photo ? (
          <div className="fd-ai-drop filled">
            <img src={photo.dataUrl} alt="" />
            <button className="icon-btn fd-ai-photo-del" title="Retirer la photo"
                    aria-label="Retirer la photo" onClick={()=>setPhoto(null)}>✕</button>
          </div>
        ) : (
          <label className="fd-ai-drop">
            <input type="file" accept="image/*" capture="environment"
                   onChange={e => { pickPhoto(e.target.files && e.target.files[0]); e.target.value = ''; }} />
            <span className="fd-ai-drop-plus" aria-hidden="true"><PlusIcon size={22} /></span>
            <span className="fd-ai-drop-label">Photo du repas</span>
          </label>
        )}
        {photoErr && <p className="fd-note warn serif">{photoErr}</p>}

        <textarea
          className="fd-ai-text"
          rows={4}
          value={description}
          onChange={e=>setDescription(e.target.value)}
          onKeyDown={e=>{ if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) run(); }}
          placeholder="Poke bowl saumon, riz, avocat, edamame, sauce soja sucrée — bol moyen de resto"
        />

        <div className="fd-ai-mode">
          <Segmented size="small">
            <button className={!advanced?'on':''} onClick={()=>setAdvanced(false)}>Normal</button>
            <button className={advanced?'on':''} onClick={()=>setAdvanced(true)}>Approfondi</button>
          </Segmented>
          <InfoBubble title="Mode d’analyse">
            <b>Normal</b> — le modèle estime de tête, à partir de ce que tu donnes. Rapide.<br/>
            <b>Approfondi</b> — il cherche aussi sur le web de vraies références (la carte du
            restaurant que tu nommes, la fiche d'un produit) et remplit les micronutriments.
            Plus juste sur un plat identifiable, mais nettement plus lent.
          </InfoBubble>
        </div>

        <div className="fd-ai-actions">
          <span className="fd-ai-hint serif">
            Texte, photo, ou les deux — envoyés dans la même analyse. Plus tu donnes de détails —
            poids pesés, morceau de viande, huile de cuisson — plus l'estimation se resserre.
            {advanced && <> En approfondi, <b>nomme l'établissement</b> : c'est ce qui lui donne
            quelque chose à chercher.</>}
          </span>
          <button className="primary sm" disabled={!canRun} onClick={run}>
            {busy ? (advanced ? 'Recherche…' : 'Analyse…') : result ? 'Relancer' : 'Analyser'}
          </button>
        </div>
      </div>

      {err && <p className="fd-note warn serif">{err}</p>}

      {result && items.length > 0 && (
        <>
          <div className="fd-ai-head">
            <span className="fd-ai-plat serif">{result.plat || 'Repas'}</span>
            <span className="fd-ai-tags">
              <OriginTag origin={ORIGIN_BY_ID.ai} />
              {result.marge && <span className="fd-ai-marge mono">{result.marge}</span>}
            </span>
          </div>
          {result.question && (
            <p className="fd-note serif">
              <b>Pour affiner :</b> {result.question} — précise-le dans la description et relance.
            </p>
          )}
          {/* Ce que le mode approfondi a réellement lu. Une estimation qui dit
              « d'après la carte du restaurant » sans dire laquelle n'est pas
              plus vérifiable qu'une estimation de tête. */}
          {result.sources && result.sources.length > 0 && (
            <p className="fd-note serif">
              <b>D'après :</b>{' '}
              {result.sources.map((u, i) => (
                <React.Fragment key={i}>
                  {i > 0 && ' · '}
                  <a className="fd-src-link" href={u} target="_blank" rel="noopener noreferrer">
                    {(() => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } })()}
                  </a>
                </React.Fragment>
              ))}
            </p>
          )}

          <IngredientEditor items={items} onChange={setItems} store={store} />

          {!pickMode && (
            <>
              <div className="field">
                <label>Repas</label>
                <Segmented size="small" scrollx>
                  {MEALS.map(m => (
                    <button key={m.id} className={mealSlot===m.id?'on':''} onClick={()=>setMealSlot(m.id)}>{m.label}</button>
                  ))}
                </Segmented>
              </div>
              <div className="field" style={{borderBottom:'none'}}>
                <label>En faire un item</label>
                <BoolPill value={keep} onChange={setKeep} />
              </div>
            </>
          )}

          <p className="fd-note serif">
            {pickMode
              ? <>Les {items.length} ingrédient{items.length>1?'s':''} rejoignent la recette en cours, où ils restent corrigeables un par un.</>
              : keep
                ? <>La journée est notée <b>et</b> l'analyse rejoint Mes items › Repas, marquée IA —
                   de quoi la remettre en un geste sans redemander au modèle.</>
                : <>La journée est notée, et rien n'est gardé : une assiette qu'on ne remangera pas
                   n'a pas à encombrer Mes items.</>}
          </p>

          <div className="modal-actions">
            {!pickMode && (
              <button className="ghost" onClick={()=>onEditAsMeal({
                name: aiName(), items, steps: [], source: 'ai',
              })}>Nommer / ajouter une recette</button>
            )}
            <button className="primary" disabled={!canAdd} onClick={addToJournal}>
              Ajouter {fmtNum(totals.kcal, 0)} kcal
            </button>
          </div>
        </>
      )}

      {!result && !busy && !err && (
        <p className="fd-note fd-src-line serif">
          L'analyse tourne sur Claude, appelé depuis une fonction Supabase pour que la clé
          reste côté serveur. Ce qui revient est une estimation à relire, pas une mesure.
        </p>
      )}
    </div>
  );
}

/* ---- Mes repas : les presets, dans la page d'ajout -------------------------
   Un repas est un item comme un aliment — il se met en favori, il porte son
   origine (créé à la main, ou sorti d'une analyse IA) — d'où la même étoile et
   la même pastille que sur une ligne d'aliment. La bascule Aliments/Repas et
   le filtre vivent au-dessus, dans la barre à icône : cette liste ne fait que
   les appliquer.                                                             */
/* ---- Combien on en a mangé -------------------------------------------------
   Deux nombres différents, souvent confondus : ce que la recette PRODUIT (elle
   fait quatre portions) et ce qu'on en A PRIS (une demie). Le premier est une
   propriété du repas, écrite une fois dans son éditeur ; le second se demande
   à chaque fois qu'on le verse dans une journée, et c'est tout ce que cette
   étape fait.

   Le facteur pèse chaque ingrédient plutôt que de poser une ligne « ×0,5 » :
   le journal garde une ligne par ingrédient, chacune juste, chacune
   corrigeable seule — la règle ne change pas parce qu'on a mangé une demie. */
/* @atelier modale — Quelle part d’un repas enregistré on verse dans la journée. */
function MealPortionModal({ meal, initialMeal, pickMode, onClose, onSubmit }){
  const portions = mealPortions(meal);
  const [eaten, setEaten] = useState('');
  const [slot, setSlot] = useState(initialMeal || defaultMealForNow());

  const n = parseFloat(String(eaten).replace(',', '.'));
  const eatenPortions = isNaN(n) ? 0 : n;
  const share = eatenPortions / portions;          // fraction de la recette entière
  const scaled = useMemo(
    () => (meal.items || []).map(it => ({ ...it, grams: (Number(it.grams) || 0) * share })),
    [meal, share]);
  const nutriments = itemsTotals(scaled);
  const canSave = share > 0;

  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal fd-modal" onClick={e=>e.stopPropagation()} style={{maxWidth:420}}>
        <h2>Combien de portions ?</h2>
        <div className="modal-sub">
          {meal.name} · la recette en fait {fmtNum(portions, portions % 1 ? 1 : 0)}
        </div>

        <div className="fd-qty">
          <input type="number" step="any" min="0" inputMode="decimal" value={eaten} placeholder="combien ?"
                 aria-label="Portions prises"
                 onChange={e=>setEaten(e.target.value)}
                 onKeyDown={e=>{ if (e.key === 'Enter' && canSave) onSubmit({ items: scaled, meal: slot, share, portions: eatenPortions }); }} />
          <span className="fd-qty-unit">portion{eatenPortions > 1 ? 's' : ''}</span>
          <QtyPresets itemId={meal.id} unit="portion" value={eaten} onPick={setEaten} />
          <button type="button" className="fd-preset-all" onClick={()=>setEaten(String(portions))}>
            toute la recette
          </button>
        </div>

        {/* Les mêmes cases que sur une carte d'item — mais ici les chiffres
            portent sur la quantité saisie, pas sur 100 g : la première case le
            dit, comme là-bas. */}
        <div className="fd-preview">
          <MacroStrip n={nutriments} per={null} className="fd-macros-wide" />
        </div>

        {!pickMode && (
          <div className="field" style={{borderBottom:'none'}}>
            <label>Repas</label>
            <Segmented size="small" scrollx>
              {MEALS.map(m => (
                <button key={m.id} className={slot===m.id?'on':''} onClick={()=>setSlot(m.id)}>{m.label}</button>
              ))}
            </Segmented>
          </div>
        )}

        <div className="modal-actions">
          <button className="ghost" onClick={onClose}>Annuler</button>
          <button className="primary" disabled={!canSave}
                  onClick={()=>onSubmit({ items: scaled, meal: slot, share, portions: eatenPortions })}>Ajouter</button>
        </div>
      </div>
    </div>
  );
}

/* @atelier organisme — La bibliothèque de repas enregistrés. */
function MealsTab({ store, day, initialMeal, favOnly, query, sortMode = 'recent', pickMode, onPick, onDone, onNew, onEdit }){
  const [mealSlot, setMealSlot] = useState(initialMeal || defaultMealForNow());
  const [portioning, setPortioning] = useState(null);   // le repas dont on choisit la part
  const compBar = useCompBar();
  const list = useMemo(() => {
    const needle = (query || '').trim().toLowerCase();
    let arr = favOnly ? store.meals.filter(m => m.favorite) : store.meals;
    if (needle) arr = arr.filter(m => m.name.toLowerCase().includes(needle));
    // Les mêmes tris que les aliments — un repas a un nom, une date d'usage, et
    // des calories : celles d'une portion, la seule qui se compare à un aliment.
    return sortItems(arr, sortMode, {
      name: m => m.name || '',
      kcal: m => (itemsTotals(m.items || {}).kcal || 0) / mealPortions(m),
      used: m => m.lastUsedAt || m.createdAt,
    });
  }, [store.meals, favOnly, query, sortMode]);

  return (
    <>
      <div className="fd-mine-head">
        <span className="fd-ai-hint serif">
          {pickMode
            ? "Reprendre un repas entier : tous ses ingrédients rejoignent la recette d'un coup."
            : "Un repas ajoute tous ses ingrédients d'un coup, chacun sur sa propre ligne."}
        </span>
        {/* Créer un repas depuis l'intérieur d'un repas empilerait un éditeur
            sur l'autre pour rien : ici on ne fait que piocher. */}
        {onNew && <button className="pill add" onClick={onNew}>+ Repas</button>}
      </div>

      {!list.length ? (
        <p className="fd-note serif">
          {favOnly
            ? "Aucun repas favori. L'étoile sur un repas le range ici."
            : "Aucun repas enregistré. Crée-en un à partir de ce que tu manges souvent — une analyse IA en fabrique un toute seule."}
        </p>
      ) : (
        <>
          {/* Pas de sélecteur de repas ici : la fenêtre qui suit demande déjà
              à quel repas et en quelle quantité — le poser deux fois ferait
              douter de celui qui compte. */}
          <div className="fd-list">
            {list.map(m => {
              // Ce qu'on en prend, pas ce que la recette produit : les
              // ingrédients pèsent le plat entier, la carte montre une part.
              const parts = mealPortions(m);
              const t = itemsTotals(m.items.map(it => ({ ...it, grams: (Number(it.grams) || 0) / parts })));
              return (
                /* Exactement la carte d'un aliment : un repas est un item, il
                   n'a pas de raison de se présenter autrement. Il s'ouvre au
                   crayon plutôt que de s'oublier à la corbeille — son éditeur
                   porte déjà la suppression. */
                <div className="fd-item-row" key={m.id}>
                  <button className="fd-item fd-item-name" onClick={()=>setPortioning(m)}>
                    <span className="n">{m.name}</span>
                    <span className="fd-item-sub">
                      {m.items.length} ingrédient{m.items.length>1?'s':''}
                      {mealPortions(m) > 1 ? ` · ${fmtNum(mealPortions(m), 0)} portions` : ''}
                      {m.steps && m.steps.length ? ` · ${m.steps.length} étape${m.steps.length>1?'s':''}` : ''}
                    </span>
                  </button>
                  <span className="fd-item-foot">
                    <OriginTag item={m} />
                    <button className={`icon-btn xs fd-fav ${m.favorite?'on':''}`} onClick={()=>store.toggleMealFavorite(m.id)}
                            aria-pressed={!!m.favorite} title={m.favorite ? 'Retirer des favoris' : 'Mettre en favori'}>
                      <StarIcon filled={m.favorite} size={10} />
                    </button>
                    {onEdit && (
                      <button className="icon-btn xs fd-edit-btn" title="Modifier ce repas"
                              aria-label="Modifier ce repas" onClick={()=>onEdit(m)}><PencilIcon size={10} /></button>
                    )}
                  </span>
                  <button className="fd-item-nums" onClick={()=>setPortioning(m)} tabIndex={-1} aria-hidden="true">
                    <MacroStrip n={t} per={parts > 1 ? 'part' : null} compBar={compBar} />
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {portioning && (
        <MealPortionModal
          meal={portioning}
          initialMeal={mealSlot}
          pickMode={pickMode}
          onClose={()=>setPortioning(null)}
          onSubmit={async ({ items, meal:slot, share, portions })=>{
            const m = portioning;
            setPortioning(null);
            // Verser dans une recette : ce sont les ingrédients pesés qui
            // partent. Verser dans une journée : le magasin en fait une ligne
            // par ingrédient, et note le repas comme récemment utilisé.
            if (onPick){ onPick({ ...m, items }); return; }
            store.addMealToDay(m, day, slot, share, portions);
            onDone();
          }}
        />
      )}
    </>
  );
}

/* ---- Les étapes d'une recette ----------------------------------------------
   Une liste de lignes qu'on écrit, coche et réordonne. Trois choix qui se
   tiennent :

     · Le texte s'enroule. Une étape est une phrase, pas un mot : un champ
       d'une seule ligne qui défile latéralement cache ce qu'on vient d'écrire.
       D'où un `textarea` qui prend la hauteur de son contenu.
     · Le rond numéroté fait trois choses à la fois — il dit le rang, il se
       coche d'un tap, et il s'attrape d'un appui maintenu pour réordonner.
       C'est exactement le double geste des pastilles du rail, garde-fou
       `wasArmed()` compris : maintenir pour glisser ne doit pas cocher au
       relâchement, mais un simple clic, si.
     · Les numéros sont lus de l'ordre affiché, jamais stockés. Réordonner
       renumérote donc tout seul, sans rien à recalculer.

   Cocher n'est enregistré que si on enregistre le repas : cocher en cuisinant
   puis fermer ne laisse aucune trace, cocher puis « Enregistrer » garde l'état.
   Les deux usages tombent juste sans réglage à part.                          */
const autoGrowStep = (el) => {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
};

/* @atelier organisme — Les étapes d’une recette, chacune avec sa case et son minuteur facultatif. */
function RecipeSteps({ steps, onChange }){
  const ids = useMemo(() => steps.map(s => s.id), [steps]);
  const byId = useMemo(() => Object.fromEntries(steps.map(s => [s.id, s])), [steps]);
  const { order, dragId, startDrag, setNodeRef, wasArmed } = useDragReorder(
    ids, (next) => onChange(next.map(id => byId[id]).filter(Boolean)));
  const downRef = useRef(null);

  /* Le minuteur d'une étape. `mins` est une donnée du repas (« ce riz cuit en
     10 minutes ») ; le décompte, lui, ne l'est pas — il n'existe que pendant
     qu'on cuisine, donc il vit ici et meurt en fermant. Un seul à la fois :
     une recette se suit dans l'ordre. */
  const [timer, setTimer] = useState(null);   // { id, left } en secondes
  useEffect(() => {
    if (!timer) return;
    const h = setInterval(() => {
      setTimer(t => {
        if (!t) return t;
        if (t.left <= 1){
          try { navigator.vibrate?.([90, 60, 90]); } catch {}
          return null;                        // le temps est écoulé : à toi de cocher
        }
        return { ...t, left: t.left - 1 };
      });
    }, 1000);
    return () => clearInterval(h);
  }, [!!timer]);

  const patch = (id, p) => onChange(steps.map(s => s.id === id ? { ...s, ...p } : s));

  // Un rond, deux histoires. Sans minuteur : un tap coche. Avec minuteur : le
  // premier tap lance le décompte, le second l'arrête en validant l'étape.
  const hitStep = (st) => {
    const mins = Number(st.mins) || 0;
    if (!mins) return patch(st.id, { done: !st.done });
    if (timer && timer.id === st.id){
      setTimer(null);
      patch(st.id, { done: true });
      return;
    }
    try { navigator.vibrate?.(12); } catch {}
    setTimer({ id: st.id, left: Math.round(mins * 60) });
  };

  const clock = (sec) => `${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')}`;

  return (
    <div className="fd-steps">
      {order.map((id, i) => {
        const st = byId[id];
        if (!st) return null;
        const running = timer && timer.id === id;
        return (
          <div className={`fd-step ${st.done?'done':''} ${running?'running':''} ${dragId===id?'dragging':''}`}
               key={id} ref={setNodeRef(id)}>
            <button
              type="button"
              className={`icon-btn fd-step-n ${st.done?'on':''} ${running?'ticking':''}`}
              onPointerDown={(e)=>{ downRef.current = { x:e.clientX, y:e.clientY }; startDrag(id)(e); }}
              onClickCapture={(e)=>{
                const d = downRef.current;
                const moved = d && (Math.abs(e.clientX-d.x) > 6 || Math.abs(e.clientY-d.y) > 6);
                if (wasArmed() || moved){ e.preventDefault(); e.stopPropagation(); }
              }}
              onClick={()=>hitStep(st)}
              aria-pressed={st.done}
              title={Number(st.mins) > 0
                ? 'Cliquer pour lancer le minuteur · encore une fois pour valider l’étape'
                : 'Cliquer pour cocher · maintenir puis glisser pour réordonner'}>
              {i + 1}
            </button>
            <textarea
              className="fd-step-txt" rows={1} value={st.text} placeholder={`Étape ${i + 1}`}
              ref={el => { autoGrowStep(el); }}
              onInput={e=>autoGrowStep(e.target)}
              onChange={e=>patch(id, { text: e.target.value })} />
            {/* La pastille dit la durée quand rien ne tourne, et le décompte
                quand ça tourne : un seul endroit à regarder. */}
            {running ? (
              <span className="fd-step-timer running mono">{clock(timer.left)}</span>
            ) : (
              <span className="fd-step-timer">
                <input type="number" step="1" min="0" inputMode="numeric" placeholder="—"
                       value={st.mins ?? ''} aria-label="Durée de l’étape en minutes"
                       onChange={e=>patch(id, { mins: e.target.value === '' ? null : Number(e.target.value) })} />
                <i>min</i>
              </span>
            )}
            <button className="icon-btn fd-ing-btn del" title="Retirer l'étape"
                    onClick={()=>{ if (running) setTimer(null); onChange(steps.filter(s => s.id !== id)); }}>−</button>
          </div>
        );
      })}
      <button className="fd-add full" onClick={()=>onChange([...steps, mkStep()])}>
        ＋ Ajouter une étape
      </button>
    </div>
  );
}

/* ---- Créer / modifier un repas ---------------------------------------------
   Trois sections, trois cadres : le titre, les ingrédients, la recette. Comme
   la page d'ajout, c'est une page entière et non une fenêtre — une liste
   d'ingrédients et une liste d'étapes ne tiennent pas dans une boîte centrée.

   Ajouter un ingrédient rouvre la page d'ajout elle-même, en mode « choisir » :
   un repas peut donc se composer d'un produit scanné, d'un aliment de la table
   Ciqual, d'une analyse IA ou même d'un autre repas entier, sans qu'aucun de
   ces chemins n'ait à être réécrit ici.                                       */
/* @atelier modale — L’éditeur d’un repas enregistré : ingrédients, recette, portions. */
function MealEditModal({ meal, store, onClose, onSave, onDelete }){
  const [name, setName] = useState(meal?.name || '');
  const [items, setItems] = useState(() => (meal?.items || []).map(it => ({ ...mkItem(), ...it })));
  const [steps, setSteps] = useState(() => stepsFromRows(meal?.steps));
  const [portionsStr, setPortionsStr] = useState(() => String(mealPortions(meal)));
  const [adding, setAdding] = useState(false);
  const totals = itemsTotals(items);
  // Les ingrédients pèsent la recette entière ; le nombre de portions dit
  // seulement en combien elle se coupe. Une portion est donc une division,
  // jamais une saisie de plus à tenir à jour.
  const portions = (() => { const n = parseFloat(String(portionsStr).replace(',', '.')); return n > 0 ? n : 1; })();
  const perPortion = itemsTotals(items.map(it => ({ ...it, grams: (Number(it.grams) || 0) / portions })));
  const canSave = name.trim().length > 0 && items.length > 0;

  const submit = () => {
    if (!canSave) return;
    onSave({
      ...(meal || {}),
      name: name.trim(),
      portions,
      items: items.map(({ id, name:n, grams, per100, foodId, note }) =>
        ({ id, name:n, grams: Number(grams) || 0, per100, foodId: foodId || null, note: note || '' })),
      steps: steps.filter(s => s.text.trim()).map(s => ({ ...s, text: s.text.trim() })),
    });
  };

  return (
    <div className="fd-add-page">
      <div className="fd-add-head">
        <div className="fd-add-head-txt">
          <h2>{meal ? 'Modifier le repas' : 'Nouveau repas'}</h2>
          <div className="modal-sub">Un ensemble d'ingrédients à ajouter d'un coup</div>
        </div>
        <button className="icon-btn fd-add-close" onClick={onClose} aria-label="Fermer">✕</button>
      </div>

      <div className="fd-add-body">
        <div className="card fd-card">
          <p className="section-label">Titre</p>
          {/* Pas de label « Nom » à côté : la section s'appelle déjà Titre, et
              le répéter n'aide personne à savoir quoi écrire. */}
          <div className="field fd-title-field">
            <input value={name} onChange={e=>setName(e.target.value)}
                   placeholder="Poke bowl du dimanche, porridge, salade César…" />
          </div>
          <NumField label="Portions" unit={portions > 1 ? 'parts' : 'part'} placeholder="1"
                    value={portionsStr} onChange={setPortionsStr}
                    info={<>
                      Ce que la recette produit, pas ce qu'on en mange : les ingrédients ci-dessous
                      pèsent le plat entier, et une portion en est la division. Au moment de l'ajouter
                      à une journée, on dira combien de portions on a prises — une demie comprise.
                    </>} />
        </div>

        <div className="card fd-card">
          <p className="section-label">Ingrédients</p>
          <IngredientEditor items={items} onChange={setItems} store={store}
                            onAdd={()=>setAdding(true)}>
            {items.length > 0 && portions > 1 && (
              <div className="fd-ing-total fd-per-portion">
                <span className="fd-ing-total-l">Une portion</span>
                <span className="mono">{fmtNum(perPortion.kcal, 0)}<i>kcal</i></span>
                <span className="mono">{fmtMacro(perPortion.protein)}<i>P</i></span>
                <span className="mono">{fmtMacro(perPortion.carbs)}<i>G</i></span>
                <span className="mono">{fmtMacro(perPortion.fat)}<i>L</i></span>
              </div>
            )}
          </IngredientEditor>
        </div>

        <div className="card fd-card">
          <p className="section-label">Recette — facultatif</p>
          <RecipeSteps steps={steps} onChange={setSteps} />
        </div>

        <div className="modal-actions">
          {onDelete && <button className="danger" onClick={()=>{ if(confirm('Supprimer ce repas ? Les repas déjà notés ne changent pas.')) onDelete(); }}>Supprimer</button>}
          <button className="ghost" onClick={onClose}>Annuler</button>
          <button className="primary" disabled={!canSave} onClick={submit}>
            Enregistrer{items.length ? ` · ${fmtNum(totals.kcal,0)} kcal` : ''}
          </button>
        </div>
      </div>

      {adding && (
        <AddFoodModal
          store={store}
          day={dayKey(Date.now())}
          meal={null}
          onClose={()=>setAdding(false)}
          onPickItems={(picked)=>{
            // Les identifiants sont refaits : verser deux fois le même repas
            // dans une recette ne doit pas produire deux lignes qui se croient
            // la même.
            setItems(list => [...list, ...picked.map(it => ({ ...mkItem(), ...it, id: uid('it_') }))]);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

/* ---- La page d'ajout -------------------------------------------------------
   Le bouton principal de la page Food n'ouvre plus un scanner : il ouvre
   l'ajout, et le scan n'est plus qu'une des façons d'y arriver. Quatre
   onglets, parce que ce sont quatre gestes distincts :

     Recherche   chercher dehors — table Ciqual, Open Food Facts — dans une
                 seule barre qui accepte aussi bien un nom qu'un code-barres,
                 et dont le bouton rond sort la caméra.
     Mes items   reprendre ce qui est déjà à soi : aliments ou repas, avec
                 l'étoile pour ne garder que les favoris des deux.
     IA          décrire, photographier, ou les deux, et laisser décomposer.
     Créer       poser soi-même les chiffres — un correctif de journée, un
                 aliment à soi, ou un repas entier (`QuickAddTab`, plus bas).

   L'ancienne modale en avait sept, sur deux rangées, qui mélangeaient « où je
   cherche » et « quoi je cherche » — le scan était un onglet à lui seul alors
   que c'est une façon de remplir la recherche, et « à la main » ne disait pas
   ce qu'il fabriquait. Rien n'a disparu : les sept sont devenues les
   sous-bascules de ces quatre.

   Une page entière, pas une fenêtre : les quatre onglets ont besoin d'assez de
   place pour respirer (des cartes empilées dans l'ajout à la main, une liste
   qui défile dans la recherche) — une modale au centre de l'écran, avec sa
   propre limite de hauteur, revenait à mettre un couloir là où il faut une
   pièce. `.fd-add-head` (titre + fermeture) et `.fd-add-tabs` restent fixes
   en haut pendant que `.fd-add-body` défile en dessous — le choix
   d'onglet reste à portée, quoi qu'on ait déjà descendu.                     */
/* @atelier modale — Les quatre façons d’ajouter à manger : rechercher, scanner, analyser, créer. */
function AddFoodModal({ store, day, meal, onClose, onNeedsFood, onPickItems }){
  // Mode « choisir » : la page ne verse rien dans une journée, elle rend des
  // ingrédients à qui l'a ouverte (l'éditeur de repas). Les quatre onglets
  // restent les mêmes — on peut donc composer une recette avec un produit
  // scanné, un aliment de la table, une analyse IA ou un autre repas, sans
  // qu'aucun d'eux n'ait besoin d'un chemin à part.
  const pick = !!onPickItems;
  // recherche | mesitems | ia | rapide
  const [tab, setTab] = useState('recherche');
  const [scanOpen, setScanOpen] = useState(false);      // la caméra de l'onglet Recherche
  const [quickSeed, setQuickSeed] = useState(null);     // { name?, barcode?, mode? } pour l'ajout rapide
  // L'ajout rapide lit son amorce au montage. Un nouveau code scanné alors
  // qu'on y est déjà ne le remonterait pas tout seul : cette clé le force.
  const [quickKey, setQuickKey] = useState(0);
  const [mealDraft, setMealDraft] = useState(null);     // repas en cours de création/édition
  const [picked, setPicked] = useState(null);           // aliment choisi → étape quantité
  const [pendingSave, setPendingSave] = useState(null); // à enregistrer SI on valide
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [results, setResults] = useState(null);
  const [via, setVia] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState('');
  const [query, setQuery] = useState('');
  const [thumbs, setThumbs] = useState(false);    // vignettes : coupées par défaut, c'est plus vif
  // « Mes items » : la bascule aliments/repas, l'étoile, et le filtre.
  const [mine, setMine] = useState('aliments');   // aliments | repas
  const [favOnly, setFavOnly] = useState(false);
  const [sortMode, setSortMode] = useState('recent');
  const [sortOpen, setSortOpen] = useState(false);
  // Une seule recherche pour les deux onglets. Chercher « poulet » dehors puis
  // passer à ses items, c'est la même question posée à une autre source : la
  // retaper était le seul travail que le changement d'onglet demandait.
  // Le scanner s'arrête au premier code lu. Si ce code ne donne rien, il faut le
  // relancer : changer sa clé le remonte, caméra comprise.
  const [scanNonce, setScanNonce] = useState(0);

  // L'ajout rapide, avec un code déjà connu : c'est là qu'atterrit un code
  // scanné qu'aucune base ne reconnaît, et le renseigner une fois suffit à ce
  // qu'il soit reconnu au scan suivant.
  const openQuick = useCallback((seed) => {
    setQuickSeed(seed || {});
    setQuickKey(n => n + 1);
    setMsg('');
    setScanOpen(false);
    setTab('rapide');
  }, []);

  // Un produit référencé mais vide de valeurs : normalement on ouvre sa fiche
  // pour la compléter. Ouverte depuis un repas, la page n'a pas cette porte —
  // elle bascule alors sur la saisie à la main, déjà amorcée avec ce qu'on sait.
  const needsFood = useCallback((f) => {
    if (onNeedsFood){ onNeedsFood(f); return; }
    openQuick({ name: f.name, barcode: f.barcode || null,
                mode:'aliment', reason:'empty' });
  }, [onNeedsFood, openQuick]);

  // Un code scanné : d'abord la bibliothèque locale (instantané, marche hors ligne),
  // ensuite seulement le réseau.
  const handleCode = useCallback(async (code) => {
    setMsg('');
    const cached = store.foods.find(f => f.barcode === code);
    if (cached){ setScanOpen(false); setPicked(cached); setPendingSave(null); return; }
    setBusy(true);
    try {
      const found = await offFetchProduct(code);
      if (!found){
        setMsg('');
        setPicked(null);
        setBusy(false);
        openQuick({ barcode: code, mode:'aliment', reason:'unknown' });   // le code est gardé : reconnu au prochain scan
        return;
      }
      if (!foodIsUsable(found)){
        setMsg(`« ${found.name} » est référencé mais sans valeurs nutritionnelles. Complète-les une fois, et le produit sera reconnu ensuite.`);
        setBusy(false);
        needsFood(found);
        return;
      }
      // Comme une ligne de recherche : le produit scanné n'entre dans les items
      // qu'une fois la quantité validée (voir `pendingSave`).
      setScanOpen(false);
      setPicked(found); setPendingSave(found);
    } catch(e){
      setMsg(e.name === 'AbortError' ? 'Open Food Facts ne répond pas. Réessaie.' : (e.message || 'Recherche impossible.'));
      setScanNonce(n => n + 1);
    }
    setBusy(false);
  }, [store, openQuick, needsFood]);

  // Recherche : une requête en vol à la fois, la plus récente gagne.
  const seqRef = useRef(0);
  const abortRef = useRef(null);
  const runSearch = useCallback(async (raw) => {
    const q = raw.trim();
    if (q.length < 3) return;
    if (/^\d{8,14}$/.test(q)){ handleCode(q); return; }   // un code tapé dans la barre
    const id = ++seqRef.current;
    try { abortRef.current && abortRef.current.abort(); } catch {}
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setSearching(true); setSearchErr('');
    try {
      const out = await offSearchFoods(q, { signal: ctrl.signal });
      if (seqRef.current !== id) return;
      setResults(out.list);
      setVia(out.cached ? 'déjà chargé' : out.via);
    } catch(e){
      if (e.name === 'AbortError' || seqRef.current !== id) return;
      setSearchErr(e.message || 'Recherche impossible.');
      setResults(null);
    } finally {
      if (seqRef.current === id) setSearching(false);
    }
  }, [handleCode]);

  // Aperçu à la frappe : on laisse retomber la saisie une demi-seconde pour ne
  // pas brûler le quota d'OFF à chaque lettre.
  useEffect(() => {
    // Seulement depuis l'onglet Recherche : la même saisie sert à filtrer ses
    // propres items, et ça n'a aucune raison de dépenser le quota d'OFF.
    if (tab !== 'recherche') return;
    const q = query.trim();
    if (q.length < 3){ setResults(null); setSearchErr(''); setVia(''); return; }
    if (/^\d{8,14}$/.test(q)) return;                     // un code se cherche au bouton
    const t = setTimeout(() => runSearch(q), 500);
    return () => clearTimeout(t);
  }, [query, runSearch, tab]);

  useEffect(() => () => { try { abortRef.current && abortRef.current.abort(); } catch {} }, []);

  // L'ajout rapide fait toujours une ligne de journal. Il fabrique en plus un
  // item — un aliment de la bibliothèque — dès qu'il y a de quoi en faire un :
  // un nom et des valeurs ramenables à 100 g. Le bloc de macros nu, lui, n'est
  // pas un item : c'est un correctif de journée, il n'a rien à venir encombrer.
  const submitQuickAdd = async ({ name, qty, unit, grams, meal:m, nutriments, per100, basis, keep, barcode }) => {
    let foodId = null;
    if (keep){
      const saved = store.saveFood({
        id: uid('f_'), source:'custom', barcode: barcode || null, name, brand:'',
        basis, servingG:null, imageUrl:'', nutriments: per100,
        favorite:false, lastUsedAt:Date.now(), createdAt:Date.now(),
      });
      if (saved) foodId = saved.id;
    }
    // Le mode « choisir » garde la moitié qui fabrique un item (c'est tout
    // l'intérêt d'« ingrédient » et « à code-barres ») et remplace seulement
    // la ligne de journal par une ligne de recette.
    if (pick){ onPickItems([mkItem({ name, grams, per100, foodId })]); return; }
    store.addLog({ day, meal:m, foodId, name, brand:'', qty, unit, grams, nutriments });
    onClose();
  };

  /* Un aliment du dehors rejoint la bibliothèque au moment où on s'en SERT,
     pas au moment où on le regarde. Il était enregistré dès le clic : ouvrir
     une fiche pour voir ses calories, puis annuler, laissait quand même un item
     de plus dans « Mes items ». On garde donc la fiche de côté (`pendingSave`)
     et c'est la validation de la quantité qui l'enregistre. */
  const pickFromSearch = async (f) => {
    if (!foodIsUsable(f)){ needsFood(f); return; }
    setPicked(f); setPendingSave(f);
  };

  // Un aliment de la table reçoit un identifiant à lui au passage — celui de la
  // table est le même pour tout le monde.
  const pickFromRef = async (f) => {
    const copy = { ...f, id: uid('f_'), lastUsedAt: Date.now() };
    setPicked(copy); setPendingSave(copy);
  };

  /* Les trois provenances en une seule liste. Ce qui les distingue est déjà
     écrit sur chaque ligne (la pastille d'origine), donc les séparer en trois
     colonnes qui défilent chacune de leur côté ne rangeait rien — ça obligeait
     juste à chercher trois fois.

     L'ordre, lui, porte une intention : ce qui s'appelle EXACTEMENT comme ce
     qu'on tape passe devant (« riz » ne doit pas se faire doubler par « riz au
     lait de coco »), puis ce qu'on a mis en favori, puis ce qu'on a déjà
     enregistré — le référentiel vient après, il est là pour ce qu'on n'a pas
     encore. À rang égal, l'ordre d'arrivée décide. */
  const hits = useMemo(() => {
    const raw = query.trim();
    if (raw.length < 2) return [];
    const needle = deburr(raw);
    const lower = raw.toLowerCase();

    const mine = store.foods
      .filter(f => foodLabel(f).toLowerCase().includes(lower))
      .sort((a,b) => (b.lastUsedAt || b.createdAt) - (a.lastUsedAt || a.createdAt))
      .slice(0, 12);
    const mineIds = new Set(mine.map(f => f.id));
    // Un aliment déjà à soi et sa fiche d'origine sont le même produit : on
    // garde le sien, corrigé et déjà utilisé, pas la fiche brute par-dessus.
    const known = new Set(store.foods.map(f => f.barcode).filter(Boolean));

    const outside = [...searchRefFoods(store.refFoods, raw, 10), ...(results || [])]
      .filter(f => !f.barcode || !known.has(f.barcode));

    const rank = (f) => (deburr(f.name || '') === needle ? 8 : 0)
                      + (f.favorite ? 4 : 0)
                      + (mineIds.has(f.id) ? 2 : 0);
    return [...mine, ...outside]
      .map((f, i) => ({ f, i, r: rank(f) }))
      .sort((a, b) => b.r - a.r || a.i - b.i)
      .map(x => x.f);
  }, [store.foods, store.refFoods, query, results]);

  // Oublier un item : le retirer de ce qui est à soi, comme s'il n'avait jamais
  // servi. Les journées déjà notées ne bougent pas — chaque ligne garde son
  // instantané de valeurs, seul le lien vers la fiche disparaît.
  const forgetFood = (f) => {
    if (confirm(`Oublier « ${f.name} » ? Il quitte tes items, comme si tu ne l'avais jamais utilisé. Les repas déjà notés gardent leurs valeurs.`))
      store.removeFood(f.id);
  };

  // Choisir une ligne : ce qui est déjà à soi s'ouvre tel quel, une fiche de la
  // table ou d'Open Food Facts rejoint d'abord la bibliothèque.
  const pickAny = (f) => {
    if (store.foods.some(x => x.id === f.id)){ setPendingSave(null); return setPicked(f); }
    if (f.source === 'ref') return pickFromRef(f);
    return pickFromSearch(f);
  };

  const myFoods = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = favOnly ? store.foods.filter(f => f.favorite) : store.foods;
    if (q) list = list.filter(f => foodLabel(f).toLowerCase().includes(q) || (f.barcode || '').includes(q));
    return sortItems(list, sortMode, {
      name: foodLabel,
      kcal: f => (f.nutriments || {}).kcal,
      used: f => f.lastUsedAt || f.createdAt,
    }).slice(0, 60);
  }, [store.foods, query, favOnly, sortMode]);

  if (picked){
    return (
      <QuantityModal
        title="Quelle quantité ?"
        food={picked}
        initialMeal={meal || defaultMealForNow()}
        /* La portion réglée ici suit l'aliment, qu'il soit déjà dans les items
           ou sur le point d'y entrer (`pendingSave`, écrit à la validation). */
        onServing={(g)=>{
          if (pendingSave && pendingSave.id === picked.id){
            const next = { ...pendingSave, servingG: g };
            setPendingSave(next); setPicked(next);
          } else {
            store.saveFood({ ...picked, servingG: g });
            setPicked(p => ({ ...p, servingG: g }));
          }
        }}
        pickMode={pick}
        onClose={onClose}
        onBack={()=>{ setPicked(null); setPendingSave(null); setScanNonce(n => n + 1); }}
        onSubmit={({ qty, unit, grams, meal:m, nutriments })=>{
          // C'est ici que l'aliment devient un item : on s'en sert vraiment.
          if (pendingSave) store.saveFood(pendingSave);
          if (pick){ onPickItems([itemFromFood(picked, grams)]); return; }
          // Si l'aliment n'a pas pu être enregistré (réseau, conflit), on note quand
          // même le repas : le snapshot suffit à le lire, seul le lien est perdu.
          const linked = pendingSave || store.foods.some(f => f.id === picked.id) ? picked.id : null;
          store.addLog({ day, meal:m, foodId:linked, name:picked.name, brand:picked.brand,
                         qty, unit, grams, nutriments });
          onClose();
        }}
      />
    );
  }

  const q = query.trim();
  const isCode = /^\d{8,14}$/.test(q);

  return (
    <div className="fd-add-page">
      <div className="fd-add-head">
        <div className="fd-add-head-txt">
          <h2>{pick ? 'Ajouter un ingrédient' : 'Ajouter'}</h2>
          <div className="modal-sub">
            {pick
              ? 'À la recette en cours'
              : <>{meal ? MEAL_LABEL[meal] : 'Bibliothèque'} · {dayLabel(dayKeyToTs(day)).toLowerCase()}</>}
          </div>
        </div>
        <button className="icon-btn fd-add-close" onClick={onClose} aria-label="Fermer">✕</button>
      </div>

      {/* Une seule rangée : les quatre façons d'ajouter quelque chose. Reste
          fixe pendant que le contenu en dessous défile — changer d'onglet ne
          demande jamais de remonter la page. */}
      <div className="fd-tabs fd-add-tabs">
        <Segmented size="small" scrollx>
          <button className={tab==='recherche'?'on':''} onClick={()=>setTab('recherche')}>Recherche</button>
          <button className={tab==='mesitems'?'on':''} onClick={()=>setTab('mesitems')}>Mes items</button>
          <button className={tab==='ia'?'on':''} onClick={()=>setTab('ia')}>IA</button>
          <button className={tab==='rapide'?'on':''} onClick={()=>{ if (tab !== 'rapide') openQuick({ name: q }); }}>Créer</button>
        </Segmented>
      </div>

      <div className="fd-add-body">
        {tab === 'recherche' && (
          <div className="fd-search">
            {/* Barre à icône, forme intégrée : le bouton rond est dans la barre
                parce qu'il ne fait pas autre chose qu'elle — il la remplit
                autrement. Un nom, ou une suite de chiffres : la barre reconnaît
                un code-barres pour ce qu'il est et va chercher le produit. */}
            <IconBar
              icon={<ScanIcon />} onIcon={()=>setScanOpen(v=>!v)} iconOn={scanOpen}
              iconLabel={scanOpen ? 'Fermer le scanner' : 'Scanner un code-barres'}
              className="fd-search-bar">
              <input placeholder="skyr, pain de mie, poulet, ou un code-barres…" value={query}
                onChange={e=>setQuery(e.target.value)}
                onKeyDown={e=>{ if(e.key==='Enter'){ runSearch(query); e.target.blur(); } }}
              />
            </IconBar>

            {scanOpen && (
              <div className="fd-scan-panel">
                <FoodScanner key={scanNonce} onCode={handleCode} />
              </div>
            )}

            {/* La même barre à icône que l'onglet d'à côté, à la même place :
                ce qu'on regarde à gauche, ce qui agit dessus à droite. Le
                bouton vignettes est le dernier rond des deux onglets — un
                même geste ne peut pas changer de coin selon l'onglet. */}
            <IconBar detached className="fd-mine-bar" buttons={[
              { icon:<ImageIcon />, onClick:()=>setThumbs(v=>!v), on:thumbs,
                label: thumbs ? 'Masquer les images' : 'Afficher les images' },
            ]}>
              <span className="serif fd-bar-note">
                {isCode ? 'Un code-barres — Entrée pour aller chercher le produit.'
                  : q.length < 3 ? 'Trois lettres suffisent — les résultats arrivent à la frappe.'
                  : searching ? 'Recherche…'
                  : `${hits.length} résultat${hits.length>1?'s':''}${via ? ` · ${via}` : ''}`}
              </span>
            </IconBar>

            {/* Une seule liste. Les pastilles d'origine disent déjà d'où vient
                chaque ligne, donc trois listes qui défilaient chacune de leur
                côté ne séparaient plus que le regard. */}
            <div className="fd-list">
              {hits.map(f => (
                <FoodPickRow key={`${f.source}_${f.id || f.barcode}`} food={f}
                  showImage={thumbs} onPick={()=>pickAny(f)}
                  refByBarcode={store.refByBarcode} />
              ))}
            </div>

            {results && !hits.length && !searching && (
              <p className="fd-note serif">
                Aucun produit trouvé pour « {q} ».{' '}
                <button className="fd-link" onClick={()=>openQuick({ name: q, mode:'aliment' })}>Le saisir à la main</button>
              </p>
            )}
            {searchErr && <p className="fd-note warn serif">{searchErr}</p>}

            {q.length >= 3 && !isCode && (
              <p className="fd-note fd-src-line serif">
                Vérifier par soi-même :{' '}
                <a href={offSearchUrl(q)} target="_blank" rel="noopener noreferrer">cette recherche sur Open Food Facts ↗</a>
              </p>
            )}
          </div>
        )}

        {tab === 'mesitems' && (
          <div className="fd-search">
            {/* La même barre que l'onglet Recherche : chercher dans ce qui est
                à soi n'est pas un autre geste que chercher dehors, seule la
                source change — et un code scanné retrouve d'abord ses items. */}
            <IconBar
              icon={<ScanIcon />} onIcon={()=>setScanOpen(v=>!v)} iconOn={scanOpen}
              iconLabel={scanOpen ? 'Fermer le scanner' : 'Scanner un code-barres'}
              className="fd-search-bar">
              <input placeholder="chercher dans mes items…" value={query}
                onChange={e=>setQuery(e.target.value)}
                onKeyDown={e=>{ if(e.key==='Enter') e.target.blur(); }} />
            </IconBar>

            {scanOpen && (
              <div className="fd-scan-panel">
                <FoodScanner key={scanNonce} onCode={handleCode} />
              </div>
            )}

            {/* Barre à icône, forme séparée : la barre est ici une bascule — ce
                qu'on regarde — et les deux ronds agissent dessus, l'un en la
                réduisant aux favoris, l'autre en montrant ou cachant les
                vignettes. Deux objets, donc deux contours. */}
            <IconBar detached className="fd-mine-bar" buttons={[
              // Ce qui manque à ses items, on le fabrique : le « + » mène là où
              // on pose les chiffres soi-même, avec ce qu'on cherchait déjà écrit.
              { icon:<PlusIcon size={13} />, onClick:()=>openQuick({ name: q, mode: mine === 'repas' ? 'repas' : 'aliment' }),
                label: mine === 'repas' ? 'Créer un repas' : 'Créer un aliment' },
              { icon:<SortIcon />, onClick:()=>setSortOpen(v=>!v), on:sortOpen, label:'Trier' },
              { icon:<StarIcon filled={favOnly} />, onClick:()=>setFavOnly(v=>!v), on:favOnly,
                label: favOnly ? 'Voir tout' : 'Ne voir que les favoris' },
              { icon:<ImageIcon />, onClick:()=>setThumbs(v=>!v), on:thumbs,
                label: thumbs ? 'Masquer les images' : 'Afficher les images' },
            ]}>
              <Segmented size="small">
                <button className={mine==='aliments'?'on':''} onClick={()=>setMine('aliments')}>Aliments</button>
                <button className={mine==='repas'?'on':''} onClick={()=>setMine('repas')}>Repas</button>
              </Segmented>
            </IconBar>

            {/* Le tri se déplie sous la barre, comme celui du rail : cinq options
                ne tiennent pas dans un rond, et un menu déroulant les cacherait. */}
            {sortOpen && (
              <div className="fd-sort-panel">
                <Segmented size="small" scrollx>
                  {ITEM_SORTS.map(o => (
                    <button key={o.id} className={sortMode===o.id?'on':''}
                      onClick={()=>setSortMode(o.id)}>{o.label}</button>
                  ))}
                </Segmented>
              </div>
            )}

            {mine === 'aliments' ? (
              <div className="fd-list">
                {myFoods.length
                  ? myFoods.map(f => (
                      <FoodPickRow key={f.id} food={f} showImage={thumbs}
                        onPick={()=>{ setPendingSave(null); setPicked(f); }}
                        favorite={f.favorite} onToggleFavorite={()=>store.toggleFavorite(f.id)}
                        onForget={()=>forgetFood(f)}
                        refByBarcode={store.refByBarcode} />
                    ))
                  : <p className="fd-note serif">
                      {favOnly
                        ? "Aucun aliment favori. L'étoile sur un aliment le range ici — de quoi retrouver en un geste ce que tu manges tous les jours."
                        : "Rien encore. Cherche un aliment, scanne un produit, ou crée-en un dans l'onglet Créer."}
                    </p>}
              </div>
            ) : (
              <MealsTab
                store={store} day={day} initialMeal={meal}
                favOnly={favOnly} query={query} sortMode={sortMode}
                pickMode={pick}
                onPick={pick ? (m)=>onPickItems(m.items) : null}
                onDone={onClose}
                onNew={null}
                onEdit={pick ? null : (m)=>setMealDraft(m)}
              />
            )}
          </div>
        )}

        {tab === 'ia' && (
          <AiAnalyseTab
            store={store} day={day} initialMeal={meal}
            pickMode={pick}
            onPickItems={pick ? onPickItems : null}
            onDone={onClose}
            onEditAsMeal={(draft)=>setMealDraft(draft)}
          />
        )}

        {tab === 'rapide' && (
          <QuickAddTab
            key={quickKey}
            seed={quickSeed}
            initialMeal={meal || defaultMealForNow()}
            pickMode={pick}
            onNewMeal={()=>setMealDraft({ name:'', items:[], steps:[], source:'custom' })}
            onSubmit={submitQuickAdd}
            onCancel={onClose}
          />
        )}

        {busy && <p className="fd-note serif">Recherche…</p>}
        {msg && <p className="fd-note warn serif">{msg}</p>}
      </div>

      {mealDraft && (
        <MealEditModal
          meal={mealDraft}
          store={store}
          onClose={()=>setMealDraft(null)}
          onSave={(m)=>{ store.saveMeal({ ...mealDraft, ...m }); setMealDraft(null); setTab('mesitems'); setMine('repas'); }}
          onDelete={store.meals.some(m => m.id === mealDraft.id)
            ? ()=>{ store.removeMeal(mealDraft.id); setMealDraft(null); } : null}
        />
      )}
    </div>
  );
}

// Une ligne de résultat : le nom, puis l'aperçu chiffré pour 100 g — de quoi
// trancher entre deux produits sans en ouvrir aucun. Les vignettes sont
// optionnelles : sans elles, la liste s'affiche instantanément.
/* Les actions d'une ligne, dans le même ordre partout : à gauche ce qui touche
   à l'item lui-même (l'oublier pour un aliment, l'ouvrir pour un repas) puis
   l'étoile ; à droite, seule, la flèche qui sort de l'app. Toutes sont des
   ronds `.icon-btn` — une icône cliquable est un bouton, pas un glyphe posé
   dans la marge. */
/* La part de chaque macro dans les calories d'un aliment — en calories, pas en
   grammes : un gramme de lipide en pèse 9 quand un gramme de glucide en pèse 4,
   et une barre calculée sur les grammes ferait paraître le gras trois fois plus
   léger qu'il n'est. */
function macroShare(n){
  const p = (n.protein || 0) * 4, g = (n.carbs || 0) * 4, l = (n.fat || 0) * 9;
  const t = p + g + l;
  if (!(t > 0)) return null;
  return { p: (p/t)*100, g: (g/t)*100, l: (l/t)*100 };
}

/* Les quatre chiffres d'un aliment sur UNE ligne, dans un bloc de largeur fixe :
   les calories calées à gauche, les trois macros en colonnes de largeur fixe à
   droite. C'est la largeur fixe qui fait tout le travail — les colonnes tombent
   au même endroit d'une carte à l'autre, donc l'œil compare verticalement sans
   lire, et la barre de composition mesure la même chose partout, ce qui la rend
   comparable elle aussi. Aucun trait dessiné : c'est l'alignement qui fait le
   tableau. La légende « kcal/100 g » vaut pour toute la ligne — sans elle, rien
   ne dirait à quoi ces grammes se rapportent. */
/* @atelier molecule — Les quatre chiffres d’un item sur une ligne — calories à gauche, macros en colonnes de largeur fixe. */
function MacroStrip({ n = {}, per = '100 g', compBar = false, className = '' }){
  const share = compBar ? macroShare(n) : null;
  // La lettre nomme la macro tant que rien d'autre ne le fait. Dès que la barre
  // est là, la couleur s'en charge — et deux façons de dire la même chose sur
  // la même ligne, c'est une de trop.
  const macro = (key, lab) => (
    <span className={`mc mc-${key}`} key={key} style={compBar ? { color: MACRO_BY_KEY[key].color } : undefined}>
      <b>{fmtMacro(n[key])}</b>{!compBar && <u>{lab}</u>}
    </span>
  );
  const bar = share && (
    <span className="comp" aria-hidden="true">
      <i style={{width:`${share.p}%`, background:MACRO_BY_KEY.protein.color}} />
      <i style={{width:`${share.g}%`, background:MACRO_BY_KEY.carbs.color}} />
      <i style={{width:`${share.l}%`, background:MACRO_BY_KEY.fat.color}} />
    </span>
  );
  return (
    <span className={`fd-macros ${className}`}>
      <span className="fd-macro-row">
        {/* Les calories restent en encre neutre, barre ou pas : c'est le total,
            pas une quatrième macro, et les trois couleurs ne se lisent comme un
            découpage que si le tout n'en porte aucune. */}
        <span className="mc mc-kcal">
          <b>{fmtNum(n.kcal, 0)}</b><u>{per ? `kcal/${per.replace(/\s+/g,'')}` : 'kcal'}</u>
        </span>
        {macro('protein', 'P')}
        {macro('carbs', 'G')}
        {macro('fat', 'L')}
      </span>
      {bar}
    </span>
  );
}

/* Les raccourcis de quantité. Il n'y en a AUCUN au départ : « 50 g / 100 g /
   200 g » étaient des devinettes, et personne ne pèse ses aliments par nombres
   ronds. C'est l'usage qui les fabrique — le « + » enregistre la valeur qu'on
   vient de taper, la croix la retire.

   Ils appartiennent à L'ITEM, pas au compte : 30 g est un raccourci de beurre,
   pas de riz, et une liste commune mélangeait les poids de tout ce qu'on mange.
   Rangés par item puis par unité (`prefs.itemPresets[itemId][unit]`), donc
   basculer entre grammes et portions change la rangée de raccourcis en même
   temps que l'unité — ce sont deux jeux différents pour le même aliment.
   (L'ancienne clé `prefs.qtyPresets`, commune à tous, n'est plus lue : la
   reprendre aurait versé les grammages de tout le monde dans chaque item.)

   Plus de plafond à quatre : la rangée défile latéralement. Le plafond existait
   pour qu'elle ne passe pas sur deux lignes ; par item, on en a naturellement
   peu, et celui qui en veut six ne doit pas se faire refuser le sixième. */
/* @atelier molecule — Les quantités qu’on reprend le plus souvent pour cet aliment, à un tap. */
function QtyPresets({ itemId, unit, value, onPick }){
  const accountPrefs = useContext(AccountPrefsContext) || LOCAL_ONLY_PREFS;
  const all = (accountPrefs.prefs && accountPrefs.prefs.itemPresets) || {};
  const mine = all[itemId] || {};
  const list = Array.isArray(mine[unit]) ? mine[unit] : [];
  const cur = parseFloat(String(value).replace(',', '.'));
  const known = !isNaN(cur) && list.includes(cur);
  const write = (next) => accountPrefs.savePrefs({
    itemPresets: { ...all, [itemId]: { ...mine, [unit]: next } },
  });
  if (!itemId) return null;
  return (
    <span className="fd-presets">
      {list.map(v => (
        <span className="fd-preset" key={v}>
          <button type="button" onClick={()=>onPick(String(v))}>{fmtNum(v, v % 1 ? 1 : 0)}</button>
          <button type="button" className="fd-preset-x" onClick={()=>write(list.filter(x => x !== v))}
                  aria-label={`Retirer le raccourci ${v}`} title="Retirer ce raccourci">✕</button>
        </span>
      ))}
      {!known && !isNaN(cur) && cur > 0 && (
        <button type="button" className="fd-preset-add" title="Garder cette quantité en raccourci"
                aria-label="Garder cette quantité en raccourci"
                onClick={()=>write([...list, cur].sort((a,b)=>a-b))}>＋</button>
      )}
    </span>
  );
}

// La barre de composition est un réglage de compte : la carte marche avec et
// sans, et c'est le même interrupteur pour toutes les listes.
const COMPBAR_KEY = 'tracklog.compBar';
/* @atelier technique — La barre de composition d’un item, calculée sur ses calories. */
function useCompBar(){
  const accountPrefs = useContext(AccountPrefsContext) || LOCAL_ONLY_PREFS;
  const [on] = useSyncedPref(accountPrefs, 'compBar', COMPBAR_KEY, true);
  return on;
}

/* La carte d'un item, en trois zones : l'image à gauche quand on l'a demandée,
   le nom et sa provenance au milieu, les chiffres à droite.
   La pastille d'origine a une largeur fixe — celle du plus long des quatre mots
   — pour que les trois ronds qui la suivent tombent au même endroit sur toutes
   les cartes ; alignés d'une ligne à l'autre, ils deviennent une colonne qu'on
   vise sans regarder. */
/* @atelier organisme — Une ligne de bibliothèque : l’item, son origine, ses macros, son étoile. */
function FoodPickRow({ food, onPick, showImage = false, favorite, onToggleFavorite,
                       onForget, onEdit, refByBarcode }){
  const n = food.nutriments || {};
  const src = foodSourceUrl(food, refByBarcode);
  const sub = itemSub(food, refByBarcode);
  const compBar = useCompBar();
  return (
    <div className={`fd-item-row ${showImage?'with-img':''}`}>
      {showImage && (
        <span className="fd-item-thumb">
          {food.imageUrl
            ? <img src={food.imageUrl} alt="" loading="lazy" />
            : <span className="fd-item-ph" aria-hidden="true">{(food.name || '?').slice(0,1).toUpperCase()}</span>}
        </span>
      )}
      <button className="fd-item fd-item-name" onClick={onPick}>
        <span className="n">{food.name}</span>
        {sub && <span className="fd-item-sub">{sub}</span>}
      </button>
      <span className="fd-item-foot">
        <OriginTag item={food} />
        {src && (
          <a className="icon-btn xs fd-src-btn" href={src} target="_blank" rel="noopener noreferrer"
             aria-label="Voir la fiche d'origine"
             title={food.source === 'ref' ? `Table Ciqual — ${food.sub || food.group}` : 'Voir la fiche sur Open Food Facts'}
             onClick={e=>e.stopPropagation()}><ExternalIcon size={10} /></a>
        )}
        {onToggleFavorite && (
          <button className={`icon-btn xs fd-fav ${favorite?'on':''}`} onClick={onToggleFavorite}
                  aria-pressed={!!favorite} title={favorite ? 'Retirer des favoris' : 'Mettre en favori'}>
            <StarIcon filled={!!favorite} size={10} />
          </button>
        )}
        {onEdit && (
          <button className="icon-btn xs fd-edit-btn" onClick={onEdit}
                  aria-label="Modifier" title="Modifier"><PencilIcon size={10} /></button>
        )}
        {onForget && (
          <button className="icon-btn xs fd-forget-btn" onClick={onForget}
                  aria-label="Oublier cet item" title="Oublier cet item"><TrashIcon size={10} /></button>
        )}
      </span>
      {/* Les chiffres sont eux aussi une zone de choix : la carte entière
          répond, sauf la rangée d'actions qui, elle, fait autre chose. */}
      <button className="fd-item-nums" onClick={onPick} tabIndex={-1} aria-hidden="true">
        <MacroStrip n={n} per={`100 ${food.basis || 'g'}`} compBar={compBar} />
      </button>
    </div>
  );
}

/* ---- Créer -----------------------------------------------------------------
   Poser les chiffres soi-même, quand ni la recherche ni l'IA ne servent à
   rien. Trois choses différentes sortent d'ici, et la bascule du haut dit
   laquelle — parce que la question « est-ce que ça reste ? » n'a pas la même
   réponse dans les trois cas :

     Ajout rapide  des calories et trois macros, versées dans la journée et
                   rien d'autre. Ce n'est pas un item : c'est un correctif de
                   journée — le sandwich du midi dont on connaît l'étiquette
                   mais qu'on ne remangera jamais. Il n'a rien à faire dans la
                   bibliothèque.
     Aliment       la même base, plus le poids mangé, ce que les macros
                   décrivent (100 g ou tout le poids), et — facultatif — son
                   code-barres. Ça fabrique un item : un aliment à soi,
                   réutilisable, et reconnu au scan s'il porte un code. Le
                   code n'est plus un mode à part : c'était le même formulaire
                   avec un champ de plus.
     Repas         une recette : plusieurs ingrédients d'un coup, avec ses
                   portions et ses étapes. Ouvre l'éditeur de repas.

   Les trois partagent la même première section, dans le même ordre, au même
   endroit : passer de l'une à l'autre ne redispose rien, ça ajoute ou retire
   une section en dessous.                                                    */
const QUICK_MODES = [
  { id:'rapide',  label:'Ajout rapide' },
  { id:'aliment', label:'Aliment' },
  { id:'repas',   label:'Repas' },
];

/* @atelier organisme — L’onglet Créer : ajout rapide, aliment ou repas, en simple ou approfondi. */
function QuickAddTab({ seed, initialMeal, pickMode, onNewMeal, onSubmit, onCancel }){
  // Un code déjà en main (scanné, inconnu de la base) ouvre directement le
  // mode Aliment : c'est le seul qui sache quoi en faire.
  const [mode, setMode] = useState(seed?.mode || (seed?.barcode ? 'aliment' : 'rapide'));
  const [name, setName] = useState(seed?.name || '');
  const [vals, setVals] = useState({});
  const [grams, setGrams] = useState('100');
  const [per100, setPer100] = useState(true);     // les macros décrivent 100 g, ou tout le poids
  const [basis, setBasis] = useState('g');        // g | ml
  const [barcode, setBarcode] = useState(seed?.barcode || '');
  const [scanOpen, setScanOpen] = useState(false);
  const [scanNonce, setScanNonce] = useState(0);
  const [meal, setMeal] = useState(initialMeal || defaultMealForNow());
  /* Simple / Approfondi — le même partage que l'analyse IA, et le même mot.
     En approfondi, les micronutriments s'ajoutent aux quatre macros : ils
     passent par le même `vals`, donc la mise à l'échelle au poids et le
     « pour 100 » les emportent sans qu'une ligne de calcul change. C'est le
     seul chemin pour qu'un aliment porte des micros sans étiquette. */
  const [advanced, setAdvanced] = useState(false);

  const isItem = mode === 'aliment';             // ce mode fabrique-t-il un aliment ?
  const seedReason = seed?.reason || '';         // 'unknown' | 'empty' — pourquoi on atterrit ici
  const g = Number(grams) || 0;

  const entered = useMemo(() => {
    const out = {};
    for (const k in vals){
      const v = parseFloat(String(vals[k]).replace(',', '.'));
      if (!isNaN(v)) out[k] = v;
    }
    return out;
  }, [vals]);

  // Un ajout rapide n'a pas de poids à déclarer : ce qu'on tape EST ce qu'on a
  // mangé, et la ligne de journal pèse 100 g par convention — invisible, et
  // suffisant pour que les totaux du jour tombent juste.
  const eatenGrams = isItem ? g : 100;
  const perQty = isItem ? !per100 : true;         // les chiffres valent pour le poids saisi
  const nutriments = perQty ? entered : scaleNutriments(entered, eatenGrams);
  const per100Values = perQty
    ? (eatenGrams > 0 ? scaleNutriments(entered, (100 / eatenGrams) * 100) : {})
    : entered;

  const hasKcal = typeof entered.kcal === 'number';
  const canSave = hasKcal && eatenGrams > 0 && (!isItem || name.trim().length > 0);

  const submit = () => {
    if (!canSave) return;
    onSubmit({
      name: name.trim() || 'Ajout rapide',
      qty: eatenGrams, unit: isItem ? basis : UNIT_NONE, grams: eatenGrams, meal, nutriments,
      per100: per100Values,
      basis,
      keep: isItem,
      barcode: isItem ? cleanCode(barcode) || null : null,
    });
  };

  const enterSubmits = e=>{ if (e.key === 'Enter') submit(); };

  return (
    <div className="fd-manual-entry">
      <div className="fd-tabs fd-quick-tabs">
        <Segmented size="small" scrollx>
          {QUICK_MODES.map(m => (
            <button key={m.id} className={mode===m.id?'on':''}
                    onClick={()=>{ setMode(m.id); if (m.id === 'repas') onNewMeal(); }}>{m.label}</button>
          ))}
        </Segmented>
        {/* À droite de la barre de modes : ce n'est pas un quatrième mode mais
            la profondeur du même formulaire. Caché pour un repas, qui n'a pas
            de valeurs à lui — ce sont celles de ses ingrédients. */}
        {mode !== 'repas' && (
          <Segmented size="small">
            <button className={!advanced?'on':''} onClick={()=>setAdvanced(false)}>Simple</button>
            <button className={advanced?'on':''} onClick={()=>setAdvanced(true)}>Approfondi</button>
          </Segmented>
        )}
      </div>

      <p className="fd-note serif">
        {mode === 'rapide'
          ? (pickMode
              ? "Des calories et trois macros, posées telles quelles dans la recette. Rien n'est enregistré comme aliment à part."
              : "Des calories et trois macros, versées dans la journée. Rien n'est enregistré comme aliment : c'est un correctif de journée, pas un item.")
          : mode === 'aliment'
          ? (pickMode
              ? "Un aliment à toi, gardé dans tes items — réutilisable ailleurs, et ajouté ici tout de suite."
              : "Un aliment à toi, gardé dans tes items — réutilisable, et déjà noté pour aujourd'hui.")
          : "Une recette : plusieurs ingrédients d'un coup, ses portions, ses étapes."}
      </p>

      {/* Un scan qui n'a rien donné laissait l'utilisateur devant un formulaire
          sans lui dire ce qui venait de se passer : le message posé par
          `handleCode` était effacé par `openQuick` dans la foulée. L'explication
          vit donc dans la page, pas dans un message fugace, et répond aux deux
          seules questions du moment — ce qui a raté, et ce que ça coûte de le
          réparer. Rendre à Open Food Facts est proposé à part, jamais confondu
          avec le formulaire : ce sont deux gestes, pour deux portées. */}
      {isItem && seedReason && (
        <div className="card fd-card">
          <p className="section-label">
            {seedReason === 'empty' ? 'Fiche sans valeurs' : 'Produit inconnu'}
          </p>
          <p className="fd-note serif">
            {seedReason === 'empty'
              ? <>Ce produit existe sur Open Food Facts, mais sa fiche ne porte <b>aucune valeur nutritionnelle</b> — personne ne les a encore saisies.</>
              : <>Ce code-barres n'est dans <b>aucune base</b> : ni Open Food Facts, ni la table Ciqual. C'est courant pour les marques de distributeur.</>}
          </p>
          <p className="fd-note serif">
            Ce que tu fais ici : tu remplis sa fiche <b>une fois</b>. Elle rejoint tes
            aliments, et au prochain scan le produit sortira tout seul — même sans réseau.
          </p>
          {cleanCode(barcode).length >= 8 && (
            <p className="fd-note serif fd-card-note">
              Pour qu'il existe aussi pour les autres, tu peux{' '}
              <a className="fd-link" target="_blank" rel="noopener noreferrer"
                 href={seedReason === 'empty'
                   ? offProductUrl(cleanCode(barcode))
                   : offAddProductUrl(cleanCode(barcode))}>
                {seedReason === 'empty' ? 'compléter sa fiche' : 'le créer'} sur Open Food Facts ↗
              </a>
              , la base publique où Tracklog cherche. C'est à part : ça ne remplit pas
              le formulaire ci-dessous.
            </p>
          )}
        </div>
      )}

      {mode === 'repas' ? (
        <div className="card fd-card">
          <p className="section-label">Nouveau repas</p>
          <p className="fd-note serif fd-card-note" style={{marginTop:0}}>
            Un repas rassemble plusieurs ingrédients — un petit-déjeuner habituel, un plat qui
            revient — avec ce qu'il produit en portions et, si tu veux, sa recette. Son éditeur
            s'ouvre par-dessus ; en le fermant tu reviens ici.
          </p>
          <button className="fd-add full" onClick={onNewMeal}>＋ Créer un repas</button>
        </div>
      ) : (
      <>
      {/* Chaque section vit dans son propre cadre — la même carte que partout
          ailleurs dans l'app — plutôt qu'un simple filet horizontal : le
          regard sait où une question finit et où la suivante commence. */}
      <div className="card fd-card">
        <p className="section-label">Nom et macros</p>
        <div className="field">
          <label>Nom</label>
          <input value={name} onChange={e=>setName(e.target.value)}
                 placeholder={mode==='rapide' ? 'Sandwich du midi (facultatif)' : 'Poulet rôti, gâteau de mamie…'} />
        </div>
        {FOOD_MACROS.map(m => (
          <NumField key={m.key} label={m.short} unit={m.unit} value={vals[m.key]}
                    onChange={v=>setVals(s => ({ ...s, [m.key]: v }))} onKeyDown={enterSubmits} />
        ))}
      </div>

      {/* Les micros, dans les mêmes rangées que les macros (`NumField`) et dans
          les unités de l'app. Laissé vide = pas renseigné, jamais zéro : un 0
          affirmerait qu'il n'y en a pas. */}
      {advanced && (
        <div className="card fd-card">
          <p className="section-label">Détail et micronutriments</p>
          <p className="fd-note serif fd-card-note" style={{marginTop:0,marginBottom:12}}>
            Tout est facultatif — ce qui reste vide n'est pas compté comme zéro,
            simplement comme non renseigné.
          </p>
          {[...FOOD_DETAILS, ...FOOD_MICROS].map(d => (
            <NumField key={d.key} label={MICRO_LABELS[d.key] || d.label} unit={d.unit} value={vals[d.key]}
                      onChange={v=>setVals(s => ({ ...s, [d.key]: v }))} onKeyDown={enterSubmits} />
          ))}
        </div>
      )}

      {/* Section 2 — ce que les chiffres du dessus décrivent, puis le poids.
          Dans cet ordre : la question « pour 100 g ou pour tout ? » porte sur
          les macros qu'on vient de taper, elle les suit donc immédiatement ;
          le poids mangé n'a de sens qu'une fois cette réponse donnée. */}
      {isItem && (
        <div className="card fd-card">
          <p className="section-label">Valeurs et quantité</p>
          <div className="field">
            <label>Les macros</label>
            <Segmented scrollx>
              <button className={per100?'on':''} onClick={()=>setPer100(true)}>valent pour 100 {basis}</button>
              <button className={!per100?'on':''} onClick={()=>setPer100(false)}>valent pour tout</button>
            </Segmented>
          </div>
          <div className="field" style={{borderBottom:'none'}}>
            <label>Mangé</label>
            <div className="fd-qty-inline">
              <input type="number" step="any" min="0" inputMode="decimal"
                     value={grams} onChange={e=>setGrams(e.target.value)} />
              <Segmented>
                {['g','ml'].map(u => (
                  <button key={u} className={basis===u?'on':''} onClick={()=>setBasis(u)}>{u}</button>
                ))}
              </Segmented>
            </div>
          </div>
          {hasKcal && g > 0 && Math.abs(g - 100) > 0.01 && (
            <div className="fd-preview">
              <MacroStrip n={nutriments} per={null} className="fd-macros-wide" />
            </div>
          )}
        </div>
      )}

      {/* Section 3 — le code, tapé ou scanné : les deux remplissent le même
          champ. Facultative : sans code l'aliment existe pareil, il ne se
          retrouve simplement pas au scan. */}
      {isItem && (
        <div className="card fd-card">
          <p className="section-label">Code-barres — facultatif</p>
          {/* Barre à icône, forme intégrée : le champ EST la barre, le bouton
              rond qui sort la caméra n'y ajoute qu'une seconde façon de
              l'écrire — comme la recherche et son scanner. */}
          <IconBar className="fd-code-bar"
            icon={<ScanIcon />} onIcon={()=>setScanOpen(v=>!v)} iconOn={scanOpen}
            iconLabel={scanOpen ? 'Fermer le scanner' : 'Scanner le code'}>
            <input inputMode="numeric" placeholder="3017620422003" value={barcode}
                   onChange={e=>setBarcode(e.target.value)} />
          </IconBar>
          {scanOpen && (
            <div className="fd-scan-panel">
              <FoodScanner key={scanNonce} onCode={(code)=>{ setBarcode(code); setScanOpen(false); setScanNonce(n=>n+1); }} />
            </div>
          )}
          <p className="fd-note serif fd-card-note">
            {cleanCode(barcode).length >= 8
              ? <>Code <span className="mono">{cleanCode(barcode)}</span> — cet aliment sortira tout seul au prochain scan.</>
              : 'Sans code, ça reste un aliment normal : simplement, aucun scan ne le retrouvera.'}
          </p>
        </div>
      )}

      {/* Ce qu'on fabrique ici rejoint une recette, pas une journée, quand la
          page est ouverte depuis un repas : plus de repas à choisir. */}
      {!pickMode && (
        <div className="card fd-card">
          <p className="section-label">Repas</p>
          <Segmented size="small" scrollx>
            {MEALS.map(m => (
              <button key={m.id} className={meal===m.id?'on':''} onClick={()=>setMeal(m.id)}>{m.label}</button>
            ))}
          </Segmented>
        </div>
      )}

      <div className="modal-actions">
        <button className="ghost" onClick={onCancel}>Annuler</button>
        <button className="primary" disabled={!canSave} onClick={submit}>
          {pickMode ? (isItem ? 'Créer et ajouter' : 'Ajouter')
                    : (isItem ? 'Créer et noter' : 'Noter')}
        </button>
      </div>
      </>
      )}
    </div>
  );
}

/* ---- Quantité ------------------------------------------------------------- */
/* `onServing` : la portion d'un aliment se règle ici, là où on s'en sert. Un
   aliment qui n'en a pas peut en recevoir une (« une tranche = 25 g »), une
   portion héritée d'Open Food Facts peut être corrigée, et la ramener à 1 ou 0
   la supprime — une portion d'un gramme ne dit rien de plus que le gramme.
   C'est la seule chose qu'on ait le droit de retoucher sur une fiche venue du
   dehors, et pour cause : ce n'est pas une propriété de l'aliment mais de la
   façon dont on le sert. */
/* @atelier modale — Le poids ou la portion qu’on verse, avec ses presets. */
function QuantityModal({ title, food, initialQty, initialUnit, initialMeal, pickMode,
                         onClose, onBack, onSubmit, onDelete, onServing }){
  const [serving, setServing] = useState(food.servingG && food.servingG > 1 ? String(food.servingG) : '');
  const servingG = (() => { const n = parseFloat(String(serving).replace(',', '.')); return n > 1 ? n : 0; })();
  const hasServing = servingG > 0;
  const [unit, setUnit] = useState(initialUnit || (hasServing ? 'portion' : (food.basis || 'g')));
  // Régler une portion à 1 ou 0 la fait disparaître : l'unité doit alors
  // revenir aux grammes toute seule, sinon on resterait sur une unité éteinte.
  useEffect(() => { if (!hasServing && unit === 'portion') setUnit(food.basis || 'g'); }, [hasServing]);
  // Ce qui est réglé ici suit l'aliment : la prochaine fois, sa portion est là.
  const commitServing = () => { if (onServing && servingG !== (food.servingG || 0)) onServing(servingG || null); };
  // Vide à l'ouverture : un champ pré-rempli fait croire que la valeur est déjà
  // la bonne, et il faut l'effacer avant de taper la sienne. On ne pré-remplit
  // que pour corriger une ligne déjà notée.
  const [qty, setQty] = useState(initialQty != null ? String(initialQty) : '');
  const [meal, setMeal] = useState(initialMeal || defaultMealForNow());

  const grams = resolveGrams(qty, unit, { ...food, servingG });
  const nutriments = useMemo(() => scaleNutriments(food.nutriments || {}, grams), [food, grams]);
  const canSave = grams > 0;

  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal fd-modal" onClick={e=>e.stopPropagation()} style={{maxWidth:420}}>
        <h2>{title}</h2>
        <div className="modal-sub">
          {foodLabel(food)}
          {foodSourceUrl(food) && (
            <>{' · '}<a className="fd-src-link" href={foodSourceUrl(food)} target="_blank" rel="noopener noreferrer">
              {food.source === 'ref' ? 'fiche Ciqual ↗' : 'fiche Open Food Facts ↗'}
            </a></>
          )}
        </div>

        {/* Le chiffre, son unité, puis les raccourcis — dans cet ordre, sur la
            même ligne : on tape d'abord, on range ensuite. */}
        <div className="fd-qty">
          <input
            type="number" step="any" min="0" inputMode="decimal" value={qty} placeholder="combien ?"
            aria-label="Quantité"
            onChange={e=>setQty(e.target.value)}
            onKeyDown={e=>{ if(e.key==='Enter' && canSave){ commitServing(); onSubmit({ qty:Number(qty), unit, grams, meal, nutriments }); } }}
          />
          {/* La portion porte sa propre saisie, comme la valeur cible d'un
              tracker : une option qui s'élargit une fois choisie plutôt qu'une
              ligne de réglage de plus dans une fenêtre qui n'en demande qu'un.
              Un `<label>` et pas un `<button>` — on ne tape pas dans un bouton. */}
          <Segmented>
            <button className={unit!=='portion'?'on':''} onClick={()=>setUnit(food.basis)}>{food.basis}</button>
            {unit === 'portion' ? (
              <label className="seg-opt on">
                portion
                <input type="number" step="any" min="0" inputMode="decimal"
                       value={serving} placeholder="—" aria-label="Poids d'une portion"
                       onChange={e=>setServing(e.target.value)} onBlur={commitServing} />
                <span className="np-unit">{food.basis}</span>
              </label>
            ) : (
              <button onClick={()=>setUnit('portion')}>
                {hasServing ? `portion (${fmtNum(servingG,0)} ${food.basis})` : 'portion…'}
              </button>
            )}
          </Segmented>
          <QtyPresets itemId={food.id} unit={unit} value={qty} onPick={setQty} />
        </div>

        {/* Les mêmes cases que sur une carte d'item — mais ici les chiffres
            portent sur la quantité saisie, pas sur 100 g. */}
        <div className="fd-preview">
          <MacroStrip n={nutriments} per={null} className="fd-macros-wide" />
        </div>

        {/* En mode « choisir un ingrédient », l'aliment ne rejoint pas une
            journée mais une recette : demander à quel repas n'aurait aucun sens. */}
        {!pickMode && (
          <div className="field" style={{borderBottom:'none'}}>
            <label>Repas</label>
            <Segmented size="small" scrollx>
              {MEALS.map(m => (
                <button key={m.id} className={meal===m.id?'on':''} onClick={()=>setMeal(m.id)}>{m.label}</button>
              ))}
            </Segmented>
          </div>
        )}

        {/* Deux boutons, pas trois : « Annuler » remet là d'où l'on vient — la
            liste — plutôt que de fermer tout l'ajout. Renoncer à une quantité
            n'est pas renoncer à ajouter quelque chose. */}
        {/* La suppression vit ici, dans la fenêtre de modification : c'est le
            même geste que corriger la ligne, et la sortir sur chaque ligne du
            journal l'aurait mise à un pouce de distance d'un tap de trop. */}
        <div className="modal-actions">
          {onDelete && (
            <button className="danger" onClick={()=>{ if (confirm('Supprimer cette ligne du journal ?')) onDelete(); }}>
              Supprimer
            </button>
          )}
          <button className="ghost" onClick={onBack || onClose}>Annuler</button>
          <button className="primary" disabled={!canSave}
            onClick={()=>{ commitServing(); onSubmit({ qty:Number(qty), unit, grams, meal, nutriments }); }}>
            {pickMode ? 'Ajouter' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---- Créer un aliment ------------------------------------------------------
   Uniquement créer : un aliment déjà enregistré ne se corrige plus. Ce qui
   vient de Ciqual ou d'Open Food Facts est traité comme la fiche de l'aliment,
   pas comme un brouillon à retoucher — sinon deux personnes qui scannent le
   même produit ne parlent bientôt plus de la même chose. Pour un aliment à
   soi, il y a l'onglet Créer ; pour se débarrasser d'une fiche, il y a
   « oublier ».                                                               */
/* @atelier modale — La fiche d’un aliment de la bibliothèque. */
function FoodEditModal({ food, onClose, onSave }){
  const [name, setName] = useState(food.name || '');
  const [brand, setBrand] = useState(food.brand || '');
  const [basis, setBasis] = useState(food.basis || 'g');
  const [serving, setServing] = useState(food.servingG != null ? String(food.servingG) : '');
  const [vals, setVals] = useState(() => {
    const o = {};
    for (const k in (food.nutriments || {})) o[k] = String(food.nutriments[k]);
    return o;
  });
  const [showMore, setShowMore] = useState(
    FOOD_DETAILS.concat(FOOD_MICROS).some(x => food.nutriments && food.nutriments[x.key] != null)
  );

  const setVal = (k, v) => setVals(s => ({ ...s, [k]: v }));
  const canSave = name.trim().length > 0 && vals.kcal !== '' && vals.kcal != null && !isNaN(parseFloat(vals.kcal));

  const submit = () => {
    const nutriments = {};
    for (const k in vals){
      const v = parseFloat(String(vals[k]).replace(',', '.'));
      if (!isNaN(v)) nutriments[k] = v;
    }
    onSave({
      ...food,
      name: name.trim(),
      brand: brand.trim(),
      basis,
      servingG: serving.trim() ? parseFloat(serving.replace(',', '.')) : null,
      nutriments,
      // Un produit scanné qu'on complète à la main reste rattaché à son code-barres :
      // c'est ce qui fait qu'au prochain scan, il est reconnu tout de suite.
      source: food.source === 'off' ? 'off' : 'custom',
    });
  };

  const numField = (key, label, unit) => (
    <NumField key={key} label={label} unit={unit} value={vals[key]} onChange={v=>setVal(key, v)} />
  );

  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal fd-modal" onClick={e=>e.stopPropagation()}>
        <h2>Nouvel aliment</h2>
        <div className="modal-sub">
          Les valeurs sont celles de l'étiquette, pour 100 {basis}.
          {food.barcode ? ` Code ${food.barcode}.` : ''}
        </div>

        <div className="field">
          <label>Nom</label>
          <input value={name} onChange={e=>setName(e.target.value)} placeholder="Riz basmati cuit" />
        </div>
        <div className="field">
          <label>Marque</label>
          <input value={brand} onChange={e=>setBrand(e.target.value)} placeholder="optionnel" />
        </div>
        <div className="field">
          <label>Base</label>
          <Segmented>
            <button className={basis==='g'?'on':''} onClick={()=>setBasis('g')}>solide (g)</button>
            <button className={basis==='ml'?'on':''} onClick={()=>setBasis('ml')}>liquide (ml)</button>
          </Segmented>
        </div>
        <div className="field">
          <label>Portion</label>
          <div className="field-num">
            <input type="number" step="any" min="0" placeholder="optionnel"
              value={serving} onChange={e=>setServing(e.target.value)} />
            <span className="unit">{basis}</span>
          </div>
        </div>

        <div className="modal-section">
          <p className="section-label">Pour 100 {basis}</p>
          {FOOD_MACROS.map(m => numField(m.key, m.label, m.unit))}
        </div>

        <div className="modal-section">
          <button className="fd-link" onClick={()=>setShowMore(v=>!v)}>
            {showMore ? 'Masquer' : 'Ajouter'} le détail et les micronutriments
          </button>
          {showMore && (
            <div className="fd-more-fields">
              {FOOD_DETAILS.map(d => numField(d.key, d.label, d.unit))}
              {FOOD_MICROS.map(m => numField(m.key, m.label, m.unit))}
            </div>
          )}
        </div>

        <div className="modal-actions">
          <button className="ghost" onClick={onClose}>Annuler</button>
          <button className="primary" disabled={!canSave} onClick={submit}>Enregistrer</button>
        </div>
      </div>
    </div>
  );
}

/* ---- Objectifs ------------------------------------------------------------ */
const MACRO_GOAL_KEYS = ['protein', 'carbs', 'fat'];

/* @atelier modale — Les objectifs quotidiens, leurs modes et leur jour de prise d’effet. */
function GoalsModal({ goals, isSet, fromDay, onClose, onSave }){
  const [kcalStr, setKcalStr] = useState(goals.kcal != null ? String(goals.kcal) : '');
  const [weightStr, setWeightStr] = useState(goals.weightKg != null ? String(goals.weightKg) : '');
  // Un objectif de macro se retape sous la forme où il a été réglé : un
  // gramme direct, ou le ratio (% de kcal, g/kg) qui l'a produit — pas le
  // gramme calculé, qu'on redemanderait sinon à recalculer à la main à
  // chaque ouverture.
  const initMacro = (key) => {
    const mode = goals[key + 'Mode'] || 'grams';
    const raw = mode === 'grams' ? goals[key] : goals[key + 'Ratio'];
    return { mode, raw: raw != null ? String(raw) : '' };
  };
  const [macro, setMacro] = useState(() => Object.fromEntries(MACRO_GOAL_KEYS.map(k => [k, initMacro(k)])));

  const kcalNum = (() => { const n = parseFloat(kcalStr.replace(',', '.')); return isNaN(n) ? null : n; })();
  const weightNum = (() => { const n = parseFloat(weightStr.replace(',', '.')); return isNaN(n) ? null : n; })();
  const macroNum = (key) => { const n = parseFloat(String(macro[key].raw).replace(',', '.')); return isNaN(n) ? null : n; };
  const macroGrams = (key) => macroGramsFromRatio(key, macro[key].mode, macroNum(key), kcalNum, weightNum);
  const setMode = (key, mode) => setMacro(s => ({ ...s, [key]: { ...s[key], mode } }));
  const setRaw = (key, raw) => setMacro(s => ({ ...s, [key]: { ...s[key], raw } }));

  const grams = Object.fromEntries(MACRO_GOAL_KEYS.map(k => [k, macroGrams(k)]));

  /* Ce qu'il resterait à mettre dans la troisième macro pour tomber sur la
     cible calorique. Deux macros posées et des calories visées laissent une
     seule inconnue : autant l'afficher plutôt que de faire sortir la
     calculette. C'est une suggestion, pas une valeur — d'où le placeholder :
     tant qu'on n'a rien tapé, rien n'est enregistré.

     Elle est rendue dans l'unité du mode choisi pour CE champ : le nombre
     change de forme quand on bascule en % ou en g/kg, parce que c'est le même
     objectif dit autrement. */
  const suggestion = (key) => {
    if (!kcalNum || macroNum(key) != null) return '';
    const others = MACRO_GOAL_KEYS.filter(k => k !== key);
    if (others.some(k => grams[k] == null)) return '';
    const left = kcalNum - others.reduce((sum, k) => sum + grams[k] * MACRO_KCAL_FACTOR[k], 0);
    if (left <= 0) return '';
    const mode = macro[key].mode;
    if (mode === 'percent') return fmtNum((left / kcalNum) * 100, 0);
    if (mode === 'perkg') return weightNum ? fmtNum(left / MACRO_KCAL_FACTOR[key] / weightNum, 1) : '';
    return fmtNum(left / MACRO_KCAL_FACTOR[key], 0);
  };
  // 4 kcal/g pour les protéines et les glucides, 9 pour les lipides : de quoi
  // voir tout de suite si les trois macros tiennent dans l'objectif calorique,
  // quel que soit le mode qui les a produites.
  const implied = (grams.protein || 0) * 4 + (grams.carbs || 0) * 4 + (grams.fat || 0) * 9;
  const usesWeight = MACRO_GOAL_KEYS.some(k => macro[k].mode === 'perkg');

  const submit = () => {
    const patch = { kcal: kcalNum, weightKg: weightNum };
    for (const k of MACRO_GOAL_KEYS){
      patch[k] = grams[k];
      patch[k + 'Mode'] = macro[k].mode;
      patch[k + 'Ratio'] = macro[k].mode === 'grams' ? null : macroNum(k);
    }
    onSave(patch);
  };

  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()} style={{maxWidth:380}}>
        <h2>Objectifs du jour</h2>
        {/* Un objectif n'est pas un réglage global mais une consigne datée :
            dire depuis quand elle vaut est ce qui rend lisible le fait que les
            jours d'avant, eux, gardent la leur. */}
        <div className="modal-sub">
          {fromDay === dayKey(Date.now())
            ? "À partir d'aujourd'hui"
            : `À partir du ${dayLabel(dayKeyToTs(fromDay)).toLowerCase()}`}
        </div>
        <p className="fd-note serif">
          {isSet
            ? 'Ce que vous visez à partir de ce jour-là. Les jours précédents gardent l’objectif qui était le leur.'
            : 'Valeurs par défaut — remplacez-les par les vôtres. Elles vaudront à partir de ce jour-là, et pour les suivants.'}
        </p>

        <div className="field">
          <label>{MACRO_BY_KEY.kcal.label}</label>
          <div className="field-num">
            <input type="number" step="any" min="0"
              value={kcalStr} onChange={e=>setKcalStr(e.target.value)} />
            <span className="unit">{MACRO_BY_KEY.kcal.unit}</span>
          </div>
        </div>

        {/* Le poids n'est demandé que pour calculer un g/kg — mais il reste ici,
            pas replié derrière le mode, pour ne pas le faire disparaître et
            réapparaître à chaque bascule de Segmented. */}
        <div className="field" style={{opacity: usesWeight ? 1 : 0.55}}>
          <label>Poids</label>
          <div className="field-num">
            <input type="number" step="any" min="0"
              value={weightStr} onChange={e=>setWeightStr(e.target.value)}
              placeholder={usesWeight ? 'requis pour g/kg' : 'optionnel'} />
            <span className="unit">kg</span>
          </div>
        </div>

        {MACRO_GOAL_KEYS.map(key => {
          const m = MACRO_BY_KEY[key];
          const mode = macro[key].mode;
          const modeDef = GOAL_MODES.find(g => g.id === mode);
          const computed = grams[key];
          return (
            <div className="field" style={{flexDirection:'column',alignItems:'stretch',gap:8}} key={key}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10}}>
                <label style={{width:'auto'}}>{m.label}</label>
                <Segmented size="small">
                  {GOAL_MODES.map(gm => (
                    <button key={gm.id} className={mode===gm.id?'on':''} onClick={()=>setMode(key, gm.id)}>{gm.label}</button>
                  ))}
                </Segmented>
              </div>
              <div style={{display:'flex',alignItems:'baseline',gap:8}}>
                <input type="number" step="any" min="0" style={{width:'100%'}}
                  placeholder={suggestion(key)}
                  value={macro[key].raw} onChange={e=>setRaw(key, e.target.value)} />
                <span className="unit">{modeDef.unit(m)}</span>
                {mode !== 'grams' && (
                  <span className="goal-macro-derived mono">
                    {computed != null ? `→ ${fmtNum(computed, 0)} g` : `→ renseigne ${mode==='percent' ? 'les calories' : 'le poids'}`}
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {implied > 0 && (
          <p className="fd-note serif">
            Ces macros font <span className="mono">{fmtNum(implied,0)} kcal</span>
            {kcalNum ? ` pour un objectif de ${fmtNum(kcalNum,0)} kcal.` : '.'}
            {kcalNum && MACRO_GOAL_KEYS.every(k => grams[k] != null) && Math.abs(kcalNum - implied) >= 5
              ? ` Il ${kcalNum > implied ? 'manque' : 'dépasse de'} ${fmtNum(Math.abs(kcalNum - implied),0)} kcal.`
              : ''}
          </p>
        )}
        <div className="modal-actions">
          <button className="ghost" onClick={onClose}>Annuler</button>
          <button className="primary" onClick={submit}>Enregistrer</button>
        </div>
      </div>
    </div>
  );
}

/* ---- Vues ------------------------------------------------------------------
   Trois façons de regarder ce qu'on a mangé, sur la même période : les quatre
   macros une par une, leur répartition jour après jour, et les micros.

   Rien n'est redessiné ici : une carte de graphe de Food est la `ChartCard` de
   l'onglet Vues, avec le même curseur de densité, les mêmes échelles de
   période et le même engrenage. Un nutriment EST un tracker — seule la nature
   de ce qu'il suit change, et ce n'est pas une raison pour en refaire un.
   ---------------------------------------------------------------------------- */

const FOOD_CHART_ID = (key) => 'food:' + key;

/* Les micros n'ont pas, comme les macros, une couleur qu'on apprend une fois :
   on leur en distribue une du nuancier de l'app pour que deux graphes voisins
   ne se confondent pas — et elle se change comme celle d'un tracker. */
const FOOD_MICRO_SPECS = [...FOOD_DETAILS, ...FOOD_MICROS].map((d, i) => ({
  key: d.key,
  label: MICRO_LABELS[d.key] || d.label,
  unit: d.unit,
  rda: d.rda || null,
  color: COLORS[i % COLORS.length],
}));

/* Les réglages d'affichage de ces trackers virtuels vivent dans les
   préférences de compte (`prefs.foodCharts`), pas dans la table `trackers` : ce
   ne sont pas des trackers qu'on crée, ce sont ceux que Food a toujours eus —
   les faire apparaître dans le Log, le rail et les filtres serait mentir sur
   ce qu'ils sont. Ils suivent quand même le compte, comme tout réglage. */
/* @atelier technique — Les nutriments vus comme des trackers, fabriqués à la volée. */
function useFoodCharts(){
  const accountPrefs = useContext(AccountPrefsContext) || LOCAL_ONLY_PREFS;
  const saved = accountPrefs.prefs.foodCharts || {};
  const trackerFor = useCallback((spec) => ({
    id: FOOD_CHART_ID(spec.key),
    name: spec.label, color: spec.color, type: 'number', unit: spec.unit,
    // Ce qu'on mange est noté à la journée : un point = un jour, tous les jours
    // comptent, et il n'y a ni joker ni fenêtre d'activité à faire respecter.
    daily: true, aggregate: 'avg', multiple: false, choices: null, members: null,
    windowEnabled: false, jokerEnabled: false, goodDirection: 'up', targetValue: null,
    curveStyle: 'line', chartGrain: 'day', cumulative: false,
    ...(saved[spec.key] || {}),
  }), [saved]);
  const saveChart = useCallback((key, patch) => {
    accountPrefs.savePrefs({ foodCharts: { ...saved, [key]: { ...(saved[key] || {}), ...patch } } });
  }, [accountPrefs, saved]);
  return { trackerFor, saveChart };
}

// Les totaux jour par jour sur la période — la matière première des trois
// onglets. Un jour sans repas noté reste dans la liste : un trou dans le suivi
// est une information, pas un jour à sauter.
/* @atelier technique — Les journées alimentaires d’une période, agrégées. */
function useFoodDays(store, rangeDays){
  return useMemo(() => {
    const out = [];
    const today = startOfDay(Date.now());
    for (let i = rangeDays - 1; i >= 0; i--){
      const ts = today - i * 86400000;
      const dk = dayKey(ts);
      const rows = store.logsByDay[dk] || [];
      out.push({ dk, ts, logged: rows.length > 0,
                 totals: rows.length ? sumNutriments(rows.map(l => l.nutriments)) : {} });
    }
    return out;
  }, [store.logsByDay, rangeDays]);
}

// Une entrée par jour noté : exactement ce qu'attend `ChartCard`, qui n'a donc
// pas à savoir que celles-ci sont calculées plutôt que saisies. Midi comme
// horodatage — le jour est ce qui compte, et un bord de journée se ferait
// ranger dans le mauvais si un fuseau bougeait.
function foodEntries(days, key){
  return days
    .filter(d => d.logged && typeof d.totals[key] === 'number')
    .map(d => ({ id: `${key}@${d.dk}`, trackerId: FOOD_CHART_ID(key),
                 value: +d.totals[key].toFixed(2), ts: d.ts + 43200000 }));
}

/* @atelier page — Les vues de Food : macros, répartition, micros. */
function FoodVuesView({ store }){
  const [mode, setMode] = useState('macros');       // macros | split | micros
  const [rangeMode, setRangeMode] = useState('30'); // '7'|'30'|'90'|'365'|'ytd'|'all'|'custom'
  const [customStart, setCustomStart] = useState('');
  const [perRow, setPerRow] = useState(1);
  const [editKey, setEditKey] = useState(null);     // le nutriment dont on règle le graphe
  const { trackerFor, saveChart } = useFoodCharts();

  // « Tout » remonte au premier jour noté — pas plus loin, il n'y aurait rien à
  // montrer avant.
  const earliestKey = useMemo(() => {
    const keys = Object.keys(store.logsByDay || {});
    return keys.length ? keys.sort()[0] : dayKey(Date.now());
  }, [store.logsByDay]);

  const rangeDays = useMemo(() => {
    const daysSince = (ts) => Math.max(1, Math.floor((startOfDay(Date.now()) - startOfDay(ts)) / 86400000) + 1);
    if (rangeMode === 'ytd'){
      const jan1 = new Date(); jan1.setMonth(0, 1); jan1.setHours(0,0,0,0);
      return daysSince(jan1.getTime());
    }
    if (rangeMode === 'all') return daysSince(dayKeyToTs(earliestKey));
    if (rangeMode === 'custom') return customStart ? daysSince(dayKeyToTs(customStart)) : 30;
    return parseInt(rangeMode, 10);
  }, [rangeMode, customStart, earliestKey]);

  const days = useFoodDays(store, rangeDays);
  const specs = mode === 'micros' ? FOOD_MICRO_SPECS
    : FOOD_MACROS.map(m => ({ ...m, color: m.defaultColor }));
  const specByKey = useMemo(() => Object.fromEntries(
    [...FOOD_MACROS.map(m => ({ ...m, color: m.defaultColor })), ...FOOD_MICRO_SPECS]
      .map(x => [x.key, x])), []);

  // Le filtre des micros : quatorze graphes d'un coup ne se lisent pas. Rien
  // d'enregistré au départ = ceux qui ont de la matière sur la période, ce qui
  // est la seule sélection par défaut qui ne cache rien d'utile.
  const withData = useMemo(
    () => new Set(FOOD_MICRO_SPECS.filter(sp => days.some(d => d.totals[sp.key] != null)).map(sp => sp.key)),
    [days]);
  const [microPick, setMicroPick] = useState(null); // null = « ceux qui ont de la matière »
  const microKeys = microPick || FOOD_MICRO_SPECS.filter(sp => withData.has(sp.key)).map(sp => sp.key);

  const shownSpecs = mode === 'micros'
    ? FOOD_MICRO_SPECS.filter(sp => microKeys.includes(sp.key))
    : specs;

  return (
    <div>
      <div className="vue-controls">
        <Segmented size="compact" scrollx>
          <button className={mode==='macros'?'on':''} onClick={()=>setMode('macros')}>Macros</button>
          <button className={mode==='split'?'on':''} onClick={()=>setMode('split')}>Répartition</button>
          <button className={mode==='micros'?'on':''} onClick={()=>setMode('micros')}>Micros</button>
        </Segmented>
        <div className="range">
          {['7','30','90','365'].map(r => (
            <button key={r} className={rangeMode===r?'on':''} onClick={()=>setRangeMode(r)}>{r}j</button>
          ))}
          <button className={rangeMode==='ytd'?'on':''} onClick={()=>setRangeMode('ytd')}>YTD</button>
          <button className={rangeMode==='all'?'on':''} onClick={()=>setRangeMode('all')}>Tout</button>
          <button className={rangeMode==='custom'?'on':''} onClick={()=>setRangeMode('custom')}>Personnalisé</button>
          {rangeMode === 'custom' && (
            <input type="date" className="range-custom-date" value={customStart}
              max={dayKey(Date.now())} onChange={e=>setCustomStart(e.target.value)} />
          )}
        </div>
      </div>

      {mode === 'split' ? (
        <MacroSplitCard days={days} />
      ) : (
        <>
          <div className="layout-bar">
            <span className="layout-label">Densité</span>
            <div className="per-row">
              <span className="per-row-end" aria-hidden="true">−</span>
              <input type="range" min="1" max={MAX_PER_ROW} step="1" value={perRow}
                onChange={e=>setPerRow(parseInt(e.target.value, 10))}
                aria-label="Cartes par ligne"
                title={`${perRow} carte${perRow>1?'s':''} par ligne`}
                style={{'--fill': `${((perRow-1)/(MAX_PER_ROW-1))*100}%`}} />
              <span className="per-row-end" aria-hidden="true">+</span>
              <span className="per-row-n mono">{perRow}</span>
            </div>
            <InfoBubble title="Densité">
              Combien de cartes par ligne — le même curseur que dans l'onglet Vues. Chaque cran
              retire à la carte ses statistiques secondaires, puis ses graduations, jusqu'à la
              <span className="k"> sparkline</span>. <span className="k">C'est sur un grand écran
              qu'il change vraiment quelque chose</span> : le téléphone ne tient qu'une colonne.
            </InfoBubble>
          </div>

          {mode === 'micros' && (
            <MicroPicker specs={FOOD_MICRO_SPECS} withData={withData}
              selected={microKeys} onSelect={setMicroPick} />
          )}

          <div className="chart-grid-layout" data-per={perRow}>
            {shownSpecs.map(sp => (
              <ChartCard key={sp.key} perRow={perRow}
                tracker={trackerFor(sp)}
                entries={foodEntries(days, sp.key)}
                rangeDays={rangeDays}
                /* La consigne du jour, pas celle d'aujourd'hui appliquée à tout
                   le graphe : les objectifs sont datés, et une ligne droite d'un
                   bout à l'autre mentirait sur la moitié de la période. Les
                   micros n'ont pas d'objectif réglable — leur repère est l'AJR
                   européen, le même tous les jours. */
                goalAt={sp.rda != null
                  ? () => sp.rda
                  : MACRO_BY_KEY[sp.key]
                    ? (ts) => store.effectiveGoalsAt(dayKey(ts))[sp.key] || null
                    : null}
                onEdit={()=>setEditKey(sp.key)} />
            ))}
          </div>

          {mode === 'micros' && !shownSpecs.length && (
            <div className="empty"><span className="em-serif">
              Aucun micronutriment sur la période — c'est la limite des étiquettes.
            </span></div>
          )}
        </>
      )}

      {editKey && (
        <TrackerModal
          scope="display"
          tracker={trackerFor(specByKey[editKey])}
          onClose={()=>setEditKey(null)}
          onSave={(patch)=>{ saveChart(editKey, patch); setEditKey(null); }}
        />
      )}
    </div>
  );
}

/* Le filtre des micros : une pastille par nutriment, celles sans matière sur la
   période éteintes mais toujours là — savoir qu'un micro n'est renseigné nulle
   part est une information, la masquer laisserait croire qu'il n'existe pas. */
/* @atelier molecule — Le choix des micronutriments à suivre, ceux sans donnée mis en retrait. */
function MicroPicker({ specs, withData, selected, onSelect }){
  const on = new Set(selected);
  const toggle = (key) => {
    const next = on.has(key) ? selected.filter(k => k !== key) : [...selected, key];
    onSelect(next);
  };
  return (
    <div className="fd-micro-pick">
      {/* Des chips à cocher (`member-picker`, celles des membres d'un master),
          pas un `Segmented` : sa pastille glissante désigne UNE option active,
          elle ne peut pas en montrer huit. Cochés, les micros ne se voyaient
          donc qu'à leur point de couleur, et un seul semblait choisi. */}
      <div className="member-picker">
        {specs.map(sp => (
          <button key={sp.key} type="button" className={`member ${on.has(sp.key) ? 'on' : ''}`}
            onClick={()=>toggle(sp.key)}
            title={withData.has(sp.key) ? sp.label : `${sp.label} — rien de renseigné sur la période`}>
            <span className="dot" style={{background:sp.color, opacity: withData.has(sp.key) ? 1 : 0.3}} />
            <span>{sp.label}</span>
          </button>
        ))}
      </div>
      <div className="fd-micro-pick-acts">
        <button className="fd-link" onClick={()=>onSelect(specs.map(sp=>sp.key))}>Tout</button>
        <button className="fd-link" onClick={()=>onSelect(specs.filter(sp=>withData.has(sp.key)).map(sp=>sp.key))}>
          Ceux qui ont des valeurs
        </button>
        <button className="fd-link" onClick={()=>onSelect([])}>Aucun</button>
      </div>
    </div>
  );
}

/* Répartition : la barre d'un jour fait toujours la même hauteur — elle ne dit
   pas combien on a mangé, elle dit en quoi. C'est le partage des couleurs qui
   change d'un jour à l'autre, et le comparer d'un coup d'œil est précisément ce
   que des barres de hauteurs différentes rendaient impossible. */
/* @atelier organisme — La répartition des calories entre les trois macros, dans le temps. */
function MacroSplitCard({ days }){
  const split = (d) => {
    const p = (d.totals.protein || 0) * 4, c = (d.totals.carbs || 0) * 4, f = (d.totals.fat || 0) * 9;
    const tot = p + c + f;
    if (tot <= 0) return null;
    return { protein: p/tot, carbs: c/tot, fat: f/tot };
  };
  const shown = days.map(d => ({ ...d, split: split(d) }));
  const withSplit = shown.filter(d => d.split);

  const avg = useMemo(() => {
    if (!withSplit.length) return null;
    const s = { protein:0, carbs:0, fat:0 };
    for (const d of withSplit) for (const k in s) s[k] += d.split[k];
    for (const k in s) s[k] = (s[k] / withSplit.length) * 100;
    return s;
  }, [withSplit.length, days]);

  // Même repère que les autres graphes : une unité = un pixel (`useDrawWidth`),
  // sinon les dates du bas s'écrasent à 44 % de leur largeur sur téléphone.
  const svgRef = useRef(null);
  const W = useDrawWidth(svgRef), H = 170, PAD_L = 8, PAD_R = 8, PAD_T = 8, PAD_B = 20;
  const innerW = W - PAD_L - PAD_R, innerH = H - PAD_T - PAD_B;
  const slot = innerW / Math.max(1, shown.length);
  const barW = Math.max(1.5, Math.min(26, slot * 0.7));
  const KEYS = ['protein', 'carbs', 'fat'];

  return (
    <div className="chart-card">
      <div className="chart-head">
        <div className="name">Répartition des calories</div>
        <div className="chart-head-right">
          <div className="stats">
            {avg
              ? KEYS.map(k => (
                  <div key={k}>{MACRO_BY_KEY[k].short} <span className="v" style={{color:MACRO_BY_KEY[k].color}}>{Math.round(avg[k])}%</span></div>
                ))
              : <div>aucun jour noté</div>}
          </div>
        </div>
      </div>
      {withSplit.length ? (
        <svg ref={svgRef} className="chart-svg" style={{height:H+'px'}} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice">
          {[0, 0.25, 0.5, 0.75, 1].map(f => (
            <line key={f} className="chart-grid" x1={PAD_L} x2={W-PAD_R}
              y1={PAD_T + innerH*f} y2={PAD_T + innerH*f} />
          ))}
          {shown.map((d, i) => {
            if (!d.split) return null;
            const x = PAD_L + slot*i + (slot - barW)/2;
            let y = PAD_T;
            return (
              <g key={d.dk}>
                {KEYS.map(k => {
                  const h = d.split[k] * innerH;
                  const rect = <rect key={k} x={x} y={y} width={barW} height={Math.max(0.5, h)}
                                     fill={MACRO_BY_KEY[k].color} opacity="0.9" />;
                  y += h;
                  return rect;
                })}
                <title>{shortDate(d.ts)} · {KEYS.map(k => `${MACRO_BY_KEY[k].short} ${Math.round(d.split[k]*100)}%`).join(' · ')}</title>
              </g>
            );
          })}
          {shown.map((d,i) => (i === 0 || i === shown.length-1 || i === Math.floor(shown.length/2)) && (
            <text key={`x${i}`} className="chart-axis" x={PAD_L + slot*i + slot/2} y={H-5}
              textAnchor={i===0?'start':i===shown.length-1?'end':'middle'}>{shortDate(d.ts)}</text>
          ))}
        </svg>
      ) : (
        <div style={{padding:'30px 0',textAlign:'center',color:'var(--muted-foreground-2)',fontSize:13}}>aucun repas noté sur la période</div>
      )}
      <div className="master-legend">
        {KEYS.map(k => (
          <span className="lg-item" key={k}>
            <span className="lg-dot" style={{background:MACRO_BY_KEY[k].color}} />
            <span className="lg-name">{MACRO_BY_KEY[k].label}</span>
            {avg && <span className="lg-val">{Math.round(avg[k])}%</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ============================================================
   Le pont vers la page Log — troisième catégorie du Jour,
   à côté des quotidiens et des « plusieurs par jour ».
   Lecture seule : on note ce qu'on mange dans la page Food, ici
   on ne fait que voir où en est la journée.
   ============================================================ */
// Section du Jour comme les autres, réordonnable au même titre : elle porte
// déjà son propre intitulé (« Alimentation ») et son lien « ouvrir » sur la
// même ligne — la poignée de `TodayView` s'y ajoute plutôt que de dupliquer
// un second en-tête au-dessus.
/* @atelier organisme — Le résumé nutritionnel du jour, tel qu’il apparaît dans le Jour. */
function FoodDaySummary({ store, onOpen, containerRef, dragging, onDragStart }){
  const dk = dayKey(Date.now());
  const rows = store.logsByDay[dk] || [];
  const totals = useMemo(() => sumNutriments(rows.map(l => l.nutriments)), [rows]);
  const goals = store.effectiveGoalsAt(dk);

  return (
    <div ref={containerRef} className={`day-group fd-log-group ${dragging?'dragging':''}`}>
      <div className="fd-log-head">
        <span className="fd-log-title">
          {onDragStart && <DragHandle onPointerDown={onDragStart} dragging={dragging} />}
          <p className="section-label" style={{margin:0}}>Alimentation</p>
        </span>
        <button className="fd-link" onClick={onOpen}>
          {rows.length ? `${rows.length} ligne${rows.length>1?'s':''} — ouvrir` : 'ouvrir la page Food'}
        </button>
      </div>
      {/* `day-group-body` : le même repli que les autres sections du Jour quand
          on les réorganise — c'est le Log qui décide, pas cette carte. */}
      <div className="today-grid day-group-body">
        {FOOD_MACROS.map(m => {
          const v = totals[m.key] || 0;
          const goal = goals[m.key] || 0;
          const pct = goal > 0 ? Math.min(100, (v/goal)*100) : 0;
          const bad = kcalOverrun(m.key, v, goal);
          return (
            <div className={`today-card fd-card ${rows.length?'done':''} ${bad?'bad':''}`} key={m.key} onClick={onOpen} role="button" tabIndex={0}
                 onKeyDown={e=>{ if(e.key==='Enter') onOpen(); }}>
              <div className="tc-head">
                {/* Même convention que les cartes de tracker : le nom porte la
                    couleur, pas de puce qui répète la même information. */}
                <div className="tc-name" style={{color:m.color}}>{m.label}</div>
                <span className="tc-badge">food</span>
              </div>
              <div className="fd-card-v">
                {m.key === 'kcal' ? fmtNum(v,0) : fmtMacro(v)}
                <span className="u">{m.unit}</span>
              </div>
              <span className="fd-meter"><span className={`fd-fill ${bad?'over':''}`} style={{width:`${pct}%`,background:m.color}} /></span>
              {/* Ce qu'il reste, comme sur le dashboard de Food : les deux
                  cartes disent le même nombre, elles ne peuvent pas le
                  raconter de deux façons. */}
              <div className="fd-card-goal mono">
                {goal > 0
                  ? (() => {
                      const amount = (n) => m.key === 'kcal' ? `${fmtNum(n,0)} kcal` : `${fmtMacro(n)}g`;
                      return v > goal
                        ? `${amount(v - goal)} de trop sur ${amount(goal)}`
                        : `${amount(goal - v)} restant sur ${amount(goal)}`;
                    })()
                  : 'sans objectif'}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
