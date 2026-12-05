try { require("graceful-fs").gracefulify(require("fs")); } catch (e) {}
process.on("uncaughtException", e => { try { win && win.webContents.send("log", { t: "Error: " + e.message }); } catch (x) {} });
const { app, BrowserWindow, ipcMain, shell, net, dialog, safeStorage } = require("electron");
const path = require("path"), fs = require("fs"), crypto = require("crypto");
const { execFileSync } = require("child_process");
const os = require("os");
const RUN = {};
const { Client } = require("minecraft-launcher-core");
let msmc = null; try { msmc = require("msmc"); } catch (e) {}
let win;
const ROOT = () => path.join(app.getPath("appData"), ".xenium");
const D = { mp: () => path.join(ROOT(), "modpacks"), inst: () => path.join(ROOT(), "instances"), game: () => path.join(ROOT(), "game") };

function ensure() {
  [ROOT(), D.mp(), D.inst(), D.game()].forEach(p => fs.mkdirSync(p, { recursive: true }));
  const r = path.join(D.mp(), "LEEME.txt");
  if (!fs.existsSync(r)) fs.writeFileSync(r, [
    "Xenium Client - carpeta de modpacks", "",
    "Cada modpack es una carpeta (o un .zip) con esta estructura:", "",
    "  MiPack/", "    pack.json   (opcional)", "    mods/", "    config/", "    resourcepacks/", "",
    "Ejemplo de pack.json:",
    '{ "name": "Mi Pack", "version": "1.20.1", "loader": "Forge", "description": "Mi modpack", "forge": "forge-1.20.1-installer.jar" }', "",
    "Para Fabric o Quilt: instala su version en game/versions y pon \"custom\": \"nombre-de-la-version\" en pack.json.",
    "Despues abre Xenium Client > Modpacks > Actualizar."
  ].join("\r\n"));
}
function unzipAll() {
  for (const f of fs.readdirSync(D.mp())) {
    if (!/\.zip$/i.test(f)) continue;
    const out = path.join(D.mp(), f.slice(0, -4));
    if (fs.existsSync(out)) continue;
    try { execFileSync("powershell", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${path.join(D.mp(), f)}' -DestinationPath '${out}' -Force`]); } catch (e) {}
  }
}
function root(dir) {
  const s = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory());
  return (!fs.existsSync(path.join(dir, "mods")) && !fs.existsSync(path.join(dir, "pack.json")) && s.length === 1) ? path.join(dir, s[0].name) : dir;
}
function info(dir, folder) {
  let j = {}; try { j = JSON.parse(fs.readFileSync(path.join(dir, "pack.json"), "utf8")); } catch (e) {}
  let mods = 0; try { mods = fs.readdirSync(path.join(dir, "mods")).filter(f => f.endsWith(".jar")).length; } catch (e) {}
  return { name: j.name || folder, folder, version: j.version || "1.20.1", loader: j.loader || "Vanilla", desc: j.description || "", forge: j.forge || "", custom: j.custom || "", mods };
}

const SUB = ["mods", "resourcepacks", "shaderpacks", "saves", "config"];
function mkDir(name) { const d = path.join(D.inst(), name); SUB.forEach(s => fs.mkdirSync(path.join(d, s), { recursive: true })); return d; }
ipcMain.handle("mkinst", (_, n) => {
  ensure();
  const b = (String(n).replace(/[<>:"\/\\|?*\x00-\x1f]/g, "").trim() || "Instancia").slice(0, 40);
  let name = b, k = 2; while (fs.existsSync(path.join(D.inst(), name))) name = `${b} (${k++})`;
  mkDir(name); return name;
});
ipcMain.handle("packs", () => {
  ensure(); unzipAll();
  return fs.readdirSync(D.mp(), { withFileTypes: true }).filter(e => e.isDirectory())
    .map(e => info(root(path.join(D.mp(), e.name)), e.name));
});
ipcMain.handle("install", (_, folder, id) => {
  fs.cpSync(root(path.join(D.mp(), folder)), mkDir(id), { recursive: true });
  return true;
});
ipcMain.handle("folder", (_, k, d) => { ensure(); return shell.openPath(k === "mc" ? path.join(app.getPath("appData"), ".minecraft") : k === "root" ? ROOT() : k === "inst" ? mkDir(d) : k === "mods" ? path.join(mkDir(d), "mods") : D.mp()); });
ipcMain.handle("uuid", (_, n) => {
  const h = crypto.createHash("md5").update("OfflinePlayer:" + n).digest();
  h[6] = (h[6] & 0x0f) | 0x30; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
});
const J = (...a) => path.join(ROOT(), ...a);
async function jget(u) { const r = await net.fetch(u); if (!r.ok) throw new Error("HTTP " + r.status + " " + u); return r.json(); }
async function dl(u, dest, send, label) {
  const r = await net.fetch(u); if (!r.ok) throw new Error("HTTP " + r.status + " " + u);
  const tot = +r.headers.get("content-length") || 0, ws = fs.createWriteStream(dest); let got = 0;
  for await (const c of r.body) { got += c.length; ws.write(c); if (tot) send({ t: label, p: Math.round(got / tot * 100) }); }
  await new Promise(ok => ws.end(ok));
}
async function javaFor(v) {
  const m = await jget("https://launchermeta.mojang.com/mc/game/version_manifest_v2.json");
  const e = m.versions.find(x => x.id === v); if (!e) throw new Error("Versión no encontrada: " + v);
  return ((await jget(e.url)).javaVersion || {}).majorVersion || 8;
}
async function ensureJava(major, send) {
  const dir = J("runtime", "java-" + major);
  const exe = () => { try { const d = fs.readdirSync(dir).find(n => fs.existsSync(path.join(dir, n, "bin", "javaw.exe"))); return d && path.join(dir, d, "bin", "javaw.exe"); } catch (e) {} };
  if (exe()) return exe();
  fs.mkdirSync(dir, { recursive: true }); const z = dir + ".zip";
  await dl(`https://api.adoptium.net/v3/binary/latest/${major}/ga/windows/x64/jre/hotspot/normal/eclipse`, z, send, "Descargando Java " + major + "…");
  send({ t: "Instalando Java " + major + "…" });
  execFileSync("powershell", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${z}' -DestinationPath '${dir}' -Force`]);
  fs.rmSync(z); return exe();
}
async function setupLoader(o, send) {
  if (o.loader === "Fabric" || o.loader === "Quilt") {
    const base = o.loader === "Fabric" ? "https://meta.fabricmc.net/v2" : "https://meta.quiltmc.org/v3";
    const l = await jget(`${base}/versions/loader/${o.v}`); if (!l.length) throw new Error(o.loader + " no soporta " + o.v);
    const lv = (l.find(x => x.loader.stable !== false) || l[0]).loader.version;
    send({ t: "Instalando " + o.loader + " " + lv + "…" });
    const p = await jget(`${base}/versions/loader/${o.v}/${lv}/profile/json`);
    const f = J("game", "versions", p.id, p.id + ".json"); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(p)); return { custom: p.id };
  }
  if (o.loader === "Forge") {
    const pr = (await jget("https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json")).promos;
    const fv = pr[o.v + "-recommended"] || pr[o.v + "-latest"]; if (!fv) throw new Error("No hay Forge para " + o.v);
    const n = o.v + "-" + fv, kind = parseInt(o.v.split(".")[1]) < 13 ? "universal" : "installer";
    const jar = J("game", "forge", `forge-${n}-${kind}.jar`);
    if (!fs.existsSync(jar)) { fs.mkdirSync(path.dirname(jar), { recursive: true }); await dl(`https://maven.minecraftforge.net/net/minecraftforge/forge/${n}/forge-${n}-${kind}.jar`, jar, send, "Descargando Forge " + fv + "…"); }
    return { forge: jar };
  }
  return {};
}
function setSkinPack(gd, on) {
  const op = path.join(gd, "options.txt"); let t = ""; try { t = fs.readFileSync(op, "utf8"); } catch (e) {}
  const nl = t.includes("\r\n") ? "\r\n" : "\n", mine = "file/XeniumSkin", m = t.match(/^resourcePacks:([^\r\n]*)/m);
  let list = ["vanilla"];
  if (m) { try { list = JSON.parse(m[1]); } catch (e) { return; } }
  list = list.filter(x => x !== mine && x !== "file/EtysusSkin"); if (on) list.push(mine);
  const line = "resourcePacks:" + JSON.stringify(list);
  if (m) t = t.replace(/^resourcePacks:[^\r\n]*/m, line);
  else if (on) t += (t && !t.endsWith("\n") ? nl : "") + line + nl;
  else return;
  fs.writeFileSync(op, t);
}
const PF = [["1.8", 1], ["1.9", 2], ["1.11", 3], ["1.13", 4], ["1.15", 5], ["1.16.2", 6], ["1.17", 7], ["1.18", 8], ["1.19", 9], ["1.19.3", 12], ["1.19.4", 13], ["1.20", 15], ["1.20.2", 18], ["1.20.3", 22], ["1.20.5", 32], ["1.21", 34], ["1.21.2", 42], ["1.21.4", 46], ["1.21.5", 55], ["1.21.6", 63], ["1.21.7", 64], ["1.21.9", 69]];
function packFormat(v) {
  const n = s => { const p = String(s).split(".").map(x => parseInt(x) || 0); return p[0] * 1e6 + (p[1] || 0) * 1e3 + (p[2] || 0); };
  if (!/^\d+\.\d+/.test(v || "")) return 69;
  let f = 1; for (const [k, val] of PF) if (n(k) <= n(v)) f = val; return f;
}
function applySkin(gd, o) {
  if (o.cape) { const cd = path.join(gd, "CustomSkinLoader", "LocalSkins", "capes"); fs.mkdirSync(cd, { recursive: true }); fs.writeFileSync(path.join(cd, o.name + ".png"), Buffer.from(o.cape.split(",")[1], "base64")); }
  if (!o.skin) {
    for (const n of ["XeniumSkin", "EtysusSkin"]) fs.rmSync(path.join(gd, "resourcepacks", n), { recursive: true, force: true });
    fs.rmSync(path.join(gd, "CustomSkinLoader", "LocalSkins", "skins", o.name + ".png"), { force: true });
    fs.rmSync(path.join(gd, "CustomSkinLoader", "LocalSkins", o.name + ".json"), { force: true });
    setSkinPack(gd, false); return;
  }
  const png = Buffer.from(o.skin.split(",")[1], "base64");
  const rp = path.join(gd, "resourcepacks", "XeniumSkin"), T = path.join(rp, "assets", "minecraft", "textures", "entity");
  fs.rmSync(rp, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
  fs.writeFileSync(path.join(rp, "pack.mcmeta"), JSON.stringify({ pack: { pack_format: packFormat(o.v), description: "Xenium skin", supported_formats: { min_inclusive: 1, max_inclusive: 999 }, min_format: 1, max_format: 999 } }));
  // Solo se reemplaza la skin por defecto que le toca a TU UUID (la del resto de jugadores no cambia)
  const names = ["alex", "ari", "efe", "kai", "makena", "noor", "steve", "sunny", "zuri"];
  const x = o.uuid.replace(/-/g, ""), hi = BigInt("0x" + x.slice(0, 16)), lo = BigInt("0x" + x.slice(16)), hl = hi ^ lo;
  const h = Number(BigInt.asIntN(32, (hl >> 32n) ^ hl));
  fs.writeFileSync(path.join(T, (h & 1 ? "alex" : "steve") + ".png"), png);
  const nm = names[(((h % 18) + 18) % 18) % 9];
  for (const w of ["wide", "slim"]) { const d = path.join(T, "player", w); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, nm + ".png"), png); }
  const cl = path.join(gd, "CustomSkinLoader", "LocalSkins", "skins"); fs.mkdirSync(cl, { recursive: true });
  fs.writeFileSync(path.join(cl, o.name + ".png"), png);
  fs.writeFileSync(path.join(gd, "CustomSkinLoader", "LocalSkins", o.name + ".json"), JSON.stringify({ username: o.name, skins: { [o.model === "slim" ? "slim" : "default"]: "skins/" + o.name + ".png" }, ...(o.cape ? { cape: "capes/" + o.name + ".png" } : {}) }));
  setSkinPack(gd, true);
  const mm = /^1\.(\d+)(?:\.(\d+))?/.exec(o.v || ""), old = mm && (+mm[1] < 19 || (+mm[1] === 19 && +(mm[2] || 0) < 3));
  return old ? !!(h & 1) : (((h % 18) + 18) % 18) < 9;
}
ipcMain.handle("mods", (_, d) => {
  const md = path.join(D.inst(), d, "mods"); fs.mkdirSync(md, { recursive: true });
  return fs.readdirSync(md).filter(f => /\.jar(\.disabled)?$/i.test(f)).map(f => ({ file: f, name: f.replace(/\.jar(\.disabled)?$/i, ""), on: !f.endsWith(".disabled"), mb: +(fs.statSync(path.join(md, f)).size / 1048576).toFixed(2) }));
});
ipcMain.handle("modact", async (_, a, d, f) => {
  const md = path.join(D.inst(), d, "mods"); f = f && path.basename(f);
  if (a === "toggle") fs.renameSync(path.join(md, f), path.join(md, f.endsWith(".disabled") ? f.slice(0, -9) : f + ".disabled"));
  else if (a === "remove") { if ((await dialog.showMessageBox(win, { type: "question", buttons: ["Cancelar", "Eliminar"], defaultId: 0, message: "¿Eliminar " + f + "?" })).response !== 1) return false; fs.rmSync(path.join(md, f)); }
  else if (a === "import") { const r = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"], filters: [{ name: "Mods", extensions: ["jar"] }] }); if (r.canceled) return false; r.filePaths.forEach(p => fs.copyFileSync(p, path.join(md, path.basename(p)))); }
  return true;
});
ipcMain.handle("instact", async (_, a, d) => {
  const src = path.join(D.inst(), d);
  if (a === "dup") { let n = d + " (copia)", k = 2; while (fs.existsSync(path.join(D.inst(), n))) n = `${d} (copia ${k++})`; fs.cpSync(src, path.join(D.inst(), n), { recursive: true }); return n; }
  if (a === "backup") {
    fs.mkdirSync(J("backups"), { recursive: true });
    const out = path.join(J("backups"), `${d}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.zip`);
    execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${src}\\*' -DestinationPath '${out}' -Force`]);
    shell.showItemInFolder(out); return out;
  }
  if (a === "del") { if ((await dialog.showMessageBox(win, { type: "warning", buttons: ["Cancelar", "Eliminar"], defaultId: 0, message: `¿Eliminar la instancia "${d}" y todos sus archivos (mundos incluidos)?` })).response !== 1) return false; fs.rmSync(src, { recursive: true, force: true }); return true; }
});
const UA = { "User-Agent": "Xenium-Client/1.1.0 (launcher de Minecraft)" };
ipcMain.handle("mrsearch", async (_, q, v, loader) => {
  const f = [["project_type:mod"]]; if (v) f.push(["versions:" + v]); if (loader && loader !== "Vanilla") f.push(["categories:" + loader.toLowerCase()]);
  const r = await net.fetch(`https://api.modrinth.com/v2/search?query=${encodeURIComponent(q || "")}&limit=20&index=${q ? "relevance" : "downloads"}&facets=${encodeURIComponent(JSON.stringify(f))}`, { headers: UA });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return (await r.json()).hits.map(h => ({ id: h.project_id, name: h.title, desc: h.description, icon: h.icon_url || "" }));
});
ipcMain.handle("mrinstall", async (_, id, v, loader, d) => {
  const q = "game_versions=" + encodeURIComponent(JSON.stringify([v])) + (loader && loader !== "Vanilla" ? "&loaders=" + encodeURIComponent(JSON.stringify([loader.toLowerCase()])) : "");
  const r = await net.fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(id)}/version?${q}`, { headers: UA });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const vs = await r.json(); if (!vs.length) throw new Error("no hay versión compatible con " + v + " " + loader);
  const f = vs[0].files.find(x => x.primary) || vs[0].files[0];
  const dest = path.join(D.inst(), d, "mods", path.basename(f.filename)); fs.mkdirSync(path.dirname(dest), { recursive: true });
  const rr = await net.fetch(f.url, { headers: UA }); if (!rr.ok) throw new Error("HTTP " + rr.status);
  const buf = Buffer.from(await rr.arrayBuffer());
  if (f.hashes && f.hashes.sha512 && crypto.createHash("sha512").update(buf).digest("hex") !== f.hashes.sha512) throw new Error("la descarga no coincide con el hash de Modrinth");
  fs.writeFileSync(dest, buf);
  return { file: path.basename(f.filename), deps: (vs[0].dependencies || []).filter(x => x.dependency_type === "required").length };
});
// PT-START
const PT = () => J("playtime.json");
const ptRead = () => { try { const o = JSON.parse(fs.readFileSync(PT(), "utf8")); o.total = o.total || {}; o.pending = o.pending || []; return o; } catch (e) { return { total: {}, pending: [], hist: [] }; } };
const ptWrite = o => { fs.mkdirSync(path.dirname(PT()), { recursive: true }); fs.writeFileSync(PT(), JSON.stringify(o)); };
function ptFinish(s, end) {
  const o = ptRead(); if (!o.pending.some(x => x.pid === s.pid && x.start === s.start)) return;
  o.pending = o.pending.filter(x => !(x.pid === s.pid && x.start === s.start));
  const mins = Math.max(0, Math.round((end - s.start) / 60000));
  o.total[s.dir] = (o.total[s.dir] || 0) + mins;
  o.hist = [{ dir: s.dir, n: s.n, m: mins, at: end }].concat(o.hist || []).slice(0, 20); ptWrite(o);
  if (win && !win.isDestroyed()) win.webContents.send("playtime", { dir: s.dir, n: s.n, mins, total: o.total[s.dir], at: end });
}
function ptStart(proc, o) {
  const s = { pid: proc.pid, dir: o.dir || String(o.id), n: o.iname || o.dir || String(o.id), start: Date.now() };
  const d = ptRead(); d.pending.push(s); ptWrite(d);
  const alive = () => { try { process.kill(s.pid, 0); return true; } catch (e) { return false; } };
  const iv = setInterval(() => { if (!alive()) { clearInterval(iv); ptFinish(s, Date.now()); } }, 15000);
  proc.once("close", () => { clearInterval(iv); ptFinish(s, Date.now()); });
}
function ptRecover() {
  for (const s of ptRead().pending) {
    const alive = () => { try { process.kill(s.pid, 0); return true; } catch (e) { return false; } };
    if (alive()) { const iv = setInterval(() => { if (!alive()) { clearInterval(iv); ptFinish(s, Date.now()); } }, 15000); }
    else { let end = s.start; try { const st = fs.statSync(path.join(D.inst(), s.dir, "logs", "latest.log")); if (st.mtimeMs > s.start) end = st.mtimeMs; } catch (e) {} ptFinish(s, end); }
  }
}
ipcMain.handle("playtime", () => { const d = ptRead(); return { total: d.total, hist: d.hist || [] }; });
// PT-END
// XC-START
let XS = null; const CP = new Map();
const cloudCfg = () => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "cloud.json"), "utf8")); } catch (e) { return {}; } };
const cloudHost = () => { try { return new URL(cloudCfg().url).host; } catch (e) { return ""; } };
const XCF = () => J("xc-session.bin");
const xcSave = () => { try { if (XS && safeStorage.isEncryptionAvailable()) fs.writeFileSync(XCF(), safeStorage.encryptString(JSON.stringify(XS))); else fs.rmSync(XCF(), { force: true }); } catch (e) {} };
const xcLoad = () => { try { XS = JSON.parse(safeStorage.decryptString(fs.readFileSync(XCF()))); } catch (e) { XS = null; } };
const offUuid = n => { const h = crypto.createHash("md5").update("OfflinePlayer:" + n).digest(); h[6] = (h[6] & 0x0f) | 0x30; h[8] = (h[8] & 0x3f) | 0x80; const x = h.toString("hex"); return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`; };
const dash = x => `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
async function sb(p, { method = "GET", body, token, headers = {} } = {}) {
  const c = cloudCfg(); if (!c.url || !c.anonKey) throw new Error("el servidor de cuentas no está configurado");
  const r = await net.fetch(c.url + p, { method, headers: { apikey: c.anonKey, Authorization: "Bearer " + (token || c.anonKey), "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (e) {}
  if (!r.ok) throw new Error((j && (j.msg || j.message || j.error_description || j.error)) || "HTTP " + r.status);
  return j;
}
const sess = j => ({ access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, uid: j.user.id });
async function tok() {
  if (!XS) throw new Error("no has iniciado sesión");
  if (Date.now() > XS.exp - 60000) { const j = await sb("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: XS.refresh } }); XS = { ...XS, ...sess(j) }; xcSave(); }
  return XS.access;
}
async function cloudProfile(u) {
  const k = u.toLowerCase(), c = CP.get(k); if (c && Date.now() - c.at < 60000) return c.p;
  const r = await sb(`/rest/v1/profiles?uuid=eq.${dash(k)}&select=username,skin_url,cape_url,model`); const p = r[0] || null; CP.set(k, { at: Date.now(), p }); return p;
}
async function xcSync(skin, cape, model) {
  const t = await tok(), c = cloudCfg(), sha = b => crypto.createHash("sha1").update(b).digest("hex");
  const up = async d => { if (!d) return null; const b = Buffer.from(d.split(",")[1], "base64"), n = `${XS.uid}/${sha(b)}.png`; await sb(`/storage/v1/object/skins/${n}`, { method: "POST", token: t, body: b, headers: { "Content-Type": "image/png", "x-upsert": "true" } }); return `${c.url}/storage/v1/object/public/skins/${n}`; };
  const su = await up(skin), cu = await up(cape);
  await sb(`/rest/v1/profiles?user_id=eq.${XS.uid}`, { method: "PATCH", token: t, body: { skin_url: su, cape_url: cu, model: model === "slim" ? "slim" : "classic", updated_at: new Date().toISOString() }, headers: { Prefer: "return=minimal" } });
}
ipcMain.handle("xcstatus", () => { const c = cloudCfg(); return { configured: !!(c.url && c.anonKey), user: XS ? XS.user : null }; });
ipcMain.handle("xcsign", async (_, email, pass, user) => {
  if (!/^\w{3,16}$/.test(user || "")) throw new Error("usuario no válido (3 a 16 letras, números o _)");
  const j = await sb("/auth/v1/signup", { method: "POST", body: { email, password: pass } });
  if (!j.access_token) throw new Error("revisa tu correo para confirmar la cuenta y luego pulsa Iniciar sesión");
  XS = { ...sess(j), user };
  try { await sb("/rest/v1/profiles", { method: "POST", token: XS.access, body: { user_id: XS.uid, username: user, uuid: offUuid(user) }, headers: { Prefer: "return=minimal" } }); }
  catch (e) { XS = null; throw new Error(/duplicate|unique|23505/i.test(e.message) ? "ese usuario ya está en uso" : e.message); }
  xcSave(); return { user };
});
ipcMain.handle("xclogin", async (_, email, pass) => {
  const s = sess(await sb("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password: pass } }));
  const r = await sb(`/rest/v1/profiles?user_id=eq.${s.uid}&select=username`, { token: s.access });
  if (!r.length) throw new Error("esta cuenta no tiene usuario Xenium");
  XS = { ...s, user: r[0].username }; xcSave(); return { user: XS.user };
});
ipcMain.handle("xclogout", () => { XS = null; xcSave(); return true; });
ipcMain.handle("xcsync", (_, s, c, m) => xcSync(s, c, m));
// XC-END
// SK-START
const cp = require("child_process");
async function ensureAgent(send) {
  const jar = J("runtime", "authlib-injector.jar"); if (fs.existsSync(jar)) return jar;
  send({ t: "Descargando authlib-injector…" });
  const meta = await jget("https://authlib-injector.yushi.moe/artifact/latest.json");
  const r = await net.fetch(meta.download_url); if (!r.ok) throw new Error("HTTP " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (meta.checksums && meta.checksums.sha256 && crypto.createHash("sha256").update(buf).digest("hex") !== meta.checksums.sha256) throw new Error("hash no coincide");
  fs.mkdirSync(path.dirname(jar), { recursive: true }); fs.writeFileSync(jar, buf); return jar;
}
// El servidor de skins corre en un proceso aparte que sigue vivo aunque se cierre el launcher y se apaga solo cuando cierra el juego.
async function startSkinServer(o, send) {
  const jar = await ensureAgent(send), c = cloudCfg(), stamp = Date.now();
  const cfgp = J("runtime", `skin-${stamp}.json`), pidfile = J("runtime", `skin-${stamp}.pid`);
  fs.writeFileSync(cfgp, JSON.stringify({ o: { uuid: o.uuid, name: o.name, skin: o.skin || "", cape: o.cape || "", model: o.model }, cloud: { url: c.url || "", anonKey: c.anonKey || "" }, pidfile }));
  const ss = path.join(__dirname, "skinserver.js").replace("app.asar", "app.asar.unpacked");
  const ch = cp.spawn(process.execPath, [ss, cfgp], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, detached: true, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  const port = await new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error("el servidor de skins no respondió")), 8000);
    ch.once("error", no); ch.once("exit", () => no(new Error("el servidor de skins se cerró")));
    ch.stdout.once("data", d => { clearTimeout(t); ok(parseInt(String(d))); });
  });
  ch.stdout.destroy(); ch.unref();
  return { pidfile, args: [`-javaagent:${jar}=http://127.0.0.1:${port}`, "-Dauthlibinjector.noShowServerName"] };
}
ipcMain.handle("skinimport", async (_, name) => {
  name = String(name).trim(); if (!/^\w{3,16}$/.test(name)) throw new Error("nombre no válido");
  let r = await net.fetch("https://api.minecraftservices.com/minecraft/profile/lookup/name/" + name);
  if (!r.ok) r = await net.fetch("https://api.mojang.com/users/profiles/minecraft/" + name);
  if (!r.ok) throw new Error("jugador no encontrado");
  const p = await jget("https://sessionserver.mojang.com/session/minecraft/profile/" + (await r.json()).id);
  const tex = JSON.parse(Buffer.from(p.properties.find(x => x.name === "textures").value, "base64").toString()).textures;
  if (!tex.SKIN) throw new Error("ese jugador no tiene skin");
  const png = async u => "data:image/png;base64," + Buffer.from(await (await net.fetch(u)).arrayBuffer()).toString("base64");
  return { skin: await png(tex.SKIN.url), model: tex.SKIN.metadata && tex.SKIN.metadata.model === "slim" ? "slim" : "classic", cape: tex.CAPE ? await png(tex.CAPE.url) : "" };
});
// SK-END
ipcMain.handle("versions", async () => (await jget("https://launchermeta.mojang.com/mc/game/version_manifest_v2.json")).versions.filter(v => v.type === "release" || v.type === "snapshot").map(v => ({ id: v.id, type: v.type })));
ipcMain.handle("launch", async (_, o) => {
  const send = m => win && win.webContents.send("log", m);
  try {
    const gd = mkDir(o.dir || String(o.id));
    const java = await ensureJava(await javaFor(o.v), send);
    const ld = o.custom ? { custom: o.custom } : o.forge ? { forge: path.join(gd, o.forge) } : await setupLoader(o, send);
    let inj = null;
    if (XS && o.name === XS.user && o.acct !== "ms" && (o.skin || o.cape)) xcSync(o.skin, o.cape, o.model).catch(() => {});
    if (o.acct !== "ms" && (o.skin || o.cape || cloudCfg().url)) { try { inj = await startSkinServer(o, send); } catch (e) { send({ t: "Skins precisas no disponibles (" + e.message + "); usando el método alternativo." }); } }
    if (inj) { for (const n of ["XeniumSkin", "EtysusSkin"]) fs.rmSync(path.join(gd, "resourcepacks", n), { recursive: true, force: true }); setSkinPack(gd, false); }
    else { const gs = applySkin(gd, o); if (o.skin && gs !== undefined && (gs ? "slim" : "classic") !== (o.model || "classic")) send({ t: "Aviso: sin el modo preciso, el juego offline usa el modelo " + (gs ? "slim" : "clásico") + " para tu UUID." }); }
    const L = new Client();
    const auth = o.acct === "ms" ? await msAuth(o.uuid) : { access_token: o.uuid, client_token: o.uuid, uuid: o.uuid, name: o.name, user_properties: "{}", meta: { type: "mojang", demo: false } };
    const opts = {
      authorization: auth,
      root: D.game(), javaPath: java, detached: true, version: { number: o.v, type: o.t || "release" },
      memory: { max: o.ram + "G", min: "1G" }, overrides: { gameDirectory: gd, maxSockets: 4 }
    };
    if (ld.custom) opts.version.custom = ld.custom;
    if (ld.forge) opts.forge = ld.forge;
    L.on("debug", t => send({ t })); L.on("data", t => send({ t: String(t).trim() }));
    L.on("progress", p => send({ t: "Descargando " + p.type + "…", p: Math.round(p.task / p.total * 100) }));
    L.on("close", c => { send({ t: "El juego se cerró (código " + c + ")", done: 1, p: 100 }); if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
    if (Array.isArray(o.jvm) && o.jvm.length) opts.customArgs = o.jvm.filter(a => typeof a === "string" && /^-[-A-Za-z]/.test(a));
    if (o.minram) opts.memory.min = o.minram + "G";
    if (inj) opts.customArgs = (opts.customArgs || []).concat(inj.args);
    const proc = await L.launch(opts);
    if (inj) fs.writeFileSync(inj.pidfile, proc ? String(proc.pid) : "dead");
    if (!proc) send({ t: "No se pudo iniciar el juego." });
    else {
      RUN[o.id] = proc; ptStart(proc, o); proc.once("close", () => { delete RUN[o.id]; win && !win.isDestroyed() && win.webContents.send("log", { running: Object.keys(RUN) }); });
      send({ t: "Juego iniciado.", running: Object.keys(RUN) });
      if (o.after === "min") win.minimize(); if (o.after === "close") setTimeout(() => app.quit(), 1500);
    }
  } catch (e) { send({ t: "Error: " + e.message }); }
});

ipcMain.handle("stop", (_, id) => { const p = RUN[id]; if (!p) return false; try { p.kill(); } catch (e) { return false; } return true; });
ipcMain.handle("autostart", (_, v) => { if (typeof v === "boolean") app.setLoginItemSettings({ openAtLogin: v }); return app.getLoginItemSettings().openAtLogin; });
ipcMain.handle("running", () => Object.keys(RUN));
ipcMain.handle("rename", (_, oldDir, n) => {
  const b = (String(n).replace(/[<>:"\/\\|?*\x00-\x1f]/g, "").trim() || "Instancia").slice(0, 40);
  if (b === oldDir) return oldDir;
  let name = b, k = 2; while (fs.existsSync(path.join(D.inst(), name))) name = `${b} (${k++})`;
  fs.renameSync(path.join(D.inst(), oldDir), path.join(D.inst(), name)); return name;
});
let lastCpu = os.cpus();
function cpuPct() {
  const now = os.cpus(); let idle = 0, tot = 0;
  now.forEach((c, i) => { const p = lastCpu[i]; if (!p) return; for (const k in c.times) tot += c.times[k] - p.times[k]; idle += c.times.idle - p.times.idle; });
  lastCpu = now; return tot ? Math.round((1 - idle / tot) * 100) : 0;
}
ipcMain.handle("sys", () => {
  const m = app.getAppMetrics().reduce((t, x) => t + (x.memory.workingSetSize || 0), 0);
  return { total: Math.round(os.totalmem() / 1048576), free: Math.round(os.freemem() / 1048576), cpus: os.cpus().length, model: (os.cpus()[0] || {}).model || "", cpu: cpuPct(), app: Math.round(m / 1024) };
});
ipcMain.handle("javas", () => { try { return fs.readdirSync(J("runtime")).filter(n => /^java-\d+$/.test(n)).map(n => +n.slice(5)).sort((a, b) => a - b); } catch (e) { return []; } });
ipcMain.handle("worldbk", () => {
  const out = path.join(J("backups"), `config-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.zip`);
  fs.mkdirSync(J("backups"), { recursive: true });
  execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${D.inst()}\\*' -DestinationPath '${out}' -Force`]);
  shell.showItemInFolder(out); return out;
});

// ---------- Cuenta Microsoft (autenticación oficial con msmc) ----------
const MS = {}, msKey = u => String(u).replace(/-/g, "").toLowerCase();
const authFile = () => J("auth.bin");
function loadAuth() { try { if (!safeStorage.isEncryptionAvailable() || !fs.existsSync(authFile())) return {}; return JSON.parse(safeStorage.decryptString(fs.readFileSync(authFile()))); } catch (e) { return {}; } }
function saveAuth(o) { try { if (!safeStorage.isEncryptionAvailable()) return false; fs.mkdirSync(ROOT(), { recursive: true }); fs.writeFileSync(authFile(), safeStorage.encryptString(JSON.stringify(o))); return true; } catch (e) { return false; } }
async function skinData(mc) {
  try {
    const s = ((mc.profile && mc.profile.skins) || []).find(x => x.state === "ACTIVE") || ((mc.profile && mc.profile.skins) || [])[0];
    if (!s || !s.url) return "";
    const r = await withTO(net.fetch(s.url)); if (!r.ok) return "";
    return "data:image/png;base64," + Buffer.from(await r.arrayBuffer()).toString("base64");
  } catch (e) { return ""; }
}
async function msFinish(xbox) {
  const mc = await xbox.getMinecraft(); const p = mc.profile || {}; const k = msKey(p.id || "");
  if (!k) throw new Error("La cuenta no tiene Minecraft Java.");
  MS[k] = mc; let persisted = false;
  try { const a = loadAuth(); a[k] = xbox.save(); persisted = saveAuth(a); } catch (e) {}
  return { ok: true, uuid: k, name: p.name, skin: await skinData(mc), persisted };
}
ipcMain.handle("mslogin", async () => {
  if (!msmc) return { error: "Falta el módulo de Microsoft. Ejecuta npm install y vuelve a abrir Xenium." };
  try { return await msFinish(await new msmc.Auth("select_account").launch("electron")); }
  catch (e) { return { error: /closed|cancel/i.test(String(e && (e.message || e))) ? "Se cerró la ventana de Microsoft." : "No se pudo iniciar sesión: " + (e && e.message || e) }; }
});
async function msRefresh(k) {
  if (!msmc) return { error: "Falta el módulo de Microsoft." };
  const saved = loadAuth()[k]; if (!saved) return { error: "Sesión no guardada. Inicia sesión de nuevo." };
  try { return await msFinish(await new msmc.Auth("select_account").refresh(saved)); }
  catch (e) { return { error: "La sesión de Microsoft caducó. Inicia sesión de nuevo." }; }
}
ipcMain.handle("msrestore", (_, uuid) => msRefresh(msKey(uuid)));
ipcMain.handle("msforget", (_, uuid) => { const k = msKey(uuid); delete MS[k]; const a = loadAuth(); delete a[k]; saveAuth(a); return true; });
async function msAuth(uuid) {
  const k = msKey(uuid); let t = MS[k];
  if (!t) { const r = await msRefresh(k); if (!r.ok) throw new Error(r.error); t = MS[k]; }
  try { if (typeof t.validate === "function" && !(await t.validate())) { const r = await msRefresh(k); if (r.ok) t = MS[k]; } } catch (e) {}
  return t.mclc();
}

// ---------- Versiones, novedades e información del cliente ----------
const FEED = { at: 0, key: "", data: null };
const withTO = (p, ms = 8000) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error("tiempo agotado")), ms))]);
const cmpVer = (a, b) => { const p = v => String(v).replace(/^v/i, "").split("-")[0].split(".").map(n => parseInt(n) || 0); const x = p(a), y = p(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; } return 0; };
const localLog = () => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "data", "changelog.json"), "utf8")); } catch (e) { return []; } };
ipcMain.handle("feed", async (_, repo, force) => {
  repo = /^[\w.-]+\/[\w.-]+$/.test(repo || "") ? repo : "";
  if (!force && FEED.data && FEED.key === repo && Date.now() - FEED.at < 600000) return FEED.data;
  const cur = app.getVersion(), out = { current: cur, repo, releases: [], announcements: [], mc: [], local: false, errors: [] }, jobs = [];
  if (repo) {
    jobs.push(withTO(jget(`https://api.github.com/repos/${repo}/releases?per_page=20`)).then(r => { out.releases = r.filter(x => !x.draft).map(x => ({ tag: x.tag_name, name: x.name || x.tag_name, body: x.body || "", date: x.published_at, url: x.html_url, pre: !!x.prerelease })); }).catch(e => out.errors.push("versiones: " + e.message)));
    jobs.push(withTO(jget(`https://raw.githubusercontent.com/${repo}/HEAD/announcements.json`)).then(r => { out.announcements = (Array.isArray(r) ? r : []).filter(a => a && a.id && a.title).slice(0, 30); }).catch(() => {}));
  }
  jobs.push(withTO(jget("https://launchercontent.mojang.com/v2/javaPatchNotes.json")).then(r => { out.mc = ((r && r.entries) || []).slice(0, 12).map(e => ({ title: e.title || e.version, version: e.version, type: e.type, body: String(e.body || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 320) })); }).catch(e => out.errors.push("minecraft: " + e.message)));
  await Promise.all(jobs);
  if (!out.releases.length) { out.releases = localLog().map(x => ({ ...x, local: true })); out.local = true; }
  const latest = out.releases.filter(x => !x.pre && !x.local).sort((a, b) => cmpVer(b.tag, a.tag))[0];
  out.latest = latest ? latest.tag : null; out.update = !!latest && cmpVer(latest.tag, cur) > 0; out.updateUrl = latest ? latest.url : "";
  FEED.at = Date.now(); FEED.key = repo; FEED.data = out; return out;
});
ipcMain.handle("about", () => ({ version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, platform: process.platform + " " + os.release(), root: ROOT() }));
ipcMain.handle("openurl", (_, u) => { try { const x = new URL(u); if (x.protocol === "https:" && /(^|\.)(github\.com|minecraft\.net|aka\.ms|microsoft\.com)$/.test(x.hostname)) return shell.openExternal(u); } catch (e) {} return false; });

app.whenReady().then(() => {
  ensure();
  win = new BrowserWindow({ width: 1180, height: 760, minWidth: 420, minHeight: 560, backgroundColor: "#050505", autoHideMenuBar: true, title: "Xenium Client", icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true } });
  win.loadFile("index.html");
});
app.on("window-all-closed", () => app.quit());

app.whenReady().then(() => setTimeout(ptRecover, 3000));

app.whenReady().then(() => xcLoad());
