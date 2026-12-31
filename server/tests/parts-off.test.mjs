// A part that is switched off does nothing any more: not what was waiting for a yes, not what was on its way, not
// what comes round by the clock. And it is told to no agent.
// - The Studio: a card that waits is taken back; nothing is ordered, whoever says yes afterwards; an order that was
//   placed is paid for, so it is fetched when the Studio is on again, and not looked at until then.
// - "Don't ask" is a yes to what agents do in a project's folder. It is never a yes to spend credits.
// - Socials: its stream (it costs requests) and its drafts by agents stop.
// - An agent at home in a chat gets the tools that go with the parts as they are now, with its next answer.
// The weekly schedules are in draft-schedules.test.mjs, app control in integration-app-door.test.mjs.
// Everything runs on stand-ins. Nothing is spent.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import http from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent, fakeKie, png } from "./helpers.mjs";
import { fakeZernio } from "./fake-zernio.mjs";
import { Studio } from "../studio.mjs";
import { KieSource, Unreachable } from "../studio-kie.mjs";
import { Feeds } from "../feeds.mjs";
import { Socials } from "../socials.mjs";
import { Parts } from "../parts.mjs";

const KEY = "stand-in-key-0001";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (what, ms = 4000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) {
    const got = await what();
    if (got) return got;
  }
  return null;
};
let kie;
let zernio;
let s;
before(async () => {
  kie = await fakeKie({ key: KEY, steps: 4 });
  zernio = await fakeZernio({ key: KEY });
  s = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"), { keeps: "resume" })],
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40, doorWaitMs: 1 }, socials: { base: zernio.base } },
    env: { KIE_API_KEY: KEY, ZERNIO_API_KEY: KEY, ABRACADABRA_PARTS: "" }, // switched on the page here, so they can be switched
    prepare: ({ dir }) => fs.mkdirSync(path.join(dir, "home"), { recursive: true }),
  });
});
after(async () => {
  await s?.stop();
  kie?.stop();
  zernio?.stop();
});
/** Here, in this process: with the stand-in key where a service of the app looks for one. */
const withKeys = async (work) => {
  Object.assign(process.env, { ZERNIO_API_KEY: KEY, KIE_API_KEY: KEY });
  try {
    await work();
  } finally {
    delete process.env.ZERNIO_API_KEY;
    delete process.env.KIE_API_KEY;
  }
};
const part = (id, on) => s.post("/api/parts", { id, on });
const orders = () => kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").length;
const looks = () => kie.calls.filter((call) => /recordInfo|record/.test(call.path)).length;
const asks = async () => (await s.get("/api/state")).body.asks;

/** A chat in a project of its own, and its agent's door. */
async function chat() {
  const project = (await s.post("/api/projects", { name: `P${Math.random().toString(36).slice(2, 7)}` })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["codex"] });
  await s.answerFrom(room, "codex");
  const door = s.lines(path.join(s.dir, "codex.jsonl")).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  const headers = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "X-Abracadabra-Agent": "codex", "X-Abracadabra-Room": room, "Content-Type": "application/json" };
  const ask = (method, address, body) => fetch(`${s.base}/api/door/${address}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }).then(async (res) => ({ status: res.status, body: await res.json() }));
  return { project, room, ask };
}
const order = { kind: "picture", source: "kie", model: "nano-banana-2-1", prompt: "A paper kite" };

test("while they are off, an agent that looks around makes no service be asked, and no schedule can be made", async () => {
  for (const id of ["studio", "socials"]) await part(id, false);
  await part("tools", true);
  const at = await chat();
  zernio.calls.length = 0;
  kie.calls.length = 0;
  for (const address of ["workspace/status", "workspace/overview"]) assert.equal((await at.ask("GET", address)).status, 200);
  assert.deepEqual([zernio.calls, kie.calls], [[], []]);
  const made = await s.post(`/api/draft-schedules/${at.project.id}`, { id: "any", version: "v1", action: "save", day: 1, time: "09:00", inputs: {} });
  assert.deepEqual([made.status, made.body.error], [409, "Switch on Tools and Socials in Settings, under Parts, first."]);
  await part("studio", true);
  assert.equal((await s.post(`/api/projects/${at.project.id}/studio-reviews`, {})).status, 409);
  await part("studio", false);
  // The same looking around with Socials on does ask: the stand-in would have been heard above.
  await part("socials", true);
  await at.ask("GET", "workspace/overview");
  assert.ok(zernio.calls.length > 0);
  await part("socials", false);
  await part("tools", false);
});

test("a slow Phone start cannot outlive the part it began in, even after re-enabling", async () => {
  await part("phone", true);
  const req = http.request(s.base + "/api/phone/start", { method: "POST", headers: {
    Cookie: s.pass, "X-Abracadabra-Page": s.pagePass, "Content-Type": "application/json", Expect: "100-continue"
  } });
  const ready = once(req, "continue"), response = once(req, "response");
  req.flushHeaders();
  try {
    await ready;
    await part("phone", false);
    await part("phone", true);
    req.end(JSON.stringify({ mode: "lan" }));
    const [res] = await response;
    res.resume();
    assert.equal(res.statusCode, 409);
    assert.equal((await s.get("/api/phone")).body.enabled, false);
  } finally {
    req.destroy();
    await part("phone", false);
  }
});

test("a sign-in that comes back after Socials was switched off is not finished", async () => {
  await part("socials", true);
  assert.equal((await fetch(`${s.base}/api/socials-connected?state=none`)).status, 400, "on: it is looked at");
  await part("socials", false);
  // An account is connected at the posting service, not here: that it may be there by now is said.
  for (const [address, words] of [["socials-connected?state=none&accountId=1", /did not take the account in\. It may be connected at the posting service already/], ["x-signin?state=none&code=1", /Nothing was connected/]]) {
    const res = await fetch(`${s.base}/api/${address}`);
    const page = await res.text();
    assert.deepEqual([res.status, /Socials is switched off/.test(page), words.test(page)], [409, true, true], address);
  }
});

test("switched off while a post is on its way: what was not out yet does not go out, and says why", () => withKeys(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-posts-"));
  const folder = path.join(home, "p");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.png"), png(8, 6));
  let on = true;
  const socials = new Socials({ home, config: { base: zernio.base, pollMs: 60_000 }, store: { projects: new Map([["p", { id: "p" }]]), rooms: new Map(), folderOf: () => folder }, on: () => on });
  const out = () => zernio.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/posts").length;
  const draft = () => socials.save({ text: "Slowly", project: "p", to: ["1001", "1002"], media: [{ project: "p", file: "a.png" }] });
  const over = (id) => until(() => !socials.posts.get(id).handing && socials.posts.get(id));
  // The service that does the work, with one step of it as slow as this check wants.
  const slow = (step) => {
    const held = gate();
    let reached = false;
    const whole = fetch;
    globalThis.fetch = async (address, options = {}) => {
      if (step(String(address), options)) (reached = true, await held.promise);
      return whole(address, options);
    };
    return { reached: () => until(() => reached), open: held.open, over: () => (globalThis.fetch = whole) };
  };
  const PUT = (address, options) => options.method === "PUT";
  const FIRST = (address, options) => options.method === "POST" && address.endsWith("/posts");
  try {
    // An upload is a separate dispatch, even if the service already gave us an upload address.
    const uploaded = zernio.uploads.length;
    const presign = slow((address) => address.endsWith("/media/presign"));
    try {
      const before = await draft();
      await socials.send(before.id, { expectedVersion: before.version });
      assert.ok(await presign.reached());
      on = false;
      presign.open();
      const stopped = await over(before.id);
      assert.ok(stopped.targets.every((target) => /switched off/.test(target.error)));
      assert.equal(zernio.uploads.length, uploaded, "no attachment bytes left after presign");
    } finally {
      presign.open();
      presign.over();
      on = true;
    }
    // While its picture is on the way: none of the two goes out.
    zernio.calls.length = 0;
    let held = slow(PUT);
    const one = await draft();
    await socials.send(one.id, { expectedVersion: one.version });
    assert.ok(await held.reached());
    on = false;
    held.open();
    let post = await over(one.id);
    held.over();
    assert.equal(out(), 0);
    assert.deepEqual(post.targets.map((target) => [target.state, /switched off before this went out/.test(target.error)]), [["failed", true], ["failed", true]]);
    // While the first account's post is on its way: that one is out, and is told so. The second does not go.
    on = true;
    held = slow(FIRST);
    const two = await draft();
    await socials.send(two.id, { expectedVersion: two.version });
    assert.ok(await held.reached());
    on = false;
    held.open();
    post = await over(two.id);
    held.over();
    assert.equal(out(), 1);
    assert.deepEqual([post.targets[0].state === "failed", post.targets[1].state, /switched off/.test(post.targets[1].error)], [false, "failed", true]);
    // While it is checked, before anything was said to be on its way: it stays a draft.
    on = true;
    const three = await draft();
    socials.known.at = 0;
    held = slow((address) => address.endsWith("/accounts"));
    const sending = socials.send(three.id, { expectedVersion: three.version });
    assert.ok(await held.reached());
    on = false;
    held.open();
    await assert.rejects(sending, { status: 409, message: /switched off/ });
    held.over();
    assert.deepEqual([out(), socials.posts.get(three.id).targets], [1, []]);
  } finally {
    socials.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
}));

test("switched off and on again while a post is on its way: it was called off, and does not go out after all", () => withKeys(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-again-"));
  const folder = path.join(home, "p");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.png"), png(8, 6));
  const parts = new Parts({ file: path.join(home, "parts.json"), fresh: true });
  const again = () => (parts.set("socials", false), parts.set("socials", true));
  parts.set("socials", true);
  const socials = new Socials({ home, config: { base: zernio.base, pollMs: 60_000 }, store: { projects: new Map([["p", { id: "p" }]]), rooms: new Map(), folderOf: () => folder }, on: () => parts.since("socials") });
  const out = () => zernio.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/posts").length;
  const draft = () => socials.save({ text: "Slowly", project: "p", to: ["1001", "1002"], media: [{ project: "p", file: "a.png" }] });
  // In the middle of one step of the way, the part is switched off and on again.
  const during = async (step, work) => {
    const whole = fetch;
    let done = false;
    globalThis.fetch = async (address, options = {}) => {
      const answer = await whole(address, options);
      if (!done && step(String(address), options)) (done = true, again());
      return answer;
    };
    try {
      await work();
      assert.ok(done, "the switch was used in the middle");
    } finally {
      globalThis.fetch = whole;
    }
  };
  const sent = async () => {
    const post = await draft();
    await socials.send(post.id, { expectedVersion: post.version });
    return until(() => !socials.posts.get(post.id).handing && socials.posts.get(post.id));
  };
  const off = (target) => [target.state, /switched off before this went out/.test(target.error)];
  try {
    zernio.calls.length = 0;
    // While its picture is on the way.
    await during((address, options) => options.method === "PUT", async () => assert.deepEqual((await sent()).targets.map(off), [["failed", true], ["failed", true]]));
    assert.equal(out(), 0);
    // Between the two accounts: the first is out, the second does not go.
    await during((address, options) => options.method === "POST" && address.endsWith("/posts"), async () => {
      const { targets } = await sent();
      assert.deepEqual([targets[0].state === "failed", off(targets[1])], [false, ["failed", true]]);
    });
    assert.equal(out(), 1);
    // While it is checked: it stays a draft.
    const post = await draft();
    socials.known.at = 0;
    await during((address) => address.endsWith("/accounts"), async () => {
      await assert.rejects(socials.send(post.id, { expectedVersion: post.version }), { status: 409, message: /switched off/ });
      assert.deepEqual(socials.posts.get(post.id).targets, []);
    });
    assert.equal(out(), 1);
    // Asked for after the switch, it goes out as ever.
    assert.ok((await sent()).targets.every((target) => target.state !== "failed"));
    assert.equal(out(), 3);
  } finally {
    socials.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
}));

test("the Studio is switched off while a request waits for your yes: it is taken back, and no yes that comes later orders it", async () => {
  await part("studio", true);
  const at = await chat();
  const before = orders();
  const asked = await at.ask("POST", "studio/make", order);
  assert.equal(asked.body.state, "asked");
  const [card] = await asks();
  assert.equal(card.id, asked.body.request);

  await part("studio", false);
  assert.deepEqual(await asks(), [], "the card is gone");
  // A yes from a page that did not hear of it yet, and the switch to "Don't ask" that used to say yes to everything.
  assert.equal((await s.post(`/api/asks/${card.id}`, { optionId: "make" })).status, 404);
  assert.equal((await s.post(`/api/projects/${at.project.id}`, { hands: "free", agreed: true })).status, 200);
  await sleep(150);
  assert.equal(orders(), before, "nothing was ordered");
  const said = (await s.get(`/api/rooms/${at.room}/messages`)).body.map((m) => m.text).join("\n");
  assert.match(said, /was not ordered: the Studio was switched off/);

  // On again: it is not made up for, and its agent is told how it ended.
  await part("studio", true);
  await sleep(150);
  assert.equal(orders(), before);
  const stands = await at.ask("GET", `studio/status?request=${card.id}`);
  assert.deepEqual([stands.body.state, /switched off, so nothing was ordered/.test(stands.body.words)], ["off", true]);
});

test('"Don\'t ask" says yes to what waits in the folder, never to a job that spends credits', async () => {
  await part("studio", true);
  const at = await chat();
  const before = orders();
  const asked = await at.ask("POST", "studio/make", order);
  assert.equal((await s.post(`/api/projects/${at.project.id}`, { hands: "free", agreed: true })).status, 200);
  await sleep(150);
  assert.equal(orders(), before, "the switch ordered nothing");
  assert.deepEqual((await asks()).map((ask) => ask.id), [asked.body.request], "the card waits for a yes of its own");
  // A new one in a project that is set to it already gets a card, too.
  const second = await at.ask("POST", "studio/make", order);
  assert.equal(second.body.state, "asked");
  assert.equal(orders(), before);
  assert.equal((await s.post(`/api/asks/${asked.body.request}`, { optionId: "make" })).status, 200);
  assert.ok(await until(() => orders() === before + 1), "your yes to the card orders that one job");
  await s.post(`/api/asks/${second.body.request}`, { optionId: "no" });
});

test("what was ordered is paid for: it is not looked at while the Studio is off, and fetched once it is on", async () => {
  await part("studio", true);
  const at = await chat();
  const before = orders();
  const job = (await s.post("/api/studio-jobs", { project: at.project.id, ...order, shape: "1:1" })).body;
  assert.ok(await until(() => orders() === before + 1));
  await part("studio", false);
  await sleep(200); // a look that was under way may still end
  const seen = looks();
  assert.ok(seen > 0, "it was looked at before");
  await sleep(400);
  assert.equal(looks(), seen, "its service is not asked");
  await part("studio", true);
  const done = await until(async () => (await s.get("/api/studio")).body.jobs.find((one) => one.id === job.id && one.state === "done"));
  assert.ok(done, "it is fetched");
  assert.equal(orders(), before + 1, "and it was not ordered twice");
});

/** A Studio with one stand-in service that is as slow as a check wants it. */
function bench() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-studio-"));
  const folder = path.join(home, "p");
  fs.mkdirSync(folder);
  const calls = [];
  const gates = { open: Promise.resolve(), upload: Promise.resolve(), send: Promise.resolve() };
  const studio = new Studio({ home, config: { pollMs: 5 }, store: { projects: new Map([["p", { id: "p" }]]), folderOf: () => folder }, emit() {}, claim() {}, pageIn: () => "", programs: { dirs: () => [], path: () => "" } });
  studio.sources.set("kie", {
    service: "Kie",
    model: async () => ({}),
    view: async () => ({}),
    open: async () => {
      await gates.open;
      return {
        start: async (job, model, live, out) => {
          await gates.upload;
          if (!live()) return "";
          out();
          calls.push(`order ${job.id}`);
          await gates.send;
          if (gates.fails) throw gates.fails;
          return `task-${job.id}`;
        },
        look: async (task) => (calls.push(`look ${task}`), { state: "done", addresses: ["x"], credits: 1 }),
        result: async () => ({ bytes: Buffer.from("x"), type: "image/png" }),
      };
    },
  });
  const job = (id) => ({ id, project: "p", source: "kie", model: "m", modelName: "M", kind: "picture", prompt: id, state: "waiting", task: "", files: [], given: [], at: "", doneAt: "", error: "" });
  return { studio, calls, gates, job, home };
}
const gate = () => {
  let open;
  const promise = new Promise((done) => (open = done));
  return { promise, open };
};

test("switched off before an order went out: it never goes out. While it goes out: its number is kept, and it is fetched later", async () => {
  const b = bench();
  try {
    for (const [at, id] of [["open", "one"], ["upload", "two"]]) {
      const held = gate();
      b.gates[at] = held.promise;
      const job = b.job(id);
      b.studio.start(job);
      await sleep(20);
      b.studio.pause();
      held.open();
      await sleep(30);
      assert.deepEqual([job.state, job.task, /switched off before this was ordered/.test(job.error)], ["failed", "", true], `held at ${at}`);
      b.studio.resume();
      await sleep(30);
      assert.deepEqual(b.calls, [], "nothing was sent, also not when it was on again");
    }
    const sending = gate();
    b.gates.send = sending.promise;
    const paid = b.job("three");
    b.studio.start(paid);
    assert.ok(await until(() => b.calls.length === 1));
    b.studio.pause();
    sending.open();
    assert.ok(await until(() => paid.task === "task-three"), "what was paid for is not lost");
    await sleep(40);
    assert.deepEqual(b.calls, ["order three"], "it is not looked at while the Studio is off");
    assert.throws(() => b.studio.start(b.job("four")), /switched off/);
    b.studio.resume();
    b.studio.resume(); // twice, as two pages can switch it: it is looked after once
    assert.ok(await until(() => paid.state === "done"));
    assert.deepEqual(b.calls, ["order three", "look task-three"]);
  } finally {
    b.studio.pause();
    fs.rmSync(b.home, { recursive: true, force: true });
  }
});

test("an order nobody has a number for never reads as not ordered", async () => {
  const b = bench();
  const again = () => new Studio({ home: b.home, config: { pollMs: 5 }, store: b.studio.store, emit() {}, claim() {}, pageIn: () => "", programs: { dirs: () => [], path: () => "" } });
  try {
    // It goes wrong while the Studio is off: why is kept, and is still there when it is on again.
    const sending = gate();
    Object.assign(b.gates, { send: sending.promise, fails: new Error("Kie took the order but gave no number for it.") });
    const lost = b.job("lost");
    b.studio.start(lost);
    assert.ok(await until(() => b.calls.length === 1));
    b.studio.pause();
    sending.open();
    assert.ok(await until(() => lost.state === "failed"));
    b.studio.resume();
    assert.equal(lost.error, "This may have been ordered. Look at Kie before you order it again. Kie took the order but gave no number for it.");
    // No answer at all: it may be there.
    Object.assign(b.gates, { send: Promise.resolve(), fails: new Unreachable("Could not reach Kie. Check the connection, then try again.") });
    const silent = b.job("silent");
    b.studio.start(silent);
    assert.ok(await until(() => silent.state === "failed"));
    assert.equal(silent.error, "This may have been ordered. Look at Kie before you order it again.");
    // It never got there: trying again is right.
    b.gates.fails = Object.assign(new Unreachable("Could not reach Kie. Check the connection, then try again."), { never: true });
    const offline = b.job("offline");
    b.studio.start(offline);
    assert.ok(await until(() => offline.state === "failed"));
    assert.match(offline.error, /Could not reach Kie/);
    // The app stops while an order is on its way. The next start does not say that it was never ordered, on or off.
    b.gates.fails = null;
    const held = gate();
    b.gates.send = held.promise;
    b.studio.start(b.job("cut"));
    assert.ok(await until(() => b.calls.length === 4));
    for (const how of ["resume", "pause"]) {
      const next = again();
      next[how]();
      assert.match(next.jobs.get("cut").error, /^This may have been ordered\. Look at .+ before you order it again\.$/, how);
      b.studio.stop("cut"); // (put back as it was on the disk for the second look)
      Object.assign(b.studio.jobs.get("cut"), { state: "making", error: "", doneAt: "" });
      b.studio.start(b.job("other"));
    }
    held.open();
  } finally {
    b.studio.pause();
    fs.rmSync(b.home, { recursive: true, force: true });
  }
});

test("the Studio's service tells an order that never left from one that got no answer", () => withKeys(async () => {
  const project = { prompt: "x", shape: "", seconds: 0, given: [], settings: {} };
  const model = { task: () => ({ model: "m" }) };
  const order = async (base) => {
    const source = new KieSource({ id: "kie", name: "Kie", where: { base, uploads: base } });
    const go = await source.open();
    let out = 0;
    return go.start(project, model, () => true, () => (out += 1)).then(() => null, (err) => [err instanceof Unreachable, err.never, out]);
  };
  const silent = net.createServer((socket) => socket.once("data", () => socket.destroy())).listen(0, "127.0.0.1");
  await once(silent, "listening");
  const base = `http://127.0.0.1:${silent.address().port}`;
  try {
    assert.deepEqual(await order(base), [true, false, 1]);
  } finally {
    silent.close();
    await once(silent, "close");
  }
  assert.deepEqual(await order(base), [true, true, 1], "nobody listens there any more");
}));

test("the addresses that change something for a part that is off are refused, the shared one only when both are off", async () => {
  for (const id of ["studio", "socials"]) await part(id, false);
  const project = (await s.get("/api/state")).body.projects[0].id;
  const send = (address, type = "application/json") => fetch(`${s.base}/api/projects/${project}/${address}`, { method: "POST", headers: { Cookie: s.pass, "Content-Type": type, "X-File-Name": "a.png" }, body: type === "application/json" ? "{}" : Buffer.from("x") }).then(async (res) => [res.status, (await res.json()).error]);
  const bytes = "application/octet-stream";
  for (const [address, type] of [["refs", bytes], ["made", bytes], ["video/render"], ["video/sequence"], ["studio-reviews"]]) {
    assert.deepEqual(await send(address, type), [404, "Studio is switched off here. Switch it on in Settings, under Parts."], address);
  }
  // Socials takes a picture from this Mac for a post through the same address as the Studio's box.
  await part("socials", true);
  assert.doesNotMatch(String((await send("refs", bytes))[1]), /switched off/);
  assert.match((await send("made", bytes))[1], /switched off/);
  await part("socials", false);
  assert.equal((await fetch(`${s.base}/api/projects/${project}/made`)).status, 200, "looking at what was made stays open to your own page");
});

test("an agent is told nothing of a part that is off, and its services are not asked", async () => {
  await part("studio", true);
  await part("socials", true);
  const at = await chat();
  await s.post("/api/socials-posts", { text: "A draft nobody should hear of", project: at.project.id });
  const all = [await at.ask("GET", "workspace/status"), await at.ask("GET", "workspace/overview")];
  assert.ok(all.every((got) => got.status === 200 && got.body.socials && got.body.feeds), "with both on it is told");
  assert.match(JSON.stringify(all[0].body), /A draft nobody should hear of/);
  await part("studio", false);
  await part("socials", false);
  for (const address of ["workspace/status", "workspace/overview"]) {
    const got = await at.ask("GET", address);
    assert.equal(got.status, 200, "the core of it still answers");
    assert.deepEqual([got.body.studio, got.body.socials, got.body.feeds], [undefined, undefined, undefined], address);
    assert.doesNotMatch(JSON.stringify(got.body), /A draft nobody should hear of|studioCount|readySources|columns/, address);
  }
});

test("the stream of the feeds reads nothing by itself while Socials is off", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-feeds-"));
  let on = false;
  const noon = new Date(2027, 0, 11, 12).getTime();
  const feeds = new Feeds({ home, config: { streamMs: 0, now: () => noon }, on: () => on });
  try {
    feeds.stream = { ...feeds.stream, on: true, from: 0, to: 24, cap: 100 };
    feeds.columns = [{ id: "a", kind: "linkedin-search", query: "x", items: [] }, { id: "b", kind: "linkedin-search", query: "y", items: [] }];
    const read = [];
    feeds.refresh = async (id) => void read.push(id);
    await feeds.tick();
    assert.deepEqual([read, feeds.streamAt], [[], ""], "and the round is not counted as done");
    on = true;
    feeds.refresh = async (id) => (read.push(id), (on = false)); // switched off in the middle of a round
    await feeds.tick();
    assert.equal(read.length, 1, "the round ends there");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("an agent at home in a chat is handed the tools of the parts as they are now, and keeps what it knows", async () => {
  await part("studio", false);
  const at = await chat();
  const log = path.join(s.dir, "codex.jsonl");
  const handed = () => s.lines(log).filter((line) => line.handed || line.again).map((line) => (line.handed || line.again).find((tool) => tool.name === "shared-memory").env.find((one) => one.name === "ABRACADABRA_PARTS").value);
  const before = handed().length;
  assert.doesNotMatch(handed().at(-1), /studio/);
  await part("studio", true);
  await s.post(`/api/rooms/${at.room}/messages`, { text: "And now?", to: ["codex"] });
  await s.answerFrom(at.room, "codex", 1);
  assert.equal(handed().length, before + 1, "its session was picked back up with a new hand of tools");
  assert.match(handed().at(-1), /studio/);
  const newest = () => s.prompts(log).at(-1).map((block) => block.text || "").join("\n");
  const prompt = newest();
  assert.match(prompt, /The tools of this app changed since your last turn\. Switched on: "studio"\./);
  assert.match(prompt, /New in this chat since your last turn/, "it was not started afresh");
  // With no switch in between nothing is handed again, and nothing is said.
  await s.post(`/api/rooms/${at.room}/messages`, { text: "Once more.", to: ["codex"] });
  await s.answerFrom(at.room, "codex", 2);
  assert.equal(handed().length, before + 1);
  assert.doesNotMatch(newest(), /tools of this app changed/);
});
