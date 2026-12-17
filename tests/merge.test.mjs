// Tests automatiques du moteur de synchronisation : node tests/merge.test.mjs
import assert from "node:assert/strict";
import { newClock, tick, absorb, replay, diffToTarget } from "../www/sync.js";

// Simule un appareil : base locale + fichier publié (ses propres mouvements).
function device(id, skewMs = 0) {
  let seq = 0, now = 1_700_000_000_000;
  const d = {
    id, ops: [], clock: newClock(), online: true,
    advance(ms) { now += ms; },
    op(x) { const o = { ...x, id: `${id}:${++seq}`, h: tick(d.clock, id, now + skewMs), dev: id }; d.ops.push(o); return o; },
    file() { return { installId: id, ops: d.ops.filter(o => o.dev === id) }; },
    state() { return replay(d.ops); },
  };
  return d;
}
const cloud = {}; // dossier pCloud : un fichier par appareil
function sync(d) {
  if (!d.online) return;
  for (const [k, f] of Object.entries(cloud)) if (k !== d.id) absorb(d.ops, JSON.parse(JSON.stringify(f.ops)), d.clock);
  cloud[d.id] = JSON.parse(JSON.stringify(d.file()));
}
const qty = (d, item) => d.state()[item]?.qty;
let n = 0; const test = (name, fn) => { fn(); n++; console.log("ok -", name); };

const A = device("A"), B = device("B", -90_000); // B a une horloge en retard de 90 s

test("F1 ajout sur A, lecture sur B", () => {
  A.op({ t: "set", item: "frites", f: { name: "Frites", lieu: "Congélateur" } });
  A.op({ t: "mv", item: "frites", d: 3 });
  sync(A); sync(B);
  assert.equal(B.state().frites.f.name, "Frites"); assert.equal(qty(B, "frites"), 3);
});

test("F2 retrait sur B, lecture sur A", () => {
  B.advance(1000); B.op({ t: "mv", item: "frites", d: -1 }); sync(B); sync(A);
  assert.equal(qty(A, "frites"), 2);
});

test("F3 modifications simultanées : sorties additionnées, champs différents conservés", () => {
  A.advance(5000); B.advance(5000);
  A.op({ t: "mv", item: "frites", d: -1 }); A.op({ t: "set", item: "frites", f: { name: "Frites maison" } });
  B.op({ t: "mv", item: "frites", d: -1 }); B.op({ t: "set", item: "frites", f: { lieu: "Congélateur garage" } });
  sync(A); sync(B); sync(A);
  for (const d of [A, B]) {
    assert.equal(qty(d, "frites"), 0);
    assert.equal(d.state().frites.f.name, "Frites maison");
    assert.equal(d.state().frites.f.lieu, "Congélateur garage");
  }
});

test("F3b même champ modifié des deux côtés : le plus récent gagne, malgré l'horloge de B en retard", () => {
  A.advance(1000); A.op({ t: "set", item: "frites", f: { name: "Nom de A" } }); sync(A); sync(B);
  B.advance(2000); B.op({ t: "set", item: "frites", f: { name: "Nom de B (après avoir vu A)" } }); sync(B); sync(A);
  assert.equal(A.state().frites.f.name, "Nom de B (après avoir vu A)");
  assert.deepEqual(A.state(), B.state());
});

test("F4 mode avion des deux côtés puis retour du réseau", () => {
  A.online = false; B.online = false;
  A.advance(1000); A.op({ t: "set", item: "glace", f: { name: "Glace vanille" } }); A.op({ t: "mv", item: "glace", d: 2 }); A.op({ t: "mv", item: "frites", d: 5 });
  B.advance(1000); B.op({ t: "mv", item: "frites", d: -2 }); B.op({ t: "set", item: "pain", f: { name: "Pain" } });
  sync(A); sync(B);
  assert.equal(qty(A, "frites"), 5); // pas encore vu B
  A.online = true; B.online = true; sync(A); sync(B); sync(A);
  assert.deepEqual(A.state(), B.state());
  assert.equal(qty(A, "frites"), 3); assert.equal(qty(A, "glace"), 2); assert.ok(A.state().pain);
});

test("T3 doublons : synchro répétée et import double ne changent rien", () => {
  const before = JSON.stringify(A.state());
  for (let i = 0; i < 5; i++) { sync(A); sync(B); }
  const exp = JSON.parse(JSON.stringify(B.ops));
  assert.equal(absorb(A.ops, exp), 0); assert.equal(absorb(A.ops, exp), 0);
  assert.equal(JSON.stringify(A.state()), before);
  assert.equal(new Set(A.ops.map(o => o.id)).size, A.ops.length);
});

test("T7 corbeille : supprimer sur A, restaurer sur B", () => {
  A.advance(1000); A.op({ t: "del", item: "glace" }); sync(A); sync(B);
  assert.equal(B.state().glace.del, true); assert.equal(B.state().glace.qty, 2); // rien n'est perdu
  B.advance(3000); B.op({ t: "undel", item: "glace" }); sync(B); sync(A);
  assert.equal(A.state().glace.del, false);
});

test("Suppression et modification simultanées : le produit reste dans la corbeille, modification conservée", () => {
  A.advance(1000); B.advance(1000);
  A.op({ t: "del", item: "pain" }); B.op({ t: "set", item: "pain", f: { tiroir: "Tiroir 2" } });
  sync(A); sync(B); sync(A);
  assert.equal(A.state().pain.del, true); assert.equal(A.state().pain.f.tiroir, "Tiroir 2");
  assert.deepEqual(A.state(), B.state());
});

test("T8 restauration datée : retour exact à l'instantané, propagé à l'autre appareil", () => {
  const snap = JSON.parse(JSON.stringify(A.state()));
  A.advance(1000); A.op({ t: "mv", item: "frites", d: -3 }); A.op({ t: "set", item: "frites", f: { name: "Renommé" } });
  A.op({ t: "set", item: "poisson", f: { name: "Cabillaud" } }); A.op({ t: "mv", item: "poisson", d: 4 }); A.op({ t: "del", item: "glace" });
  sync(A); sync(B);
  A.advance(1000);
  for (const o of diffToTarget(A.state(), snap, x => A.op(x))) void o;
  sync(A); sync(B);
  const strip = s => Object.fromEntries(Object.entries(s).filter(([, v]) => !v.del).map(([k, v]) => [k, { f: v.f, qty: v.qty }]));
  assert.deepEqual(strip(A.state()), strip(snap));
  assert.deepEqual(strip(B.state()), strip(snap));
  assert.equal(A.state().poisson.del, true); // le produit créé après l'instantané part en corbeille, pas à la poubelle
});

test("F5 nouveau téléphone : récupération complète depuis le dossier pCloud", () => {
  const C = device("C"); sync(C);
  assert.deepEqual(C.state(), A.state());
  assert.ok(Object.values(C.state()).some(i => i.del)); // corbeille comprise
});

console.log(`\n${n} tests réussis`);
