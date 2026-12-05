// Servidor local de skins (protocolo Yggdrasil mínimo para authlib-injector).
// Se ejecuta como proceso independiente: sigue vivo si se cierra el launcher y se apaga cuando muere el juego.
const http = require("http"), crypto = require("crypto"), fs = require("fs");
const dash = x => `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
function create(o, cloud) {
  cloud = cloud || {};
  const id = o.uuid.replace(/-/g, "").toLowerCase(), bin = s => s ? Buffer.from(s.split(",")[1], "base64") : null;
  const sha = b => crypto.createHash("sha1").update(b).digest("hex");
  const skin = bin(o.skin), cape = bin(o.cape), sh = skin && sha(skin), ch = cape && sha(cape), cache = new Map();
  let host = ""; try { host = new URL(cloud.url).host; } catch (e) {}
  async function lookup(u) {
    if (!host) return null; const c = cache.get(u); if (c && Date.now() - c.at < 60000) return c.p;
    const r = await fetch(`${cloud.url}/rest/v1/profiles?uuid=eq.${dash(u)}&select=username,skin_url,cape_url,model`, { headers: { apikey: cloud.anonKey, ...(String(cloud.anonKey).startsWith("sb_") ? {} : { Authorization: "Bearer " + cloud.anonKey }) } });
    const p = r.ok ? ((await r.json())[0] || null) : null; cache.set(u, { at: Date.now(), p }); return p;
  }
  const prof = (pid, name, su, cu, model) => {
    const tx = {}; if (su) tx.SKIN = { url: su, ...(model === "slim" ? { metadata: { model: "slim" } } : {}) }; if (cu) tx.CAPE = { url: cu };
    return { id: pid, name, properties: [{ name: "textures", value: Buffer.from(JSON.stringify({ timestamp: Date.now(), profileId: pid, profileName: name, textures: tx })).toString("base64") }] };
  };
  const server = http.createServer((req, res) => {
    const u = req.url.split("?")[0], j = (c, b) => { res.writeHead(c, { "Content-Type": "application/json" }); res.end(JSON.stringify(b)); };
    const png = b => { res.writeHead(200, { "Content-Type": "image/png" }); res.end(b); }, none = () => { res.writeHead(204); res.end(); };
    if (u === "/") return j(200, { meta: { serverName: "Xenium", implementationName: "xenium-client", implementationVersion: "1" }, skinDomains: ["127.0.0.1", ...(host ? [host] : [])] });
    if (skin && u === "/textures/" + sh) return png(skin);
    if (cape && u === "/textures/" + ch) return png(cape);
    if (u.startsWith("/sessionserver/session/minecraft/profile/")) {
      const q = u.split("/").pop().toLowerCase();
      if (q === id) { const b = `http://${req.headers.host}/textures/`; return j(200, prof(id, o.name, skin && b + sh, cape && b + ch, o.model)); }
      return lookup(q).then(p => p ? j(200, prof(q, p.username, p.skin_url, p.cape_url, p.model)) : none()).catch(none);
    }
    if (u === "/api/profiles/minecraft" && req.method === "POST") return j(200, [{ id, name: o.name }]);
    res.writeHead(404); res.end();
  });
  return new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", () => ok({ server, port: server.address().port })); });
}
module.exports = { create };
if (require.main === module) {
  const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); try { fs.unlinkSync(process.argv[2]); } catch (e) {}
  const t0 = Date.now();
  create(cfg.o, cfg.cloud).then(({ port }) => {
    console.log(port);
    setInterval(() => {
      let raw = null; try { raw = fs.readFileSync(cfg.pidfile, "utf8"); } catch (e) {}
      if (raw === null) { if (Date.now() - t0 > 180000) process.exit(0); return; }
      const pid = parseInt(raw); if (!pid) process.exit(0);
      try { process.kill(pid, 0); } catch (e) { try { fs.unlinkSync(cfg.pidfile); } catch (x) {} process.exit(0); }
    }, 3000);
  }).catch(() => process.exit(1));
}
