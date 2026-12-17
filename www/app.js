import { newClock, tick, absorb, replay, diffToTarget } from "./sync.js";
import { PCloud, probe } from "./pcloud.js";
import { native, vault, settings, saveSettings, startLogin, finishLogin, listenLogin } from "./platform.js";

const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ROOT = "Givre-Labo";
const KEY = "labo-state";

// ---------- état local (persistant) ----------
function freshState() {
  return { installId: crypto.randomUUID(), name: "", seq: 0, clock: newClock(), ops: [], uploadedOwn: -1,
    folders: {}, fileSeen: {}, devs: {}, lastSync: 0, lastSnap: "", createdAt: new Date().toISOString() };
}
let S;
try { S = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { S = null; }
if (!S || !S.installId) S = freshState();
// Sécurité anti-doublon : le compteur ne repart jamais en arrière, même si l'état a été mal enregistré.
S.seq = Math.max(S.seq || 0, ...S.ops.filter(o => o.dev === S.installId).map(o => Number(o.id.split(":")[1]) || 0));
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast("Stockage local plein : " + e.message); } };
persist();

let conn = null, view = "stock", syncing = false, again = false, timer = null, status = { k: "", t: "" }, snapList = [];

function op(x) {
  const o = { ...x, id: `${S.installId}:${++S.seq}`, h: tick(S.clock, S.installId), dev: S.installId };
  S.ops.push(o); return o;
}
function commit() { persist(); render(); schedule(2500); }
const state = () => replay(S.ops);
const ownOps = () => S.ops.filter(o => o.dev === S.installId);
const pending = () => Math.max(0, ownOps().length - Math.max(S.uploadedOwn, 0));
const devName = id => id === S.installId ? (S.name || "Cet appareil") : (S.devs[id]?.name || "Appareil " + id.slice(0, 6));
const hTime = h => new Date(Number(h.slice(0, 14)));
const ymd = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const hm = d => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

// ---------- rendu ----------
let tt;
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.remove("hide"); clearTimeout(tt); tt = setTimeout(() => t.classList.add("hide"), 3500); }
function setStatus(k, t) { status = { k, t }; const p = $("#pill"); p.className = "pill " + k; p.lastElementChild.textContent = t; }

function render() {
  for (const b of document.querySelectorAll("#nav button")) b.setAttribute("aria-pressed", b.dataset.v === view);
  for (const v of ["stock", "trash", "sync", "probe", "set"]) $("#v-" + v).classList.toggle("hide", v !== view);
  $("#who").textContent = devName(S.installId) + " · " + (native ? "APK Android" : "web app") + (conn ? " · pCloud " + (conn.host.startsWith("eapi") ? "Europe" : "États-Unis") : " · non connecté");
  const items = Object.values(state()).sort((a, b) => String(a.f.name).localeCompare(String(b.f.name), "fr"));
  const live = items.filter(i => !i.del), gone = items.filter(i => i.del);
  $("#list").innerHTML = live.length ? live.map(i => `<li class="row" data-id="${esc(i.id)}"><button class="info" data-edit><strong>${esc(i.f.name)}</strong><span>${esc([i.f.lieu, i.f.tiroir].filter(Boolean).join(" · "))}</span></button><span class="qty"><button data-d="-1" aria-label="Sortir un">−</button><b>${i.qty}</b><button data-d="1" aria-label="Entrer un">+</button></span></li>`).join("")
    : `<li class="empty">Aucun produit. Ajoute un produit de test pour commencer.</li>`;
  $("#trash").innerHTML = gone.length ? gone.map(i => `<li class="row" data-id="${esc(i.id)}"><span class="info"><strong>${esc(i.f.name)}</strong><span>${i.qty} en stock · supprimé par ${esc(devName(i.delBy))} à ${hm(hTime(i.dh))}</span></span><button class="btn ghost" data-undel>Restaurer</button></li>`).join("")
    : `<li class="empty">La corbeille est vide.</li>`;
  const last = S.lastSync ? new Date(S.lastSync) : null;
  $("#syncInfo").innerHTML = [
    ["État", esc(status.t)],
    ["Dernière synchro", last ? esc(last.toLocaleString("fr-FR")) : "jamais"],
    ["En attente d'envoi", pending() + " mouvement(s)"],
    ["Mouvements connus", S.ops.length + " (dont " + ownOps().length + " de cet appareil)"],
    ["Autres appareils", Object.keys(S.devs).filter(d => d !== S.installId).map(d => esc(devName(d))).join(", ") || "aucun pour l'instant"],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  const names = state();
  $("#log").innerHTML = [...S.ops].sort((a, b) => (a.h < b.h ? 1 : -1)).slice(0, 40).map(o => {
    const n = esc(names[o.item]?.f.name || "?");
    const what = o.t === "mv" ? (o.d > 0 ? "+" + o.d : "−" + -o.d) + " " + n : o.t === "del" ? n + " → corbeille" : o.t === "undel" ? n + " restauré" : n + " : " + esc(Object.keys(o.f).join(", ")) + " modifié";
    return `<li><time>${hTime(o.h).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</time>${esc(devName(o.dev))} · ${what}</li>`;
  }).join("") || `<li class="empty">Aucun mouvement.</li>`;
  $("#snaps").innerHTML = snapList.length ? snapList.map(f => `<li class="row" data-file="${f.fileid}"><span class="info"><strong>${esc(f.name.replace(/\.json$/, ""))}</strong><span>${Math.round(f.size / 1024 * 10) / 10} Ko</span></span><button class="btn ghost" data-restore>Restaurer</button></li>`).join("") : `<li class="empty">${conn ? "Aucun instantané pour l'instant." : "Connecte pCloud dans Réglages."}</li>`;
  $("#devInfo").innerHTML = [
    ["Identifiant d'installation", esc(S.installId)],
    ["Installée le", esc(new Date(S.createdAt).toLocaleString("fr-FR"))],
    ["Environnement", native ? "APK Android (requêtes natives)" : "Navigateur (web app)"],
    ["Jeton pCloud", conn ? "présent · " + esc(vault.kind) : "aucun"],
    ["Serveur", conn ? esc(conn.host) + " (locationid " + esc(conn.locationid) + ")" : "—"],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("#loginBtn").textContent = conn ? "Se reconnecter" : "Se connecter à pCloud";
  $("#logoutBtn").classList.toggle("hide", !conn);
}

// ---------- synchronisation ----------
function schedule(ms) { clearTimeout(timer); timer = setTimeout(sync, ms); }

async function ensureFolders(pc) {
  if (S.folders.root && S.folders.host === pc.host) return;
  const root = await pc.folder(0, ROOT);
  S.folders = { host: pc.host, root, dev: await pc.folder(root, "appareils"), snap: await pc.folder(root, "sauvegardes") };
  persist();
}

function exportDoc(kind) {
  return { v: 1, kind, installId: S.installId, name: devName(S.installId), at: new Date().toISOString(), state: state(), ops: S.ops };
}

async function writeSnapshot(pc, filename) {
  await ensureFolders(pc);
  return pc.writeText(S.folders.snap, filename, JSON.stringify(exportDoc("snapshot")));
}

async function sync() {
  if (syncing) { again = true; return; }
  if (!conn) { setStatus("", "Non connecté"); render(); return; }
  if (!navigator.onLine) { setStatus("wait", "Hors ligne · " + pending() + " en attente"); render(); return; }
  syncing = true; setStatus("wait", "Synchronisation…");
  try {
    const pc = new PCloud(conn);
    await ensureFolders(pc);
    // 1. Lire les fichiers des autres appareils (seulement ceux qui ont changé).
    const files = await pc.list(S.folders.dev);
    let added = 0;
    for (const f of files) {
      if (!/^[\w-]+\.json$/.test(f.name) || f.name === S.installId + ".json") continue;
      const sig = f.modified + "|" + f.size + "|" + (f.hash || "");
      if (S.fileSeen[f.fileid] === sig) continue;
      const doc = JSON.parse(await pc.readText(f.fileid));
      added += absorb(S.ops, doc.ops, S.clock);
      if (doc.installId) S.devs[doc.installId] = { name: String(doc.name || "").slice(0, 40), updated: doc.updated };
      S.fileSeen[f.fileid] = sig;
    }
    // 2. Publier mes propres mouvements (mon fichier, que personne d'autre n'écrit).
    const own = ownOps();
    if (own.length !== S.uploadedOwn || S.nameDirty) {
      await pc.writeText(S.folders.dev, S.installId + ".json",
        JSON.stringify({ v: 1, installId: S.installId, name: devName(S.installId), updated: new Date().toISOString(), ops: own }));
      S.uploadedOwn = own.length; S.nameDirty = false;
    }
    // 3. Instantané du jour : fichier daté distinct, mis à jour tant que la journée dure,
    //    figé ensuite (le fichier de la veille n'est plus jamais réécrit). Jamais d'instantané vide.
    const today = ymd(new Date()), sigSnap = today + "|" + S.ops.length;
    if (S.ops.length && S.lastSnap !== sigSnap) {
      await writeSnapshot(pc, today + ".json");
      S.lastSnap = sigSnap;
    }
    snapList = (await pc.list(S.folders.snap)).sort((a, b) => (a.name < b.name ? 1 : -1));
    S.lastSync = Date.now(); persist();
    setStatus("ok", "À jour · " + hm(new Date()));
    if (added) toast(added + " mouvement(s) reçu(s) d'autres appareils");
  } catch (e) {
    setStatus("err", "Erreur : " + e.message);
    if ([1000, 2000, 2094, 2095].includes(e.code)) toast("Jeton pCloud refusé : reconnecte-toi dans Réglages.");
  } finally {
    syncing = false; render();
    if (again) { again = false; schedule(500); }
  }
}

// ---------- actions ----------
$("#addForm").onsubmit = e => {
  e.preventDefault();
  const name = $("#addName").value.trim(); if (!name) return;
  const item = crypto.randomUUID();
  op({ t: "set", item, f: { name, lieu: $("#addLieu").value, tiroir: "" } });
  const q = Math.max(0, parseInt($("#addQty").value) || 0); if (q) op({ t: "mv", item, d: q });
  $("#addName").value = ""; $("#addQty").value = 1; commit(); toast("Ajouté : " + name);
};

$("#list").onclick = e => {
  const li = e.target.closest("[data-id]"); if (!li) return;
  const id = li.dataset.id, d = e.target.closest("[data-d]");
  if (d) { op({ t: "mv", item: id, d: +d.dataset.d }); commit(); return; }
  if (e.target.closest("[data-edit]")) editSheet(id);
};
$("#trash").onclick = e => {
  const li = e.target.closest("[data-id]");
  if (li && e.target.closest("[data-undel]")) { op({ t: "undel", item: li.dataset.id }); commit(); toast("Restauré"); }
};

function sheet(html) { $("#sheet").innerHTML = html; $("#scrim").classList.remove("hide"); }
function closeSheet() { $("#scrim").classList.add("hide"); $("#sheet").innerHTML = ""; }
$("#scrim").onclick = e => { if (e.target.id === "scrim") closeSheet(); };

function editSheet(id) {
  const it = state()[id]; if (!it) return;
  sheet(`<h2 style="margin-top:0">Modifier</h2><form class="f" id="ef">
    <label>Nom<input name="name" value="${esc(it.f.name)}" required></label>
    <label>Lieu<select name="lieu">${["Congélateur", "Congélateur garage", "Réfrigérateur", "Réserve"].map(l => `<option ${l === it.f.lieu ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>Emplacement<input name="tiroir" value="${esc(it.f.tiroir)}" placeholder="Tiroir 1"></label></form>
    <div class="acts"><button class="btn red" id="eDel">Mettre à la corbeille</button><span style="flex:1"></span><button class="btn ghost" id="eNo">Annuler</button><button class="btn sky" id="eOk">Enregistrer</button></div>`);
  $("#eNo").onclick = closeSheet;
  $("#eDel").onclick = () => { op({ t: "del", item: id }); closeSheet(); commit(); toast("Placé dans la corbeille"); };
  $("#eOk").onclick = () => {
    const f = Object.fromEntries(new FormData($("#ef"))), ch = {};
    for (const k of ["name", "lieu", "tiroir"]) if ((f[k] || "").trim() !== (it.f[k] || "")) ch[k] = (f[k] || "").trim();
    if (ch.name === "") delete ch.name;
    if (Object.keys(ch).length) { op({ t: "set", item: id, f: ch }); commit(); }
    closeSheet();
  };
}

$("#syncNow").onclick = () => sync();
$("#snapNow").onclick = async () => {
  if (!conn) return toast("Connecte d'abord pCloud.");
  try {
    const d = new Date(), name = ymd(d) + "-" + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0") + "-" + S.installId.slice(0, 8) + ".json";
    await writeSnapshot(new PCloud(conn), name); toast("Instantané créé : " + name); await sync();
  } catch (e) { toast("Échec : " + e.message); }
};

$("#snaps").onclick = async e => {
  const li = e.target.closest("[data-file]"); if (!li || !e.target.closest("[data-restore]")) return;
  const pc = new PCloud(conn);
  try {
    const doc = JSON.parse(await pc.readText(Number(li.dataset.file)));
    const target = doc.state || {}, n = Object.values(target).filter(i => !i.del).length;
    sheet(`<h2 style="margin-top:0">Restaurer cet instantané ?</h2><p>${esc(doc.at ? new Date(doc.at).toLocaleString("fr-FR") : "")} · ${n} produit(s) en stock, par ${esc(doc.name || "?")}.</p>
      <p class="hint">Un instantané de l'état actuel est d'abord créé sur pCloud. La restauration ajoute des mouvements : rien n'est effacé, et les autres appareils la recevront à leur prochaine synchro.</p>
      <div class="acts"><span style="flex:1"></span><button class="btn ghost" id="rNo">Annuler</button><button class="btn sky" id="rOk">Restaurer</button></div>`);
    $("#rNo").onclick = closeSheet;
    $("#rOk").onclick = async () => {
      $("#rOk").disabled = true;
      try {
        const d = new Date();
        await writeSnapshot(pc, "avant-restauration-" + ymd(d) + "-" + d.getTime() + ".json");
        absorb(S.ops, doc.ops, S.clock);
        const made = diffToTarget(state(), target, x => op(x)).length;
        closeSheet(); commit(); toast("Restauré (" + made + " mouvement(s) de correction)"); sync();
      } catch (err) { toast("Échec : " + err.message); $("#rOk").disabled = false; }
    };
  } catch (err) { toast("Lecture impossible : " + err.message); }
};

$("#exportBtn").onclick = async () => {
  const text = JSON.stringify(exportDoc("export"));
  const name = "givre-labo-" + ymd(new Date()) + ".json";
  if (!native) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast("Export téléchargé");
  } else {
    const box = $("#exportBox"); box.value = text; box.classList.remove("hide");
    try { await navigator.clipboard.writeText(text); toast("Export copié dans le presse-papiers"); } catch { box.select(); toast("Sélectionne et copie le texte"); }
  }
};
$("#importIn").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const doc = JSON.parse(await f.text());
    const n = absorb(S.ops, doc.ops, S.clock); commit();
    toast(n + " nouveau(x) mouvement(s) importé(s)" + (n ? "" : " : tout était déjà connu"));
  } catch (err) { toast("Fichier illisible : " + err.message); }
  e.target.value = "";
};

let lastReport = "";
$("#probeBtn").onclick = async () => {
  if (!conn) return toast("Connecte d'abord pCloud dans Réglages.");
  $("#probeBtn").disabled = true; $("#probeOut").innerHTML = `<p class="hint">Sonde en cours…</p>`;
  try {
    const r = await probe(new PCloud(conn), { installId: S.installId, native, root: ROOT });
    $("#probeOut").innerHTML = `<p class="verdict ${r.ok ? "ok" : "ko"}">${esc(r.verdict)}</p>` + r.steps.map(s =>
      `<div class="step"><span class="s">${s.ok ? "✅" : "❌"}</span><span>${esc(s.label)}<small>${esc(s.detail)}</small></span><em>${s.ms} ms</em></div>`).join("");
    lastReport = `Givre Labo – sonde pCloud – ${new Date(r.at).toLocaleString("fr-FR")}\n${r.verdict}\n` + r.steps.map(s => `${s.ok ? "OK " : "KO "} ${s.label} – ${s.detail} (${s.ms} ms)`).join("\n");
    $("#probeCopy").classList.remove("hide");
  } catch (e) { $("#probeOut").innerHTML = `<p class="verdict ko">${esc(e.message)}</p>`; }
  $("#probeBtn").disabled = false;
};
$("#probeCopy").onclick = async () => { try { await navigator.clipboard.writeText(lastReport); toast("Rapport copié"); } catch { toast("Copie refusée"); } };

$("#devName").value = S.name;
$("#devName").onchange = () => { S.name = $("#devName").value.trim().slice(0, 40); S.nameDirty = true; commit(); };
$("#nameForm").onsubmit = e => { e.preventDefault(); $("#devName").blur(); };
const cfg = settings();
$("#cfgClient").value = cfg.clientId; $("#cfgRedirect").value = cfg.redirect;
$("#cfgForm").onchange = () => saveSettings({ clientId: $("#cfgClient").value.trim(), redirect: $("#cfgRedirect").value.trim() });
$("#loginBtn").onclick = async () => {
  saveSettings({ clientId: $("#cfgClient").value.trim(), redirect: $("#cfgRedirect").value.trim() });
  try { await startLogin(); } catch (e) { toast(e.message); }
};
$("#logoutBtn").onclick = async () => { await vault.remove(); conn = null; setStatus("", "Non connecté"); render(); toast("Déconnecté. Pense aussi à révoquer l'accès dans pCloud si besoin."); };
$("#resetBtn").onclick = () => {
  sheet(`<h2 style="margin-top:0">Réinitialiser cette installation ?</h2><p>Les données locales et l'identifiant d'installation seront effacés. Le jeton pCloud est conservé pour aller vite. Après une synchro, tout doit revenir depuis pCloud.</p>
    <div class="acts"><span style="flex:1"></span><button class="btn ghost" id="zNo">Annuler</button><button class="btn red" id="zOk">Réinitialiser</button></div>`);
  $("#zNo").onclick = closeSheet;
  $("#zOk").onclick = () => { S = freshState(); snapList = []; persist(); closeSheet(); render(); toast("Nouvelle installation : " + S.installId.slice(0, 8)); sync(); };
};

$("#nav").onclick = e => { const b = e.target.closest("button"); if (b) { view = b.dataset.v; render(); window.scrollTo(0, 0); } };

// ---------- démarrage ----------
listenLogin(async p => {
  try { conn = await finishLogin(p); toast("Connecté à pCloud (" + (conn.host.startsWith("eapi") ? "Europe" : "États-Unis") + ")"); S.folders = {}; persist(); sync(); }
  catch (e) { toast(e.message); }
  render();
});
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sync(); });
addEventListener("online", () => sync());
addEventListener("offline", () => { setStatus("wait", "Hors ligne · " + pending() + " en attente"); render(); });
setInterval(() => { if (document.visibilityState === "visible") sync(); }, 60000);
if (!native && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

conn = await vault.get();
setStatus("", conn ? "Connexion…" : "Non connecté");
render();
sync();
