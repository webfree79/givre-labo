// Différences entre l'APK (Capacitor) et le navigateur : coffre à jetons et connexion OAuth.
import { CONFIG } from "./config.js";

const cap = window.Capacitor;
export const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
const Vault = native ? cap.registerPlugin("TokenVault") : null;
const Browser = native ? cap.registerPlugin("Browser") : null;
const App = native ? cap.registerPlugin("App") : null;
const APP_SCHEME = "fr.givre.labo://oauth";

// --- Coffre à jetons ---------------------------------------------------------------
// APK : chiffré par une clé du Keystore Android (voir TokenVaultPlugin.java).
// Navigateur : stockage local du navigateur, moins protégé (signalé dans les réglages).
export const vault = {
  kind: native ? "Keystore Android (AES-256-GCM)" : "Stockage du navigateur (non chiffré)",
  async get() {
    try {
      if (Vault) { const r = await Vault.get({ key: "pcloud" }); return r && r.value ? JSON.parse(r.value) : null; }
      return JSON.parse(localStorage.getItem("labo-pcloud") || "null");
    } catch { return null; }
  },
  async set(v) {
    if (Vault) await Vault.set({ key: "pcloud", value: JSON.stringify(v) });
    else localStorage.setItem("labo-pcloud", JSON.stringify(v));
  },
  async remove() {
    if (Vault) await Vault.remove({ key: "pcloud" });
    localStorage.removeItem("labo-pcloud");
  },
};

// --- Connexion OAuth pCloud (flux « token », sans secret client) --------------------
export function settings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem("labo-cfg") || "{}"); } catch {}
  const redirect = s.redirect || CONFIG.redirect || (native ? "" : new URL("oauth.html", location.href).href);
  return { clientId: (s.clientId || CONFIG.clientId || "").trim(), redirect: redirect.trim() };
}
export function saveSettings(s) { localStorage.setItem("labo-cfg", JSON.stringify(s)); }

function randomState(prefix) {
  const a = new Uint8Array(16); crypto.getRandomValues(a);
  return prefix + "." + [...a].map(x => x.toString(16).padStart(2, "0")).join("");
}

export async function startLogin() {
  const { clientId, redirect } = settings();
  if (!clientId) throw new Error("Renseignez d'abord l'identifiant client pCloud dans Réglages.");
  if (!/^https:\/\//.test(redirect)) throw new Error("Renseignez l'adresse https de la page oauth.html dans Réglages.");
  const state = randomState(native ? "a" : "w");
  localStorage.setItem("labo-oauth-state", state);
  const u = new URL("https://my.pcloud.com/oauth2/authorize");
  u.searchParams.set("client_id", clientId);
  u.searchParams.set("response_type", "token");
  u.searchParams.set("redirect_uri", redirect);
  u.searchParams.set("state", state);
  if (native) await Browser.open({ url: u.href });
  else location.href = u.href;
}

// Vérifie la réponse de pCloud (état anti-falsification, serveur) et range le jeton au coffre.
export async function finishLogin(params) {
  const expected = localStorage.getItem("labo-oauth-state");
  localStorage.removeItem("labo-oauth-state");
  if (params.get("error")) throw new Error("pCloud a refusé : " + params.get("error"));
  if (!expected || params.get("state") !== expected) throw new Error("Réponse de connexion inattendue (état différent) : ignorée.");
  const token = params.get("access_token"), host = params.get("hostname");
  if (!token || !/^[a-z0-9.-]+\.pcloud\.com$/.test(host || "")) throw new Error("Réponse de connexion incomplète.");
  const conn = { token, host, locationid: params.get("locationid"), uid: params.get("uid"), at: new Date().toISOString() };
  await vault.set(conn);
  return conn;
}

// Retour de connexion : par l'adresse de la page (navigateur) ou par le lien fr.givre.labo:// (APK).
export function listenLogin(onParams) {
  const fromHash = () => {
    if (!location.hash.startsWith("#oauth&")) return;
    const p = new URLSearchParams(location.hash.slice(7));
    history.replaceState(null, "", location.pathname + location.search);
    onParams(p);
  };
  fromHash();
  addEventListener("hashchange", fromHash);
  if (App) {
    App.addListener("appUrlOpen", ({ url }) => {
      if (!url || !url.startsWith(APP_SCHEME)) return;
      const q = url.slice(url.indexOf("?") + 1);
      try { Browser.close(); } catch {}
      onParams(new URLSearchParams(q));
    });
  }
}
