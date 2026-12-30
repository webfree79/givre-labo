// Givre — moteur de synchronisation (aucune dépendance, testable sous Node).
//
// Principe : chaque action est un « mouvement » (op) immuable, horodaté et identifié de façon unique.
//   id  : "<installation>:<numéro>"  → unique au monde, sert à ignorer les doublons
//   h   : horodatage hybride "<ms 14 chiffres>-<compteur 5 chiffres>-<installation>"
//         → ordre total identique sur tous les appareils, même si une horloge retarde
//   t   : "set" (champs), "mv" (entrée/sortie de quantité), "del" (corbeille), "undel" (restauration)
// L'état n'est jamais stocké comme vérité : il est recalculé en rejouant les mouvements.

export function newClock() { return { ms: 0, c: 0 }; }

// Prochain horodatage local (toujours strictement croissant).
export function tick(clock, installId, now = Date.now()) {
  const ms = Math.max(now, clock.ms);
  const c = ms === clock.ms ? clock.c + 1 : 0;
  clock.ms = ms; clock.c = c;
  return String(ms).padStart(14, "0") + "-" + String(c).padStart(5, "0") + "-" + installId;
}

// Avance l'horloge locale après avoir vu un horodatage venu d'un autre appareil.
export function observe(clock, h) {
  const ms = Number(h.slice(0, 14)), c = Number(h.slice(15, 20));
  if (!Number.isFinite(ms)) return;
  if (ms > clock.ms || (ms === clock.ms && c > clock.c)) { clock.ms = ms; clock.c = c; }
}

export function isOp(o) {
  return o && typeof o.id === "string" && typeof o.h === "string" && typeof o.item === "string" &&
    ["set", "mv", "del", "undel"].includes(o.t) &&
    (o.t !== "mv" || Number.isFinite(o.d)) && (o.t !== "set" || (o.f && typeof o.f === "object"));
}

// Ajoute des mouvements à une liste en ignorant ceux déjà connus. Renvoie le nombre de nouveaux.
export function absorb(store, incoming, clock) {
  const seen = new Set(store.map(o => o.id));
  let added = 0;
  for (const o of incoming || []) {
    if (!isOp(o) || seen.has(o.id)) continue;
    seen.add(o.id); store.push(o); added++;
    if (clock) observe(clock, o.h);
  }
  return added;
}

// Rejoue tous les mouvements → état des produits.
export function replay(ops) {
  const seen = new Set(), list = [];
  for (const o of ops) if (isOp(o) && !seen.has(o.id)) { seen.add(o.id); list.push(o); }
  list.sort((a, b) => (a.h < b.h ? -1 : a.h > b.h ? 1 : 0));
  const items = {};
  for (const o of list) {
    const it = items[o.item] || (items[o.item] = { id: o.item, f: {}, fh: {}, qty: 0, del: false, dh: "", by: o.dev, at: o.h });
    if (o.t === "set") {
      for (const [k, v] of Object.entries(o.f)) if (!it.fh[k] || o.h > it.fh[k]) { it.f[k] = v; it.fh[k] = o.h; }
    } else if (o.t === "mv") {
      it.qty += o.d;
    } else if (o.h > it.dh) {
      it.del = o.t === "del"; it.dh = o.h; it.delBy = o.dev;
    }
  }
  return items;
}

// Mouvements qui ramènent l'état actuel à un état cible (restauration datée).
// Rien n'est effacé : on ajoute des mouvements, l'historique reste complet.
export function diffToTarget(current, target, make) {
  const out = [];
  for (const id of new Set([...Object.keys(current), ...Object.keys(target)])) {
    const cur = current[id], tgt = target[id];
    if (!tgt) { if (cur && !cur.del) out.push(make({ t: "del", item: id })); continue; }
    const f = {};
    for (const [k, v] of Object.entries(tgt.f || {})) if (!cur || cur.f[k] !== v) f[k] = v;
    if (Object.keys(f).length) out.push(make({ t: "set", item: id, f }));
    const dq = (tgt.qty || 0) - (cur ? cur.qty : 0);
    if (dq) out.push(make({ t: "mv", item: id, d: dq }));
    const curDel = cur ? cur.del : false;
    if (tgt.del !== curDel) out.push(make({ t: tgt.del ? "del" : "undel", item: id }));
  }
  return out;
}
