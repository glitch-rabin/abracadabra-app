// Pages an agent made, and the internet (server/made-pages.mjs).
// A page an agent hands over is shown in a locked frame. It could still load a script or a picture from any
// https address, and an address can carry whatever the agent put into the page: a way out with no yes from you.
// - A new machine: such a page loads nothing from the internet. The app's own page can allow one page; the
//   allowance is for that page as it is, so a page that changed asks again.
// - A machine that ran the app before this existed is not changed: its pages load over https as they always did.
// Run with: npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";
import { wantsInternet } from "../made-pages.mjs";
import { defaultConfig } from "../defaults.mjs";

const servers = [];
after(async () => {
  for (const s of servers) await s.stop();
});
const start = async (config = {}) => {
  // Started as a machine from before the guard: what a check's config does not say is as it always was.
  const s = await startServer({ config, legacy: true, agents: (dir) => [fakeAgent("maker", path.join(dir, "maker.jsonl"))] });
  servers.push(s);
  return s;
};

const ONLINE = '<!doctype html><html><head><title>Chart</title><script src="https://cdn.example/chart.js"></script></head><body><h1>Sales</h1></body></html>';
const ALONE = '<!doctype html><html><head><title>Plan</title><style>h1{color:red}</style></head><body><h1>Plan</h1><a href="https://example.com/">a link is not a load</a></body></html>';

/** A page in a chat's own folder, written the way an agent program writes one. Gives back its address. */
async function pageIn(s, html) {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "make page: Chart", to: ["maker"] });
  const answer = await s.answerFrom(room, "maker");
  fs.writeFileSync(answer.files[0], html);
  return { file: answer.files[0], src: `/api/rooms/${room}/artifact?path=${encodeURIComponent(answer.files[0])}` };
}
const rulesOf = async (s, src) => (await fetch(s.base + src)).headers.get("content-security-policy");

test("which pages want the internet: one that loads something from an address, not one that only links", () => {
  assert.equal(wantsInternet(ONLINE), true);
  assert.equal(wantsInternet(ALONE), false);
  assert.equal(wantsInternet('<link rel="stylesheet" href="https://fonts.example/css">'), true);
  assert.equal(wantsInternet('<script type="importmap">{"imports":{"three":"https://esm.example/three.js"}}</script>'), true);
  // What a yes could not unblock anyway is not asked about: plain http, an address without "https:", a frame.
  assert.equal(wantsInternet("<img src=//cdn.example/a.png>"), false);
  assert.equal(wantsInternet('<img src="http://cdn.example/a.png">'), false);
  assert.equal(wantsInternet('<iframe src="https://example.com/"></iframe>'), false);
  assert.equal(wantsInternet('<p>How to import your data: <a href="https://example.com/">read this</a></p>'), false);
  assert.equal(wantsInternet("<style>body{background:url('https://cdn.example/a.png')}</style>"), true);
  assert.equal(wantsInternet('<style>@import "https://cdn.example/a.css";</style>'), true);
  assert.equal(wantsInternet('<script type="module">import { x } from "https://esm.example/x.js";</script>'), true);
  assert.equal(wantsInternet('<img src="data:image/png;base64,AAAA"><p>https://example.com is only text</p>'), false);
});

test("a page built to keep the check busy cannot: a megabyte of it is read in a blink", () => {
  const size = 1_000_000;
  const shapes = {
    "a tag that never closes": "<img src=" + " ".repeat(size),
    "an address that never comes": "url(" + " ".repeat(size),
    "tags without an end": "<img ".repeat(size / 5),
    "imports without an end": "import ".repeat(size / 7),
    "an attribute that never gets its sign": "<img src" + " ".repeat(size) + ">",
  };
  for (const [name, text] of Object.entries(shapes)) {
    const began = performance.now();
    assert.equal(wantsInternet(text), false, name);
    assert.ok(performance.now() - began < 500, `${name}: took ${Math.round(performance.now() - began)} ms`);
  }
});

test("the app comes with the guard on; a config file that says nothing keeps things as they were", () => {
  assert.equal(defaultConfig().pagesFromInternet, "ask");
});

test("a machine from before: a page loads over https as it always did, and nothing asks", async () => {
  const s = await start();
  const { src } = await pageIn(s, ONLINE);
  const rules = await rulesOf(s, src);
  assert.match(rules, /script-src 'unsafe-inline' https:/);
  assert.match(rules, /img-src data: blob: https:/);
  assert.equal((await s.get("/api/state")).body.pagesAsk, false);
  const said = (await s.get(`${src}&internet`)).body;
  assert.deepEqual({ ask: said.ask, allowed: said.allowed }, { ask: false, allowed: true });
  // The app's own page keeps its rules to the letter.
  assert.doesNotMatch((await fetch(`${s.base}/`)).headers.get("content-security-policy"), /frame-src/);
});

test("a new machine: a page loads nothing from the internet until the app's own page allows that page", async () => {
  const s = await start({ pagesFromInternet: "ask" });
  assert.equal((await s.get("/api/state")).body.pagesAsk, true);
  const { file, src } = await pageIn(s, ONLINE);

  // Locked as before, and now without any address to load from. What the page carries inside itself still works.
  const before = await rulesOf(s, src);
  assert.doesNotMatch(before, /https:|http:/);
  assert.equal((await fetch(s.base + src)).headers.get("x-dns-prefetch-control"), "off", "it does not even look up a name");
  assert.match(before, /(^|; )sandbox allow-scripts(;|$)/);
  assert.match(before, /script-src 'unsafe-inline'(;|$)/);
  assert.match(before, /img-src data: blob:(;|$)/);
  assert.match(before, /connect-src 'none'/);

  // The app's page asks what the page wants, and is told.
  const asked = (await s.get(`${src}&internet`)).body;
  assert.equal(asked.ask, true);
  assert.equal(asked.wants, true);
  assert.equal(asked.allowed, false);
  assert.match(asked.id, /^[0-9a-f]{64}$/);

  // Only the app's own page may allow it: not a caller without the pass, not the phone, not a made-up page.
  const bare = await fetch(`${s.base}/api/pages-internet`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: asked.id }) });
  assert.equal(bare.status, 403);
  const phone = await fetch(`${s.base}/api/pages-internet`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: s.pass, "X-Abracadabra-Client": "phone" }, body: JSON.stringify({ id: asked.id }) });
  assert.equal(phone.status, 403);
  assert.equal((await s.post("/api/pages-internet", { id: "0".repeat(64) })).status, 404);
  assert.doesNotMatch(await rulesOf(s, src), /https:/);

  // Allowed: this page loads over https again, as pages always did.
  assert.equal((await s.post("/api/pages-internet", { id: asked.id })).status, 200);
  assert.match(await rulesOf(s, src), /script-src 'unsafe-inline' https:/);
  assert.equal((await s.get(`${src}&internet`)).body.allowed, true);

  // The phone's own page is told the same: closed there, and no page it could name to allow.
  const told = await fetch(`${s.base + src}${src.includes("?") ? "&" : "?"}internet`, { headers: { Cookie: s.pass, "X-Abracadabra-Client": "phone" } }).then((res) => res.json());
  assert.deepEqual([told.allowed, told.onMac, told.id], [false, true, ""]);
  // On the phone's link the page stays closed: a yes is given on this Mac, for this Mac.
  assert.doesNotMatch((await fetch(s.base + src, { headers: { "X-Abracadabra-Client": "phone" } })).headers.get("content-security-policy"), /https:/);

  // The yes is kept over a restart.
  await s.restart();
  assert.match(await rulesOf(s, src), /script-src 'unsafe-inline' https:/);

  // The yes is for this page at this address. The same page under another name, or reached with something
  // extra in its address, is not let through: a page can read its own address, and could pass it on.
  const copy = path.join(path.dirname(file), "what-the-agent-wants-out.html");
  fs.copyFileSync(file, copy);
  assert.doesNotMatch(await rulesOf(s, src.replace(encodeURIComponent(file), encodeURIComponent(copy))), /https:/);
  assert.doesNotMatch(await rulesOf(s, `${src}&carried=what-the-page-holds`), /https:/);
  assert.match(await rulesOf(s, src), /script-src 'unsafe-inline' https:/);

  // A page that changed is a new page: it asks again.
  fs.writeFileSync(file, ONLINE.replace("chart.js", "other.js"));
  assert.doesNotMatch(await rulesOf(s, src), /https:/);
  assert.equal((await s.get(`${src}&internet`)).body.allowed, false);
});

test("a new machine: a page that carries all it needs is not asked about", async () => {
  const s = await start({ pagesFromInternet: "ask" });
  const { src } = await pageIn(s, ALONE);
  const said = (await s.get(`${src}&internet`)).body;
  assert.equal(said.wants, false);
  assert.equal(said.allowed, false);
});

test("a new machine: a made page cannot move its frame to another site", async () => {
  const s = await start({ pagesFromInternet: "ask" });
  // The app's own page says which addresses a frame inside it may hold: only the app's own.
  assert.match((await fetch(`${s.base}/`)).headers.get("content-security-policy"), /(^|; )frame-src 'self'(;|$)/);
});

test("a new machine: the guard holds on every address a made page is served from", async () => {
  const says = ["Here.", "", "```html", "<!doctype html>", '<html><head><title>Block</title><script src="https://cdn.example/x.js"></script></head><body><h1>Hi</h1></body></html>', "```"].join("\n");
  const s = await startServer({ config: { pagesFromInternet: "ask" }, agents: (dir) => [fakeAgent("maker", path.join(dir, "maker.jsonl")), fakeAgent("writer", path.join(dir, "writer.jsonl"), { says })] });
  servers.push(s);

  // A whole page in a code block of an answer.
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "A page please.", to: ["writer"] });
  const answer = await s.answerFrom(room, "writer");
  const block = `/api/rooms/${room}/messages/${answer.id}/page`;
  assert.doesNotMatch(await rulesOf(s, block), /https:/);
  const asked = (await s.get(`${block}?internet`)).body;
  assert.deepEqual({ wants: asked.wants, allowed: asked.allowed }, { wants: true, allowed: false });
  assert.equal((await s.post("/api/pages-internet", { id: asked.id })).status, 200);
  assert.match(await rulesOf(s, block), /script-src 'unsafe-inline' https:/);

  // The same file through the project's own address: a yes for one address is not a yes for the other.
  const { file, src } = await pageIn(s, ONLINE);
  const project = (await s.get("/api/state")).body.rooms.find((one) => src.includes(one.id)).project;
  const wall = `/api/projects/${project}/artifact?path=${encodeURIComponent(file)}`;
  assert.equal((await s.post("/api/pages-internet", { id: (await s.get(`${src}&internet`)).body.id })).status, 200);
  assert.match(await rulesOf(s, src), /https:/);
  assert.doesNotMatch(await rulesOf(s, wall), /https:/);
});

test("a setting that is there but misspelt keeps the guard on, never off", async () => {
  for (const value of ["off", "Ask", false]) {
    const s = await start({ pagesFromInternet: value });
    assert.equal((await s.get("/api/state")).body.pagesAsk, true, JSON.stringify(value));
  }
  const open = await start({ pagesFromInternet: "always" });
  assert.equal((await open.get("/api/state")).body.pagesAsk, false);
});
