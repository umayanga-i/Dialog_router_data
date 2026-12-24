// receive emails and show them + MyDialog usage
import PostalMime from "postal-mime";
import mydialog from "./mydialog.js";

const MAX_MESSAGES = 50;

// ---------- Durable Object: keeps recent mails in MEMORY only (no storage API) ----------
export class Inbox {
  constructor(state, env) {
    this.messages = [];
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/push" && request.method === "POST") {
      const msg = await request.json();
      this.messages.unshift(msg);
      this.messages.length = Math.min(this.messages.length, MAX_MESSAGES);
      return new Response("ok");
    }

    if (url.pathname === "/list") {
      const to = (url.searchParams.get("to") || "").toLowerCase().trim();
      const list = to
        ? this.messages.filter((m) => m.to.toLowerCase().includes(to))
        : this.messages;
      return Response.json(list);
    }

    return new Response("not found", { status: 404 });
  }
}

// ---------- Worker ----------
export default {
  async email(message, env) {
    const raw = await new Response(message.raw).arrayBuffer(); // Read the stream once and reuse its bytes for both parsers.
    const parsed = await PostalMime.parse(raw);

    const msg = {
      id: crypto.randomUUID(),
      receivedAt: new Date().toISOString(),
      from: message.from,
      to: message.to,
      subject: parsed.subject || "(no subject)",
      text: parsed.text || "",
      html: parsed.html || "",
      attachments: (parsed.attachments || []).map((a) => ({
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.content?.byteLength ?? 0,
      })),
    };

    const stub = env.INBOX.get(env.INBOX.idFromName("main"));
    await stub.fetch("https://inbox/push", { method: "POST", body: JSON.stringify(msg) });

    // Save matching MyDialog OTP emails to D1.
    await mydialog.email({ to: message.to, headers: message.headers, raw }, env);
  },

  async fetch(request, env) {
    // Protect the site with Basic auth (username: me, password: ACCESS_KEY).
    const expected = "Basic " + btoa("me:" + env.ACCESS_KEY);
    const auth = request.headers.get("authorization");
    // The device key grants access only to /usage.
    const device = env.DEVICE_KEY && new URL(request.url).pathname === "/usage" &&
      auth === "Basic " + btoa("esp32:" + env.DEVICE_KEY);
    if (!env.ACCESS_KEY || (auth !== expected && !device)) {
      return new Response("Login required", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="inbox"' },
      });
    }

    const url = new URL(request.url);
    if (url.pathname === "/usage") {
      url.searchParams.set("key", env.ACCESS_KEY);
      return mydialog.fetch(new Request(url), env);
    }

    const stub = env.INBOX.get(env.INBOX.idFromName("main"));
    if (url.pathname === "/api/messages") {
      return stub.fetch("https://inbox/list" + url.search);
    }
    return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
  },
};

// ---------- Inbox page ----------
const PAGE = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Inbox</title>
<style>
  body{font-family:system-ui,sans-serif;margin:0;display:grid;grid-template-columns:340px 1fr;height:100vh}
  #side{border-right:1px solid #ddd;overflow:auto}
  #side header{padding:12px;border-bottom:1px solid #ddd;position:sticky;top:0;background:#fff}
  #side input{width:100%;box-sizing:border-box;padding:8px}
  .m{padding:10px 12px;border-bottom:1px solid #eee;cursor:pointer}
  .m:hover,.m.on{background:#f1f5ff}
  .m b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .m small{color:#666}
  #view{padding:16px;overflow:auto}
  #view h2{margin:0 0 4px}
  iframe{width:100%;height:70vh;border:1px solid #ddd}
  pre{white-space:pre-wrap}
  @media(max-width:700px){body{grid-template-columns:1fr;height:auto}#side{max-height:45vh}}
</style></head>
<body>
<div id="side"><header><a href="/usage">Data usage</a><input id="to" placeholder="Filter by recipient address…"></header><div id="list"></div></div>
<div id="view"><p>Select a message. Mail appears here within a few seconds of arriving.</p></div>
<script>
let msgs=[],sel=null;
const $=s=>document.querySelector(s);
async function load(){
  const q=$("#to").value.trim();
  const r=await fetch("/api/messages"+(q?"?to="+encodeURIComponent(q):""));
  msgs=await r.json(); renderList();
}
function renderList(){
  const l=$("#list"); l.textContent="";
  if(!msgs.length){l.innerHTML="<p style='padding:12px;color:#666'>No messages yet.</p>";return}
  for(const m of msgs){
    const d=document.createElement("div");
    d.className="m"+(m.id===sel?" on":"");
    const b=document.createElement("b"); b.textContent=m.subject;
    const s=document.createElement("small"); s.textContent=m.from+" → "+m.to+" · "+new Date(m.receivedAt).toLocaleTimeString();
    d.append(b,s); d.onclick=()=>{sel=m.id;show(m);renderList()};
    l.append(d);
  }
}
function show(m){
  const v=$("#view"); v.textContent="";
  const h=document.createElement("h2"); h.textContent=m.subject;
  const p=document.createElement("p"); p.textContent="From: "+m.from+"  |  To: "+m.to+"  |  "+new Date(m.receivedAt).toLocaleString();
  v.append(h,p);
  if(m.html){
    const f=document.createElement("iframe");
    f.setAttribute("sandbox",""); f.srcdoc=m.html; v.append(f);
  } else {
    const pre=document.createElement("pre"); pre.textContent=m.text; v.append(pre);
  }
  if(m.attachments.length){
    const a=document.createElement("p");
    a.textContent="Attachments (not stored): "+m.attachments.map(x=>x.filename+" ("+x.size+" B)").join(", ");
    v.append(a);
  }
}
$("#to").oninput=load;
load(); setInterval(load,3000);
</script></body></html>`;