// Client minimal de l'API officielle pCloud (https://docs.pcloud.com).
// Dans l'APK, window.fetch est remplacé par les requêtes natives Android (CapacitorHttp) :
// pas de contrôle CORS ni d'en-tête de page web. Dans un navigateur, c'est le fetch normal.

export class PCloudError extends Error {
  constructor(message, code, method) { super(message); this.code = code; this.method = method; }
}

export class PCloud {
  constructor({ host, token }) {
    if (!/^[a-z0-9.-]+\.pcloud\.com$/.test(host || "")) throw new PCloudError("Serveur pCloud invalide : " + host, "host");
    this.host = host; this.token = token;
  }

  get region() { return this.host.startsWith("eapi") ? "Europe" : "États-Unis"; }

  async call(method, params = {}, init = {}) {
    const u = new URL(`https://${this.host}/${method}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    u.searchParams.set("access_token", this.token);
    let r;
    try { r = await fetch(u, init); }
    catch (e) { throw new PCloudError("Réseau ou navigateur a bloqué la requête (" + (e.message || e) + ")", "network", method); }
    let j;
    try { j = await r.json(); }
    catch { throw new PCloudError("Réponse illisible (HTTP " + r.status + ")", "http" + r.status, method); }
    if (j.result !== 0) throw new PCloudError(j.error || "Erreur pCloud " + j.result, j.result, method);
    return j;
  }

  userinfo() { return this.call("userinfo"); }

  async folder(parentId, name) {
    const j = await this.call("createfolderifnotexists", { folderid: parentId, name });
    return j.metadata.folderid;
  }

  async list(folderId) {
    const j = await this.call("listfolder", { folderid: folderId, nofiles: 0 });
    return (j.metadata.contents || []).filter(x => !x.isfolder);
  }

  // Écriture d'un fichier texte (remplace le fichier du même nom ; pCloud garde ses révisions).
  // Corps multipart écrit à la main : fonctionne à l'identique en natif et dans le navigateur.
  async writeText(folderId, filename, text) {
    if (!/^[\w.-]+$/.test(filename)) throw new PCloudError("Nom de fichier refusé : " + filename, "name");
    const b = "----givre" + Math.random().toString(36).slice(2);
    const body = `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: application/json\r\n\r\n${text}\r\n--${b}--\r\n`;
    const j = await this.call("uploadfile", { folderid: folderId, filename, nopartial: 1 },
      { method: "POST", headers: { "Content-Type": `multipart/form-data; boundary=${b}` }, body });
    return j.metadata[0];
  }

  // Lecture, méthode 1 : lien de téléchargement puis serveur de contenu.
  async readViaLink(fileId) {
    const j = await this.call("getfilelink", { fileid: fileId });
    const url = "https://" + j.hosts[0] + j.path;
    let r;
    try { r = await fetch(url, { cache: "no-store" }); }
    catch (e) { throw new PCloudError("Téléchargement bloqué (" + (e.message || e) + ")", "network", "download"); }
    if (!r.ok) throw new PCloudError("Téléchargement refusé (HTTP " + r.status + ")", "http" + r.status, "download");
    return r.text();
  }

  // Lecture, méthode 2 : contenu renvoyé directement par le serveur d'API.
  async readViaText(fileId) {
    const u = new URL(`https://${this.host}/gettextfile`);
    u.searchParams.set("fileid", fileId); u.searchParams.set("access_token", this.token);
    let r;
    try { r = await fetch(u, { cache: "no-store" }); }
    catch (e) { throw new PCloudError("Requête bloquée (" + (e.message || e) + ")", "network", "gettextfile"); }
    const t = await r.text();
    if (r.headers.get("x-error") || /^\s*\{\s*"result"\s*:\s*[1-9]/.test(t)) {
      let msg = "Erreur pCloud"; try { msg = JSON.parse(t).error || msg; } catch {}
      throw new PCloudError(msg, r.headers.get("x-error") || "api", "gettextfile");
    }
    return t;
  }

  async readText(fileId) {
    try { return await this.readViaLink(fileId); }
    catch (e1) {
      try { return await this.readViaText(fileId); }
      catch { throw e1; }
    }
  }
}

// Sonde : chaque étape est mesurée et rapportée telle quelle, réussite ou échec.
export async function probe(pc, { installId, native, root = "Givre-Labo" }) {
  const steps = [];
  const step = async (label, fn) => {
    const t0 = performance.now();
    try { const detail = await fn(); steps.push({ label, ok: true, detail, ms: Math.round(performance.now() - t0) }); return true; }
    catch (e) { steps.push({ label, ok: false, detail: (e.code ? `[${e.code}] ` : "") + e.message, ms: Math.round(performance.now() - t0) }); return false; }
  };
  const nonce = installId + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
  const payload = JSON.stringify({ sonde: true, nonce, accents: "éàçù ❄", at: new Date().toISOString() });
  let folderId, meta;
  await step("Environnement", async () => (native ? "APK Android, requêtes natives" : "Navigateur (PWA), requêtes web") + " · serveur " + pc.host + " (" + pc.region + ")");
  await step("Connexion au compte", async () => { const u = await pc.userinfo(); return "compte " + String(u.email || "").replace(/^(.).*(@.*)$/, "$1…$2") + " · " + Math.round((u.quota - u.usedquota) / 1e9) + " Go libres"; });
  await step("Dossier " + root, async () => { folderId = await pc.folder(0, root); return "dossier n° " + folderId; });
  const wrote = await step("Écriture d'un fichier", async () => { meta = await pc.writeText(folderId, `sonde-${installId}.json`, payload); return meta.name + " · " + meta.size + " octets"; });
  let read1 = false, read2 = false;
  if (wrote) {
    read1 = await step("Relecture (getfilelink)", async () => { const j = JSON.parse(await pc.readViaLink(meta.fileid)); if (j.nonce !== nonce || j.accents !== "éàçù ❄") throw new Error("contenu différent"); return "contenu identique, accents compris"; });
    read2 = await step("Relecture (gettextfile)", async () => { const j = JSON.parse(await pc.readViaText(meta.fileid)); if (j.nonce !== nonce || j.accents !== "éàçù ❄") throw new Error("contenu différent"); return "contenu identique, accents compris"; });
    await step("Liste du dossier", async () => { const l = await pc.list(folderId); return l.length + " fichier(s)"; });
  }
  const verdict = wrote && (read1 || read2)
    ? "Synchronisation possible dans cet environnement"
    : wrote ? "Écriture possible mais relecture impossible : synchronisation impossible ici" : "Synchronisation impossible ici";
  return { steps, verdict, ok: wrote && (read1 || read2), at: new Date().toISOString() };
}
