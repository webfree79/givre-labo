// Givre — adaptateur de stockage Dropbox (API officielle v2).
// Connexion OAuth 2 avec PKCE : aucun secret dans le code, seule la « clé d'application » (publique) est utilisée.
// L'appli est déclarée en accès « App folder » : elle ne voit que son dossier Applications/<nom de l'appli>.
//
// Interface commune à tous les fournisseurs (pCloud, Google Drive… viendront avec la même) :
//   ensure() · list(dossier) → [{name, sig}] · read(dossier, nom) → texte · write(dossier, nom, texte) · account()

const AUTH = "https://www.dropbox.com/oauth2/authorize";
const TOKEN = "https://api.dropboxapi.com/oauth2/token";
const API = "https://api.dropboxapi.com/2/";
const CONTENT = "https://content.dropboxapi.com/2/";
import { native, BRIDGE, sget, sset, openExternal } from "./platform.js";

const KEY = "givre-dropbox";          // jetons (appareil uniquement)
const PENDING = "givre-dropbox-pkce"; // vérificateur PKCE pendant la connexion

export class CloudError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const rand = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a).slice(0, n); };
// En-tête Dropbox-API-Arg : JSON en ASCII uniquement
const apiArg = o => JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

export const redirectUri = () => (native ? BRIDGE : location.origin + location.pathname);

export function loadConn() { try { return JSON.parse(sget(KEY) || "null"); } catch { return null; } }
function saveConn(c) { sset(KEY, c ? JSON.stringify(c) : null); }

export async function startLogin(appKey) {
  appKey = String(appKey || "").trim();
  if (!/^[a-z0-9]{8,32}$/i.test(appKey)) throw new CloudError("Clé d'application Dropbox invalide.", "config");
  const verifier = rand(64), state = (native ? "a." : "w.") + rand(24);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  localStorage.setItem(PENDING, JSON.stringify({ verifier, state, appKey, at: Date.now() }));
  const u = new URL(AUTH);
  u.searchParams.set("client_id", appKey);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("token_access_type", "offline");
  u.searchParams.set("redirect_uri", redirectUri());
  u.searchParams.set("state", state);
  await openExternal(u.href);
}

// Retour de Dropbox : ?code=…&state=… dans l'adresse de la page (web app) ou transmis par la page relais (APK).
export async function finishLogin(params) {
  const q = params || new URLSearchParams(location.search);
  if (!q.has("code") && !q.has("error")) return null;
  if (!params) history.replaceState(null, "", location.pathname + location.hash);
  let p = null; try { p = JSON.parse(localStorage.getItem(PENDING) || "null"); } catch {}
  localStorage.removeItem(PENDING);
  if (q.get("error")) throw new CloudError("Connexion Dropbox annulée (" + q.get("error") + ").", "denied");
  if (!p || q.get("state") !== p.state) throw new CloudError("Réponse de connexion inattendue : ignorée.", "state");
  const body = new URLSearchParams({ code: q.get("code"), grant_type: "authorization_code", client_id: p.appKey, code_verifier: p.verifier, redirect_uri: redirectUri() });
  const r = await fetch(TOKEN, { method: "POST", body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new CloudError("Dropbox a refusé la connexion : " + (j.error_description || j.error || r.status), "token");
  const conn = { provider: "dropbox", appKey: p.appKey, access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 14400) * 1000, account: j.account_id };
  saveConn(conn);
  return conn;
}

export function logout() { saveConn(null); }

export class Dropbox {
  constructor(conn) { this.c = conn; this.name = "Dropbox"; }

  async token(force) {
    if (!force && this.c.access && Date.now() < this.c.exp - 60000) return this.c.access;
    if (!this.c.refresh) throw new CloudError("Session Dropbox expirée : reconnectez-vous.", "auth");
    const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: this.c.refresh, client_id: this.c.appKey });
    let r;
    try { r = await fetch(TOKEN, { method: "POST", body }); } catch { throw new CloudError("Pas de connexion Internet.", "offline"); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) {
      if (r.status === 400 || r.status === 401) { saveConn(null); throw new CloudError("Accès Dropbox retiré : reconnectez-vous.", "auth"); }
      throw new CloudError("Dropbox indisponible (" + r.status + ").", "http");
    }
    this.c.access = j.access_token; this.c.exp = Date.now() + (j.expires_in || 14400) * 1000; saveConn(this.c);
    return this.c.access;
  }

  async req(url, init, retried) {
    const t = await this.token(false);
    let r;
    try { r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: "Bearer " + t } }); }
    catch { throw new CloudError("Pas de connexion Internet.", "offline"); }
    if (r.status === 401 && !retried) { await this.token(true); return this.req(url, init, true); }
    if (r.status === 429) throw new CloudError("Dropbox demande de patienter un instant.", "rate");
    return r;
  }

  async rpc(name, arg) {
    const r = await this.req(API + name, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(arg ?? null) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new CloudError(j.error_summary || ("Erreur Dropbox " + r.status), r.status === 409 ? "conflict:" + (j.error_summary || "") : "http");
    return j;
  }

  async account() {
    const j = await this.rpc("users/get_current_account");
    return { email: j.email || "", name: (j.name && j.name.display_name) || "" };
  }

  async ensure() {
    for (const p of ["/appareils", "/sauvegardes"]) {
      try { await this.rpc("files/create_folder_v2", { path: p, autorename: false }); }
      catch (e) { if (!String(e.code).startsWith("conflict:")) throw e; } // dossier déjà là
    }
  }

  async list(folder) {
    let j;
    try { j = await this.rpc("files/list_folder", { path: "/" + folder, recursive: false }); }
    catch (e) { if (String(e.code).includes("not_found")) return []; throw e; }
    const out = [...j.entries];
    while (j.has_more) { j = await this.rpc("files/list_folder/continue", { cursor: j.cursor }); out.push(...j.entries); }
    return out.filter(e => e[".tag"] === "file").map(e => ({ name: e.name, sig: e.rev + "|" + (e.content_hash || ""), size: e.size, modified: e.server_modified }));
  }

  async read(folder, name) {
    const r = await this.req(CONTENT + "files/download", { method: "POST", headers: { "Dropbox-API-Arg": apiArg({ path: "/" + folder + "/" + name }) } });
    if (!r.ok) throw new CloudError("Lecture impossible de " + name + " (" + r.status + ")", "http");
    return r.text();
  }

  async write(folder, name, text) {
    if (!/^[\w.-]+$/.test(name)) throw new CloudError("Nom de fichier refusé : " + name, "name");
    const r = await this.req(CONTENT + "files/upload", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "Dropbox-API-Arg": apiArg({ path: "/" + folder + "/" + name, mode: "overwrite", mute: true }) },
      body: new TextEncoder().encode(text),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new CloudError(j.error_summary || ("Écriture impossible (" + r.status + ")"), "http");
    return j;
  }
}
