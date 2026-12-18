// Givre — lecture de photos par IA, avec le service choisi par l'utilisateur.
// Chaque service reçoit la même consigne et les mêmes photos, et doit répondre un objet JSON.
// La clé reste sur l'appareil ; elle n'est envoyée qu'au service choisi, au moment d'une lecture.
// Les modèles par défaut peuvent être changés dans les réglages (champ « Modèle »).

export const PROVIDERS = {
  local: {
    name: "Sans IA (sur l'appareil, gratuit)", nokey: true, models: [],
  },
  mistral: {
    name: "Mistral (France) · payant", key: "Clé API Mistral", keyUrl: "console.mistral.ai", placeholder: "",
    models: [["mistral-medium-latest", "Précis (Medium)"], ["mistral-small-latest", "Économique (Small)"]],
  },
  openai: {
    name: "ChatGPT (OpenAI) · payant", key: "Clé API OpenAI", keyUrl: "platform.openai.com/api-keys", placeholder: "sk-…",
    models: [["gpt-6.1-terra", "Rapide et économique (GPT-6.1 Terra)"], ["gpt-6.2-sol", "Plus précis (GPT-6.2 Sol)"]],
  },
  gemini: {
    name: "Gemini (Google) · payant", key: "Clé API Gemini", keyUrl: "aistudio.google.com/apikey", placeholder: "AIza…",
    models: [["gemini-3.5-flash", "Rapide (Gemini 3.5 Flash)"]],
  },
  anthropic: {
    name: "Claude (Anthropic) · payant", key: "Clé API Anthropic", keyUrl: "console.anthropic.com", placeholder: "sk-ant-…",
    models: [["claude-sonnet-5-5", "Précis (Sonnet)"], ["claude-haiku-5-5", "Économique (Haiku)"]],
  },
};

import { native, sget, sset, nativeFetch } from "./platform.js";

const STORE = "givre-ai";

// Configuration : {provider, keys:{…}, models:{…}}. Reprend l'ancien format {key, model} (Anthropic).
export function loadAI() {
  let c = {};
  try { c = JSON.parse(sget(STORE) || "{}"); } catch {}
  if (c.key && !c.keys) c = { provider: "anthropic", keys: { anthropic: c.key }, models: { anthropic: c.model } };
  c.provider = PROVIDERS[c.provider] ? c.provider : "local";
  c.keys = c.keys || {}; c.models = c.models || {};
  return c;
}
export function saveAI(c) { sset(STORE, JSON.stringify(c)); }
export function activeAI() {
  const c = loadAI(), p = c.provider;
  if (PROVIDERS[p].nokey) return { provider: p, key: "local", model: "" };
  return { provider: p, key: (c.keys[p] || "").trim(), model: (c.models[p] || "").trim() || PROVIDERS[p].models[0][0] };
}

const b64 = blob => new Promise((ok, ko) => { const f = new FileReader(); f.onload = () => ok(String(f.result).split(",")[1]); f.onerror = () => ko(f.error); f.readAsDataURL(blob); });
const mimeOf = b => /^image\/(jpeg|png|webp|gif)$/.test(b.type) ? b.type : "image/jpeg";

async function call(url, init) {
  // Dans l'APK, Mistral passe par le réseau du téléphone (il refuse les appels venant d'une page web).
  if (native && url.startsWith("https://api.mistral.ai/")) { try { return await nativeFetch(url, init); } catch { throw { code: navigator.onLine ? "api" : "offline" }; } }
  try { return await fetch(url, init); }
  catch {
    // Pas de réponse : hors ligne, ou service qui refuse les appels venant d'une page web (CORS).
    throw { code: navigator.onLine ? "blocked" : "offline" };
  }
}
async function check(r) {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j.error && (j.error.message || j.error)) || j.message || "";
    throw { code: r.status === 401 || r.status === 403 ? "bad_key" : r.status === 429 ? "rate_limited" : r.status === 404 ? "bad_model" : "api", message: String(msg).slice(0, 200) };
  }
  return j;
}
function parseJSON(t) {
  const m = String(t || "").match(/\{[\s\S]*\}/);
  if (!m) throw { code: "parse" };
  try { return JSON.parse(m[0]); } catch { throw { code: "parse" }; }
}

export async function askAI(prompt, blobs) {
  const { provider, key, model } = activeAI();
  if (!key) throw { code: "no_key" };
  const imgs = await Promise.all(blobs.map(async b => ({ mime: mimeOf(b), data: await b64(b) })));
  let text = "";

  if (provider === "anthropic") {
    const r = await call("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model, max_tokens: 4000, messages: [{ role: "user", content: [...imgs.map(i => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.data } })), { type: "text", text: prompt }] }] }),
    });
    const j = await check(r); text = (j.content || []).map(x => x.text || "").join("");
  }
  else if (provider === "openai" || provider === "mistral") {
    const url = provider === "openai" ? "https://api.openai.com/v1/chat/completions" : "https://api.mistral.ai/v1/chat/completions";
    const content = [{ type: "text", text: prompt }, ...imgs.map(i => provider === "openai"
      ? { type: "image_url", image_url: { url: `data:${i.mime};base64,${i.data}` } }
      : { type: "image_url", image_url: `data:${i.mime};base64,${i.data}` })];
    const body = { model, messages: [{ role: "user", content }], response_format: { type: "json_object" } };
    if (provider === "openai") body.max_completion_tokens = 4000; else body.max_tokens = 4000;
    const r = await call(url, { method: "POST", headers: { "content-type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify(body) });
    const j = await check(r); const m = j.choices && j.choices[0] && j.choices[0].message;
    text = m ? (typeof m.content === "string" ? m.content : (m.content || []).map(x => x.text || "").join("")) : "";
  }
  else if (provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const r = await call(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [...imgs.map(i => ({ inline_data: { mime_type: i.mime, data: i.data } })), { text: prompt }] }], generationConfig: { responseMimeType: "application/json" } }),
    });
    const j = await check(r); text = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map(p => p.text || "").join("");
  }
  return parseJSON(text);
}
