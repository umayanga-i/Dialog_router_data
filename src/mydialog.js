import PostalMime from "postal-mime";

const DID = "https://did.dialog.lk";
const CALLBACK = "https://dialog.lk/auth";
const UA = "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0";

/* ---------- storage (D1) ---------- */
const init = (env) =>
  env.DB.prepare("CREATE TABLE IF NOT EXISTS store (k TEXT PRIMARY KEY, v TEXT, t INTEGER)").run();
const read = (env, k) => env.DB.prepare("SELECT v, t FROM store WHERE k = ?").bind(k).first();
const write = (env, k, v) =>
  env.DB.prepare("INSERT OR REPLACE INTO store (k, v, t) VALUES (?, ?, ?)").bind(k, v, Date.now()).run();

/* ---------- cookies ---------- */
function saveCookies(jar, url, res) {
  const host = new URL(url).hostname;
  for (const line of res.headers.getSetCookie()) {
    const [pair, ...attrs] = line.split(";").map((x) => x.trim());
    const i = pair.indexOf("=");
    const c = { n: pair.slice(0, i), v: pair.slice(i + 1), d: host, sub: false, p: "/" };
    for (const a of attrs) {
      const [key, val = ""] = a.split("=");
      if (key.toLowerCase() === "path") c.p = val || "/";
      if (key.toLowerCase() === "domain") { c.d = val.replace(/^\./, ""); c.sub = true; }
    }
    jar[`${c.d}|${c.p}|${c.n}`] = c;
  }
}

function cookieHeader(jar, url) {
  const { hostname, pathname } = new URL(url);
  return Object.values(jar)
    .filter((c) => (hostname === c.d || (c.sub && hostname.endsWith("." + c.d))) && pathname.startsWith(c.p))
    .sort((a, b) => b.p.length - a.p.length)
    .map((c) => `${c.n}=${c.v}`)
    .join("; ");
}

/* ---------- login ---------- */
async function go(jar, url, form, stop = true) {
  let body = form ? new URLSearchParams(form) : undefined;
  for (let i = 0; i < 15; i++) {
    const res = await fetch(url, {
      method: body ? "POST" : "GET",
      body,
      redirect: "manual",
      headers: { "User-Agent": UA, Cookie: cookieHeader(jar, url) },
    });
    saveCookies(jar, url, res);
    const loc = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !loc) return { url: new URL(url), status: res.status };
    url = new URL(loc, url).href;
    body = undefined;
    if (stop && url.startsWith(CALLBACK)) return { url: new URL(url), callback: url };
  }
  throw new Error("Too many redirects");
}

async function waitForOtp(env, since) {
  for (let i = 0; i < 22; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const row = await read(env, "otp");
    if (row && row.t >= since) return row.v;
  }
  throw new Error("OTP email did not arrive. Check Email Routing and Worker logs.");
}

async function login(env, jar) {
  const authorize = new URL(DID + "/oauth2/authorize");
  authorize.search = new URLSearchParams({
    client_id: "mbR67jN9sU2JvaRTP4Q1qeCgULka", response_type: "code", scope: "openid",
    redirect_uri: CALLBACK, acr_values: "21", state: "state22", nonce: "L215ZGlhbG9nLXdlYg==",
    operator: "spark", mode: "login", locale: "EN", isShowTnc: "true", pt: "6", telco_scope: "openid",
    heFailureResult: "TRUST_LOGINHINT_MSISDN", headerMismatchResult: "CONTINUE_WITH_HEADER",
  });
  let r = await go(jar, authorize.href);

  if (!r.callback) {
    const key = r.url.searchParams.get("sessionDataKey");
    if (!key) throw new Error("authorize fail: " + r.url.pathname);

    const last = await read(env, "otp_request");
    if (last && Date.now() - last.t < 120000) throw new Error("Wait two minutes before requesting another OTP.");
    await write(env, "otp_request", "1");

    const since = Date.now();
    r = await go(jar, DID + "/commonauth", { sessionDataKey: key, msisdn: env.EMAIL });
    if (!r.url.search.includes("OTPLoginAuthenticator")) throw new Error("OTP was not requested. Check the EMAIL setting.");

    r = await go(jar, DID + "/commonauth", { sessionDataKey: key, otp: await waitForOtp(env, since) });
    if (!r.callback && r.url.search.includes("BasicLoginRecovery")) {
      r = await go(jar, `${DID}/commonauth/?sessionDataKey=${key}&action=skip`);
    }
  }
  if (!r.callback) throw new Error("Login fail: " + r.url.pathname);
  await go(jar, r.callback, null, false); // Establish the dialog.lk web session.
}

/* ---------- usage ---------- */
async function getUsage(env, jar) {
  const url = "https://dialog.lk/selfcare-proxy?r=usage/get";
  const res = await fetch(url, {
    method: "POST",
    body: "{}",
    redirect: "manual",
    headers: {
      "User-Agent": UA, Accept: "application/json", "Content-Type": "application/json",
      Origin: "https://dialog.lk", Referer: "https://dialog.lk/mydialog-web/services/data-detail-tab",
      lang: "en", uuid: crypto.randomUUID(), msisdn: env.MSISDN, Cookie: cookieHeader(jar, url),
    },
  });
  saveCookies(jar, url, res);
  const data = await res.json().catch(() => null);
  return data?.success ? data.data : null;
}

const format = (data) =>
  data.usage_types
    .map((g) => `== ${g.tab_name} ==\n` + g.usages
      .map((u) => `- ${u.usage_name}\n    Remaining: ${u.remaining_amount} / ${u.total} | ${u.expiry}`)
      .join("\n"))
    .join("\n\n");

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (!env.ACCESS_KEY || u.searchParams.get("key") !== env.ACCESS_KEY) return new Response("Not found", { status: 404 });
    if (u.pathname !== "/usage") return new Response("Not found", { status: 404 });
    try {
      await init(env);
      const saved = await read(env, "cookies");
      const jar = saved ? JSON.parse(saved.v) : {};
      let data = await getUsage(env, jar);
      if (!data) {
        await login(env, jar);
        data = await getUsage(env, jar);
      }
      await write(env, "cookies", JSON.stringify(jar));
      if (!data) throw new Error("Login succeeded, but the usage API failed.");
      return new Response(format(data), { headers: { "content-type": "text/plain; charset=utf-8" } });
    } catch (e) {
      return new Response("Error: " + e.message, { status: 500 });
    }
  },

  async email(message, env) {
    const from = message.headers.get("from") || "";
    if (message.to.toLowerCase() !== env.EMAIL.toLowerCase() || !/dialog/i.test(from)) {
      console.log("Ignored email. From:", from);
      return;
    }
    const mail = await PostalMime.parse(message.raw);
    const text = mail.text ||
      (mail.html || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
    const otp = text.match(/\b\d{6}\b/)?.[0];
    if (!otp) return console.log("No OTP found in email");
    await init(env);
    await write(env, "otp", otp);
  },
};
