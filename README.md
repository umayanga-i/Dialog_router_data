# temp-inbox — Cloudflare Email Routing → Worker → live inbox

Incoming mail is parsed by a Worker and shown on a web page. Nothing is written to
KV / D1 / R2 / Durable Object storage. The last 50 mails are held in the memory of one
Durable Object, so they disappear when it is evicted or redeployed.

## Setup

1. Install and log in:
   ```
   npm install
   npx wrangler login
   ```
2. Deploy:
   ```
   npx wrangler deploy
   ```
3. In the Cloudflare dashboard, open your domain → **Email → Email Routing**
   - Enable Email Routing (adds the MX/TXT records).
   - **Routing rules → Custom addresses** (or **Catch-all address**) → Action: **Send to a Worker** → pick `temp-inbox`.
4. Open `https://temp-inbox.<your-subdomain>.workers.dev`, send a mail to
   `anything@yourdomain.com`, and it appears within ~3 seconds.

## Notes

- Why a Durable Object? The `email()` handler and the `fetch()` (web page) handler run as
  separate invocations, so they need one shared place to meet. The DO's in-memory array is
  that place, without persistent storage.
- HTML mail is rendered in a fully sandboxed `<iframe>` (no scripts), text is inserted
  with `textContent`, so malicious mail can't run code in your page.
- **The page is public.** Anyone with the URL can read the mail. Put Cloudflare Access in
  front of it, or add a token check in `fetch()`, before using it for anything sensitive.
- Attachments are listed (name/size) but their contents are not kept.
- Free plan: Durable Objects need `new_sqlite_classes` (already set in `wrangler.toml`).
