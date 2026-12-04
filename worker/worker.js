// JON apps login server (Cloudflare Worker, binding: DB = D1 "jon-apps").
// Buyer logs in with purchase email + Gumroad licence key (checked server-side).
// The app file is stored encrypted on GitHub Pages and only decrypted here for a signed-in device.
// Secrets live in D1 table config (seal_key, product ids), never in this file.

const PAGES = "https://jesseqpe-gif.github.io/jon-cost-planner/";
const APPS = {
  planner: { name: "Cost Planner", sealed: "sealed/planner.bin", pidKey: "planner_product_id", accent: "#1c7a3a", accentNight: "#6fcf7a", bg: "#030a06" }
};
const APP = "planner"; // app served at "/" (contractor app gets its own later)
const COOKIE = "jon_s";
const RECHECK_MS = 24 * 3600 * 1000;
const PUBLIC_FILES = { "/icon-192.png": "image/png", "/icon-512.png": "image/png", "/manifest.webmanifest": "application/manifest+json" };

let cfgCache = null, cfgAt = 0;
const appCache = {};

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p.startsWith("/api/")) return await api(req, env, ctx, p);
      if (PUBLIC_FILES[p]) return proxyPublic(p);
      if (p === "/sw.js") return new Response(SW, { headers: { "content-type": "text/javascript", "cache-control": "no-cache" } });
      if (p === "/account.js") return new Response(ACCOUNT_JS, { headers: { "content-type": "text/javascript", "cache-control": "no-cache" } });
      if (p === "/" || p === "/index.html") {
        const s = await session(req, env);
        if (!s) return html(loginPage(APPS[APP]));
        const app = await loadApp(env, APP);
        return html(app.replace("<head>", "<head>" + IMPORT_JS), { "cache-control": "private, no-cache" });
      }
      return new Response("Not found", { status: 404 });
    } catch (e) {
      return new Response("Something went wrong. Please try again in a minute.", { status: 500 });
    }
  }
};

/* ---------- api ---------- */
async function api(req, env, ctx, p) {
  if (req.method !== "POST" && p !== "/api/me") return j({ error: "Method not allowed" }, 405);
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};

  if (p === "/api/login") {
    const email = normEmail(body.email), lic = normKey(body.key);
    if (!email || !lic) return j({ error: "Enter your email and licence key." }, 400);
    const cfg = await config(env);
    const g = await gumroad(cfg[APPS[APP].pidKey], lic);
    if (g === null) return j({ error: "Could not reach the licence check. Try again in a minute." }, 503);
    if (!g.success) return j({ error: "That licence key is not right. Copy it from your Gumroad receipt email or download page." }, 401);
    const pu = g.purchase || {};
    if (pu.refunded || pu.chargebacked || pu.disputed) return j({ error: "This purchase was refunded, so it no longer works." }, 403);
    const row = await env.DB.prepare("SELECT * FROM licences WHERE lic=?").bind(lic).first();
    const ok = email === normEmail(pu.email) || (row && row.login_email && email === row.login_email);
    if (!ok) return j({ error: "That email does not match this licence key. Use the email you bought with." }, 401);
    const now = Date.now();
    if (row) await env.DB.prepare("UPDATE licences SET purchase_email=?, status='ok', checked_at=?, sale_id=? WHERE lic=?").bind(normEmail(pu.email), now, pu.sale_id || "", lic).run();
    else await env.DB.prepare("INSERT INTO licences(lic,app,purchase_email,sale_id,status,checked_at) VALUES(?,?,?,?, 'ok', ?)").bind(lic, APP, normEmail(pu.email), pu.sale_id || "", now).run();
    if (body.remove) await env.DB.prepare("DELETE FROM devices WHERE lic=? AND substr(token_hash,1,16)=?").bind(lic, String(body.remove)).run();
    const max = parseInt(cfg.max_devices || "2", 10);
    const devs = await devices(env, lic);
    if (devs.length >= max) return j({ needRemove: true, max, devices: devs.map(pub) }, 409);
    const token = rand(32), th = await sha(token);
    await env.DB.prepare("INSERT INTO devices(token_hash,lic,name,created_at,last_seen) VALUES(?,?,?,?,?)").bind(th, lic, deviceName(req), now, now).run();
    return j({ ok: true }, 200, { "set-cookie": `${COOKIE}=${token}; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax` });
  }

  const s = await session(req, env);
  if (!s) return j({ error: "signed_out" }, 401);

  if (p === "/api/me") {
    if (Date.now() - (s.checked_at || 0) > RECHECK_MS) ctx.waitUntil(recheck(env, s.lic));
    const devs = await devices(env, s.lic);
    return j({ email: s.login_email || s.purchase_email, purchaseEmail: s.purchase_email, devices: devs.map(d => ({ ...pub(d), current: d.token_hash === s.token_hash })) });
  }
  if (p === "/api/logout") {
    await env.DB.prepare("DELETE FROM devices WHERE token_hash=?").bind(s.token_hash).run();
    return j({ ok: true }, 200, { "set-cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }
  if (p === "/api/remove-device") {
    await env.DB.prepare("DELETE FROM devices WHERE lic=? AND substr(token_hash,1,16)=? AND token_hash<>?").bind(s.lic, String(body.id || ""), s.token_hash).run();
    return j({ ok: true });
  }
  if (p === "/api/email") {
    const e = normEmail(body.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return j({ error: "That email does not look right." }, 400);
    await env.DB.prepare("UPDATE licences SET login_email=? WHERE lic=?").bind(e, s.lic).run();
    return j({ ok: true, email: e });
  }
  return j({ error: "Not found" }, 404);
}

async function session(req, env) {
  const m = (req.headers.get("cookie") || "").match(new RegExp(COOKIE + "=([A-Za-z0-9_-]{20,})"));
  if (!m) return null;
  const th = await sha(m[1]);
  const s = await env.DB.prepare("SELECT d.token_hash,d.last_seen,l.* FROM devices d JOIN licences l ON l.lic=d.lic WHERE d.token_hash=?").bind(th).first();
  if (!s || s.status !== "ok") return null;
  if (Date.now() - (s.last_seen || 0) > 3600 * 1000) await env.DB.prepare("UPDATE devices SET last_seen=? WHERE token_hash=?").bind(Date.now(), th).run();
  return s;
}

async function recheck(env, lic) {
  const cfg = await config(env);
  const g = await gumroad(cfg[APPS[APP].pidKey], lic);
  if (g === null) return; // network trouble: never lock anyone out for that
  const pu = g.purchase || {};
  if (!g.success || pu.refunded || pu.chargebacked || pu.disputed) {
    await env.DB.prepare("UPDATE licences SET status='revoked', checked_at=? WHERE lic=?").bind(Date.now(), lic).run();
    await env.DB.prepare("DELETE FROM devices WHERE lic=?").bind(lic).run();
  } else await env.DB.prepare("UPDATE licences SET checked_at=? WHERE lic=?").bind(Date.now(), lic).run();
}

async function gumroad(pid, lic) {
  try {
    const r = await fetch("https://api.gumroad.com/v2/licenses/verify", { method: "POST", body: new URLSearchParams({ product_id: pid, license_key: lic, increment_uses_count: "false" }) });
    if (r.status >= 500) return null;
    return await r.json();
  } catch (e) { return null; }
}

async function devices(env, lic) {
  return (await env.DB.prepare("SELECT * FROM devices WHERE lic=? ORDER BY created_at").bind(lic).all()).results || [];
}
const pub = d => ({ id: d.token_hash.slice(0, 16), name: d.name, created: d.created_at, last: d.last_seen });

async function config(env) {
  if (cfgCache && Date.now() - cfgAt < 300000) return cfgCache;
  const rows = (await env.DB.prepare("SELECT k,v FROM config").all()).results || [];
  cfgCache = Object.fromEntries(rows.map(r => [r.k, r.v])); cfgAt = Date.now();
  return cfgCache;
}

/* ---------- sealed app ---------- */
async function loadApp(env, name) {
  const c = appCache[name];
  if (c && Date.now() - c.at < 120000) return c.text;
  const cfg = await config(env);
  const r = await fetch(PAGES + APPS[name].sealed + "?t=" + Math.floor(Date.now() / 120000), { cf: { cacheTtl: 60 } });
  if (!r.ok) { if (c) return c.text; throw new Error("sealed fetch " + r.status); }
  const buf = new Uint8Array(await r.arrayBuffer());
  const key = await crypto.subtle.importKey("raw", b64d(cfg.seal_key), "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
  const text = new TextDecoder().decode(plain);
  appCache[name] = { text, at: Date.now() };
  return text;
}

async function proxyPublic(p) {
  const r = await fetch(PAGES + p.slice(1), { cf: { cacheTtl: 3600 } });
  return new Response(r.body, { status: r.status, headers: { "content-type": PUBLIC_FILES[p], "cache-control": "public, max-age=3600" } });
}

/* ---------- helpers ---------- */
function j(o, status = 200, h = {}) { return new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...h } }); }
function html(t, h = {}) { return new Response(t, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", ...h } }); }
function normEmail(e) { return String(e || "").trim().toLowerCase(); }
function normKey(k) { return String(k || "").replace(/\s+/g, "").toUpperCase(); }
function rand(n) { const a = crypto.getRandomValues(new Uint8Array(n)); return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
async function sha(s) { const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join(""); }
function b64d(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
function deviceName(req) {
  const ua = req.headers.get("user-agent") || "";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android phone" : "Android tablet") : /Windows/.test(ua) ? "Windows computer" : /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux computer" : "Device";
  const br = /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "";
  return br ? os + " (" + br + ")" : os;
}

/* ---------- pages and scripts ---------- */
function loginPage(a) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${a.name}: sign in</title>
<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="${a.bg}"><link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/icon-192.png">
<style>:root{--bg:${a.bg};--fg:#f1f5ef;--muted:#9db5a4;--line:#1c3d2c;--s:#10281a;--a:${a.accentNight};--bad:#ef7a6b}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);color:var(--fg);font:16px/1.45 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px}
form,.box{max-width:360px;width:100%}h1{font-size:2rem;margin:0 0 4px;color:var(--a)}p{color:var(--muted);margin:0 0 18px}
label{display:block;font-size:.85rem;color:var(--muted);margin:12px 0 4px}input{width:100%;padding:12px;border-radius:10px;border:1px solid var(--line);background:var(--s);color:var(--fg);font:inherit}
button{margin-top:16px;width:100%;padding:12px;border:0;border-radius:10px;background:var(--a);color:#07170d;font:600 1rem inherit;cursor:pointer}button:disabled{opacity:.6}
.err{color:var(--bad);margin-top:12px;min-height:1.2em}.dev{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px;border:1px solid var(--line);border-radius:10px;margin-top:8px}.dev button{width:auto;margin:0;padding:8px 12px;font-size:.9rem}.small{font-size:.85rem;color:var(--muted);margin-top:18px}</style></head>
<body><form id="f" autocomplete="on"><h1>${a.name}</h1><p>Sign in with the email you bought with and the licence key from your Gumroad receipt email. Works on 2 devices.</p>
<label for="em">Email</label><input id="em" type="email" autocomplete="email" required>
<label for="k">Licence key</label><input id="k" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX" required>
<button id="b">Sign in</button><div class="err" id="e"></div><div id="d"></div>
<div class="small">Lost your key? It is in your Gumroad receipt email. Need help? Reply to that email.</div></form>
<script>
var f=document.getElementById("f"),e=document.getElementById("e"),b=document.getElementById("b"),d=document.getElementById("d"),em=document.getElementById("em"),k=document.getElementById("k");
var h=location.hash.replace("#","");if(/^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{8}){3}$/.test(h)){k.value=h.toUpperCase();history.replaceState(null,"",location.pathname)}
try{em.value=localStorage.getItem("jon.login.email")||""}catch(x){}
function go(remove){if(!navigator.onLine){e.textContent="Connect to the internet to sign in. After that the app works offline.";return}
 b.disabled=true;e.textContent="Checking...";d.innerHTML="";
 fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:em.value,key:k.value,remove:remove||""})}).then(function(r){return r.json().then(function(x){return [r.status,x]})}).then(function(rx){var s=rx[0],x=rx[1];b.disabled=false;
  if(x.ok){try{localStorage.setItem("jon.login.email",em.value.trim())}catch(z){}e.textContent="";location.replace("/"+location.hash);return}
  if(x.needRemove){e.textContent="This key is already signed in on "+x.max+" devices. Sign one out to use this device:";
   x.devices.forEach(function(v){var r=document.createElement("div");r.className="dev";r.innerHTML="<span></span><button type='button'>Sign out</button>";r.firstChild.textContent=v.name+", since "+new Date(v.created).toLocaleDateString();r.lastChild.onclick=function(){go(v.id)};d.appendChild(r)});return}
  e.textContent=x.error||"Could not sign in."}).catch(function(){b.disabled=false;e.textContent="Could not reach the server. Check your internet and try again."})}
f.addEventListener("submit",function(ev){ev.preventDefault();go()});
</script></body></html>`;
}

// runs first inside the app: imports projects moved from the old address (#import=...)
const IMPORT_JS = `<script>(function(){var h=location.hash;if(h.indexOf("#import=")!==0)return;try{var o=JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(h.slice(8))))));for(var k in o){if(k.indexOf("jon.")===0&&localStorage.getItem(k)===null)localStorage.setItem(k,o[k])}}catch(e){}history.replaceState(null,"",location.pathname)})()</script>`;

const SW = `var C="jon-app-v1";
self.addEventListener("install",function(e){self.skipWaiting()});
self.addEventListener("activate",function(e){e.waitUntil(caches.keys().then(function(k){return Promise.all(k.filter(function(x){return x!==C}).map(function(x){return caches.delete(x)}))}).then(function(){return self.clients.claim()}))});
self.addEventListener("fetch",function(e){var u=new URL(e.request.url);if(e.request.method!=="GET"||u.origin!==location.origin||u.pathname.indexOf("/api/")===0)return;
 var key=e.request.mode==="navigate"?"/":e.request;
 e.respondWith(fetch(e.request).then(function(r){if(r.ok){var c=r.clone();caches.open(C).then(function(x){x.put(key,c)})}return r}).catch(function(){return caches.match(key).then(function(m){return m||caches.match("/")})}))});`;

const ACCOUNT_JS = `(function(){
function api(p,b){return fetch(p,{method:b?"POST":"GET",headers:{"content-type":"application/json"},body:b?JSON.stringify(b):undefined,credentials:"same-origin"}).then(function(r){if(r.status===401){location.replace("/");throw 0}return r.json()})}
if("serviceWorker" in navigator)navigator.serviceWorker.register("/sw.js").catch(function(){});
if(navigator.onLine)api("/api/me").catch(function(){});
var btn=document.getElementById("acctBtn");if(!btn)return;
var ov=document.createElement("div");ov.style.cssText="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center;padding:20px";
ov.innerHTML="<div style='background:var(--surface);color:var(--fg);border:1px solid var(--line);border-radius:14px;max-width:380px;width:100%;padding:18px;font-family:inherit'><b style='font-size:1.1rem'>Account</b><div id='acB' style='margin-top:10px'></div><button type='button' id='acX' class='sm' style='margin-top:14px'>Close</button></div>";
document.body.appendChild(ov);var B=ov.querySelector("#acB");ov.querySelector("#acX").onclick=function(){ov.style.display="none"};
function esc(s){var d=document.createElement("div");d.textContent=s;return d.innerHTML}
function show(){ov.style.display="flex";if(!navigator.onLine){B.innerHTML="<p style='color:var(--muted)'>Connect to the internet to manage your account. The app keeps working offline.</p>";return}
 B.textContent="Loading...";api("/api/me").then(function(m){
  var h="<div style='color:var(--muted);font-size:.85rem'>Sign-in email</div><div style='display:flex;gap:6px;margin:4px 0 12px'><input id='acE' type='email' value='"+esc(m.email)+"' style='flex:1;padding:8px;border-radius:8px;border:1px solid var(--line);background:var(--surface2);color:var(--fg)'><button type='button' class='sm' id='acS'>Save</button></div>";
  h+="<div style='color:var(--muted);font-size:.85rem'>Devices (2 allowed)</div>";
  m.devices.forEach(function(d){h+="<div style='display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--line)'><span>"+esc(d.name)+(d.current?" <b>(this one)</b>":"")+"</span>"+(d.current?"":"<button type='button' class='sm' data-rm='"+d.id+"'>Sign out</button>")+"</div>"});
  h+="<button type='button' class='sm' id='acO' style='margin-top:12px'>Sign out on this device</button><div id='acM' style='color:var(--muted);margin-top:8px;min-height:1.2em'></div>";
  B.innerHTML=h;var M=B.querySelector("#acM");
  B.querySelector("#acS").onclick=function(){api("/api/email",{email:B.querySelector("#acE").value}).then(function(r){M.textContent=r.ok?"Saved. Sign in with this email from now on (your purchase email also still works).":(r.error||"Could not save.")})};
  [].forEach.call(B.querySelectorAll("[data-rm]"),function(b){b.onclick=function(){api("/api/remove-device",{id:b.getAttribute("data-rm")}).then(show)}});
  B.querySelector("#acO").onclick=function(){if(!confirm("Sign out on this device? Your projects stay saved on this device."))return;api("/api/logout",{}).then(function(){location.replace("/")})};
 }).catch(function(){B.textContent="Could not load. Try again."})}
btn.addEventListener("click",show);
})();`;
