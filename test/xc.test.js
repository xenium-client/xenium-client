// Pruebas de las cuentas Xenium contra un Supabase simulado que replica supabase-migration-v2.sql
// (trigger de perfiles, RPC idempotentes, permisos por columna, confirmación de correo).
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http"), crypto = require("crypto"), cp = require("child_process");
const root = path.join(__dirname, ".."), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "xc-"));
let fails = 0; const ok = (c, m) => { console.log((c ? "  ok  " : "  FAIL ") + m); if (!c) fails++; };
const offUuid = n => { const h = crypto.createHash("md5").update("OfflinePlayer:" + n).digest(); h[6] = (h[6] & 0x0f) | 0x30; h[8] = (h[8] & 0x3f) | 0x80; const x = h.toString("hex"); return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`; };
const sqlUuid = n => { const h = crypto.createHash("md5").update("OfflinePlayer:" + n).digest("hex"), s = (a, l) => h.substr(a - 1, l); const v = s(1, 12) + "3" + s(14, 3) + (((parseInt(s(17, 2), 16) & 63) | 128).toString(16)) + s(19, 14); return v.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"); };
const DB = { users: [], profiles: [], files: {}, confirmOn: true, grants: true, resent: 0, rt: new Set(), badAuth: 0, n: 0, expires: 3600 };
const tk = u => { const r = "ref-" + u.id + "-" + (++DB.n); DB.rt.add(r); return { access_token: "acc-" + u.id + "-" + DB.n, refresh_token: r, expires_in: DB.expires, user: { id: u.id, user_metadata: u.meta } }; };
const uidOf = h => { const m = /^Bearer acc-(u\d+)-/.exec(h || ""); return m && m[1]; };
const valid = n => /^[A-Za-z0-9_]{3,16}$/.test(n || "");
const mock = http.createServer((req, res) => { const bs = []; req.on("data", c => bs.push(c)); req.on("end", () => {
  const raw = Buffer.concat(bs), U = new URL(req.url, "http://x"), p = U.pathname, jb = () => { try { return JSON.parse(raw); } catch (e) { return {}; } };
  const j = (c, o) => { res.writeHead(c, { "Content-Type": "application/json" }); res.end(o === undefined ? "" : JSON.stringify(o)); };
  const key = req.headers.apikey || "", au = req.headers.authorization, me = uidOf(au);
  if (!key) DB.badAuth++; if (key.startsWith("sb_") && au && !me) DB.badAuth++;     // una clave sb_ nunca va como Bearer
  if (p === "/auth/v1/signup") { const b = jb(), old = DB.users.find(u => u.email === b.email);
    if (!b.password || b.password.length < 6) return j(422, { error_code: "weak_password", msg: "Password should be at least 6 characters." });
    if (old) return DB.confirmOn ? j(200, { id: "fake", identities: [] }) : j(422, { error_code: "user_already_exists", msg: "User already registered" });
    const u = { id: "u" + (DB.users.length + 1), email: b.email, pass: b.password, confirmed: !DB.confirmOn, meta: b.data || {} }; DB.users.push(u);
    const nm = (u.meta.username || "").trim();                                         // trigger handle_new_user
    if (valid(nm) && !DB.profiles.some(x => x.username.toLowerCase() === nm.toLowerCase())) DB.profiles.push({ user_id: u.id, username: nm, uuid: sqlUuid(nm), model: "classic", skin_url: null, cape_url: null });
    return DB.confirmOn ? j(200, { id: u.id, identities: [{}] }) : j(200, tk(u)); }
  if (p === "/auth/v1/token") { const g = U.searchParams.get("grant_type"), b = jb();
    if (g === "password") { const u = DB.users.find(x => x.email === b.email && x.pass === b.password);
      if (!u) return j(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
      if (!u.confirmed) return j(400, { error_code: "email_not_confirmed", msg: "Email not confirmed" }); return j(200, tk(u)); }
    if (!DB.rt.has(b.refresh_token)) return j(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
    DB.rt.delete(b.refresh_token); return j(200, tk(DB.users.find(x => x.id === /ref-(u\d+)-/.exec(b.refresh_token)[1]))); }
  if (p === "/auth/v1/resend") { DB.resent++; return j(200, {}); }
  if (p.startsWith("/rest/v1/") && !DB.grants) return j(403, { code: "42501", message: "permission denied for table profiles" });
  if (p === "/rest/v1/rpc/username_available") return j(200, !DB.profiles.some(x => x.username.toLowerCase() === (jb().p_username || "").toLowerCase()));
  if (p === "/rest/v1/rpc/claim_profile") { if (!me) return j(401, { code: "28000", message: "NOT_AUTHENTICATED" });
    let v = DB.profiles.find(x => x.user_id === me); if (v) return j(200, v); const n = jb().p_username;
    if (!valid(n)) return j(400, { code: "22023", message: "INVALID_USERNAME" });
    if (DB.profiles.some(x => x.username.toLowerCase() === n.toLowerCase())) return j(409, { code: "23505", message: "USERNAME_TAKEN" });
    v = { user_id: me, username: n, uuid: sqlUuid(n), model: "classic", skin_url: null, cape_url: null }; DB.profiles.push(v); return j(200, v); }
  if (p === "/rest/v1/profiles") {
    if (req.method === "POST") return j(403, { code: "42501", message: "permission denied for table profiles" });   // sin INSERT directo
    if (req.method === "GET") { const q = U.searchParams, f = q.get("user_id") ? ["user_id", q.get("user_id").slice(3)] : ["uuid", q.get("uuid").slice(3)]; return j(200, DB.profiles.filter(x => x[f[0]] === f[1])); }
    if (req.method === "PATCH") { const id = U.searchParams.get("user_id").slice(3), b = jb(), pr = DB.profiles.find(x => x.user_id === id);
      if (me !== id || !pr) return j(200, []);
      if (Object.keys(b).some(k => !["model", "skin_url", "cape_url", "updated_at"].includes(k))) return j(403, { code: "42501", message: "permission denied for table profiles" });
      for (const k of ["skin_url", "cape_url"]) if (b[k] && !b[k].includes("/storage/v1/object/public/skins/" + id + "/")) return j(400, { code: "23514", message: "violates check constraint" });
      Object.assign(pr, b); res.writeHead(204); return res.end(); } }
  if (p.startsWith("/storage/v1/object/skins/")) { const f = p.slice(25); if (!me || f.split("/")[0] !== me) return j(403, { message: "new row violates row-level security policy" }); DB.files[f] = raw; return j(200, { Key: f }); }
  res.writeHead(404); res.end(); }); });
const main = fs.readFileSync(path.join(root, "main.js"), "utf8"), idx = fs.readFileSync(path.join(root, "index.html"), "utf8");
mock.listen(0, "127.0.0.1", async () => { try {
  const url = "http://127.0.0.1:" + mock.address().port, cfgf = path.join(tmp, "cloud.json"); process.env.XENIUM_CLOUD_JSON = cfgf;
  const setKey = k => fs.writeFileSync(cfgf, JSON.stringify({ url, ...(k.startsWith("sb_") ? { publishableKey: k } : { anonKey: k }) })); setKey("sb_publishable_test");
  let avail = true; const safeStorage = { isEncryptionAvailable: () => avail, encryptString: s => Buffer.from("ENC:" + Buffer.from(s).toString("base64")), decryptString: b => Buffer.from(String(b).replace("ENC:", ""), "base64").toString() };
  const Jp = (...a) => path.join(tmp, ...a), src = main.match(/\/\/ XC-START([\s\S]*?)\/\/ XC-END/)[1], H = {};
  const X = new Function("fs", "path", "crypto", "J", "net", "ipcMain", "safeStorage", src + "\nreturn { xcSign, xcLogin, xcRestore, xcSync, xcLoad, xcErr, getXS: () => XS, setXS: v => { XS = v; } };")(fs, path, crypto, Jp, { fetch: (...a) => fetch(...a) }, { handle: (n, f) => H[n] = f }, safeStorage);
  const err = f => f().then(() => null, e => e);
  console.log("1. UUID offline: SQL = launcher"); for (const n of ["Iker", "Steve", "Notch_01", "a_b"]) ok(sqlUuid(n) === offUuid(n), n + " -> " + offUuid(n));
  console.log("2. Registro con confirmación de correo ACTIVADA");
  let r = await X.xcSign("a@x.com", "secreto1", "Iker", true); ok(r.confirm === true, "registro devuelve confirm (sin sesión)"); ok(DB.profiles.length === 1 && DB.profiles[0].username === "Iker", "el perfil se creó igualmente (trigger)"); ok(DB.profiles[0].uuid === offUuid("Iker"), "uuid del perfil = uuid offline");
  let e = await err(() => X.xcLogin("a@x.com", "secreto1", "", true)); ok(/Confirma tu correo/.test(X.xcErr(e)), "login antes de confirmar: " + X.xcErr(e));
  DB.users[0].confirmed = true; r = await X.xcLogin("a@x.com", "secreto1", "", true); ok(r.user === "Iker", "login tras confirmar -> " + r.user); ok(DB.profiles.length === 1, "sin perfiles duplicados");
  console.log("3. Duplicados");
  e = await err(() => X.xcSign("b@x.com", "secreto1", "iker", true)); ok(e && e.code === "username_taken", "usuario repetido (otra mayúscula): " + (e && e.message)); ok(DB.users.length === 1, "no se creó usuario de auth huérfano");
  e = await err(() => X.xcSign("a@x.com", "secreto1", "Otro", true)); ok(/ya está registrado/.test(X.xcErr(e)), "correo repetido: " + X.xcErr(e));
  e = await err(() => X.xcSign("c@x.com", "123", "Cual", true)); ok(/demasiado corta/.test(X.xcErr(e)), "contraseña corta"); e = await err(() => X.xcSign("c@x.com", "secreto1", "a!", true)); ok(e && e.code === "invalid_username", "usuario inválido");
  console.log("4. Usuario sin perfil (cuenta creada con la versión anterior) se repara de forma idempotente");
  DB.users.push({ id: "u9", email: "old@x.com", pass: "secreto1", confirmed: true, meta: {} });
  e = await err(() => X.xcLogin("old@x.com", "secreto1", "", true)); ok(e && e.code === "need_username", "pide usuario: " + (e && e.message));
  e = await err(() => X.xcLogin("old@x.com", "secreto1", "Iker", true)); ok(e && e.code === "username_taken", "usuario ocupado por otra cuenta");
  r = await X.xcLogin("old@x.com", "secreto1", "Viejo_1", true); ok(r.user === "Viejo_1", "reclama Viejo_1"); r = await X.xcLogin("old@x.com", "secreto1", "Viejo_1", true); ok(r.user === "Viejo_1" && DB.profiles.filter(x => x.user_id === "u9").length === 1, "repetirlo no duplica nada");
  console.log("5. Registro con confirmación DESACTIVADA (sesión inmediata)");
  DB.confirmOn = false; r = await X.xcSign("d@x.com", "secreto1", "Sin_Mail", true); ok(r.session && r.user === "Sin_Mail", "sesión inmediata, perfil existente");
  console.log("6. Sesión persistente, refresco y cierre");
  r = await X.xcLogin("a@x.com", "secreto1", "", true); ok(fs.existsSync(Jp("xc-session.bin")), "sesión guardada cifrada"); ok(!fs.readFileSync(Jp("xc-session.bin"), "utf8").includes("secreto1"), "la contraseña nunca se guarda");
  X.setXS(null); X.xcLoad(); ok(X.getXS() && X.getXS().user === "Iker", "tras reiniciar se recupera la sesión"); r = await X.xcRestore(); ok(r.user === "Iker", "restaurar sesión");
  X.getXS().exp = Date.now() - 1000; const old = X.getXS().refresh; r = await X.xcRestore(); ok(X.getXS().refresh !== old && r.user === "Iker", "token caducado: se refresca y rota el refresh token");
  X.getXS().exp = Date.now() - 1000; X.getXS().refresh = "mala"; e = await err(() => X.xcRestore()); ok(e && X.getXS() === null && !fs.existsSync(Jp("xc-session.bin")), "refresh inválido: sesión limpiada (" + (e && e.message) + ")");
  r = await X.xcLogin("a@x.com", "secreto1", "", false); ok(!fs.existsSync(Jp("xc-session.bin")), "sin 'recordar': no se guarda en disco"); avail = false; r = await X.xcLogin("a@x.com", "secreto1", "", true); ok(!fs.existsSync(Jp("xc-session.bin")), "sin cifrado del sistema: no se guarda en claro"); avail = true;
  r = await X.xcLogin("a@x.com", "secreto1", "", true); H.xclogout(); ok(X.getXS() === null && !fs.existsSync(Jp("xc-session.bin")), "cerrar sesión borra todo");
  console.log("7. Sincronización de skin y capa");
  await X.xcLogin("a@x.com", "secreto1", "", true); const png = t => "data:image/png;base64," + Buffer.from(t).toString("base64");
  await X.xcSync(png("SKIN"), png("CAPE"), "slim"); const pr = DB.profiles.find(x => x.username === "Iker"); ok(pr.model === "slim" && /\/skins\/u1\/[0-9a-f]{40}\.png$/.test(pr.skin_url) && !!pr.cape_url, "perfil actualizado (slim, skin, capa)"); ok(Object.keys(DB.files).length === 2 && Object.keys(DB.files).every(f => f.startsWith("u1/")), "archivos en la carpeta propia");
  await X.xcSync("", "", "classic"); ok(pr.skin_url === null && pr.cape_url === null, "quitar skin y capa");
  console.log("8. Errores de permisos"); DB.grants = false; e = await err(() => X.xcLogin("a@x.com", "secreto1", "", true)); ok(/supabase-migration-v2\.sql/.test(X.xcErr(e)), "permission denied -> " + X.xcErr(e)); DB.grants = true;
  console.log("9. Claves: la publishable (sb_) nunca viaja como Bearer; la legacy sí"); ok(DB.badAuth === 0, "peticiones con cabeceras correctas (sb_publishable)");
  setKey("eyJlegacyAnonJwt"); const seen = []; const nf = (u, o) => { seen.push((o.headers || {}).Authorization); return fetch(u, o); }; const X2 = new Function("fs", "path", "crypto", "J", "net", "ipcMain", "safeStorage", src + "\nreturn { xcSign };")(fs, path, crypto, Jp, { fetch: nf }, { handle() {} }, safeStorage);
  await X2.xcSign("z@x.com", "secreto1", "Zeta_9", true).catch(() => {}); ok(seen.some(a => a === "Bearer eyJlegacyAnonJwt"), "clave legacy: Authorization Bearer (como exige Supabase)"); setKey("sb_publishable_test");
  console.log("10. Servidor de skins en proceso aparte (skins de otros jugadores desde Supabase)");
  const cfg = Jp("cfg.json"), pf = Jp("s.pid"); fs.writeFileSync(cfg, JSON.stringify({ o: { uuid: "11111111-1111-3111-8111-111111111111", name: "Bob", skin: "", cape: "", model: "classic" }, cloud: { url, anonKey: "sb_publishable_test" }, pidfile: pf }));
  await X.xcSync(png("SKIN"), png("CAPE"), "slim"); const ch = cp.spawn(process.execPath, [path.join(root, "skinserver.js"), cfg], { stdio: ["ignore", "pipe", "inherit"] }); let gone = false; ch.on("exit", () => gone = true);
  const port = await new Promise(o => ch.stdout.once("data", d => o(parseInt(String(d))))); const tx = JSON.parse(Buffer.from((await (await fetch(`http://127.0.0.1:${port}/sessionserver/session/minecraft/profile/${offUuid("Iker").replace(/-/g, "")}`)).json()).properties[0].value, "base64").toString());
  ok(tx.profileName === "Iker" && tx.textures.SKIN.metadata.model === "slim" && !!tx.textures.CAPE, "otro jugador ve skin slim y capa de Iker"); ok(DB.badAuth === 0, "el servidor de skins tampoco envía la clave sb_ como Bearer");
  fs.writeFileSync(pf, String(process.pid)); await new Promise(o => setTimeout(o, 3600)); ok(!gone, "juego vivo: el servidor sigue"); fs.writeFileSync(pf, "dead"); await new Promise(o => setTimeout(o, 3600)); ok(gone, "juego cerrado: el servidor se apaga");
  console.log("11. Microsoft y Offline siguen intactos; la autenticación solo está en la pantalla inicial");
  const fn = n => { const i = idx.indexOf("function " + n), e = ["\nfunction ", "\nasync function "].map(k => idx.indexOf(k, i + 10)).filter(k => k > 0); return idx.slice(i, Math.min(...e)); };
  const sl = fn("showLogin"); ok(sl.includes('data-act="mslogin"') && sl.includes('data-act="xcopen"') && sl.includes('data-act="doLogin"'), "la pantalla inicial tiene las 3 opciones: Microsoft, Xenium y Offline");
  ok(!/xc(Sign|Login|Restore)/.test(fn("doLogin")) && !/xc(Sign|Login|Restore)/.test(fn("msLogin")), "doLogin y msLogin no tocan nada de Xenium"); ok(/x\.type==="offline"&&x\.name/.test(fn("doLogin")), "offline solo reutiliza cuentas offline");
  ok((idx.match(/type="password"/g) || []).length === 1 && fn("showXenium").includes('type="password"'), "el único campo de contraseña está en la pantalla de Xenium"); const sk = idx.slice(idx.indexOf("const xcCard"), idx.indexOf("let MR=")); ok(!/<input|xcgo|xcsign|xclogin/.test(sk), "Skins y capas no tiene formularios de autenticación (solo sincronización)");
  const pre = fs.readFileSync(path.join(root, "preload.js"), "utf8"); ok(["mslogin", "msrestore", "msforget"].every(n => main.includes('ipcMain.handle("' + n + '"')) && /msLogin:/.test(pre) && /msRestore:/.test(pre), "handlers de Microsoft (mslogin, msrestore, msforget) presentes");
} catch (e) { console.log("ERROR", e); fails++; } finally { console.log(fails ? "\n" + fails + " PRUEBA(S) FALLARON" : "\nTODAS LAS PRUEBAS PASARON"); process.exit(fails ? 1 : 0); } });
