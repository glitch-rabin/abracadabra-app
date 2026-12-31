// Who the server answers (server/pass.mjs, and the gate in server/index.mjs).
// 127.0.0.1 is reached by every account and every program on this Mac. The app answers one person: whoever can
// read the data folder's secret. That person's own programs make a launch link out of it, the link works once,
// and the browser that opened it is handed the page's pass.
// - Without a pass there is nothing to read, to hear or to change. Two addresses are open: "is the app here", and
//   the two a sign-in comes back to from another site.
// - A machine from before (a config file under the app's old name) stays as it was until its config says otherwise.
// "Somebody else" in here is a program that names no pass: an empty Cookie (see helpers.mjs).
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";
import { createHmac } from "node:crypto";
import { Passes, launchLink, passFile, whoRuns } from "../pass.mjs";
import { keep, comeBack as resumePage, mediaURL, eventsURL } from "../../web/ui/come-back.js";
import { defaultConfig } from "../defaults.mjs";
import { OLD_CONFIG_SETTING, resolveSetup } from "../setup.mjs";

let s;
let room;
let project;
let kept; // a text file in the chat's project folder
before(async () => {
  s = await startServer({ agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"))] });
  room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "A private word", to: ["helper"] });
  await s.answerFrom(room, "helper");
  const state = (await s.get("/api/state")).body;
  project = state.rooms.find((one) => one.id === room).project;
  kept = path.join(state.projects.find((one) => one.id === project).folder.replace(/^~/, os.homedir()), "notes.txt");
  fs.writeFileSync(kept, "private file");
});
after(async () => {
  await s?.stop();
});

/** Read as somebody else on this Mac: no pass. Anything else a program could say about itself may be given. */
const stranger = (address, headers = {}, options = {}) => fetch(new URL(address, s.base), { redirect: "manual", ...options, headers: { Cookie: "", ...headers } });

test("the app comes with it: only its owner is answered", () => {
  assert.equal(defaultConfig().localAccess, "owner");
});

test("somebody else on this Mac reads nothing: no chat, no file, no list, no stream, no page of the app", async () => {
  const file = `/api/rooms/${room}/file?path=${encodeURIComponent(kept)}`;
  assert.equal((await fetch(s.base + file)).status, 200, "the owner reads it, so it is there to be refused");
  for (const address of ["/api/state", "/api/parts", `/api/rooms/${room}/messages`, file, `/api/projects/${project}`, "/api/about", "/api/memory/notes", "/api/search?q=private", "/api/events", "/api/phone", "/api/studio", "/api/socials", "/api/version", "/api/connectors", "/api/no-such-address"]) {
    const got = await stranger(address);
    assert.equal(got.status, 401, address);
    const said = await got.text();
    assert.deepEqual(JSON.parse(said), { error: "This window is not signed in to abracadabra. Open the app again." }, address);
    assert.equal(got.headers.get("set-cookie"), null, `${address} hands out no pass`);
  }
  for (const address of ["/", "/index.html", "/app.js", "/classic/index.html", "/no-such-page"]) {
    const got = await stranger(address);
    assert.equal(got.status, 401, address);
    assert.equal(got.headers.get("set-cookie"), null, `${address} hands out no pass`);
    const page = await got.text();
    assert.match(page, /Open abracadabra from this Mac/);
    assert.match(page, /npm run open/, "it says how to get in");
  }
});

test("nothing a program says about itself takes the place of a pass", async () => {
  const port = new URL(s.base).port;
  for (const headers of [
    { "Sec-Fetch-Site": "same-origin" }, // how a page from before passes used to get one
    { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "navigate" },
    { Origin: s.base, Referer: `${s.base}/` },
    { "x-abracadabra-client": "phone" },
    { "x-abracadabra-client": "desktop" },
    { Cookie: `abracadabra-pass-${port}=${"0".repeat(64)}` },
    { Cookie: `abracadabra-link-${port}=${"0".repeat(64)}` },
    { Authorization: `Bearer ${"0".repeat(64)}` },
  ]) {
    const got = await stranger("/api/state", headers);
    assert.equal(got.status, 401, JSON.stringify(headers));
    assert.equal(got.headers.get("set-cookie"), null, JSON.stringify(headers));
    const change = await stranger("/api/projects", { "Content-Type": "application/json", ...headers }, { method: "POST", body: '{"name":"From outside"}' });
    assert.equal(change.status, 403, JSON.stringify(headers));
  }
  assert.equal((await s.get("/api/state")).body.projects.some((one) => one.name === "From outside"), false);
});

test("two addresses are open to anyone, and say nothing: is the app here, and a sign-in that comes back", async () => {
  const health = await stranger("/api/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { app: "abracadabra" });
  assert.equal((await stranger("/api/health", { "Content-Type": "application/json" }, { method: "POST", body: "{}" })).status, 403, "it is only to be read");
  // Nothing in this app started this sign-in: what comes back for it is refused, in words, with no pass.
  for (const address of ["/api/x-signin?state=made-up&code=made-up", "/api/socials-connected?state=made-up"]) {
    const back = await stranger(address, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate" });
    assert.equal(back.status, 400, address);
    assert.equal(back.headers.get("set-cookie"), null, address);
    assert.match(await back.text(), /Not (signed in|connected)/);
  }
  assert.equal((await stranger("/api/x-signin", { "Content-Type": "application/json" }, { method: "POST", body: "{}" })).status, 403, "starting one is the owner's");
});

test("a cookie sent to a different port cannot read, change, listen or renew a session", async () => {
  const response = await stranger(launchLink(s.base, s.home));
  const cookie = response.headers.get("set-cookie").split(";")[0];
  for (const address of ["/api/state", "/api/events", "/api/wallpaper", `/api/rooms/${room}/file?path=${encodeURIComponent(kept)}`]) {
    assert.equal(await httpRequest(address, cookie), 401, address);
  }
  assert.equal(await httpRequest("/api/projects", cookie, { method: "POST" }), 403);
});

// Send exactly what another port could receive, without the helpers' sign-in.
function httpRequest(address, cookie, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(s.base + address, { ...options, headers: { Cookie: cookie, "Content-Type": "application/json" } }, res => {
      res.destroy();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
}

test("a listening program that names a run without proof never sees an answer", async () => {
  keep({ made: Date.now(), key: "1".repeat(64) });
  const realFetch = globalThis.fetch;
  const asked = [];
  try {
    globalThis.fetch = async (address) => {
      asked.push(address);
      return Response.json({ app: "abracadabra", run: "0".repeat(32), restart: "0".repeat(64) });
    };
    assert.equal(await resumePage(), false);
    assert.equal(asked.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a launch link opens the app once, for the person who can read the data folder", async () => {
  const link = launchLink(s.base, s.home, { to: "/?tab=chats" });
  const first = await stranger(link);
  assert.equal(first.status, 303);
  assert.equal(first.headers.get("location").split("#")[0], "/?tab=chats");
  assert.match(first.headers.get("location"), /#abra=[a-f0-9]{64}\.[a-f0-9]{64}\.[a-f0-9]{64}$/);
  const cookie = first.headers.get("set-cookie");
  assert.match(cookie, /^abracadabra-pass-\d+=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=2592000$/);
  assert.equal((await stranger("/api/state", { Cookie: cookie.split(";")[0] })).status, 200);
  // Seen later (in a history, a log, over a shoulder) it is worth nothing.
  const again = await stranger(link);
  assert.equal(again.status, 401);
  assert.equal(again.headers.get("set-cookie"), null);
  // It lands in the app and nowhere else.
  for (const away of ["https://elsewhere.example/", "//elsewhere.example/", "/\\elsewhere.example/", "/\t/elsewhere.example/", "/\n/elsewhere.example/", "/.//elsewhere.example/", "javascript:alert(1)"]) {
    assert.equal((await stranger(launchLink(s.base, s.home, { to: away }))).headers.get("location").split("#")[0], "/", JSON.stringify(away));
  }
  // Whoever sees a link that was not used yet cannot send its owner to another page with it.
  const moved = new URL(launchLink(s.base, s.home));
  moved.searchParams.set("to", "/?tab=settings");
  assert.equal((await stranger(moved.href)).status, 401);
  // A page that is used stays signed in: the browser is handed the same pass for longer. Its other files hand out none.
  assert.equal((await stranger("/", { Cookie: cookie.split(";")[0] })).headers.get("set-cookie"), cookie);
  assert.equal((await stranger("/app.js", { Cookie: cookie.split(";")[0] })).headers.get("set-cookie"), null);
  // The same with everything the page asks: a window that is never reloaded is not signed out after a month of use.
  assert.equal((await stranger("/api/state", { Cookie: cookie.split(";")[0] })).headers.get("set-cookie"), cookie);
  const said = await stranger(`/api/rooms/${room}/messages`, { Cookie: cookie.split(";")[0], "Content-Type": "application/json" }, { method: "POST", body: JSON.stringify({ text: "Still here.", to: [] }) });
  assert.deepEqual([said.status, said.headers.get("set-cookie")], [200, cookie]);
  // Who carries no pass is handed none, whatever is asked.
  for (const address of ["/", "/api/state", "/api/health", "/api/events"]) assert.equal((await stranger(address)).headers.get("set-cookie"), null, address);
});

test("the stream and a made page each get only their own read", async () => {
  const response = await stranger(launchLink(s.base, s.home, { to: "/?tab=chats#the-room" }));
  const location = response.headers.get("location");
  assert.ok(location.startsWith("/?tab=chats#abra=") && location.endsWith("#the-room"));
  const [page, events, media] = location.split("#")[1].slice(5).split(".");
  const bare = { Cookie: s.pass, "X-Abracadabra-Page": "" };
  const stream = await stranger("/api/events?listen=" + events, bare);
  assert.equal(stream.status, 200);
  await stream.body.cancel();
  assert.equal((await stranger("/api/events?listen=" + media, bare)).status, 401);
  assert.equal((await stranger("/api/state?view=" + media, bare)).status, 401);
  assert.equal((await stranger("/api/state", { ...bare, "X-Abracadabra-Page": events })).status, 401);
  assert.equal((await stranger("/api/state", { ...bare, "X-Abracadabra-Page": page })).status, 200);
  const file = path.join(path.dirname(kept), "shown.html");
  fs.writeFileSync(file, "<!doctype html><p>Hello</p>");
  const address = `/api/rooms/${room}/artifact?path=${encodeURIComponent(file)}`;
  const preview = await stranger(address + "&view=" + media, bare);
  assert.equal(preview.status, 307);
  const one = preview.headers.get("location");
  assert.ok(one.startsWith(address + "&item=") && ![page, events, media].some(secret => one.includes(secret)));
  const shown = await stranger(one, bare);
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get("referrer-policy"), "no-referrer");
  assert.equal((await stranger(one.replace("shown.html", "other.html"), bare)).status, 401);
});

test("a link that is old, not yet due, made up, made for another folder, or made before the server started does not open", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-link-"));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "abra-link-"));
  try {
    let clock = 1_800_000_000_000;
    const passes = new Passes(passFile(dir), 4999, { now: () => clock });
    new Passes(passFile(other), 4999, { now: () => clock });
    const mark = (home, at, port = 4999) => launchLink(`http://127.0.0.1:${port}`, home, { now: at }).split("/").pop();
    assert.equal(passes.enter(mark(dir, clock)), true);
    assert.equal(passes.enter(mark(dir, clock - 1)), false, "made before this server started: it may have been used on the one before");
    assert.equal(passes.enter(mark(other, clock)), false, "another folder's secret");
    assert.equal(passes.enter(mark(dir, clock, 4998)), false, "made for another port: whoever has that one cannot use it here");
    assert.equal(passes.enter(mark(dir, clock + 60_000)), false, "from the future");
    const late = mark(dir, clock);
    const [at, word, proof] = mark(dir, clock).split(".");
    clock += 121_000;
    assert.equal(passes.enter(late), false, "two minutes are over");
    assert.equal(passes.enter(`${clock.toString(36)}.${word}.${proof}`), false, "its date cannot be moved");
    for (const wrong of ["", "x", `${at}.${word}`, `${at}.${word}.${"0".repeat(64)}`, null, undefined]) assert.equal(passes.enter(wrong), false, String(wrong));
    assert.equal(launchLink("http://127.0.0.1:4999", path.join(dir, "nothing-here")), "", "no secret to read, no link");
    // A pass from a time when anyone was handed one does not let its owner in now.
    assert.notEqual(new Passes(passFile(dir), 4999, { locked: false }).pagePass, passes.pagePass);
    assert.notEqual(passes.phonePass, passes.pagePass);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(other, { recursive: true, force: true });
  }
});

test("a program that opens the app can tell its own copy from anything else on the port", async () => {
  assert.equal(await whoRuns(s.base, s.home), "ours");
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "abra-other-"));
  // Something else answers on the port, and says it is the app.
  const liar = http.createServer((req, res) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ app: "abracadabra", proof: "0".repeat(64) })));
  await new Promise((done) => liar.listen(0, "127.0.0.1", done));
  // And one that hands the question on to the real app, and gives its answer as its own.
  const between = http.createServer(async (req, res) => res.end(await (await fetch(s.base + req.url)).text()));
  await new Promise((done) => between.listen(0, "127.0.0.1", done));
  try {
    new Passes(passFile(other), 1);
    assert.equal(await whoRuns(s.base, other), "other", "the app, on another data folder");
    assert.equal(await whoRuns(`http://127.0.0.1:${liar.address().port}`, s.home), "other");
    assert.equal(await whoRuns(`http://127.0.0.1:${between.address().port}`, s.home), "other", "the answer names the port it was given for");
    assert.equal(await whoRuns("http://127.0.0.1:1", s.home), "");
  } finally {
    liar.close();
    between.close();
    fs.rmSync(other, { recursive: true, force: true });
  }
});

/** The first thing the server tells a page that listens. */
async function greeting(headers) {
  const stop = new AbortController();
  const res = await stranger("/api/events", headers, { signal: stop.signal });
  let said = "";
  const text = new TextDecoder();
  for await (const chunk of res.body) if ((said += text.decode(chunk)).includes("\n\n")) break;
  stop.abort();
  return JSON.parse(/^data: (.*)$/m.exec(said)[1]);
}
const answerTo = (run, key) => createHmac("sha256", key).update(`again\u0000${run}`).digest("hex");
const runNow = async () => (await (await stranger(`/api/health?word=${"0".repeat(32)}`)).json()).run;
const comeBack = (body, headers = {}) => stranger("/api/again", { "Content-Type": "application/json", ...headers }, { method: "POST", body: JSON.stringify(body) });

test("a pass is good for one run of the server: what somebody on the port caught in between opens nothing, and an open page comes back in", async () => {
  const pass = s.pass;
  const { again } = await greeting({ Cookie: pass });
  assert.match(again.key, /^[0-9a-f]{64}$/);
  const before = await runNow();
  await s.restart();
  // While the app was down anything could listen there, and the browser hands it the pass.
  assert.equal((await stranger("/api/state", { Cookie: pass })).status, 401);
  assert.equal((await stranger("/api/projects", { Cookie: pass, "Content-Type": "application/json" }, { method: "POST", body: '{"name":"From a stranger"}' })).status, 403);
  const run = await runNow();
  assert.notEqual(run, before);
  // What the page said to somebody in between (its answer to another name) is no answer here, and neither is a key
  // somebody made up, one of another day than it says, or none.
  for (const body of [{ made: again.made, answer: answerTo(before, again.key) }, { made: again.made, answer: answerTo(run, "0".repeat(64)) }, { made: again.made - 1, answer: answerTo(run, again.key) }, { made: again.made }, {}]) {
    const got = await comeBack(body);
    assert.deepEqual([got.status, got.headers.get("set-cookie")], [401, null], JSON.stringify(body));
  }
  const right = { made: again.made, answer: answerTo(run, again.key) };
  assert.equal((await comeBack(right, { "Sec-Fetch-Site": "cross-site" })).status, 403, "never for another site");
  assert.equal((await comeBack(right, { "x-abracadabra-client": "phone" })).headers.get("set-cookie"), null, "nor for a phone");
  const back = await comeBack(right);
  assert.equal(back.status, 200);
  const cookie = back.headers.get("set-cookie").split(";")[0];
  assert.notEqual(cookie, pass);
  const { browser } = await back.json();
  assert.equal((await stranger("/api/state", { Cookie: cookie, "X-Abracadabra-Page": browser.page })).status, 200);
  keep(again);
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = (address, options) => realFetch(s.base + address, { ...options, headers: { Cookie: "", ...options.headers } });
    assert.equal(await resumePage(), true, "the open page verifies the new run and gets fresh passes");
    assert.equal(eventsURL(), "/api/events?listen=" + browser.events);
    assert.equal(mediaURL("/api/wallpaper?v=1#start"), "/api/wallpaper?v=1&view=" + browser.media + "#start");
    assert.equal(mediaURL("https://elsewhere.example/a.png"), "https://elsewhere.example/a.png");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the way back in is for an owner's page of the last thirty days, on its own port", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-again-"));
  try {
    let clock = 1_800_000_000_000;
    const now = () => clock;
    const { made, key } = new Passes(passFile(dir), 4999, { now }).againKey();
    const next = new Passes(passFile(dir), 4999, { now });
    assert.equal(next.again(made, answerTo(next.run, key)), true);
    const elsewhere = new Passes(passFile(dir), 4998, { now });
    assert.equal(elsewhere.again(made, answerTo(elsewhere.run, key)), false, "another port");
    clock += 30 * 24 * 3600_000 + 1;
    assert.equal(next.again(made, answerTo(next.run, key)), false, "too long ago");
    clock = made - 1;
    assert.equal(next.again(made, answerTo(next.run, key)), false, "from the future");
    // Everyone is signed out at once by taking the secret away: the next start makes another.
    fs.rmSync(passFile(dir));
    clock = made;
    const fresh = new Passes(passFile(dir), 4999, { now });
    assert.equal(fresh.again(made, answerTo(fresh.run, key)), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a whole config file that does not name it gets it; a machine from before keeps what it had, until it says owner", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-setup-"));
  const asked = (name, config) => {
    fs.writeFileSync(path.join(dir, "c.json"), JSON.stringify(config));
    return resolveSetup({ root: dir, env: { [name]: path.join(dir, "c.json"), ABRACADABRA_HOME: dir } }).config.localAccess;
  };
  try {
    assert.equal(asked("ABRACADABRA_CONFIG", { agents: [] }), "owner");
    assert.equal(asked(OLD_CONFIG_SETTING, { agents: [] }), undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const before = await startServer({ legacy: true });
  const said = await startServer({ legacy: true, config: { localAccess: "owner" } });
  const misspelt = await startServer({ config: { localAccess: "Open" } });
  try {
    const page = await fetch(`${before.base}/`, { headers: { Cookie: "" } });
    assert.equal(page.status, 200, "as it was: the page opens");
    assert.match(page.headers.get("set-cookie"), /SameSite=Strict$/, "and is handed its pass");
    assert.equal((await fetch(`${before.base}/api/state`, { headers: { Cookie: "" } })).status, 200, "and a program may read");
    assert.equal((await fetch(`${before.base}/api/again`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: "" }, body: "{}" })).status, 403, "its pages need no way back in, so there is none");
    assert.equal((await fetch(`${before.base}/api/projects`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 403, "changing took a pass before, too");
    for (const locked of [said, misspelt]) assert.equal((await fetch(`${locked.base}/api/state`, { headers: { Cookie: "" } })).status, 401);
    // The pass that was handed to anyone does not open the app any more once the owner's setting is on.
    assert.notEqual(before.pass.split("=")[1], said.pass.split("=")[1]);
  } finally {
    await Promise.all([before.stop(), said.stop(), misspelt.stop()]);
  }
});
