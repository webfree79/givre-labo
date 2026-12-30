// Givre — lecture « sans IA » : reconnaissance de texte sur l'appareil (Tesseract, libre et gratuit),
// puis repérage des lignes de produits, quantités, prix et dates par des règles simples.
// Rien ne quitte le téléphone. Premier usage : environ 4,5 Mo téléchargés une seule fois depuis Givre.

let workerP = null;
const base = () => new URL("vendor/tesseract/", location.href).href;

function loadScript(src) {
  return new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => ko(new Error("chargement impossible")); document.head.append(s); });
}

async function worker(onProgress) {
  if (!workerP) workerP = (async () => {
    if (!window.Tesseract) await loadScript(base() + "tesseract.min.js");
    return window.Tesseract.createWorker("fra", 1, {
      workerPath: base() + "worker.min.js",
      corePath: base() + "core/",
      langPath: base() + "lang",
      gzip: true,
      logger: m => onProgress && onProgress(m),
    });
  })().catch(e => { workerP = null; throw e; });
  return workerP;
}

// Texte brut de plusieurs photos (pages d'une facture).
export async function ocrText(files, onProgress) {
  const w = await worker(onProgress);
  const out = [];
  for (const f of files) { const img = await upright(w, f); const { data } = await w.recognize(img); out.push(data.text || ""); }
  return out.join("\n");
}

// Photo prise de travers (feuille tournée d'un quart de tour) : on essaie les orientations
// sur une petite copie de l'image, et on garde celle que le lecteur lit le mieux.
async function upright(w, file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { return file; }
  const draw = (deg, max) => {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const W = Math.round(bmp.width * k), H = Math.round(bmp.height * k), side = deg % 180 !== 0;
    const c = document.createElement("canvas"); c.width = side ? H : W; c.height = side ? W : H;
    const g = c.getContext("2d"); g.translate(c.width / 2, c.height / 2); g.rotate(deg * Math.PI / 180); g.drawImage(bmp, -W / 2, -H / 2, W, H);
    return c;
  };
  const score = async deg => {
    const { data } = await w.recognize(draw(deg, 1000));
    const words = (data.words || []).filter(x => x.confidence > 70 && /[a-zA-ZÀ-ÿ]{3}/.test(x.text)).length;
    return { deg, s: words + (data.confidence || 0) / 10 };
  };
  let best = await score(0);
  if (best.s < 25) for (const deg of [90, 270, 180]) { const r = await score(deg); if (r.s > best.s) best = r; if (best.s >= 25) break; }
  return best.deg ? draw(best.deg, 2600) : file;
}

const plain = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const PRICE = /(\d{1,4})[.,](\d{2})(?!\d)/g;
const SKIP = /total|somme|a regler|solde|\bttc\b|\bht\b|nombre d.articles|nb d?.?articles|colis|tva|t\.v\.a|remise|reduction|livraison|frais|montant|net a payer|a payer|paiement|reglement|carte|\bcb\b|especes|rendu|avoir|fidelite|cagnotte|points?\b|siret|siren|tel\b|telephone|adresse|facture n|commande n|client|merci|bon de|page \d|ticket|caisse|vendeur|horaires?|www\.|@|iban|bic|echeance|acompte|consigne|sac\b|emballage|code postal/;
const STORES = ["thiriet", "picard", "toupargel", "agrigel", "maximo", "carrefour", "leclerc", "auchan", "intermarche", "lidl", "aldi", "super u", "hyper u", "monoprix", "casino", "grand frais", "metro"];

// Catégorie devinée d'après le nom (mêmes familles que l'appli).
const CATS = [
  ["entrees", /rillettes?|terrines?|\bpate\b(?! (feuillet|bris|sabl|a\b|aux|de fruits|d.amande|a tartiner))|bloc de foie|foie gras (de|entier|mi)|galantine/],
  ["feculents", /\bpdt\b|pommes? de terre|\bfrites?\b|potatoes?|pommes? (dauphines?|noisettes?|duchesses?)|croquettes? de pommes|rostis?|galettes? de pommes|puree|gratin dauphinois/],
  ["dessert", /glace|sorbet|buche|dessert|gateau|tarte|patisser|eclair|profiterole|mousse|creme brulee|macaron|cone/],
  ["poisson", /poisson|saumon|cabillaud|colin|merlu|thon|crevette|gambas|moule|noix de st|saint-jacques|calamar|seiche|lieu|sole|truite|dorade|bar\b|surimi|fruits de mer|langoust/],
  ["volaille", /poulet|volaille|dinde|canard|pintade|chapon|nuggets?|cordon bleu|aiguillettes?/],
  ["viande", /boeuf|bœuf|veau|porc|agneau|steak|roti|saucisse|merguez|jambon|lardons?|cote|entrecote|escalope|filet mignon|chipolata|viande|burger|bourguignon|steak hache|viande hachee|hache de (boeuf|veau|porc)/],
  ["plats", /pizza|galettes?\b|lasagne|quiche|gratin|parmentier|paella|couscous|risotto|tajine|plat|hachis|cannelloni|raviol|croque|feuillete|bouchees?|nems?|samoussa|wok/],
  ["apero", /apero|aperitif|mini |toast|amuse|petits fours|verrine|accras|arancini|tapas/],
  ["pain", /pain|baguette|croissant|brioche|viennois|chocolatine|pain au/],
  ["legumes", /legume|haricot|petits? pois|epinard|carotte|brocoli|chou|champignon|poivron|courgette|aubergine|oignon|ratatouille|julienne|poelee|mais\b|asperge|artichaut|poireau|tomate|potiron|soupe|veloute/],
  ["fruits", /fruit|fraise|framboise|myrtille|mangue|ananas|cerise|abricot|peche|pomme\b|poire|banane|citron|cassis/],
  ["laitier", /fromage|beurre|creme|yaourt|lait|emmental|mozzarella|parmesan|comte/],
  ["sauce", /sauce|fond de|bouillon|pesto|coulis/],
  ["boisson", /jus|boisson|soda|eau\b|biere|vin\b/],
];
// Mots collés par la lecture (« POMMESDAUPHINES ») : on réessaie sans les espaces
const GLUED = () => CATS.map(([c, re]) => [c, new RegExp(re.source.replace(/\\b/g, "").replace(/ /g, ""))]);
export const guessCat = name => {
  const n = plain(name); let r = CATS.find(([, re]) => re.test(n));
  if (!r && /[a-z]{12,}/.test(n)) { const g = n.replace(/\s+/g, ""); r = GLUED().find(([, re]) => re.test(g)); }
  return r ? r[0] : "autre";
};

const SIZE = /(\d+(?:[.,]\d+)?\s?(?:kg|g|gr|l|cl|ml)\b|\d+\s?(?:pi[eè]ces?|pcs|portions?|parts?|tranches?|x\s?\d+\s?(?:g|ml|cl)))/i;
const cleanName = s => s.replace(/^[^\wÀ-ÿ]+/, "").replace(/\s+x\s*$/i, "").replace(/^[\s\W\d]{0,3}\d{4,}\s*/, "").replace(/\s{2,}/g, " ").replace(/[|_*#=~]+/g, " ").replace(/\s+[.\-:]+\s*$/, "").trim();
const toNum = (a, b) => Number(a + "." + b);
function findDate(text) {
  const m = String(text).match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\b/);
  if (!m) return "";
  let [, d, mo, y] = m; if (y.length === 2) y = "20" + y;
  const dt = new Date(+y, +mo - 1, +d);
  return dt.getMonth() === +mo - 1 && Math.abs(dt - Date.now()) < 400 * 864e5 ? `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` : "";
}

// Facture / ticket → même format que la lecture IA.
export function parseInvoice(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const all = plain(text);
  const store = STORES.find(s => all.includes(s)) || "";
  const items = [];
  let pend = null, table = false; // ligne de quantité seule sur les tickets : « 2 x 1,99 »
  for (const raw of lines) {
    const l = plain(raw);
    const qline = raw.match(/^\s*(\d{1,2})\s*[xX*]\s*(\d{1,4})[.,](\d{2})\s*(€|eur)?\s*$/);
    if (qline) { pend = { qty: +qline[1], pu: toNum(qline[2], qline[3]) }; continue; }
    if (SKIP.test(l)) { pend = null; continue; }
    const prices = [...raw.matchAll(PRICE)].map(m => ({ v: toNum(m[1], m[2]), at: m.index }));
    if (!prices.length) {
      // Bon de livraison (colonnes Code, Produit, Quantité, sans prix) : seulement sous l'en-tête du tableau
      if (/\b(produits?|designations?|libelles?|articles?)\b/.test(l) && /\b(code|ref|quantite|qte|qt)\b/.test(l)) { table = true; continue; }
      const bl = table && raw.match(/^.{0,6}?([a-zA-Z]{0,3}\d{3,7})\s*[|\]]?\s+(.+)$/);
      if (bl) {
        const rest = bl[2]; let sm = rest.match(SIZE);
        if (sm && /^\d{1,2}\s+g$/i.test(sm[0].trim())) sm = null; // « 11 G » : quantité mal lue, pas un poids
        let end = sm ? sm.index + sm[0].length : 0;
        if (!sm) for (const m of rest.matchAll(/[a-zA-ZÀ-ÿ&]{2,}/g)) end = m.index + m[0].length;
        const h = rest.slice(0, end), q = +((rest.slice(end).match(/\d+/) || [0])[0]);
        const size = sm ? sm[0].replace(/\bgr\b/i, "g") : "";
        const name = cleanName(sm && h.length > sm[0].length + 3 ? h.slice(0, sm.index) : h);
        if ((name.match(/[a-zA-ZÀ-ÿ]/g) || []).length >= 3) items.push({ name: name.slice(0, 80), qty: q >= 1 && q <= 9 ? q : 1, size, cat: guessCat(name), frozen: true, price: null, _t: 0 });
      }
      continue;
    }
    // Tout ce qui précède le premier prix : référence, nom, contenance, quantité
    let head = raw.slice(0, prices[0].at).replace(/\s*(€|eur)\s*$/i, "").trim();
    head = head.replace(/^\d{4,}\s+/, "");
    let qty = 1;
    const tq = head.match(/\s(?:x\s?)?(\d{1,2})\s?x?$/i);
    if (tq) { qty = Math.max(1, +tq[1]); head = head.slice(0, tq.index); }
    const size = ((head.match(SIZE) || [""])[0]).replace(/\bgr\b/i, "g");
    let name = cleanName(size && /^[^\d]*\D\s\d/.test(head) && head.endsWith(size) ? head.slice(0, head.length - size.length) : head);
    if ((name.match(/[a-zA-ZÀ-ÿ]/g) || []).length < 3) continue;
    let pu, total = prices[prices.length - 1].v;
    if (prices.length >= 2) {
      // Prix unitaire puis montant : la quantité qui relie les deux fait foi
      pu = prices[prices.length - 2].v;
      if (pu > 0) { const q = Math.round(total / pu); if (q >= 1 && q <= 50 && Math.abs(q * pu - total) < 0.02) qty = q; }
    } else if (pend && Math.abs(pend.qty * pend.pu - total) < 0.02) { qty = pend.qty; pu = pend.pu; }
    else pu = total / qty;
    pend = null;
    if (!(total > 0) || total > 500) continue;
    items.push({ name: name.slice(0, 80), qty, size, cat: guessCat(name), frozen: true, price: Math.round(pu * 100) / 100, _t: total });
  }
  // Une ligne dont le montant vaut la somme des produits qui la précèdent (HT ou TTC) est un total, pas un produit
  let run = 0, keep = [];
  for (const x of items) {
    const tot = x._t > 0 && run > 0 && keep.length >= 2 && [1, 1.055, 1.1, 1.2].some(f => Math.abs(x._t - run * f) <= Math.max(0.05, run * f * 0.01));
    if (!tot) { keep.push(x); run += x._t; }
  }
  items.splice(0, items.length, ...keep);
  items.forEach(x => delete x._t);
  return { store: store ? store.replace(/\b\w/g, c => c.toUpperCase()) : "", date: findDate(text), items };
}

// Emballage → nom probable et date limite.
export function parseProduct(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(l => (l.match(/[a-zA-ZÀ-ÿ]/g) || []).length >= 4 && !/ingredient|valeurs|energie|kcal|kj|conserver|a consommer|lot\b|www|fabriqu/i.test(plain(l)));
  const name = (lines.sort((a, b) => b.length - a.length)[0] || "").slice(0, 60);
  const dlc = String(text).match(/(?:a consommer|a consommer de preference|avant|dlc|ddm|exp)[^0-9]{0,40}(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i);
  return { name, cat: guessCat(name), size: (text.match(SIZE) || [""])[0], exp: findDate(dlc ? dlc[1] : "") };
}

// --- Mise en forme des noms écrits en MAJUSCULES (factures, bons de livraison) ----------------------
// « EPINARDS BRANCHE CREME OF 600G » → « Épinards branche crème OF 600 g ».
// Les accents ne sont rétablis que pour des mots courants sans ambiguïté.
const ACC = {
  epinard: "épinard", epinards: "épinards", creme: "crème", cremes: "crèmes", poelee: "poêlée", poelees: "poêlées",
  foret: "forêt", forestiere: "forestière", puree: "purée", legume: "légume", legumes: "légumes", cereales: "céréales",
  hache: "haché", haches: "hachés", hachee: "hachée", hachees: "hachées", emince: "émincé", eminces: "émincés",
  cotelette: "côtelette", cotelettes: "côtelettes", roti: "rôti", rotis: "rôtis", buche: "bûche", buches: "bûches",
  feuillete: "feuilleté", feuilletee: "feuilletée", feuilletes: "feuilletés", feuilletees: "feuilletées",
  peche: "pêche", peches: "pêches", saute: "sauté", sautes: "sautés", sautee: "sautée", marine: "mariné", marinee: "marinée",
  marines: "marinés", pane: "pané", panes: "panés", panee: "panée", panees: "panées", fume: "fumé", fumes: "fumés", fumee: "fumée",
  incurve: "incurvé", incurvees: "incurvées", incurves: "incurvés", effeuille: "effeuillé", effeuilles: "effeuillés",
  epice: "épicé", epices: "épicés", epicee: "épicée", gratine: "gratiné", gratinee: "gratinée", gratines: "gratinés",
  delice: "délice", delices: "délices", celeri: "céleri", brocoli: "brocoli", mache: "mâche", gateau: "gâteau", gateaux: "gâteaux",
  glacee: "glacée", glacees: "glacées", glace: "glace", petale: "pétale", petales: "pétales", fraiche: "fraîche", fraiches: "fraîches",
  frais: "frais", agneau: "agneau", noel: "Noël", saint: "saint", cepe: "cèpe", cepes: "cèpes", chevre: "chèvre",
  emmental: "emmental", provencale: "provençale", provencales: "provençales", lardons: "lardons", boeuf: "bœuf",
  oeuf: "œuf", oeufs: "œufs", entrecote: "entrecôte", entrecotes: "entrecôtes", parmentier: "parmentier", pates: "pâtes",
  mediterraneenne: "méditerranéenne", sechees: "séchées", seches: "séchés", grille: "grillé", grilles: "grillés", grillee: "grillée",
  grillees: "grillées", farci: "farci", farcies: "farcies", aperitif: "apéritif", aperitifs: "apéritifs", apero: "apéro",
  chataigne: "châtaigne", chataignes: "châtaignes", creole: "créole", thai: "thaï", pole: "pôle",
};
const LETTERS = /[A-Za-zÀ-ÿ]/g;
export function niceName(s) {
  s = String(s || "").replace(/\s+/g, " ").trim();
  s = s.replace(/([A-Za-zÀ-ÿ])(\d+(?:[.,]\d+)?(?:KG|GR|G|CL|ML|L))\b/gi, "$1 $2"); // APERITIF180G → APERITIF 180G
  const L = s.match(LETTERS) || [], up = L.filter(c => c === c.toUpperCase() && c !== c.toLowerCase()).length;
  if (L.length < 4 || up / L.length < 0.7) return s; // déjà écrit normalement : on n'y touche pas
  let first = true;
  const out = s.split(" ").map((w, idx) => {
    if (/^st$/i.test(w)) { first = false; return idx ? "St" : "St"; }
    // Contenances : 600G → 600 g, 1KG → 1 kg, 2X125G → 2 x 125 g
    const m = w.match(/^(\d+(?:[.,]\d+)?)(KG|G|GR|L|CL|ML)$/i);
    if (idx === 0 && /^\d/.test(w)) first = false; // « 4 effeuillés » : pas de majuscule après un nombre
    if (m) { first = false; return m[1] + " " + m[2].toLowerCase().replace("gr", "g"); }
    if (/^x$/i.test(w)) return "x";
    const core = w.replace(/[^A-Za-zÀ-ÿ]/g, "");
    let r;
    if (core.length >= 2 && core.length <= 3 && !/[AEIOUYÀ-ÿ]/i.test(core)) r = w; // PDT, BRK… : abréviation gardée
    else if (/^(IQF|MSC|AOP|IGP|AOC|BIO|VF|VBF|OF|FR|RG|UHT)$/i.test(core)) r = w.toUpperCase();
    else {
      const low = w.toLowerCase(), key = low.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, "");
      r = ACC[key] ? low.replace(/[a-zà-ÿ]+/, ACC[key]) : low;
    }
    if (first && /[a-zà-ÿ]/i.test(r)) { r = r.replace(/[a-zà-ÿœ]/, c => c.toUpperCase()); first = false; }
    return r;
  });
  return out.join(" ");
}
