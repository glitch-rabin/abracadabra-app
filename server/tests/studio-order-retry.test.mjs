import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import http from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { fakeKie, png, startServer } from "./helpers.mjs";
import { Studio } from "../studio.mjs";
import { StudioDoor } from "../studio-door.mjs";

// Count createTask requests, including failures. Counting gallery entries alone
// would miss two provider charges for the same local job.
async function setup(t, studio = {}) {
  const kie = await fakeKie();
  t.after(() => { kie.stop(); });
  const server = await startServer({
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15, ...studio } },
    env: { KIE_API_KEY: "stand-in-key" },
  });
  t.after(() => server.stop());
  const project = async (name) => (await server.post("/api/projects", { name })).body.id;
  const fields = {
    requestId: "launch-request-01", project: await project("Coast"), source: "kie",
    model: "nano-banana", kind: "picture", shape: "4:5", prompt: "A sailboat before dawn",
  };
  const order = (changes = {}) => server.post("/api/studio-jobs", { ...fields, ...changes });
  const submissions = () => kie.calls.filter(c => c.path === "/api/v1/jobs/createTask").length;
  async function finished(id) {
    for (let attempt = 0; attempt < 300; ++attempt) {
      const job = (await server.get("/api/studio")).body.jobs.find(j => j.id === id);
      if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
      await delay(20);
    }
    assert.fail("Studio job did not finish");
  }
  return { server, kie, project, fields, order, submissions, finished };
}

test("concurrent retries, a lost response and a restart all resolve to the original Studio order", async t => {
  const { server, kie, order, submissions, finished } = await setup(t);
  kie.control.hold = true;
  const [first, second, third] = await Promise.all([order(), order(), order()]);
  assert.equal(first.status, 200);
  assert.ok(first.body.id);
  for (const retry of [second, third, await order()]) {
    assert.equal(retry.status, 200);
    assert.equal(retry.body.id, first.body.id);
  }
  kie.control.hold = false;
  const done = await finished(first.body.id);
  assert.equal(done.state, "done");
  await server.restart();
  const replay = await order();
  assert.equal(replay.status, 200);
  assert.equal(replay.body.id, first.body.id);
  assert.equal(replay.body.state, "done");
  assert.deepEqual(replay.body.files, done.files);
  assert.equal(submissions(), 1);
});

test("JSON member order including nested settings does not change a Studio request", async t => {
  const { server, fields, order, submissions, finished } = await setup(t);
  const options = { model: "nano-banana-2-1", settings: { resolution: "2K", output_format: "png" } };
  const first = await order(options);
  assert.equal(first.status, 200);
  const reordered = Object.fromEntries(Object.entries({ ...fields, ...options }).reverse());
  reordered.settings = { output_format: "png", resolution: "2K" };
  const retry = await server.post("/api/studio-jobs", reordered);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.id, first.body.id);
  const changed = await order({ ...options, settings: { ...options.settings, resolution: "4K" } });
  assert.equal(changed.status, 409);
  assert.equal((await finished(first.body.id)).state, "done");
  assert.equal(submissions(), 1);
});

test("reference order matters even when JSON object member order does not", async t => {
  const { server, order, kie, submissions, finished } = await setup(t);
  const { body: project } = await server.post("/api/projects", { name: "Reference shots" });
  fs.mkdirSync(project.folder, { recursive: true });
  const given = ["opening", "closing"].map((name, index) => {
    const file = path.join(project.folder, name + ".png");
    fs.writeFileSync(file, png(32, 32, [200 * index, 50, 90]));
    return { file, place: "image_input" };
  });
  const payload = { project: project.id, model: "nano-banana-2-1", given };
  const first = await order(payload);
  assert.equal(first.status, 200);
  const retry = await order({ ...payload, given: given.map(({ file, place }) => ({ place, file })) });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.id, first.body.id);
  const reversed = await order({ ...payload, given: [...given].reverse() });
  assert.equal(reversed.status, 409);
  assert.equal((await finished(first.body.id)).state, "done");
  assert.equal(kie.uploads.length, 2);
  assert.equal(submissions(), 1);
});

test("reusing a Studio request ID for a changed prompt or output format conflicts before dispatch", async t => {
  const { order, submissions, finished } = await setup(t);
  const first = await order();
  assert.equal(first.status, 200);
  for (const changed of [{ prompt: "A harbour at dusk" }, { shape: "1:1" }]) {
    const collision = await order(changed);
    assert.equal(collision.status, 409);
    assert.match(collision.body.error, /different generation/i);
  }
  assert.equal((await finished(first.body.id)).state, "done");
  assert.equal((await order()).body.id, first.body.id);
  assert.equal(submissions(), 1);
});

test("the same request ID is independent in two projects and retries stay with their project", async t => {
  const { project, fields, order, submissions, finished } = await setup(t);
  const other = { project: await project("Offshore") };
  const [a, b] = await Promise.all([order(), order(other)]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.notEqual(a.body.id, b.body.id);
  for (const [request, job] of [[fields, a.body], [other, b.body]]) {
    const done = await finished(job.id);
    assert.equal(done.state, "done");
    assert.equal(done.project, request.project);
    const retry = await order(request);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.id, job.id);
    assert.equal(retry.body.project, request.project);
  }
  assert.equal(submissions(), 2);
});

test("malformed IDs are refused and a fresh ID intentionally orders the same prompt again", async t => {
  const { order, submissions, finished } = await setup(t);
  for (const requestId of ["", "too-short", "a".repeat(97), "launch request 01", 100000000000]) {
    assert.equal((await order({ requestId })).status, 400);
  }
  assert.equal(submissions(), 0);
  const a = await order();
  const b = await order({ requestId: "launch-request-02" });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.notEqual(a.body.id, b.body.id);
  assert.equal((await finished(a.body.id)).state, "done");
  assert.equal((await finished(b.body.id)).state, "done");
  assert.equal(submissions(), 2);
});

// ---------------------------------------------------------------- an order that went out may be paid for
// What must hold: no job that may be paid for is ordered twice by a button, forgotten because the connection was
// away, told as "not ordered", or left out of what agents spent today.

/**
 * A Studio of this process with a stand-in Kie that answers as a check says. `kie.order()` and `kie.look()` give
 * Kie's answer to an order and to a look, `kie.upload()` to a file; "drop" is no answer at all. `studio(config)`
 * starts the app's Studio on the same folder: a second one is the app after a restart.
 */
async function bench(t) {
  const done = () => ({ code: 200, data: { state: "success", resultJson: JSON.stringify({ resultUrls: [`${kie.base}/files/kite.png`] }), creditsConsumed: 4 } });
  const kie = { orders: 0, looks: 0, done, order: () => ({ code: 200, data: { taskId: `task_${kie.orders}` } }), look: done, upload: () => ({ code: 200, data: { downloadUrl: `${kie.base}/uploads/1` } }), file: () => png(8, 8) };
  const service = http.createServer((req, res) => {
    req.resume().on("end", async () => {
      const ask = req.url.includes("createTask") ? "order" : req.url.includes("recordInfo") ? "look" : req.url.startsWith("/files/") ? "file" : "upload";
      if (ask === "order") kie.orders += 1;
      if (ask === "look") kie.looks += 1;
      const answer = await kie[ask]();
      if (answer === "drop") return req.socket.destroy();
      res.writeHead(200, { "Content-Type": ask === "file" ? "image/png" : "application/json" });
      res.end(ask === "file" ? answer : JSON.stringify(answer));
    });
  });
  await new Promise((ready) => service.listen(0, "127.0.0.1", ready));
  kie.base = `http://127.0.0.1:${service.address().port}`;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-paid-"));
  const project = { id: "p" };
  const folder = path.join(home, "p");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "kite.png"), png(8, 8));
  const store = { projects: new Map([["p", project]]), rooms: new Map(), folderOf: () => folder };
  const keyBefore = process.env.KIE_API_KEY;
  process.env.KIE_API_KEY = "stand-in-key";
  const open = [];
  const studio = (config = {}, emit = () => {}) => {
    const one = new Studio({ home, config: { base: kie.base, uploads: kie.base, pollMs: 3, ...config }, store, emit, claim() {}, pageIn: () => "", programs: { dirs: () => [], path: () => "" } });
    open.push(one);
    return one;
  };
  t.after(() => {
    for (const one of open) one.pause();
    service.close();
    service.closeAllConnections();
    if (keyBefore === undefined) delete process.env.KIE_API_KEY;
    else process.env.KIE_API_KEY = keyBefore;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const fields = { source: "kie", kind: "picture", model: "nano-banana-2-1", prompt: "A red kite", shape: "1:1" };
  return { kie, project, folder, store, studio, fields };
}
const until = async (what, words = "it did not come to that in time") => {
  for (let tries = 0; tries < 800; tries++) {
    const got = await what();
    if (got) return got;
    await delay(5);
  }
  assert.fail(words);
};
const gate = () => {
  let open;
  const held = new Promise((go) => (open = go));
  return { held, open };
};
const MAYBE = "This may have been ordered. Look at Kie before you order it again.";

test("an order whose answer was lost counts against today's allowance, a refusal or confirmed zero charge does not", async (t) => {
  const { kie, project, store, studio: start, fields } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set("r", room);
  const asks = new Map();
  let door = null;
  const studio = start({}, (type, data) => type === "studio" && door.jobChanged(data));
  // Room for one picture of 4 credits a day.
  door = new StudioDoor({ studio, store, asks, emit() {}, note() {}, nameOf: () => "Codex", you: "Sam", waitMs: 1, withoutAsking: { kie: 5 } });
  const make = async () => {
    const before = asks.size;
    const { request } = await door.make({ id: "codex" }, room, fields);
    const over = () => ["done", "failed"].includes(studio.jobs.get(door.requests.get(request).jobId)?.state);
    if (asks.size > before) return "a card";
    await until(over);
    return studio.jobs.get(door.requests.get(request).jobId);
  };
  // Kie refused it, or confirmed it cost nothing. The day's allowance is still whole.
  kie.order = () => ({ code: 402, msg: "Credits insufficient" });
  assert.match((await make()).error, /^Not enough Kie credits/);
  kie.order = () => ({ code: 200, data: { taskId: "task_failed" } });
  kie.look = () => ({ code: 200, data: { state: "fail", failMsg: "The picture was flagged", creditsConsumed: 0 } });
  assert.match((await make()).error, /could not make it: The picture was flagged/);
  // Kie takes this one, and its answer never arrives.
  kie.order = () => "drop";
  assert.equal((await make()).error, MAYBE);
  assert.equal(kie.orders, 3);
  assert.equal(await make(), "a card", "the next one waits for your yes");
  assert.equal(kie.orders, 3, "and is not ordered before that");
  // The same after a restart, and for a job that has its number and was given up on.
  const next = start();
  const again = new StudioDoor({ studio: next, store, asks: new Map(), emit() {}, note() {}, nameOf: () => "Codex", you: "Sam", waitMs: 1, withoutAsking: { kie: 5 } });
  assert.equal((await again.make({ id: "codex" }, room, fields)).state, "asked");
  const lost = [...next.jobs.values()].find((job) => job.error === MAYBE);
  Object.assign(lost, { sent: false, task: "task_3", error: "It was given up on." });
  assert.equal((await again.make({ id: "codex" }, room, fields)).state, "asked");
  assert.equal(kie.orders, 3);
});

test("with a number in hand a job is never given up because the connection is away: its card says so, it goes on after a restart, and it is ordered once", async (t) => {
  const { kie, project, folder, studio: start, fields } = await bench(t);
  kie.look = () => "drop";
  const first = start();
  const { id } = await first.order(project, fields);
  await until(() => kie.looks > 9);
  const away = first.view(first.jobs.get(id));
  assert.deepEqual([away.state, away.error], ["making", "Kie cannot be reached right now. This was ordered: the app keeps looking for it."]);
  // The app is started again while the connection is still away.
  first.pause();
  const next = start();
  next.resume();
  const seen = kie.looks;
  await until(() => kie.looks > seen + 9);
  assert.equal(next.jobs.get(id).state, "making");
  // Back again: first Kie still works on it, and the words about the connection are gone. Then its file does not come
  // through at the first try.
  kie.look = () => ({ code: 200, data: { state: "generating" } });
  await until(() => next.jobs.get(id).error === "");
  assert.equal(next.jobs.get(id).state, "making");
  let fetches = 0;
  kie.look = kie.done;
  kie.file = () => (++fetches < 3 ? "drop" : png(8, 8));
  kie.upload = () => (fetches < 3 ? "drop" : { code: 200, data: "" }); // (the other way to a file: Kie's short-lived link)
  const job = await until(() => next.jobs.get(id).state !== "making" && next.jobs.get(id));
  assert.deepEqual([job.state, job.error, job.files.length], ["done", "", 1]);
  assert.ok(job.files[0].startsWith(folder) && fs.existsSync(job.files[0]));
  assert.equal(kie.orders, 1);
});

test("a service that is busy or broken for a while does not end a job that has its number either; a key it refuses does", async (t) => {
  const { kie, project, studio: start, fields } = await bench(t);
  const studio = start();
  for (const code of [429, 455, 500]) {
    kie.look = () => ({ code, msg: "Server exception, please try again later" });
    const { id } = await studio.order(project, fields);
    const from = kie.looks;
    await until(() => kie.looks > from + 9);
    assert.equal(studio.jobs.get(id).state, "making", String(code));
    kie.look = kie.done;
    await until(() => studio.jobs.get(id).state === "done");
  }
  kie.look = () => ({ code: 401, msg: "No access" });
  const { id } = await studio.order(project, fields);
  await until(() => studio.jobs.get(id).state === "failed");
  assert.match(studio.jobs.get(id).error, /^Kie did not accept your key/, "waiting does not help: you are told at once");
  assert.equal(studio.view(studio.jobs.get(id)).lookAgain, true);
});

test("after its time limit a job says that it was ordered, and its card looks again with the same number: nothing is ordered twice", async (t) => {
  const { kie, project, studio: start, fields } = await bench(t);
  const studio = start({ limitSeconds: 0.05 });
  for (const [look, why] of [["drop", "Kie could not be reached"], [{ code: 200, data: { state: "generating" } }, "it took too long"]]) {
    const before = kie.orders;
    kie.look = () => look;
    const { id } = await studio.order(project, fields);
    await until(() => studio.jobs.get(id).state === "failed");
    const given = studio.view(studio.jobs.get(id));
    assert.equal(given.error, `This was ordered, but ${why}, so the app stopped looking. Kie may still finish it: look at kie.ai/logs.`);
    assert.equal(given.lookAgain, true);
    // Its card asks again, through the address a failed job's card has already.
    kie.look = kie.done;
    const looking = await studio.orderInstead(id);
    assert.deepEqual([looking.id, looking.state, looking.error], [id, "making", ""]);
    await until(() => studio.jobs.get(id).state === "done");
    assert.equal(kie.orders, before + 1);
  }
  // The Mac slept past the limit, and its connection is not back at the first looks: that does not end the job.
  const woken = start({ limitSeconds: 0 });
  let looks = 0;
  kie.look = () => (++looks < 4 ? "drop" : kie.done());
  const slept = (await woken.order(project, fields)).id;
  await until(() => woken.jobs.get(slept).doneAt);
  assert.deepEqual([woken.jobs.get(slept).state, looks], ["done", 4]);
  // A job that has no number, or that Kie itself says it could not make, has nothing to look for again.
  kie.look = () => ({ code: 200, data: { state: "fail", failMsg: "The picture was flagged" } });
  const there = (await studio.order(project, fields)).id;
  await until(() => studio.jobs.get(there).state === "failed");
  kie.order = () => ({ code: 402, msg: "Credits insufficient" });
  const never = (await studio.order(project, fields)).id;
  await until(() => studio.jobs.get(never).state === "failed");
  for (const id of [there, never]) assert.equal(studio.view(studio.jobs.get(id)).lookAgain, undefined);
});

test("an agent whose job was given up on hears that it is there, once you had it looked for again", async (t) => {
  const { kie, project, store, studio: start, fields } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set("r", room);
  const notes = [];
  let door = null;
  const studio = start({ limitSeconds: 0.05 }, (type, data) => type === "studio" && door.jobChanged(data));
  door = new StudioDoor({ studio, store, asks: new Map(), emit() {}, note: (_, text) => notes.push(text), nameOf: () => "Codex", you: "Sam", waitMs: 1, withoutAsking: { kie: 5 } });
  kie.look = () => "drop";
  const { request, job } = await door.make({ id: "codex" }, room, fields);
  await until(() => door.requests.get(request).state === "failed");
  assert.match(notes.at(-1), /could not be made: This was ordered, but Kie could not be reached/);
  kie.look = kie.done;
  await studio.orderInstead(job);
  await until(() => door.requests.get(request).state === "done");
  assert.match(notes.at(-1), /^The picture Codex asked for is ready/);
  assert.equal((await door.status({ id: "codex" }, room, request)).files.length, 1);
  assert.equal(notes.length, 3, "it is said once that it could not be made, and once that it is ready");
});

test("a job that was given up on is looked for again through the address its card has already", async (t) => {
  const { server, kie, order, submissions, finished } = await setup(t, { limitSeconds: 0.3 });
  kie.control.hold = true;
  const { id } = (await order()).body;
  const given = await finished(id);
  assert.deepEqual([given.state, given.lookAgain], ["failed", true]);
  kie.control.hold = false;
  const looking = await server.post(`/api/studio-jobs/${id}/instead`, {});
  assert.deepEqual([looking.status, looking.body.id, looking.body.state], [200, id, "making"]);
  assert.equal((await finished(id)).state, "done");
  assert.equal(submissions(), 1);
});

test("once an order went out, only an answer that means no reads as a plain no", async (t) => {
  const { kie, project, studio: start, fields } = await bench(t);
  const studio = start();
  const ends = async (answer) => {
    kie.order = () => answer;
    const { id } = await studio.order(project, fields);
    await until(() => studio.jobs.get(id).state === "failed");
    return studio.jobs.get(id);
  };
  // It may be there, and Kie's own words stand behind that.
  for (const [answer, words] of [
    ["drop", ""],
    [{ code: 500, msg: "Server exception, please try again later" }, " Kie said: Server exception, please try again later"],
    [{ code: 408, msg: "No result" }, " Kie said: No result"],
    [{ code: "408", msg: "No result" }, " Kie said: No result"],
    [{ code: 499, msg: "Unrecognized" }, " Kie said: Unrecognized"],
    [{ code: 200, data: {} }, " Kie took the order but gave no number for it."],
  ]) {
    const job = await ends(answer);
    assert.equal(job.error, `${MAYBE}${words}`);
    assert.equal(studio.maybePaid(job), true);
  }
  // Kie said no, or was never reached: nothing was ordered, and trying again is right.
  for (const [code, words] of [[401, /^Kie did not accept your key/], [402, /^Not enough Kie credits/], [422, /^Kie said: No\.$/], [429, /^Kie is busy right now/], [455, /^Kie is down for maintenance/]]) {
    const job = await ends({ code, msg: "No." });
    assert.match(job.error, words);
    assert.equal(studio.maybePaid(job), false);
  }
  const closed = http.createServer().listen(0, "127.0.0.1");
  await once(closed, "listening");
  const nobody = start({ base: `http://127.0.0.1:${closed.address().port}` });
  await new Promise((gone) => closed.close(gone)); // nobody listens there any more
  const { id } = await nobody.order(project, fields);
  await until(() => nobody.jobs.get(id).state === "failed");
  assert.match(nobody.jobs.get(id).error, /^Could not reach Kie/);
  assert.equal(nobody.maybePaid(nobody.jobs.get(id)), false);
});

test("switching the Studio off ends what was asked for before, also when it is on again a moment later, and the card says why", async (t) => {
  const { kie, project, folder, store, studio: start, fields } = await bench(t);
  const studio = start();
  const offAndOn = () => (studio.pause(), studio.resume());
  // While a picture is uploaded: the order that comes after it does not go out.
  const uploading = gate();
  let uploads = 0;
  kie.upload = async () => (uploads++, await uploading.held, { code: 200, data: { downloadUrl: `${kie.base}/uploads/1` } });
  const { id } = await studio.order(project, { ...fields, given: [{ file: path.join(folder, "kite.png") }] });
  await until(() => uploads === 1);
  offAndOn();
  uploading.open();
  await until(() => !studio.running.has(id));
  const job = studio.view(studio.jobs.get(id));
  // "failed", so it stays on the wall with its reason: a card of a job you stopped yourself is taken away.
  assert.deepEqual([job.state, job.error, kie.orders], ["failed", "The Studio was switched off before this was ordered.", 0]);
  // While it is checked, before it is a job at all: your own order, and an agent's within the day's allowance.
  const door = new StudioDoor({ studio, store, asks: new Map(), emit() {}, note() {}, nameOf: () => "Codex", you: "Sam", waitMs: 1, withoutAsking: { kie: 50 } });
  const source = studio.sources.get("kie");
  const ready = source.ready.bind(source);
  for (const ask of [() => studio.order(project, fields), () => studio.order(project, { ...fields, requestId: "a-request-of-yours" }), () => door.make({ id: "codex" }, { id: "r", project: project.id }, fields)]) {
    const checking = gate();
    let asked = 0;
    source.ready = async () => (asked++, await checking.held, ready());
    const refused = assert.rejects(ask(), (err) => err.status === 409 && /switched off/.test(err.message));
    await until(() => asked === 1);
    offAndOn();
    checking.open();
    await refused;
  }
  source.ready = ready;
  assert.equal(kie.orders, 0);
  // What is asked for after that is made as ever.
  const fresh = (await studio.order(project, fields)).id;
  await until(() => studio.jobs.get(fresh).state === "done");
});

// ---------------------------------------------------------------- what an agent spent, and what it is told
/** A door for agents on such a Studio: `make()` asks, `gave(request)` is its job. */
function doorOn(studio, store, allowance, notes = []) {
  const asks = new Map();
  const door = new StudioDoor({ studio, store, asks, emit() {}, note: (_, text) => notes.push(text), nameOf: () => "Codex", you: "Sam", waitMs: 1, withoutAsking: { kie: allowance } });
  return { door, asks, notes, gave: (request) => studio.jobs.get(door.requests.get(request).jobId) };
}

test("taking a job off the wall gives nothing back to what agents may spend in a day", async (t) => {
  const { kie, project, store, studio: start, fields } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set("r", room);
  const studio = start();
  const { door, gave } = doorOn(studio, store, 12); // three pictures of 4 credits
  const make = () => door.make({ id: "codex" }, room, fields);
  // One that is made, one that you stop while Kie makes it, and one whose answer was lost. Each is taken off the wall.
  const made = gave((await make()).request);
  await until(() => made.state === "done");
  studio.remove(made.id);
  kie.look = () => ({ code: 200, data: { state: "generating" } });
  const stopped = gave((await make()).request);
  await until(() => stopped.task);
  studio.stop(stopped.id);
  studio.remove(stopped.id);
  assert.equal(studio.spentWithoutAsking("kie"), 8);
  kie.order = () => "drop";
  const lost = gave((await make()).request);
  await until(() => lost.state === "failed");
  studio.remove(lost.id);
  assert.equal(kie.orders, 3);
  assert.equal((await make()).state, "asked", "the day's allowance is used up");
  // The same after a restart. It is over with the day, and a job of yours never counted.
  const next = start();
  assert.equal(next.spentWithoutAsking("kie"), 12);
  assert.equal((await doorOn(next, store, 12).door.make({ id: "codex" }, room, fields)).state, "asked");
  assert.equal(next.spentWithoutAsking("kie", new Date(Date.now() + 24 * 3600e3)), 0);
  // One that Kie refused cost nothing, on the wall or off it.
  kie.order = () => ({ code: 402, msg: "Credits insufficient" });
  const free = doorOn(next, store, 100);
  const refused = free.gave((await free.door.make({ id: "codex" }, room, fields)).request);
  await until(() => refused.state === "failed");
  next.remove(refused.id);
  assert.equal(next.spentWithoutAsking("kie"), 12);
  assert.equal(kie.orders, 4);
});

test("a job that cost more than was said counts with what its service charged", async (t) => {
  const { kie, project, store, studio: start, fields } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set("r", room);
  const studio = start();
  const { door, gave } = doorOn(studio, store, 12);
  kie.look = () => ({ code: 200, data: { ...kie.done().data, creditsConsumed: 11 } });
  const job = gave((await door.make({ id: "codex" }, room, fields)).request);
  await until(() => job.state === "done");
  assert.deepEqual([job.estimate.high, job.credits, studio.spentWithoutAsking("kie")], [4, 11, 11]);
  assert.equal((await door.make({ id: "codex" }, room, fields)).state, "asked");
  studio.remove(job.id);
  assert.equal(studio.spentWithoutAsking("kie"), 11);
});

test("an agent that asks after its order when the app was started again hears how it stands, and is not told to order it once more", async (t) => {
  const { kie, project, store, studio: start, fields } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set("r", room);
  store.rooms.set("other", { id: "other", project: project.id });
  kie.look = () => ({ code: 200, data: { state: "generating" } });
  const before = start();
  const first = doorOn(before, store, 100);
  const free = (await first.door.make({ id: "codex" }, room, fields)).request;
  await until(() => first.gave(free).task);
  // One you said yes to on its card, and a card that was never answered.
  const { door: careful, asks } = doorOn(before, store, 0);
  const carded = (await careful.make({ id: "codex" }, room, fields)).request;
  asks.get(carded).answer("make");
  await until(() => careful.requests.get(carded).jobId && [...before.jobs.values()].every((job) => job.task));
  const open = (await careful.make({ id: "codex" }, room, fields)).request;
  before.pause(); // the app ends

  let door = null;
  const notes = [];
  const studio = start({}, (type, data) => type === "studio" && door.jobChanged(data));
  ({ door } = doorOn(studio, store, 100, notes));
  studio.resume();
  const ask = (request, who = "codex", at = room) => door.status({ id: who }, at, request);
  assert.equal((await ask(free)).state, "making");
  await assert.rejects(ask(free, "claude"), /not known here/, "it is nobody else's");
  await assert.rejects(ask(free, "codex", store.rooms.get("other")), /not known here/);
  await assert.rejects(ask(open), /not known here.*ask again/, "nothing was ordered for this one");
  kie.look = kie.done;
  for (const request of [free, carded]) {
    const got = await until(async () => ((one) => one.state === "done" && one)(await ask(request)));
    assert.equal(got.files.length, 1);
  }
  assert.deepEqual(notes, Array(2).fill("The picture Codex asked for is ready. It is on the Studio's wall of this project."), "the chat hears it too, once each");
  assert.equal(kie.orders, 2);
  // Taken off the wall and the app started again: still no word of ordering it once more.
  studio.remove(door.requests.get(free).jobId);
  studio.pause();
  const last = doorOn(start(), store, 100).door;
  const gone = await last.status({ id: "codex" }, room, free);
  assert.equal(gone.state, "gone");
  assert.match(gone.words, /Do not ask for it again/);
  assert.equal((await last.status({ id: "codex" }, room, carded)).state, "done");
});

test("a failed job's card is good for one new order, however often it is pressed", async (t) => {
  const { kie, project, studio: start, fields } = await bench(t);
  const studio = start();
  kie.order = () => ({ code: 200, data: { taskId: "task_failed" } });
  kie.look = () => ({ code: 200, data: { state: "fail", failMsg: "Internal error" } });
  const failed = async () => {
    const { id } = await studio.order(project, { ...fields, model: "nano-banana-pro" });
    await until(() => studio.jobs.get(id).state === "failed");
    return id;
  };
  let id = await failed();
  // Something else is offered for it. Checking it takes a moment, and both presses are checked at the same time.
  studio.insteadOf = () => ({ source: "kie", model: fields.model });
  const plan = studio.plan.bind(studio);
  studio.plan = async (...given) => (await delay(20), plan(...given));
  kie.look = kie.done;
  let from = kie.orders;
  const both = await Promise.all([studio.orderInstead(id), studio.orderInstead(id)]);
  assert.equal(both[0].id, both[1].id);
  await until(() => [...studio.jobs.values()].every((job) => job.state === "done"));
  assert.equal(kie.orders - from, 1);
  // Taken off the wall in that moment: it is not ordered either.
  kie.look = () => ({ code: 200, data: { state: "fail", failMsg: "Internal error" } });
  id = await failed();
  from = kie.orders;
  const late = studio.orderInstead(id);
  studio.remove(id);
  await assert.rejects(late, /being made already/);
  assert.equal(kie.orders, from);
});

test("Try again and another service share one receipt even across windows, removal and restart", async (t) => {
  const { kie, project, studio: start, fields } = await bench(t);
  for (const order of ["instead", "again", "together"]) {
    const studio = start();
    studio.insteadOf = () => ({ source: "kie", model: fields.model });
    kie.look = () => ({ code: 200, data: { state: "fail", failMsg: "Internal error" } });
    const initial = { ...fields, model: "nano-banana-pro", requestId: `initial-attempt-${order}` };
    const { id } = await studio.order(project, initial);
    await until(() => studio.jobs.get(id).state === "failed");
    kie.look = kie.done;
    const before = kie.orders;
    const retry = { ...initial, requestId: `again-${id}` };
    const again = () => studio.order(project, retry);
    const instead = () => studio.orderInstead(id);
    const [first, second] = order === "instead" ? [await instead(), await again()] :
      order === "again" ? [await again(), await instead()] : await Promise.all([again(), instead()]);
    assert.equal(first.id, second.id);
    assert.equal(first.model, order === "instead" ? fields.model : initial.model);
    await until(() => studio.jobs.get(first.id).state === "done");
    const next = start();
    assert.equal((await next.orderInstead(id)).id, first.id);
    assert.equal((await next.order(project, retry)).id, first.id);
    await assert.rejects(next.order({ id: "elsewhere" }, retry));
    await assert.rejects(next.order(project, initial));
    next.remove(first.id);
    const afterRemoval = start();
    await assert.rejects(afterRemoval.order(project, retry));
    await assert.rejects(afterRemoval.orderInstead(id));
    assert.equal(kie.orders, before + 1);
  }
});

test("an uncertain order never offers or accepts another purchase", async (t) => {
  const { kie, project, studio: start, fields } = await bench(t);
  kie.order = () => "drop";
  const studio = start();
  const { id } = await studio.order(project, fields);
  await until(() => studio.jobs.get(id).state === "failed");
  assert.equal(studio.view(studio.jobs.get(id)).uncertain, true);
  await assert.rejects(studio.order(project, { ...fields, requestId: `again-${id}` }));
  await assert.rejects(studio.orderInstead(id));
  assert.equal(kie.orders, 1);
});

test("active work, charges and scoped status outlive 400 newer gallery entries", async (t) => {
  const { studio: start, store, project } = await bench(t);
  const studio = start();
  const at = new Date().toISOString();
  const room = { id: "r", project: project.id };
  store.rooms.set(room.id, room);
  const asked = { room: room.id, project: project.id, agent: "codex", worker: "w", id: "a" };
  studio.jobs.set("first", { id: "first", project: project.id, at, free: true, state: "making", source: "kie", task: "first", estimate: { high: 7 }, asked });
  for (let i = 0; i <= 400; i++) studio.jobs.set(String(i), { id: String(i), at, state: "done", source: "here" });
  studio.remove("400");
  const next = start();
  assert.equal(next.spentWithoutAsking("kie"), 7);
  assert.equal(next.askedFor(asked.id).task, "first");
  const { door } = doorOn(next, store, 10);
  const status = (where, worker) => door.status({ id: "codex" }, where, asked.id, worker);
  assert.equal((await status(room, "w")).state, "making");
  await assert.rejects(status(room, "another"), /not known here/);
  await assert.rejects(status({ ...room, project: "another" }, "w"), /not known here/);
});

test("a damaged ledger cannot restore the day's allowance", async (t) => {
  const { studio: start, store, project, fields, kie } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set(room.id, room);
  fs.writeFileSync(start().file, "{");
  const studio = start();
  const { door } = doorOn(studio, store, 10);
  assert.equal((await door.make({ id: "codex" }, room, fields)).state, "asked");
  assert.equal(kie.orders, 0);
  const [ask] = door.asks.values();
  ask.answer("make");
  await until(() => [...studio.jobs.values()][0]?.state === "done");
  assert.equal(start().accountingLost, true);
  assert.ok(fs.readdirSync(path.dirname(studio.file)).some((name) => name.startsWith("studio.json.unreadable-")));
  fs.renameSync(studio.file, studio.file + ".aside");
  assert.equal(start().accountingLost, true);
  fs.writeFileSync(studio.file, JSON.stringify({ jobs: [], gone: [{ source: "kie", at: new Date().toISOString(), credits: null }] }));
  assert.equal(start().accountingLost, true);
});

test("one bad row does not empty the wall, and the day after agents may spend again", async (t) => {
  const { studio: start, store, project, fields } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set(room.id, room);
  const at = new Date().toISOString();
  const row = (id, more = {}) => ({ id, project: project.id, source: "kie", kind: "picture", model: "m", modelName: "M", prompt: id, state: "done", files: [], at, doneAt: at, ...more });
  const free = { free: true, estimate: { low: 4, high: 4 } };
  const file = start().file;
  const kept = { jobs: [row("one"), row("two", free), row("no-price", { free: true }), row("odd-bill", { ...free, credits: "many" }), null, { prompt: "no id" }], gone: [{ source: "kie", at, credits: 2 }, { source: "kie", at, credits: null }], sources: [{ id: "kie-2", kind: "kie", name: "Second" }] };
  fs.writeFileSync(file, JSON.stringify(kept));
  const studio = start();
  assert.deepEqual([...studio.jobs.keys()], ["one", "two", "no-price", "odd-bill"]);
  assert.ok(studio.sources.has("kie-2"), "the accounts you added stay");
  assert.equal(studio.gone.length, 1);
  assert.equal(studio.spentWithoutAsking("kie"), Infinity, "today is not known");
  const { door } = doorOn(studio, store, 10);
  assert.equal((await door.make({ id: "codex" }, room, fields)).state, "asked");
  [...door.asks.values()][0].answer("make");
  await until(() => [...studio.jobs.values()].at(-1)?.state === "done");
  const copy = fs.readdirSync(path.dirname(file)).find((name) => name.startsWith("studio.json.unreadable-"));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(path.dirname(file), copy), "utf8")), kept, "the file as it was is kept");

  const again = start();
  assert.equal(again.jobs.size, 5);
  assert.equal(again.accountingLost, true, "also after a restart on the same day");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...saved, accountingLost: new Date(Date.now() - 48 * 3600_000).toISOString() }));
  const later = start();
  assert.equal(later.accountingLost, false);
  assert.ok(Number.isFinite(later.spentWithoutAsking("kie")));
  // A request from before the damage may have been ordered: that stays unsure for good.
  await assert.rejects(doorOn(later, store, 10).door.status({ id: "codex" }, room, "from-before"), /Do not order it again/);
});

test("a history that says its spending is lost, as it was written before the day was kept, counts for today", async (t) => {
  const { studio: start } = await bench(t);
  fs.writeFileSync(start().file, JSON.stringify({ jobs: [], gone: [], sources: [], accountingLost: true }));
  assert.equal(start().accountingLost, true);
});

/** One row of the history, as the Studio writes it. */
const rowOf = (id, more = {}) => ({ id, project: "p", source: "kie", kind: "picture", model: "nano-banana-2-1", modelName: "M", prompt: id, state: "done", shape: "", by: "you", files: [], at: new Date().toISOString(), doneAt: "", ...more });
const copiesOf = (file) => fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith("studio.json.unreadable-")).map((name) => fs.readFileSync(path.join(path.dirname(file), name), "utf8"));

test("an order whose receipt is damaged is still known: neither the request nor a retry of it orders again", async (t) => {
  const { studio: start, store, project, fields, kie } = await bench(t);
  store.rooms.set("r", { id: "r", project: "p" });
  const { file } = start();
  const at = new Date().toISOString();
  const receipt = { state: "gone", id: "removed-one", project: "p", source: "kie", at, credits: 4, orderId: "launch-request-01", asked: { id: "asked-1", room: "r", agent: "codex", project: "p", worker: "" } };
  const child = { state: "gone", id: "removed-two", project: "p", source: "kie", at, credits: 4, retryOf: "failed-parent" };
  const without = ({ source, ...rest }) => rest;
  for (const [what, spoil] of [
    ["no charge", (one) => ({ ...one, credits: null })],
    ["a charge that is no number", (one) => ({ ...one, credits: "many" })],
    ["no date", (one) => ({ ...one, at: "some day" })],
    ["no service", without],
    ["no project", (one) => ({ ...one, project: undefined, credits: null })],
  ]) {
    const kept = JSON.stringify({ jobs: [rowOf("failed-parent", { state: "failed", task: "t", onTheirSide: true, error: "Kie could not make it: no" })], gone: [receipt, child].map(spoil) });
    fs.writeFileSync(file, kept);
    for (const when of ["at once", "after a save and a restart"]) {
      const studio = start();
      const words = `${what}, ${when}`;
      await assert.rejects(studio.order(project, { ...fields, requestId: "launch-request-01" }), { status: 409 }, words);
      await assert.rejects(studio.order(project, { ...fields, requestId: "again-failed-parent" }), { status: 409 }, words);
      await assert.rejects(studio.orderInstead("failed-parent"), { status: 409 }, words);
      assert.equal(doorOn(studio, store, 10).door.studio.askedFor("asked-1")?.state, "gone", words);
      assert.equal(studio.accountingLost, true, words);
      studio.keep(project, "kept.png", png(8, 8)); // anything that saves
    }
    assert.ok(copiesOf(file).includes(kept), `${what}: the file as it was is kept`);
  }
  // A row of the wall that lost its own id keeps the order it stands for.
  fs.writeFileSync(file, JSON.stringify({ jobs: [rowOf(7, { orderId: "launch-request-01" }), rowOf(undefined, { retryOf: "failed-parent" })] }));
  for (const studio of [start(), start()]) {
    await assert.rejects(studio.order(project, { ...fields, requestId: "launch-request-01" }), { status: 409 });
    await assert.rejects(studio.orderInstead("failed-parent"), { status: 409 });
  }
  assert.equal(kie.orders, 0);
});

test("two rows with one id both stay, and what agents spent today is not known then", async (t) => {
  const { studio: start, store, project, fields, kie } = await bench(t);
  const room = { id: "r", project: "p" };
  store.rooms.set("r", room);
  const { file } = start();
  const rows = [
    rowOf("same", { prompt: "the agent's", free: true, estimate: { low: 7, high: 7 }, credits: 7, orderId: "launch-request-01", orderSignature: "a" }),
    rowOf("same", { prompt: "yours", state: "failed", task: "t", onTheirSide: true, error: "Kie could not make it: no", orderId: "launch-request-02", orderSignature: "b" }),
  ];
  for (const jobs of [rows, [...rows].reverse()]) {
    const kept = JSON.stringify({ jobs, gone: [] });
    fs.writeFileSync(file, kept);
    for (const when of ["at once", "after a restart"]) {
      const studio = start();
      assert.deepEqual([...studio.jobs.values()].map((job) => job.prompt).sort(), ["the agent's", "yours"], when);
      assert.equal(new Set(studio.jobs.keys()).size, 2);
      const { door } = doorOn(studio, store, 10);
      assert.equal((await door.make({ id: "codex" }, room, fields)).state, "asked", when);
      for (const requestId of ["launch-request-01", "launch-request-02"]) await assert.rejects(studio.order(project, { ...fields, requestId }), { status: 409 });
      // Which of the two a retry was for cannot be told any more: neither is ordered again by its button.
      for (const id of studio.jobs.keys()) await assert.rejects(studio.orderInstead(id), { status: 409 });
    }
    assert.ok(copiesOf(file).includes(kept));
  }
  assert.equal(kie.orders, 0);
  // The same row twice is one job.
  fs.writeFileSync(file, JSON.stringify({ jobs: [rows[0], rows[0]], gone: [] }));
  assert.equal(start().jobs.size, 1);
});

test("a row with something odd to show takes no other row off the wall, and keeps its charge and its request", async (t) => {
  const { studio: start, project, fields, kie } = await bench(t);
  const { file } = start();
  const free = { free: true, estimate: { low: 4, high: 4 }, credits: 4, orderSignature: "a" };
  const odd = { files: [{}, { 0: "x" }, "x", [null, 5]], given: [[null], {}, "x", [{ file: 5 }]], settings: ["x", [1]], prompt: [{}, 5], error: [{}], shape: [{}], modelName: [5], model: [{}], doneAt: [5], by: [{}], kind: [7, "film"], from: [{}], seconds: ["x"] };
  for (const [field, values] of Object.entries(odd)) for (const value of values) {
    const words = `${field}: ${JSON.stringify(value)}`;
    const kept = JSON.stringify({ jobs: [rowOf("sound"), rowOf("odd", { ...free, orderId: "launch-request-01", [field]: value })], health: { "kie|m": null, "kie|n": { streak: 9, at: new Date().toISOString(), why: 5 } } });
    fs.writeFileSync(file, kept);
    for (const studio of [start(), start()]) {
      const { jobs, counts } = await studio.about();
      assert.deepEqual(jobs.map((job) => job.id).sort(), ["odd", "sound"], words);
      assert.equal(counts.p, 0, words);
      const seen = jobs.find((job) => job.id === "odd");
      assert.ok(Array.isArray(seen.files) && Array.isArray(seen.given) && ["prompt", "error", "shape", "model", "modelName", "by"].every((one) => typeof seen[one] === "string"), words);
      assert.equal(studio.spentWithoutAsking("kie"), 4, `${words}: its charge is known`);
      await assert.rejects(studio.order(project, { ...fields, requestId: "launch-request-01" }), { status: 409 }, words);
    }
    assert.ok(copiesOf(file).includes(kept), words);
  }
  assert.equal(kie.orders, 0);
});

test("a damaged history counts for the day it was first seen, whether or not anything was ordered on it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 30, 15).getTime() });
  const { studio: start, store, fields, kie } = await bench(t);
  const room = { id: "r", project: "p" };
  store.rooms.set("r", room);
  const { file } = start();
  for (const [what, damage] of [
    ["not a history", () => fs.writeFileSync(file, "{")],
    ["one bad row", () => fs.writeFileSync(file, JSON.stringify({ jobs: [rowOf("a", { free: true })] }))],
    ["as it was written before the day was kept", () => fs.writeFileSync(file, JSON.stringify({ jobs: [], accountingLost: true }))],
    ["gone", () => fs.rmSync(file)],
  ]) {
    t.mock.timers.setTime(new Date(2026, 11, 30, 15).getTime());
    fs.writeFileSync(path.join(path.dirname(file), "studio.known"), "1");
    damage();
    const first = start();
    assert.equal(first.accountingLost, true, what);
    // The next day, and nothing was ordered or saved by anybody since.
    t.mock.timers.setTime(new Date(2026, 11, 31, 9).getTime());
    assert.equal(first.accountingLost, false, `${what}: in the app that went on running`);
    const next = start();
    assert.equal(next.accountingLost, false, `${what}: also when it is opened again`);
    assert.equal(next.spentWithoutAsking("kie"), 0);
    await assert.rejects(doorOn(next, store, 10).door.status({ id: "codex" }, room, "from-before"), /Do not order it again/, what);
    // Damage of that day is another matter.
    fs.writeFileSync(file, "{ again");
    assert.equal(start().accountingLost, true, `${what}: new damage`);
  }
  // A date that lies ahead was not written by this app: it cannot switch the asking off until then.
  fs.writeFileSync(file, JSON.stringify({ jobs: [], accountingLost: new Date(2031, 1, 1).toISOString() }));
  assert.equal(start().accountingLost, true);
  // When the repaired history cannot be saved, nothing is ordered either, so nothing goes missing.
  fs.writeFileSync(file, "{");
  fs.mkdirSync(`${file}.next`);
  const shut = start();
  assert.equal(shut.accountingLost, true);
  t.mock.timers.setTime(new Date(2027, 0, 1, 9).getTime());
  await assert.rejects(doorOn(shut, store, 10).door.make({ id: "codex" }, room, fields));
  assert.equal(kie.orders, 0);
  assert.equal(start().accountingLost, true);
  fs.rmdirSync(`${file}.next`);
});

// ---------------------------------------------------------------- a history that cannot be read, or not all of it
/** Reading this file goes wrong `times` times, as the disk says it, and then it is as before. */
function unreadable(t, file, code, times = Infinity) {
  const real = fs.readFileSync;
  const left = { times };
  const mocked = t.mock.method(fs, "readFileSync", (at, ...more) => {
    if (String(at) === file && left.times-- > 0) throw Object.assign(new Error(`${code}: made up`), { code });
    return real(at, ...more);
  });
  return () => mocked.mock.restore();
}
const FIRST = "initial-purchase-01";
/** One order that is done and paid for, and the app closed. */
async function bought(t) {
  const it = await bench(t);
  const studio = it.studio();
  const { id } = await studio.order(it.project, { ...it.fields, requestId: FIRST });
  await until(() => studio.jobs.get(id).state === "done");
  studio.pause();
  assert.equal(it.kie.orders, 1);
  return { ...it, id, file: studio.file, before: fs.readFileSync(studio.file), again: (one, requestId = FIRST) => one.order(it.project, { ...it.fields, requestId }) };
}

for (const code of ["EIO", "ENOENT", "EACCES"]) test(`a history that cannot be read for a moment (${code}) is read again: nothing is lost, and the same request orders nothing`, async (t) => {
  const { studio: start, file, before, again, id, kie } = await bought(t);
  assert.ok(fs.existsSync(path.join(path.dirname(file), "studio.known")));
  const back = unreadable(t, file, code, 1);
  const studio = start();
  back();
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal((await again(studio)).id, id);
  assert.equal(studio.accountingLost, false);
  assert.equal(kie.orders, 1);
  assert.deepEqual(copiesOf(file), []);
});

for (const code of ["EIO", "ENOENT", "EACCES"]) test(`while the history cannot be read (${code}) nothing is saved over it and nothing is ordered, and then it goes on`, async (t) => {
  const { studio: start, file, before, again, id, kie, store, project, fields } = await bought(t);
  const room = { id: "r", project: "p", messages: [] };
  store.rooms.set("r", room);
  // One that was being made when the app was closed.
  const kept = JSON.parse(before);
  kept.jobs.push(rowOf("under-way", { state: "making", sent: true, task: "task_7" }));
  const bytes = JSON.stringify(kept);
  fs.writeFileSync(file, bytes);
  const back = unreadable(t, file, code);
  const studio = start();
  studio.resume();
  await assert.rejects(again(studio), { status: 503 });
  await assert.rejects(again(studio, "launch-request-09"), { status: 503 });
  await assert.rejects(doorOn(studio, store, 10).door.make({ id: "codex" }, room, fields), { status: 503 });
  await assert.rejects(doorOn(studio, store, 10).door.status({ id: "codex" }, room, "from-before"), /Do not order it again/);
  assert.throws(() => studio.keep(project, "kept.png", png(8, 8)), { status: 503 });
  assert.match((await studio.about()).trouble, /cannot be read/);
  assert.equal(studio.spentWithoutAsking("kie"), Infinity);
  assert.equal(fs.readFileSync.mock.calls.length > 0, true);
  back();
  assert.equal(fs.readFileSync(file, "utf8"), bytes);
  assert.equal((await again(studio)).id, id);
  await until(() => studio.jobs.get("under-way").state === "done");
  assert.equal((await studio.about()).trouble, undefined);
  assert.equal(kie.orders, 1);
  assert.deepEqual(copiesOf(file), []);
});

for (const [what, damage] of [["its last sign is gone", (file) => fs.truncateSync(file, fs.statSync(file).size - 1)], ["it is empty", (file) => fs.truncateSync(file, 0)], ["it is gone", (file) => fs.renameSync(file, `${file}.elsewhere`)], ["its rows are gone", (file) => fs.writeFileSync(file, JSON.stringify({ jobs: [null], gone: [] }))]])
  test(`a history that is damaged (${what}) still knows every request that was ordered`, async (t) => {
    const { studio: start, file, again, kie } = await bought(t);
    damage(file);
    const spoilt = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    for (const when of ["at once", "after a restart"]) {
      const studio = start();
      await assert.rejects(again(studio), { status: 409 }, when);
      assert.equal(kie.orders, 1);
    }
    if (spoilt !== null) assert.ok(copiesOf(file).includes(spoilt));
    // Another request was never ordered, and that is known: it goes through as always.
    const studio = start();
    const { id } = await again(studio, "launch-request-02");
    await until(() => studio.jobs.get(id).state === "done");
    assert.equal(kie.orders, 2);
  });

test("when nothing says any more what was ordered, a request from before is not sent until you have looked", async (t) => {
  const { studio: start, file, again, kie } = await bought(t);
  fs.rmSync(path.join(path.dirname(file), "studio.orders"), { force: true });
  fs.truncateSync(file, 10);
  for (const when of ["at once", "after a restart"]) {
    const studio = start();
    for (const requestId of [FIRST, "launch-request-02"]) await assert.rejects(again(studio, requestId), (err) => err.status === 409 && /Look at Kie/.test(err.message) && Boolean(err.anew), when);
  }
  assert.equal(kie.orders, 1);
  // The page asks anew under the name it was given with that no, or with the list: that one was not sent before.
  const studio = start();
  const said = await again(studio).catch((err) => err.anew);
  assert.equal((await studio.about()).anew, said);
  const { id } = await again(studio, `${said}-launch-request-03`);
  await until(() => studio.jobs.get(id).state === "done");
  assert.equal(kie.orders, 2);
  assert.equal((await again(start(), `${said}-launch-request-03`)).id, id);
  assert.equal(kie.orders, 2);
});

test("a failed job whose second try fell out of the history is not tried a third time", async (t) => {
  const { studio: start, project, fields, kie } = await bench(t);
  const studio = start();
  kie.look = () => ({ code: 200, data: { state: "fail", failMsg: "Internal error" } });
  const { id } = await studio.order(project, { ...fields, requestId: FIRST });
  await until(() => studio.jobs.get(id).state === "failed");
  const parent = { ...studio.jobs.get(id) };
  kie.look = kie.done;
  const child = await studio.order(project, { ...fields, requestId: `again-${id}` });
  await until(() => studio.jobs.get(child.id).state === "done");
  studio.pause();
  const book = path.join(path.dirname(studio.file), "studio.orders");
  for (const lose of [() => {}, () => fs.rmSync(book, { force: true })]) {
    lose();
    fs.writeFileSync(studio.file, JSON.stringify({ jobs: [parent, null], gone: [] }));
    for (const next of [start(), start()]) {
      await assert.rejects(next.order(project, { ...fields, requestId: `again-${id}` }), { status: 409 });
      await assert.rejects(next.orderInstead(id), { status: 409 });
    }
  }
  assert.equal(kie.orders, 2);
});

test("an order that cannot be written into the book of orders is not sent", async (t) => {
  const { studio: start, project, fields, kie } = await bench(t);
  const studio = start();
  const next = path.join(path.dirname(studio.file), "studio.orders.next");
  fs.mkdirSync(next);
  await assert.rejects(studio.order(project, { ...fields, requestId: FIRST }));
  await delay(30);
  assert.equal(kie.orders, 0);
  assert.equal(studio.jobs.size, 0);
  fs.rmdirSync(next);
  const { id } = await studio.order(project, { ...fields, requestId: FIRST });
  await until(() => studio.jobs.get(id).state === "done");
});

test("the copy of a damaged history is known by what is in it, not by its name", async (t) => {
  const { studio: start, file } = await bought(t);
  fs.truncateSync(file, fs.statSync(file).size - 1);
  const damaged = fs.readFileSync(file, "utf8");
  start().pause();
  const [copy] = fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith("studio.json.unreadable-"));
  fs.truncateSync(path.join(path.dirname(file), copy), 5);
  fs.writeFileSync(file, damaged);
  start();
  assert.ok(copiesOf(file).includes(damaged), "the whole of it is there");
  assert.ok(copiesOf(file).includes(damaged.slice(0, 5)), "and what lay there before is not written over");
});

test("a history that was put right while the app could not save is not written over", async (t) => {
  const { studio: start, file, before, again, id, project, kie } = await bought(t);
  fs.truncateSync(file, 10);
  fs.mkdirSync(`${file}.next`); // nothing can be saved
  const studio = start();
  fs.rmdirSync(`${file}.next`);
  fs.writeFileSync(file, before); // from a backup
  assert.throws(() => studio.keep(project, "kept.png", png(8, 8)), { status: 503 });
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal((await again(studio)).id, id, "it is read again");
  assert.equal(kie.orders, 1);
});

test("a history as it was written before the day was kept is copied before it is changed; one with nothing wrong is not touched", async (t) => {
  const { studio: start } = await bench(t);
  const { file } = start();
  assert.equal(fs.existsSync(file), false, "none before, none after");
  const home = path.dirname(file);
  const old = JSON.stringify({ jobs: [], gone: [], sources: [], accountingLost: true });
  fs.writeFileSync(file, old);
  start();
  assert.deepEqual(copiesOf(file), [old]);
  for (const kept of [{ jobs: [rowOf("a")], gone: [], sources: [] }, { sources: [{ id: "kie-2", kind: "kie", name: "Second" }] }]) {
    for (const name of fs.readdirSync(home).filter((one) => one.startsWith("studio."))) fs.rmSync(path.join(home, name));
    const text = JSON.stringify(kept, null, 2);
    fs.writeFileSync(file, text);
    start();
    assert.equal(fs.readFileSync(file, "utf8"), text);
    assert.deepEqual(copiesOf(file), []);
  }
});

test("a receipt whose project cannot be read stands for its request in every project", async (t) => {
  const { studio: start, fields, project, kie } = await bench(t);
  const { file } = start();
  for (const spoilt of [{}, [], 7, true]) {
    fs.writeFileSync(file, JSON.stringify({ jobs: [], gone: [{ state: "gone", id: "one", project: spoilt, source: "kie", at: new Date().toISOString(), credits: 4, orderId: FIRST }] }));
    for (const studio of [start(), start()]) {
      await assert.rejects(studio.order(project, { ...fields, requestId: FIRST }), { status: 409 }, JSON.stringify(spoilt));
      assert.equal(studio.accountingLost, true);
    }
  }
  assert.equal(kie.orders, 0);
});

test("what is not known, not a number or less than nothing never makes room for an order without asking", async (t) => {
  const { studio: start, fields, store, kie } = await bench(t);
  const room = { id: "r", project: "p" };
  store.rooms.set("r", room);
  const { file } = start();
  const at = new Date().toISOString();
  const receipt = (more) => ({ state: "gone", id: "one", project: "p", source: "kie", at, orderId: FIRST, ...more });
  const sound = receipt({ credits: 7 });
  for (const [what, odd] of Object.entries({ "no charge": { uncounted: true }, "less than nothing": { uncounted: true, credits: -6 }, "words": { uncounted: true, credits: "x" }, "nothing, as it was written": { uncounted: true, credits: 0 }, "no service": { uncounted: true, credits: 0, source: undefined }, "no date": { uncounted: true, credits: 0, at: undefined } })) {
    fs.writeFileSync(file, JSON.stringify({ jobs: [], gone: [{ ...sound, id: "two", orderId: "launch-request-02" }, receipt(odd)] }));
    for (const studio of [start(), start()]) {
      assert.equal(studio.spentWithoutAsking("kie"), Infinity, what);
      assert.equal((await doorOn(studio, store, 10).door.make({ id: "codex" }, room, fields)).state, "asked", what);
    }
  }
  // Also when it got into a history that is open already.
  const studio = start();
  studio.lostAt = "";
  for (const credits of [NaN, -6, undefined, "4", Infinity]) {
    studio.gone = [sound, receipt({ credits })];
    assert.equal(studio.spentWithoutAsking("kie"), Infinity, String(credits));
  }
  // The day before, it no longer matters.
  studio.gone = [sound, receipt({ uncounted: true, credits: 0, at: new Date(Date.now() - 48 * 3600e3).toISOString() })];
  assert.equal(studio.spentWithoutAsking("kie"), 7);
  assert.equal(kie.orders, 0);
});

test("a price that makes no sense in the history costs no wall: what it came to is kept, the rest is let go", async (t) => {
  const { studio: start } = await bench(t);
  const { file } = start();
  const free = (estimate) => rowOf("odd", { free: true, estimate });
  for (const [odd, clean] of [[{ low: 4, high: 4, per: "bogus" }, { low: 4, high: 4 }], [{ high: 4, per: "constructor" }, { low: 4, high: 4 }], [{ low: "x", high: 4 }, { low: 4, high: 4 }], [{ low: 4 }, { low: 4, high: 4 }], [{ low: 4, high: 6, per: "second" }, { low: 4, high: 6 }]]) {
    const kept = JSON.stringify({ jobs: [free(odd)], gone: [] });
    fs.writeFileSync(file, kept);
    for (const studio of [start(), start()]) {
      assert.deepEqual((await studio.about()).jobs[0].estimate, clean, kept);
      assert.equal(studio.spentWithoutAsking("kie"), clean.high);
    }
    assert.ok(copiesOf(file).includes(kept));
  }
});

test("two jobs that end up with one name for their files each keep their own", async (t) => {
  const { studio: start, kie, folder } = await bench(t);
  const { file } = start();
  const row = (id) => rowOf(id, { state: "making", sent: true, task: `task_${id}`, prompt: "A red kite" });
  fs.writeFileSync(file, JSON.stringify({ jobs: [row("abcdef123456"), { ...row("abcdef123456"), task: "task_other" }, row("abcdef999999")], gone: [] }));
  // Somebody's own file of that name was there before.
  const own = path.join(folder, "studio", "a-red-kite-abcdef.png");
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, "my own");
  let n = 0;
  const made = [];
  kie.file = () => (made.push(png(8, 8, [(n += 40), 0, 0])), made.at(-1));
  const studio = start();
  studio.resume();
  await until(() => [...studio.jobs.values()].every((job) => job.state === "done"));
  const files = [...studio.jobs.values()].flatMap((job) => job.files);
  assert.equal(new Set(files).size, 3);
  assert.deepEqual(files.map((one) => fs.readFileSync(one).toString("hex")).sort(), made.map((one) => one.toString("hex")).sort());
  assert.equal(fs.readFileSync(own, "utf8"), "my own");
});

test("a charge reported on acceptance counts even when the next lookup fails", async (t) => {
  const { studio: start, store, project, fields, kie } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set(room.id, room);
  const studio = start();
  const { door, gave } = doorOn(studio, store, 100);
  kie.order = () => ({ code: 200, data: { taskId: "accepted", creditsConsumed: "11" } });
  kie.look = () => ({ code: 401 });
  const job = gave((await door.make({ id: "codex" }, room, fields)).request);
  await until(() => job.state === "failed");
  assert.equal(start().spentWithoutAsking("kie"), 11);
});

test("a bill arriving after stop and removal updates the original receipt", async (t) => {
  const { studio: start, store, project, fields, kie } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set(room.id, room);
  const studio = start();
  const { door, gave } = doorOn(studio, store, 100);
  const checking = gate();
  kie.look = async () => {
    await checking.held;
    return { code: 200, data: { state: "fail", creditsConsumed: 11 } };
  };
  const job = gave((await door.make({ id: "codex" }, room, fields)).request);
  await until(() => kie.looks);
  studio.stop(job.id);
  studio.remove(job.id);
  checking.open();
  await until(() => !studio.running.has(job.id));
  assert.equal(start().spentWithoutAsking("kie"), 11);
});

test("moving a chat invalidates a pending card before it can order", async (t) => {
  const { studio: start, store, project, fields, kie } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set(room.id, room);
  const studio = start();
  const { door, asks } = doorOn(studio, store, 0);
  const { request } = await door.make({ id: "codex" }, room, fields, "w");
  room.project = "another";
  asks.get(request).answer("make");
  assert.equal(studio.jobs.size, 0);
  assert.equal(kie.orders, 0);
  await assert.rejects(door.status({ id: "codex" }, room, request, "w"), /not known here/);
});

test("the service's bill survives a failed job, a failed local download, removal and restart", async (t) => {
  const { studio: start, store, project, fields, kie } = await bench(t);
  const room = { id: "r", project: project.id };
  store.rooms.set(room.id, room);
  const studio = start();
  const { door, gave } = doorOn(studio, store, 100);
  const member = { id: "codex" };
  kie.file = () => "drop";
  kie.upload = () => ({ code: 200, data: "" });
  let expected = 0;
  for (const [data, bill] of [[{ state: "fail", creditsConsumed: 11 }, 11], [{ ...kie.done().data, creditsConsumed: "11" }, 11], [{ state: "fail" }, 4]]) {
    kie.look = () => ({ code: "200", data });
    const { request } = await door.make(member, room, fields, "w");
    const job = gave(request);
    await until(() => job.state === "failed");
    expected += bill;
    assert.equal(studio.spentWithoutAsking("kie"), expected);
    studio.remove(job.id);
    const next = start();
    assert.equal(next.spentWithoutAsking("kie"), expected);
    const restored = doorOn(next, store, 100).door;
    await assert.rejects(restored.status(member, room, request, "other"), /not known here/);
    assert.equal((await restored.status(member, room, request, "w")).state, "gone");
  }
});

test("Higgsfield never guesses between two jobs or creates after switching off during workspace recovery", async (t) => {
  const { folder, studio: start } = await bench(t);
  const studio = start();
  const source = studio.sources.get("higgsfield");
  const program = path.join(folder, "higgsfield");
  source.program = () => program;
  source.ready = async () => true;
  const model = { id: "kite", has: new Set(["prompt"]), must: new Map() };
  const job = { prompt: "red" };
  const go = await source.open();
  const same = { job_type: model.id, params: job, created_at: new Date(Date.now() + 1_000).toISOString() };
  const jobs = ["one", "two"].map((id) => ({ id, ...same }));
  fs.writeFileSync(program, `#!/bin/sh
if [ "$2" = "create" ]; then echo '{"accepted":true}'; else echo '${JSON.stringify(jobs)}'; fi
`, { mode: 0o755 });
  await assert.rejects(go.start(job, model), /no number/);
  const creates = path.join(folder, "creates");
  const finding = path.join(folder, "finding");
  fs.writeFileSync(program, `#!/bin/sh
if [ "$1" = "workspace" ]; then
  echo yes > "${finding}"
  /bin/sleep 0.25
  echo '[{"id":"ws"}]'
else
  echo create >> "${creates}"
  echo 'Error: No workspace selected.' >&2
  exit 4
fi
`);
  const asked = studio.pauses;
  const making = assert.rejects(go.start(job, model, () => studio.pauses === asked));
  await until(() => fs.existsSync(finding));
  studio.pause();
  studio.resume();
  await making;
  assert.equal(fs.readFileSync(creates, "utf8"), "create\n");
});
