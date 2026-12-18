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
  for (const f of files) { const { data } = await w.recognize(f); out.push(data.text || ""); }
  return out.join("\n");
}

const plain = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const PRICE = /(\d{1,4})[.,](\d{2})(?!\d)/g;
const SKIP = /total|tva|t\.v\.a|remise|reduction|livraison|frais|montant|net a payer|a payer|paiement|reglement|carte|\bcb\b|especes|rendu|avoir|fidelite|cagnotte|points?\b|siret|siren|tel\b|telephone|adresse|facture n|commande n|client|merci|bon de|page \d|ticket|caisse|vendeur|horaires?|www\.|@|iban|bic|echeance|acompte|consigne|sac\b|emballage|code postal/;
const STORES = ["thiriet", "picard", "toupargel", "agrigel", "maximo", "carrefour", "leclerc", "auchan", "intermarche", "lidl", "aldi", "super u", "hyper u", "monoprix", "casino", "grand frais", "metro"];

// Catégorie devinée d'après le nom (mêmes familles que l'appli).
const CATS = [
  ["feculents", /\bfrites?\b|potatoes?|pommes? (dauphines?|noisettes?|duchesses?)|croquettes? de pommes|rostis?|galettes? de pommes|puree|gratin dauphinois/],
  ["dessert", /glace|sorbet|buche|dessert|gateau|tarte|patisser|eclair|profiterole|mousse|creme brulee|macaron|cone/],
  ["poisson", /poisson|saumon|cabillaud|colin|merlu|thon|crevette|gambas|moule|noix de st|saint-jacques|calamar|seiche|lieu|sole|truite|dorade|bar\b|surimi|fruits de mer|langoust/],
  ["volaille", /poulet|volaille|dinde|canard|pintade|chapon|nuggets?|cordon bleu|aiguillettes?/],
  ["viande", /boeuf|bœuf|veau|porc|agneau|steak|roti|saucisse|merguez|jambon|lardons?|cote|entrecote|escalope|filet mignon|chipolata|viande|burger|bourguignon|steak hache|viande hachee|hache de (boeuf|veau|porc)/],
  ["plats", /pizza|lasagne|quiche|gratin|parmentier|paella|couscous|risotto|tajine|plat|hachis|cannelloni|raviol|croque|feuillete|bouchees?|nems?|samoussa|wok|poelee/],
  ["apero", /apero|aperitif|mini |toast|amuse|petits fours|verrine|accras|arancini|tapas/],
  ["pain", /pain|baguette|croissant|brioche|viennois|chocolatine|pain au/],
  ["legumes", /legume|haricot|petits? pois|epinard|carotte|brocoli|chou|champignon|poivron|courgette|aubergine|oignon|ratatouille|julienne|poelee|mais\b|asperge|artichaut|poireau|tomate|potiron|soupe|veloute/],
  ["fruits", /fruit|fraise|framboise|myrtille|mangue|ananas|cerise|abricot|peche|pomme\b|poire|banane|citron|cassis/],
  ["laitier", /fromage|beurre|creme|yaourt|lait|emmental|mozzarella|parmesan|comte/],
  ["sauce", /sauce|fond de|bouillon|pesto|coulis/],
  ["boisson", /jus|boisson|soda|eau\b|biere|vin\b/],
];
export const guessCat = name => { const n = plain(name); const r = CATS.find(([, re]) => re.test(n)); return r ? r[0] : "autre"; };

const SIZE = /(\d+(?:[.,]\d+)?\s?(?:kg|g|gr|l|cl|ml)\b|\d+\s?(?:pi[eè]ces?|pcs|portions?|parts?|tranches?|x\s?\d+\s?(?:g|ml|cl)))/i;
const cleanName = s => s.replace(/^[\s\W\d]{0,3}\d{4,}\s*/, "").replace(/\s{2,}/g, " ").replace(/[|_*#=~]+/g, " ").replace(/\s+[.\-:]+\s*$/, "").trim();
const toNum = (a, b) => Number(a + "." + b);
function findDate(text) {
  const m = String(text).match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\b/);
  if (!m) return "";
  let [, d, mo, y] = m; if (y.length === 2) y = "20" + y;
  const dt = new Date(+y, +mo - 1, +d);
  return dt.getMonth() === +mo - 1 && +y > 2000 && +y < 2100 ? `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` : "";
}

// Facture / ticket → même format que la lecture IA.
export function parseInvoice(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const all = plain(text);
  const store = STORES.find(s => all.includes(s)) || "";
  const items = [];
  let pend = null; // ligne de quantité seule sur les tickets : « 2 x 1,99 »
  for (const raw of lines) {
    const l = plain(raw);
    const qline = raw.match(/^\s*(\d{1,2})\s*[xX*]\s*(\d{1,4})[.,](\d{2})\s*(€|eur)?\s*$/);
    if (qline) { pend = { qty: +qline[1], pu: toNum(qline[2], qline[3]) }; continue; }
    if (SKIP.test(l)) { pend = null; continue; }
    const prices = [...raw.matchAll(PRICE)].map(m => ({ v: toNum(m[1], m[2]), at: m.index }));
    if (!prices.length) continue;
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
    items.push({ name: name.slice(0, 80), qty, size, cat: guessCat(name), frozen: true, price: Math.round(pu * 100) / 100 });
  }
  return { store: store ? store.replace(/\b\w/g, c => c.toUpperCase()) : "", date: findDate(text), items };
}

// Emballage → nom probable et date limite.
export function parseProduct(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(l => (l.match(/[a-zA-ZÀ-ÿ]/g) || []).length >= 4 && !/ingredient|valeurs|energie|kcal|kj|conserver|a consommer|lot\b|www|fabriqu/i.test(plain(l)));
  const name = (lines.sort((a, b) => b.length - a.length)[0] || "").slice(0, 60);
  const dlc = String(text).match(/(?:a consommer|a consommer de preference|avant|dlc|ddm|exp)[^0-9]{0,40}(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i);
  return { name, cat: guessCat(name), size: (text.match(SIZE) || [""])[0], exp: findDate(dlc ? dlc[1] : "") };
}
