// A pass for every caller that changes something, on a machine from before the app answered its owner only (its
// config is under the old name and does not say "localAccess"; the rest is in local-access.test.mjs). There the
// server answers reading to any program on this Mac, as before. Changing something, or spending, takes a pass:
// - the app's own page has one. It gets it when it loads, as a cookie that its scripts cannot read, and it is the
//   same after a restart of the server.
// - each agent's door has one of its own, for its agent in its chat. Only the door's own addresses take it.
// A program without a pass (a script, a command an agent runs) is told so, and nothing happens.
// What this is not: a wall against a program that digs for a pass on purpose. Such a program runs as you and can
// read what you can read.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeKie, png } from "./helpers.mjs";

const KEY = "stand-in-key-0001";
let kie;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  s = await startServer({
    legacy: true,
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl")), fakeAgent("claude", path.join(dir, "claude.jsonl"))],
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15 } },
    env: { KIE_API_KEY: KEY },
  });
});

after(async () => {
  await s?.stop();
  kie?.stop();
});

const JSON_BODY = { "Content-Type": "application/json" };
const NO = "Only abracadabra's own page may change things here. Nothing was done.";
/** Ask the server the way a plain program does: no pass, nothing a browser adds. */
const plain = (url, body, headers = {}) => fetch(s.base + url, { method: "POST", headers: { ...JSON_BODY, ...headers }, body: JSON.stringify(body) }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
/** The pass the page is handed when it loads: the cookie as it goes back with every request. */
const nobody = { headers: { Cookie: "" } }; // read as a program that has no pass (see helpers.mjs)
const pagePass = async () => (await fetch(`${s.base}/`, nobody)).headers.get("set-cookie").split(";")[0];

test("a program without a pass can read, but it cannot change anything or spend", async () => {
  const project = (await s.post("/api/projects", { name: "Guarded" })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post("/api/about", { text: "As you wrote it" });
  assert.equal((await fetch(`${s.base}/api/state`, nobody)).status, 200, "reading is open, as before");
  const before = { jobs: (await s.get("/api/studio")).body.jobs.length, orders: kie.calls.length, projects: (await s.get("/api/state")).body.projects.length, notes: (await s.get("/api/memory/notes")).body.notes.length };
  for (const [url, body] of [
    ["/api/studio-jobs", { project: project.id, source: "kie", kind: "picture", model: "nano-banana-2-1", prompt: "A kite", shape: "1:1" }], // spends credits
    [`/api/rooms/${room}/messages`, { text: "Hello", to: ["codex"] }], // has an agent work
    ["/api/asks/some-question", { option: "allow" }], // answers a question an agent waits on
    [`/api/projects/${project.id}`, { hands: "edit", name: "Changed" }], // lets agents change files without asking
    ["/api/memory/source", { id: "claude:anything", on: true }], // shares a folder of notes with every agent
    ["/api/memory/save", { title: "A note", text: "Saved from outside", agent: "codex", room }], // what a door did before it had a pass
    ["/api/projects", { name: "From outside" }],
    ["/api/about", { text: "Changed from outside" }],
    ["/api/studio-sources/kie/key", { key: "another-key-000000" }],
  ]) {
    const got = await plain(url, body);
    assert.deepEqual([got.status, got.body], [403, { error: NO }], url);
  }
  // A file sent as raw bytes is refused the same way.
  const sent = await fetch(`${s.base}/api/rooms/${room}/files`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "a.png" }, body: png(4, 4) });
  assert.equal(sent.status, 403);
  // Nothing happened.
  assert.deepEqual({ jobs: (await s.get("/api/studio")).body.jobs.length, orders: kie.calls.length, projects: (await s.get("/api/state")).body.projects.length, notes: (await s.get("/api/memory/notes")).body.notes.length }, before);
  assert.deepEqual((await s.get(`/api/rooms/${room}/messages`)).body, []);
  assert.equal((await s.get("/api/about")).body.text, "As you wrote it");
  assert.equal((await s.get(`/api/projects/${project.id}`)).body.name, "Guarded");
  assert.deepEqual(s.filesOf(room), []);
});

test("the app's own page gets its pass when it loads, as a cookie its scripts cannot read, and changes with it", async () => {
  // What passes are made from is kept in a file that only you can read, from the first moment on (the server
  // has not been started a second time yet).
  assert.equal(fs.statSync(path.join(s.home, "pass")).mode & 0o777, 0o600);
  const page = await fetch(`${s.base}/`, nobody);
  const cookie = page.headers.get("set-cookie");
  assert.match(cookie, new RegExp(`^abracadabra-pass-${new URL(s.base).port}=[0-9a-f]{64}; Path=/; HttpOnly; SameSite=Strict$`), "named after its address, so two copies of the app do not take each other's");
  const pass = cookie.split(";")[0];
  const made = await plain("/api/projects", { name: "From the page" }, { Cookie: pass });
  assert.deepEqual([made.status, made.body.name], [200, "From the page"]);
  // Among other cookies of this Mac's own addresses it is still found.
  assert.equal((await plain("/api/projects", { name: "With others" }, { Cookie: `theme=dark; ${pass}; other=1` })).status, 200);
  // One that is not the server's own is no pass.
  const [name, value] = pass.split("=");
  for (const wrong of [`${name}=${value.slice(0, -1)}${value.endsWith("0") ? "1" : "0"}`, `${name}=`, `${name}=${value}00`, `abracadabra-pass=${value}`]) assert.equal((await plain("/api/projects", { name: "No" }, { Cookie: wrong })).status, 403, wrong.replace(value, "…"));
  // Only the page itself is handed it: not its other files, and not a program that reads.
  assert.equal((await fetch(`${s.base}/app.js`, nobody)).headers.get("set-cookie"), null);
  assert.equal((await fetch(`${s.base}/api/state`, nobody)).headers.get("set-cookie"), null);
});

test("the pass is the same after a restart of the server, and a page that stayed open gets it with its next request", async () => {
  const pass = await pagePass();
  await s.restart();
  assert.equal(await pagePass(), pass);
  assert.equal((await plain("/api/projects", { name: "After the restart" }, { Cookie: pass })).status, 200);
  // A page that was open before there were passes has none. Its own requests say that they come from the page
  // itself (the browser adds that, and no other site can), and the answer hands it the pass.
  const own = await fetch(`${s.base}/api/state`, { headers: { Cookie: "", "Sec-Fetch-Site": "same-origin" } });
  assert.equal(own.headers.get("set-cookie")?.split(";")[0], pass);
  // One that has it is not handed it again, and another site's request never is.
  assert.equal((await fetch(`${s.base}/api/state`, { headers: { "Sec-Fetch-Site": "same-origin", Cookie: pass } })).headers.get("set-cookie"), null);
  assert.equal((await fetch(`${s.base}/api/state`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  // What passes are made from is kept in a file only you can read. It holds no pass itself.
  const file = path.join(s.home, "pass");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(file, "utf8").includes(pass.split("=")[1]));
  // If the file was opened up to others (a copy, a backup put back), the next start makes it private again.
  fs.chmodSync(file, 0o644);
  await s.restart();
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(await pagePass(), pass, "and the passes stay the same");
});

test("each agent's door has a pass of its own for its chat, and only the door's own addresses take it", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["codex"] });
  await s.answerFrom(room, "codex");
  // What the agent's program was handed with its door.
  const door = s.lines(path.join(s.dir, "codex.jsonl")).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  assert.deepEqual([env.ABRACADABRA_AGENT, env.ABRACADABRA_ROOM], ["codex", room]);
  assert.match(env.ABRACADABRA_PASS, /^[0-9a-f]{64}$/);
  const as = (pass, agent = "codex", where = room) => ({ ...JSON_BODY, Authorization: `Bearer ${pass}`, "X-Abracadabra-Agent": agent, "X-Abracadabra-Room": where });
  const save = (headers, title = "The door works") => fetch(`${s.base}/api/door/memory/save`, { method: "POST", headers, body: JSON.stringify({ title, text: "Saved through the door.", agent: "claude", room: "another-chat" }) }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));

  const saved = await save(as(env.ABRACADABRA_PASS));
  assert.equal(saved.status, 200);
  // The chat gets its line under the agent the pass belongs to: what the door says about itself counts for nothing.
  const lines = (await s.get(`/api/rooms/${room}/messages`)).body.filter((line) => /saved a note to the shared memory/.test(line.text));
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /^codex saved a note/i);

  // No pass, a made-up one, another agent's name or another chat with this pass: refused, and nothing is saved.
  const other = await s.newRoom();
  const notes = (await s.get("/api/memory/notes")).body.notes.length;
  for (const headers of [JSON_BODY, as("0".repeat(64)), as(""), as(env.ABRACADABRA_PASS, "claude"), as(env.ABRACADABRA_PASS, "codex", other), as(env.ABRACADABRA_PASS, "nobody")]) {
    const got = await save(headers, "Not this one");
    assert.deepEqual([got.status, got.body], [403, { error: "This door's pass is not known here. Nothing was done." }]);
  }
  // A pass made the way the server makes them, for an agent or a chat that is not there (an agent taken out of
  // the app, a data folder put back): it opens nothing either, and the server stays up.
  const secret = fs.readFileSync(path.join(s.home, "pass"), "utf8").trim();
  const origin = (await s.get("/api/state")).body.rooms.find(one => one.id === room).project;
  const made = (agent, where) => createHmac("sha256", secret).update(JSON.stringify(["door", agent, where, "", [origin, ""]])).digest("hex");
  assert.equal(made("codex", room), env.ABRACADABRA_PASS, "the check makes passes the way the server does");
  for (const [agent, where] of [["someone-gone", room], ["codex", "a-chat-that-is-gone"]]) assert.equal((await save(as(made(agent, where), agent, where), "Not this one")).status, 403, `${agent} in ${where}`);
  assert.equal((await s.get("/api/memory/notes")).body.notes.length, notes);

  // Looking things up through the door takes the pass too.
  const found = await fetch(`${s.base}/api/door/memory/search?q=door`, { headers: as(env.ABRACADABRA_PASS) });
  assert.deepEqual([found.status, (await found.json()).hits.length], [200, 1]);
  assert.equal((await fetch(`${s.base}/api/door/memory/search?q=door`)).status, 403);
  // A door's pass opens the door's own addresses and no other: it cannot order in the Studio or write as you.
  const jobs = (await s.get("/api/studio")).body.jobs.length;
  const project = (await s.get("/api/state")).body.rooms.find((one) => one.id === room).project;
  assert.equal((await plain("/api/studio-jobs", { project, source: "kie", kind: "picture", model: "nano-banana-2-1", prompt: "A kite", shape: "1:1" }, as(env.ABRACADABRA_PASS))).status, 403);
  assert.equal((await plain(`/api/rooms/${room}/messages`, { text: "As you", to: ["claude"] }, as(env.ABRACADABRA_PASS))).status, 403);
  assert.equal((await s.get("/api/studio")).body.jobs.length, jobs);
  // A note saved from the page is your own, whatever the request says about an agent and a chat.
  const own = await s.post("/api/memory/save", { title: "Written on the page", text: "By the person.", agent: "claude", room });
  assert.equal(own.status, 200);
  assert.match(fs.readFileSync(path.join(s.home, "memory", "written-on-the-page.md"), "utf8"), /\nby: you\n/);
  assert.equal((await s.get(`/api/rooms/${room}/messages`)).body.filter((line) => /saved a note to the shared memory/.test(line.text)).length, 1, "and no agent is named for it in a chat");
  const moved = (await s.post("/api/projects", { name: "New project" })).body.id;
  for (const destination of [moved, project]) {
    assert.equal((await s.post(`/api/rooms/${room}`, { project: destination })).status, 200);
    assert.equal((await save(as(env.ABRACADABRA_PASS), "Stale work")).status, 403, "moves permanently revoke the old tool pass");
  }
  // And the page's pass does not open the door: the page has its own addresses.
  assert.equal((await s.post("/api/door/memory/save", { title: "From the page", text: "Not through the door" })).status, 403);
});
