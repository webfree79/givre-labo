// Givre — ce qui change entre l'application Android (APK) et la web app.
// Dans l'APK : jetons et clés chiffrés par le Keystore Android, connexion par le navigateur du téléphone,
// impression et enregistrement de fichiers natifs, appels réseau natifs pour les services qui refusent les pages web.

const cap = window.Capacitor;
export const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
const plug = n => (native ? cap.registerPlugin(n) : null);
const Vault = plug("TokenVault"), Browser = plug("Browser"), App = plug("App"), Native = plug("GivreNative"), Http = plug("CapacitorHttp");

export const APP_SCHEME = "fr.givre.app://oauth";
// Page relais publique : reçoit la réponse du service de stockage et la renvoie à l'application.
export const BRIDGE = "https://webfree79.github.io/givre-labo/givre/retour.html";
export const RELEASES = "https://api.github.com/repos/webfree79/givre-labo/releases/latest";

// --- Coffre (secrets) : cache en mémoire, chargé au démarrage ------------------------------
const SECRET_KEYS = ["givre-dropbox", "givre-ai"];
const cache = {};
export const vaultKind = native ? "Keystore Android (chiffré)" : "Stockage du navigateur";
export async function initSecure() {
  if (!native) return;
  for (const k of SECRET_KEYS) {
    try {
      const r = await Vault.get({ key: k });
      if (r && r.value != null) cache[k] = r.value;
      else {
        const old = localStorage.getItem(k); // ancien emplacement : déplacé au coffre
        if (old != null) { cache[k] = old; await Vault.set({ key: k, value: old }); }
      }
      localStorage.removeItem(k);
    } catch {}
  }
}
export function sget(k) { if (native) return cache[k] ?? null; try { return localStorage.getItem(k); } catch { return null; } }
export function sset(k, v) {
  if (native) {
    if (v == null) { delete cache[k]; Vault.remove({ key: k }).catch(() => {}); }
    else { cache[k] = v; Vault.set({ key: k, value: v }).catch(() => {}); }
    return;
  }
  try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {}
}

// --- Navigation externe et retour de connexion ------------------------------------------------
export async function openExternal(url) { if (native) await Browser.open({ url }); else location.href = url; }
export function onAppUrl(cb) {
  if (!App) return;
  const take = url => {
    if (!url || !url.startsWith(APP_SCHEME)) return;
    try { Browser.close(); } catch {}
    cb(new URLSearchParams(url.slice(url.indexOf("?") + 1)));
  };
  App.addListener("appUrlOpen", ({ url }) => take(url));
  App.getLaunchUrl().then(r => r && take(r.url)).catch(() => {});
}
export function onResume(cb) { if (App) App.addListener("resume", cb); }

// --- Fichiers et impression ---------------------------------------------------------------------
export async function saveText(name, text, mime) { const r = await Native.saveFile({ name, text, mime }); return r.where; }
export async function printPage(title) { await Native.print({ title }); }

// --- Appel réseau natif (services qui refusent les appels venant d'une page web) -----------------
export async function nativeFetch(url, init = {}) {
  const r = await Http.request({ url, method: init.method || "GET", headers: init.headers || {}, data: init.body ? JSON.parse(init.body) : undefined, responseType: "json" });
  const data = r.data;
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => (typeof data === "string" ? JSON.parse(data || "{}") : data) };
}

// --- Installation d'une mise à jour, directement depuis Givre --------------------------------------
export async function canInstall() { try { return !!(await Native.canInstall()).value; } catch { return false; } }
export async function allowInstall() { await Native.allowInstall(); }
export async function installUpdate(url, onPct) {
  const h = await Native.addListener("updateProgress", e => onPct && onPct(e.pct));
  try { await Native.installUpdate({ url }); } finally { try { h.remove(); } catch {} }
}

// --- Mises à jour (APK) ----------------------------------------------------------------------------
const num = v => String(v).replace(/^v/i, "").split(".").map(n => parseInt(n) || 0);
export function newer(a, b) { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
export async function latestRelease() {
  const r = await fetch(RELEASES, { headers: { Accept: "application/vnd.github+json" } });
  if (!r.ok) throw new Error("http " + r.status);
  const j = await r.json(), apk = (j.assets || []).find(a => /\.apk$/i.test(a.name));
  return { version: String(j.tag_name || "").replace(/^v/i, ""), url: apk ? apk.browser_download_url : j.html_url, notes: j.body || "" };
}
