// The browser hands a one-use code to a temporary IPv4 loopback listener.
// Only the local integration service sees the grant. The UI receives a distinct
// random session handle, unrelated to the state or PKCE verifier.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { googleScopes } from "./google.mjs";
import { childEnv } from "../child-env.mjs";

const execute = promisify(execFile);
const random = () => randomBytes(32).toString("base64url");
const problem = (message, status = 400) => Object.assign(new Error(message), { safe: true, status });
const expired = () => problem("Google sign-in expired. Sign in again.", 409);
const lifetime = 5 * 60 * 1000;
const host = "127.0.0.1";

function checkClient({ clientId, clientSecret = "" } = {}) {
  if (typeof clientId !== "string" || !/^[a-zA-Z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(clientId)
      || typeof clientSecret !== "string" || !/^[a-zA-Z0-9_.~-]{0,512}$/.test(clientSecret)) {
    throw problem("Check the Google Desktop app client ID and client secret.");
  }
  return { clientId, clientSecret };
}

export function parseDesktopClient(source) {
  let installed;
  if (typeof source === "string" && source.length <= 16384) {
    try { installed = JSON.parse(source).installed; } catch { /* handled below */ }
  }
  if (!installed?.client_id) throw problem("Choose the JSON for an OAuth client of type Desktop app from Google Cloud.");
  // Endpoints and redirects in an imported file are never used.
  return checkClient({ clientId: installed.client_id, clientSecret: installed.client_secret });
}

async function openBrowser(url) {
  if (process.env.ABRACADABRA_NO_OPEN || process.platform !== "darwin") throw new Error();
  await execute("/usr/bin/open", [url], { timeout: 12000, env: childEnv() });
}

// Do not reflect any request parameters or provider responses into this page.
function answer(res, ok) {
  const title = ok ? "Signed in with Google" : "Sign-in incomplete";
  const next = ok ? "Return to Abracadabra to finish connecting." : "Return to Abracadabra to try again.";
  res.writeHead(ok ? 200 : 400, {
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    Connection: "close",
  });
  res.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Abracadabra · ' + title + '</title>' +
    '<style>body{background:#19191b;color:#f6f6f7;display:grid;place-items:center;margin:0;min-height:100vh;font:16px system-ui;text-align:center}h1{font-size:26px;letter-spacing:-.03em;margin:.6em 0}b{color:#ffdf63;font-size:15px}p{color:#bbbac1;margin:.4em 1em}</style>' +
    '<main><b>abracadabra</b><h1>' + title + '</h1><p>' + next + '</p><p>You can close this tab.</p></main></html>');
}

const token = value => typeof value === "string" && /^[\w.~+\/=-]{1,8192}$/.test(value);

export function createGoogleOAuth({ open = openBrowser, requestFactory, clock = Date.now } = {}) {
  const sessions = new Map();

  async function exchange(client, fields, scope) {
    const { clientId, clientSecret } = checkClient(client);
    const form = new URLSearchParams({ ...fields, client_id: clientId });
    if (clientSecret) form.set("client_secret", clientSecret);
    let data;
    try {
      data = await requestFactory()("https://oauth2.googleapis.com/token", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString(),
      });
    } catch (err) {
      if (err?.status === 400 || err?.status === 401)
        throw problem("Google declined access. Check your Desktop client and sign in again.", 409);
      throw problem("Couldn’t reach Google. Check your connection and try again.", 502);
    }
    if (!token(data?.access_token) || data.error || (data.token_type != null && !/^Bearer$/i.test(data.token_type))
        || (data.expires_in != null && !(data.expires_in > 0)))
      throw problem("Google returned an incomplete sign-in. Sign in again.", 502);
    if (scope && data.scope != null && (typeof data.scope !== "string" || !data.scope.split(" ").includes(scope)))
      throw problem("Google didn’t grant the requested read access. Sign in again and allow access.");
    return data;
  }

  function matches(row, { project, id }) {
    return row && row.project === project && row.id === id;
  }
  function remove(session, row) {
    sessions.delete(session);
    clearTimeout(row.timer);
    row.server.close();
  }
  function cancel({ project, id, session }) {
    for (const [key, row] of sessions)
      if ((session === undefined || key === session) && matches(row, { project, id })) remove(key, row);
  }
  function current(session, row) {
    if (sessions.get(session) !== row) return false;
    if (clock() < row.until) return true;
    remove(session, row);
    return false;
  }

  async function begin({ project, id, client, scope }) {
    const app = checkClient(client);
    if (!project || typeof scope !== "string" || !Object.hasOwn(googleScopes, id) || scope !== googleScopes[id])
      throw problem("Choose a Google connection with read access.");
    cancel({ project, id });
    if (sessions.size >= 12) throw problem("Finish a pending sign-in before starting another.", 409);
    const state = random(), verifier = random(), session = random();
    let redirect;
    const row = { project, id, until: clock() + lifetime, used: false };
    const server = row.server = createServer({ headersTimeout: 10000, requestTimeout: 10000 }, async (req, res) => {
      if (req.method !== "GET" || req.socket.remoteAddress !== host || req.headers.host !== redirect?.host ||
          !req.url.startsWith("/?") || row.used || !current(session, row)) return answer(res, false);
      const query = new URLSearchParams(req.url.slice(2));
      if (query.getAll("state").length !== 1 || query.get("state") !== state ||
          (query.has("iss") && query.get("iss") !== "https://accounts.google.com")) return answer(res, false);
      // Consume before awaiting the token request, including on denial.
      row.used = true;
      server.close();
      try {
        if (query.has("error") || query.getAll("code").length !== 1 || !token(query.get("code")))
          throw problem("Google sign-in wasn’t completed. Sign in again when you’re ready.");
        const data = await exchange(app, {
          grant_type: "authorization_code", code: query.get("code"), code_verifier: verifier, redirect_uri: redirect.href,
        }, scope);
        if (!token(data.refresh_token)) throw problem("Google didn’t allow future syncs. Sign in again and approve access.");
        if (!current(session, row)) return answer(res, false);
        row.grant = { accessToken: data.access_token, refreshToken: data.refresh_token, client: app };
        answer(res, true);
      } catch (error) {
        row.error = error?.safe ? error : problem("Google sign-in failed. Try again.");
        answer(res, false);
      }
    });
    server.maxConnections = 8;
    server.setTimeout(50000, socket => socket.destroy());
    server.unref();
    sessions.set(session, row);
    row.timer = setTimeout(() => remove(session, row), lifetime).unref();
    try {
      server.listen(0, host);
      await once(server, "listening");
      server.on("error", () => remove(session, row));
      if (!current(session, row)) throw expired();
      redirect = new URL("http://" + host + ":" + server.address().port + "/");
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        response_type: "code", client_id: app.clientId, redirect_uri: redirect.href, scope, state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256", access_type: "offline", prompt: "select_account consent",
      });
      await open(url.href);
      if (!current(session, row)) throw expired();
      // Browser launch may take several seconds. Give the picker only the
      // remaining time, independent of the browser's local wall clock.
      return { session, expiresInMs: Math.max(0, row.until - clock()) };
    } catch {
      remove(session, row);
      throw problem("Couldn’t start Google sign-in. Check your default browser and try again.", 503);
    }
  }

  function poll({ project, id, session }) {
    const row = sessions.get(session);
    if (!matches(row, { project, id }) || !current(session, row)) throw expired();
    if (row.error) {
      remove(session, row);
      throw row.error;
    }
    return row.grant ? { state: "ready", ...row.grant } : { state: "waiting" };
  }

  async function refresh({ client, refreshToken, scope }) {
    if (!token(refreshToken)) throw problem("Reconnect your Google account to sync.");
    const data = await exchange(client, { grant_type: "refresh_token", refresh_token: refreshToken }, scope);
    return data.access_token;
  }

  return { begin, poll, cancel, refresh };
}
