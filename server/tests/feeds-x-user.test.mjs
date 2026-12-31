// Your own bookmarks on X, as a column of the Socials deck (server/feeds-x-user.mjs, server/feeds.mjs).
// - X hands a user's bookmarks only to an app the user signed in to: so the deck has a sign-in with X of its
//   own (OAuth 2.0 with PKCE). The browser goes to X and comes back to one address of this server.
// - The sign-in is kept in the Mac's Keychain: in no file, no log and no answer. Its refresh token changes with
//   every use, and the new one is written down before anything else.
// - Reading your bookmarks costs money at X like any read: it is counted in the same sum for the day.
// Checked on private servers against a stand-in for X on this Mac, with a stand-in for the Keychain: nothing
// goes online, nobody is signed in anywhere, nothing is billed.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { startServer, fakeKeychain, listen } from "./helpers.mjs";
import { fakeX, BOOKMARKS } from "./fake-x.mjs";
import { fakeScrapeCreators } from "./fake-scrapecreators.mjs";
import { Feeds } from "../feeds.mjs";

const X_KEY = "stand-in-token-0001";
const SC_KEY = "stand-in-key-0001";
const CLIENT = "stand-in-client-0001";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let x;
let sc;
let keychain;
let own;

before(async () => {
  x = await fakeX({ key: X_KEY });
  sc = await fakeScrapeCreators({ key: SC_KEY });
});
after(async () => {
  await x?.stop();
  await sc?.stop();
});
// Every check has a server and a Keychain of its own: a sign-in is not something to share between checks.
beforeEach(async () => {
  await own?.stop();
  Object.assign(x.control, { key: X_KEY, busy: false, capped: false, down: false, newNames: false, slowMs: 0, bookmarks: BOOKMARKS, denies: false, confidential: false, clientId: CLIENT, user: { id: "777", name: "Sam", username: "samdesk_" } });
  x.signin.revoke();
  keychain = fakeKeychain();
  own = await start();
  x.calls.length = 0;
});
after(() => own?.stop());

const start = () => startServer({ config: { feeds: { x: { base: x.base, site: x.site }, scrapecreators: { base: sc.base } } }, env: { X_BEARER_TOKEN: X_KEY, SCRAPECREATORS_API_KEY: SC_KEY, ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool } });
const about = async () => (await own.get("/api/feeds")).body;
const sourceOf = async () => (await about()).sources["x-user"];
const add = async (fields) => (await own.post("/api/feeds-columns", fields)).body.column;
const refresh = (id, body = {}) => own.post(`/api/feeds-columns/${id}/refresh`, body);
const callback = () => `${own.base}/api/x-signin`;
const name = (client = CLIENT) => own.post("/api/x-signin/client", { client });
/** What a browser sends when another site sent it here. */
const FROM_X = { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };

/**
 * Signs in the way it goes for real: the page asks where to send the browser, X's page (the stand-in) sends it
 * back, and the browser opens that address. Gives what was asked for, where X sent the browser, and the page
 * the browser ends on.
 */
async function signIn() {
  const asked = await own.post("/api/x-signin", {});
  const there = await fetch(asked.body.url, { redirect: "manual" });
  const back = there.headers.get("location");
  const page = await fetch(back, { headers: FROM_X });
  return { asked, back, status: page.status, html: await page.text(), cookie: page.headers.get("set-cookie") };
}
const tokenCalls = () => x.calls.filter((call) => call.path === "/2/oauth2/token");

test("a column for your bookmarks can be added before anything else: it asks for a sign-in, and the deck says where X is to send the browser back to", async () => {
  assert.deepEqual(await sourceOf(), { state: "client", name: "", callback: callback() });
  const column = await add({ kind: "x-bookmarks" });
  assert.deepEqual([column.kind, column.network, column.title, column.price, column.items], ["x-bookmarks", "x", "Bookmarks", { usd: 0.02 }, []]);
  const read = await refresh(column.id);
  assert.deepEqual([read.status, read.body.error], [400, "Sign in with X first. The column shows the steps."]);
  const early = await own.post("/api/x-signin", {});
  assert.deepEqual([early.status, early.body.error], [400, "Paste your app's Client ID first."]);
  assert.equal(x.calls.length, 0, "X was not asked for anything");
});

test("the app's Client ID is kept as you paste it; what does not look like one is not, and none at all takes it away", async () => {
  for (const client of ["two words", "short", "x".repeat(121), 7]) {
    const wrong = await name(client);
    assert.deepEqual([wrong.status, wrong.body.error], [400, "That does not look like a Client ID. Copy it again from your app's Keys and tokens."], String(client));
  }
  const kept = await name(`  ${CLIENT}  `);
  assert.deepEqual([kept.status, kept.body.sources["x-user"]], [200, { state: "signin", name: "", callback: callback() }]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(own.home, "feeds.json"), "utf8")).xUser.client, CLIENT, "a Client ID is no secret: it is written down with the deck");
  assert.equal((await name("")).body.sources["x-user"].state, "client");
});

test("signing in: the browser is sent to X with the app's Client ID, this app's own address to come back to, the permissions to read and no more, a state and a challenge; the code X hands back is exchanged with the verifier, and the deck knows who signed in", async () => {
  await name();
  const live = listen(own);
  try {
    const { asked, back, status, html, cookie } = await signIn();
    const url = new URL(asked.body.url);
    const sent = Object.fromEntries(url.searchParams);
    assert.equal(url.origin + url.pathname, `${x.site}/i/oauth2/authorize`);
    assert.deepEqual({ ...sent, state: "", code_challenge: "" }, { response_type: "code", client_id: CLIENT, redirect_uri: callback(), scope: "tweet.read users.read bookmark.read offline.access", state: "", code_challenge: "", code_challenge_method: "S256" });
    assert.ok(sent.state.length >= 40 && /^[A-Za-z0-9_-]{43}$/.test(sent.code_challenge), "a state nobody can guess, and a challenge");
    assert.ok(back.startsWith(`${callback()}?state=${sent.state}&code=`), "X sends the browser back here");

    assert.equal(status, 200);
    assert.match(html, /<h1>Signed in to X as @samdesk_<\/h1>/);
    assert.match(html, /You can close this tab/);
    assert.equal(cookie, null, "the browser that comes from X is not handed the page's pass");

    const [exchange] = tokenCalls();
    assert.deepEqual({ ...exchange.form, code: "", code_verifier: "" }, { grant_type: "authorization_code", code: "", redirect_uri: callback(), code_verifier: "", client_id: CLIENT });
    assert.equal(createHash("sha256").update(exchange.form.code_verifier).digest("base64url"), sent.code_challenge, "the verifier is the one the challenge was made of");
    assert.deepEqual(x.calls.at(-1).path, "/2/users/me", "then X is asked who signed in");

    assert.deepEqual(await sourceOf(), { state: "ready", name: "samdesk_", callback: callback() });
    for (let tries = 0; tries < 80 && !live.heard().some((event) => event.type === "feeds" && event.data.sources?.["x-user"]?.state === "ready"); tries++) await sleep(25);
    assert.ok(live.heard().some((event) => event.type === "feeds" && event.data.sources?.["x-user"]?.name === "samdesk_"), "the open pages are told");

    // The sign-in is in the Keychain: in no file the app keeps, in no answer and not in the log.
    const tokens = [keychain.get("abracadabra.x-access"), keychain.get("abracadabra.x-refresh")];
    assert.match(tokens[0], /^access-token-\d+$/);
    assert.equal(tokens[1], x.signin.refresh());
    const files = fs.readdirSync(own.home, { recursive: true }).map((one) => path.join(own.home, String(one))).filter((file) => fs.statSync(file).isFile());
    assert.deepEqual(files.filter((file) => tokens.some((token) => fs.readFileSync(file).includes(token))), []);
    const answers = JSON.stringify([asked.body, await about()]) + html + own.said();
    assert.ok(!tokens.some((token) => answers.includes(token)) && !answers.includes(exchange.form.code_verifier));
    assert.equal((await about()).sources.x.spent, 0.01, "asking who signed in is one user read at X's price");
  } finally {
    live.stop();
  }
});

test("an answer that names no sign-in this app started is not taken: a state made up, one used before, or none at all", async () => {
  await name();
  const { back } = await signIn();
  x.calls.length = 0;
  const USED = /<h1>Not signed in<\/h1><p>This sign-in was not started here, or it is used up\. Go back to check and press Sign in with X again\.<\/p>/;
  for (const address of [back, `${callback()}?state=made-up&code=anything`, `${callback()}?code=anything`, `${callback()}?state=`]) {
    const page = await fetch(address, { headers: FROM_X });
    assert.equal(page.status, 400, address.replace(/code=.*/, "code=…"));
    assert.match(await page.text(), USED);
  }
  assert.deepEqual(tokenCalls(), [], "X was not asked to exchange anything");
  assert.equal((await sourceOf()).state, "ready", "and who is signed in stays signed in");
});

test("you say no on X's page: nobody is signed in, and the page the browser ends on says so", async () => {
  await name();
  x.control.denies = true;
  const { status, html } = await signIn();
  assert.equal(status, 400);
  assert.match(html, /<h1>Not signed in<\/h1><p>X did not sign you in: you said no on its page\. Go back to check and press Sign in with X again when you want to\.<\/p>/);
  assert.deepEqual([tokenCalls().length, (await sourceOf()).state, keychain.get("abracadabra.x-refresh")], [0, "signin", ""]);
});

test("X asks for the app's secret, because the app is not set up as a Native App: the page says what to change at X", async () => {
  await name();
  x.control.confidential = true;
  const { status, html } = await signIn();
  assert.equal(status, 400);
  assert.match(html, /<p>X asks for your app's secret\. In X's developer console, set the type of your app to Native App, then press Sign in with X again\.<\/p>/);
  assert.equal((await sourceOf()).state, "signin");
});

test("when the Mac's Keychain does not keep the sign-in, nobody counts as signed in", async () => {
  await name();
  keychain.broken(true);
  const { status, html } = await signIn();
  assert.equal(status, 400);
  assert.match(html, /<p>This Mac's Keychain did not keep the sign-in\. Press Sign in with X again\.<\/p>/);
  assert.deepEqual([(await sourceOf()).state, keychain.get("abracadabra.x-access")], ["signin", ""]);
});

test("your bookmarks are read when you refresh the column: the newest ten, each with its words whole, its author and its numbers, at X's price for your own things", async () => {
  await name();
  await signIn();
  const column = await add({ kind: "x-bookmarks" });
  x.calls.length = 0;
  const read = (await refresh(column.id)).body;
  assert.deepEqual(x.calls.map((call) => [call.path, call.key]), [["/2/users/777/bookmarks", keychain.get("abracadabra.x-access")]]);
  assert.deepEqual(x.calls[0].query, { max_results: "10", expansions: "author_id,attachments.media_keys", "tweet.fields": "created_at,public_metrics,author_id,note_tweet", "user.fields": "name,username,profile_image_url", "media.fields": "type,url,preview_image_url" });
  const [first, second] = read.column.items;
  assert.deepEqual([read.column.items.length, read.column.more], [10, true]);
  assert.deepEqual(
    { ...first, at: "" },
    {
      id: "1991000000000000012",
      network: "x",
      kind: "post",
      url: "https://x.com/staff_engineer/status/1991000000000000012",
      text: "The agent harness matters more than the model. Ours, in 400 lines.",
      at: "",
      author: { name: "Staff engineer", handle: "staff_engineer", avatar: "https://127.0.0.1:9/x/profile_images/9003/face_normal.jpg", url: "https://x.com/staff_engineer" },
      stats: { replies: 210, reposts: 640, likes: 4100, views: 610_000 },
      media: [{ type: "photo", url: "https://127.0.0.1:9/x/media/881.jpg" }],
    },
  );
  assert.equal(second.text, BOOKMARKS[1].note, "a long post comes whole, not cut after its first lines");
  assert.deepEqual([read.column.cost, read.sources.x.spent], [{ usd: 0.013 }, 0.023], "ten posts and three authors at $0.001 each, on top of the cent for the sign-in");

  const more = (await refresh(column.id, { more: true })).body.column;
  assert.equal(x.calls[1].query.pagination_token, "n10");
  assert.deepEqual([more.items.length, new Set(more.items.map((item) => item.id)).size, more.more], [12, 12, false]);
});

test("the access token runs out after two hours: it is renewed with the refresh token, the new refresh token is written down, and the read goes on; after the app starts again the new one is in use", async () => {
  await name();
  await signIn();
  const column = await add({ kind: "x-bookmarks" });
  const old = { access: keychain.get("abracadabra.x-access"), refresh: keychain.get("abracadabra.x-refresh") };
  x.signin.expire();
  x.calls.length = 0;
  const read = await refresh(column.id);
  assert.deepEqual([read.status, read.body.column.items.length], [200, 10]);
  assert.deepEqual(x.calls.map((call) => call.path), ["/2/users/777/bookmarks", "/2/oauth2/token", "/2/users/777/bookmarks"]);
  assert.deepEqual(x.calls[1].form, { grant_type: "refresh_token", refresh_token: old.refresh, client_id: CLIENT });
  const now = { access: keychain.get("abracadabra.x-access"), refresh: keychain.get("abracadabra.x-refresh") };
  assert.deepEqual([now.refresh, x.calls[2].key], [x.signin.refresh(), now.access]);
  assert.ok(now.refresh !== old.refresh && now.access !== old.access);

  await own.restart();
  x.signin.expire();
  x.calls.length = 0;
  assert.equal((await sourceOf()).state, "ready", "who signed in is still signed in");
  assert.equal((await refresh(column.id)).status, 200);
  assert.equal(tokenCalls()[0].form.refresh_token, now.refresh, "the refresh token that was written down is the one that works");
});

test("an access token whose two hours are over is renewed before X is asked, not after X refused it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-check-"));
  let now = Date.parse("2026-11-26T09:00:00Z");
  const env = { X_BEARER_TOKEN: X_KEY, ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool };
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    const feeds = new Feeds({ home: dir, config: { x: { base: x.base, site: x.site }, scrapecreators: { base: sc.base }, callback: "http://127.0.0.1:1/api/x-signin", now: () => now } });
    await feeds.setClient(CLIENT);
    const { url } = await feeds.startSignin();
    const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location"));
    await feeds.finishSignin({ state: back.searchParams.get("state"), code: back.searchParams.get("code") });
    const column = (await feeds.add({ kind: "x-bookmarks" })).column;
    x.calls.length = 0;
    await feeds.refresh(column.id);
    assert.deepEqual(x.calls.map((call) => call.path), ["/2/users/777/bookmarks"], "within its two hours the token is used as it is");
    now += 2 * 3600_000 - 30_000; // half a minute before the two hours are over: too close to count on
    x.calls.length = 0;
    await feeds.refresh(column.id);
    assert.deepEqual(x.calls.map((call) => call.path), ["/2/oauth2/token", "/2/users/777/bookmarks"]);
    x.calls.length = 0;
    await feeds.refresh(column.id);
    assert.deepEqual(x.calls.map((call) => call.path), ["/2/users/777/bookmarks"], "the renewed token has two hours of its own");

    // Only so many sign-ins wait at a time: the ninth one that is started takes the place of the first.
    const stateOf = async () => new URL((await feeds.startSignin()).url).searchParams.get("state");
    const first = await stateOf();
    const second = await stateOf();
    for (let more = 0; more < 7; more++) await stateOf();
    await assert.rejects(() => feeds.finishSignin({ state: first, code: "any" }), /was not started here, or it is used up/);
    await assert.rejects(() => feeds.finishSignin({ state: second, code: "any" }), /X did not take this sign-in: it took too long, or it was used before/, "the second one is still known: X is asked, and X does not know the code");

    // A sign-in that was started and not finished within ten minutes is no longer taken.
    const late = new URL((await fetch((await feeds.startSignin()).url, { redirect: "manual" })).headers.get("location"));
    now += 10 * 60_000 + 1000;
    await assert.rejects(() => feeds.finishSignin({ state: late.searchParams.get("state"), code: late.searchParams.get("code") }), /was not started here, or it is used up/);
  } finally {
    for (const [key, value] of Object.entries(before)) value === undefined ? delete process.env[key] : (process.env[key] = value);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a sign-in X no longer takes, as when you take the app's access away at X: the column says to sign in again, and what it showed stays", async () => {
  await name();
  await signIn();
  const column = await add({ kind: "x-bookmarks" });
  await refresh(column.id);
  x.signin.revoke();
  const read = await refresh(column.id);
  assert.deepEqual([read.status, read.body.error], [401, "Your sign-in with X ran out. Sign in again: the column shows the button."]);
  assert.deepEqual(await sourceOf(), { state: "signin", name: "", callback: callback(), again: true });
  const kept = (await about()).columns.find((one) => one.id === column.id);
  assert.deepEqual([kept.items.length, kept.error], [10, "Your sign-in with X ran out. Sign in again: the column shows the button."]);
  assert.deepEqual([keychain.get("abracadabra.x-access"), keychain.get("abracadabra.x-refresh")], ["", ""], "what no longer works is taken out of the Keychain");
  // Signing in again clears it: the column has nothing to say any more, before it is even read again.
  await signIn();
  assert.deepEqual(await sourceOf(), { state: "ready", name: "samdesk_", callback: callback() });
  assert.equal((await about()).columns.find((one) => one.id === column.id).error, "");
  assert.equal((await refresh(column.id)).status, 200);
});

test("signing out: X is told to forget the sign-in, it is taken out of the Keychain, and the column asks to sign in; the Client ID stays, and so does what the column showed", async () => {
  await name();
  await signIn();
  const column = await add({ kind: "x-bookmarks" });
  await refresh(column.id);
  const refreshToken = keychain.get("abracadabra.x-refresh");
  x.calls.length = 0;
  const out = await own.post("/api/x-signin/out", {});
  assert.deepEqual([out.status, out.body.sources["x-user"]], [200, { state: "signin", name: "", callback: callback() }]);
  assert.deepEqual(x.calls.map((call) => [call.path, call.form]), [["/2/oauth2/revoke", { token: refreshToken, client_id: CLIENT }]]);
  assert.deepEqual([keychain.get("abracadabra.x-access"), keychain.get("abracadabra.x-refresh"), x.signin.refresh()], ["", "", ""]);
  assert.equal(out.body.columns.find((one) => one.id === column.id).items.length, 10);
  // X being away does not keep you signed in here.
  await signIn();
  x.control.down = true;
  assert.equal((await own.post("/api/x-signin/out", {})).body.sources["x-user"].state, "signin");
  assert.equal(keychain.get("abracadabra.x-refresh"), "");
});

test("another Client ID is another app: the sign-in that was there is dropped with it", async () => {
  await name();
  await signIn();
  const other = await name("another-client-0002");
  assert.deepEqual([other.body.sources["x-user"], keychain.get("abracadabra.x-refresh")], [{ state: "signin", name: "", callback: callback() }, ""]);
  await name(CLIENT);
  await signIn();
  // The same one again changes nothing.
  assert.equal((await name(CLIENT)).body.sources["x-user"].state, "ready");
});

test("the limit for a day counts your bookmarks too: a refresh that would pass it is stopped before X is asked", async () => {
  await name();
  await signIn();
  const column = await add({ kind: "x-bookmarks" });
  await own.post("/api/feeds-limit", { usd: 0.02 });
  x.calls.length = 0;
  const stopped = await refresh(column.id);
  assert.deepEqual([stopped.status, stopped.body.error, x.calls.length], [402, "Today's limit for reading X would be passed: $0.01 of $0.02 is spent, and this refresh can cost up to $0.02. Raise the limit to go on.", 0]);
  await own.post("/api/feeds-limit", { usd: 0 });
  assert.equal((await refresh(column.id)).body.error, "Reading X is switched off: the limit for a day is $0.00. Raise it to read X.");
  await own.post("/api/feeds-limit", { usd: 1 });
  assert.equal((await refresh(column.id)).status, 200);
});

test("the address X sends the browser back to is the one address another site may lead to; everything else still only answers its own page, and changing anything takes the page's pass", async () => {
  await name();
  const elsewhere = await fetch(`${own.base}/api/feeds`, { headers: FROM_X });
  assert.equal(elsewhere.status, 403);
  const here = await fetch(`${callback()}?state=nobody&code=nothing`, { headers: FROM_X });
  assert.deepEqual([here.status, here.headers.get("content-type"), here.headers.get("set-cookie")], [400, "text/html; charset=utf-8", null]);
  assert.match(here.headers.get("content-security-policy"), /default-src 'none'/, "the page that answers runs nothing");
  for (const address of ["/api/x-signin", "/api/x-signin/client", "/api/x-signin/out"]) {
    const res = await fetch(own.base + address, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(res.status, 403, address);
  }
  // What is in the address is not written into the page as it came, and neither is what X says.
  const odd = await fetch(`${callback()}?state=${encodeURIComponent("<script>alert(1)</script>")}&error=${encodeURIComponent("<b>x</b>")}`, { headers: FROM_X });
  assert.ok(!/<script>|<b>x/.test(await odd.text()));
  x.control.user = { id: "777", name: "Sam", username: "<i>sam</i>&co" };
  const { status, html } = await signIn();
  assert.equal(status, 200);
  assert.match(html, /<h1>Signed in to X as @&lt;i&gt;sam&lt;\/i&gt;&amp;co<\/h1>/);
});
