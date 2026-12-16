// Cloudflare Pages Function: keep /.well-known/lnurlp/*, /.well-known/nostr.json
// and /api/* forwarding to the lightning server after the site moves to Pages,
// and take newsletter sign-ups at POST /subscribe.
// Everything else falls through to static assets.

const UPSTREAM_HOST = "lightning-server-sx3u4.ondigitalocean.app";

function shouldProxy(pathname) {
  return (
    pathname === "/.well-known/nostr.json" ||
    pathname.startsWith("/.well-known/lnurlp/") ||
    pathname.startsWith("/api/")
  );
}

// POST /subscribe: the inline form on the home page. Adds the address to the beehiiv
// newsletter with the API (v2). Set two secrets on the Pages project to turn it on:
// BEEHIIV_API_KEY and BEEHIIV_PUBLICATION_ID (starts with "pub_"). Until then it answers 503
// and the form tells the visitor to try again later.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function subscribe(request, env) {
  const type = request.headers.get("content-type") || "";
  const json = type.includes("application/json");
  let email = "";
  let trap = "";
  try {
    if (json) {
      const body = await request.json();
      email = String(body.email || "");
      trap = String(body.company || "");
    } else {
      const form = await request.formData();
      email = String(form.get("email") || "");
      trap = String(form.get("company") || "");
    }
  } catch {
    email = "";
  }
  email = email.trim().toLowerCase();
  const reply = (ok, status) =>
    json
      ? new Response(JSON.stringify({ ok }), { status, headers: { "content-type": "application/json" } })
      : Response.redirect(new URL(`/?subscribed=${ok ? 1 : 0}#updates`, request.url).toString(), 303);

  if (trap) return reply(true, 200); // the hidden field only bots fill in
  if (email.length > 254 || !EMAIL.test(email)) return reply(false, 400);
  if (!env.BEEHIIV_API_KEY || !env.BEEHIIV_PUBLICATION_ID) return reply(false, 503);

  const res = await fetch(`https://api.beehiiv.com/v2/publications/${env.BEEHIIV_PUBLICATION_ID}/subscriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.BEEHIIV_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      reactivate_existing: false,
      send_welcome_email: true,
      utm_source: "islandbitcoin.com",
      referring_site: "https://islandbitcoin.com",
    }),
  });
  return reply(res.ok, res.ok ? 200 : 502);
}

export async function onRequest(context) {
  const url = new URL(context.request.url);

  if (url.pathname === "/subscribe" && context.request.method === "POST") {
    return subscribe(context.request, context.env);
  }

  if (!shouldProxy(url.pathname)) {
    return context.env.ASSETS.fetch(context.request);
  }

  const upstream = `${"https"}://${UPSTREAM_HOST}${url.pathname}${url.search}`;
  const proxyRequest = new Request(upstream, context.request);
  proxyRequest.headers.set("Host", UPSTREAM_HOST);
  return fetch(proxyRequest);
}
