// Swarm workers share this process's pool, even across different chats. No live agents.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Hive } from "../hive.mjs";
import { Store } from "../store.mjs";
import { fakeAgent, startServer } from "./helpers.mjs";

const lead = { id: "lead", name: "Lead" };
function setup(options = {}) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "hive-queue-")));
  const project = store.createProject("Test");
  const room = () => store.createRoom({
    project: project.id, lead: lead.id, to: [lead.id],
    workerConfig: { a: { count: 4, model: "individual", effort: "high" }, b: { count: 4 } },
  });
  const started = [], woken = [], halted = [];
  const hive = new Hive({
    store, emit() {}, roster: () => ["lead", "a", "b", "c"].map(id => ({ id, name: id, status: "ready" })),
    dispatch: req => started.push(req), halt: (...args) => { halted.push(args); return true; },
    wakeLead: req => woken.push(req), activeTurn: () => ({ round: "turn" }), ...options,
  });
  const run = (chat, task, extra) => hive.delegate(lead, chat, { agent: "a", task, ...extra });
  return { store, hive, started, woken, halted, room, run };
}

test("three workers by default, FIFO across rooms and a single lead wake after all siblings finish", async () => {
  const { hive, started, room, run, woken } = setup();
  const first = room(), second = room();
  const jobs = [run(first, "1"), run(second, "2"), run(first, "3"), run(second, "4"), run(first, "5")];
  assert.deepEqual(jobs.map(d => d.status), ["running", "running", "running", "queued", "queued"]);
  assert.equal(started.length, 3);
  assert.equal(hive.agents(first.id).queuedCount, 1);
  assert.match(hive.digest(first.id), /read\/queued/);
  const waiting = hive.wait(first.id);
  hive.finish(first.id, jobs[2].id, { text: "three" });
  hive.finish(second.id, jobs[1].id, { text: "two" });
  assert.deepEqual(started.map(job => job.delegation.task), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(started.slice(3).map(job => [job.model, job.effort]), [["individual", "high"], ["individual", "high"]]);
  hive.finish(first.id, jobs[0].id, { text: "one" });
  assert.equal(woken.length, 0);
  hive.finish(first.id, jobs[4].id, { text: "five" });
  const result = await waiting;
  assert.equal(result.settled, true);
  assert.deepEqual(result.delegations.map(d => d.summary), ["one", "three", "five"]);
  assert.equal(woken.length, 1);
  assert.deepEqual(woken[0].batch.map(d => d.fullOutput), ["one", "three", "five"]);
  hive.finish(first.id, jobs[4].id);
  hive.finish(second.id, jobs[3].id);
  assert.deepEqual(woken.map(item => item.room.id), [first.id, second.id]);
});

test("queued seats and write locks stay reserved, and cancelling a waiting job never starts it", () => {
  const { hive, started, room, run, halted } = setup({ maxConcurrentWorkers: 1 });
  const first = room(), second = room();
  const busy = run(first, "busy");
  const queued = run(second, "write", { agent: "c", mode: "write" });
  assert.throws(() => run(second, "same seat", { agent: "c" }), /already/);
  assert.throws(() => run(first, "second write", { mode: "write" }), /write lock/);
  assert.equal(hive.clear(second.id).delegations[0].status, "queued");
  assert.equal(hive.cancel(second.id, queued.id).status, "stopped");
  assert.equal(halted.length, 0);
  assert.equal(hive.view(second.id).writeLock, null);
  const next = run(second, "next", { agent: "c", mode: "write" });
  hive.finish(first.id, busy.id);
  assert.deepEqual(started.map(job => job.delegation.id), [busy.id, next.id]);
  run(first, "after cancel");
  assert.equal(hive.cancel(second.id, next.id).status, "stopping");
  assert.equal(hive.cancel(second.id, next.id).status, "stopping");
  assert.equal(halted.length, 1);
  assert.equal(started.length, 2);
  assert.equal(hive.view(first.id).writeLock.delegationId, next.id);
  hive.finish(second.id, next.id);
  assert.equal(hive.view(first.id).writeLock, null);
  assert.equal(hive.readResult(second.id, next.id).status, "stopped");
  assert.equal(started[2].delegation.task, "after cancel");
});

test("room and seat limits still count queued work, and stop suppresses a later lead restart", () => {
  const { hive, room, run, started, woken } = setup({ maxConcurrentWorkers: 1 });
  const chat = room();
  const first = run(chat, "first");
  for (let i = 1; i < 4; i++) run(chat, String(i));
  assert.throws(() => run(chat, "fifth"), /4\/4/);
  for (let i = 0; i < 4; i++) run(chat, "b" + i, { agent: "b" });
  assert.throws(() => run(chat, "ninth", { agent: "c" }), err => err.status === 429);
  assert.equal(hive.stopQueued(chat.id, "b"), 4);
  assert.equal(hive.stopQueued(chat.id), 3);
  hive.finish(chat.id, first.id, { text: "late response" });
  assert.equal(started.length, 1);
  assert.equal(woken.length, 0);
});

test("failures and invalidated jobs cannot block the next task or run in a different project", () => {
  const started = [];
  const { hive, room, run } = setup({ maxConcurrentWorkers: 1, dispatch(job) {
    if (job.delegation.task === "failed") throw new Error("no agent");
    started.push(job.delegation.task);
  } });
  const first = room(), stale = room(), third = room();
  const busy = run(first, "first");
  const bad = run(first, "failed", { mode: "write" });
  const moved = run(stale, "stale");
  stale.project = "different";
  run(third, "last");
  hive.finish(first.id, busy.id, { error: "first failed too" });
  assert.equal(hive.readResult(first.id, bad.id).status, "failed");
  assert.equal(hive.view(first.id).writeLock, null);
  assert.equal(hive.readResult(stale.id, moved.id).status, "stopped");
  assert.deepEqual(started, ["first", "last"]);
});

test("restart stops queued and running jobs without replaying them", async () => {
  const { hive, room, run, store } = setup({ maxConcurrentWorkers: 1 });
  const chat = room();
  run(chat, "first");
  run(chat, "second", { mode: "write" });
  const fresh = new Hive({ store, roster: hive.roster, emit() {}, dispatch: () => assert.fail("replayed") });
  const result = await fresh.wait(chat.id);
  assert.equal(result.settled, true);
  assert.deepEqual(result.delegations.map(item => item.status), ["stopped", "stopped"]);
  assert.equal(fresh.view(chat.id).writeLock, null);
});

test("a rejected queue write leaves no future dispatch or write lock", () => {
  const { hive, room, run, started } = setup({ maxConcurrentWorkers: 1 });
  const first = room(), second = room();
  const busy = run(first, "busy");
  const dir = second.dir;
  second.dir = path.join(dir, "missing");
  assert.throws(() => run(second, "unaccepted task", { mode: "write" }), { code: "ENOENT" });
  second.dir = dir;
  assert.equal(hive.view(second.id).writeLock, null);
  assert.equal(hive.view(second.id).delegations.length, 0);
  hive.finish(first.id, busy.id);
  assert.equal(started.length, 1);
});

test("server applies the configured cap, reports queued tasks and stops the entire room", async t => {
  const s = await startServer({
    config: { hive: { maxConcurrentWorkers: 1 } },
    agents: dir => [fakeAgent("lead", path.join(dir, "lead.log")), fakeAgent("worker", path.join(dir, "work.log"), { waitMs: 5000 })],
  });
  t.after(() => s.stop());
  const url = "/api/rooms/" + s.room;
  await s.post(url, { mode: "swarm", swarmLead: "lead", workerConfig: { worker: { count: 2 } } });
  await s.post(url + "/messages", { text: "Plan", to: ["lead"] });
  await s.answerFrom(s.room, "lead");
  const door = s.lines(path.join(s.dir, "lead.log")).find(line => line.handed).handed.find(tool => tool.name === "shared-memory");
  const pass = door.env.find(x => x.name === "ABRACADABRA_PASS").value;
  const call = (what, body) => fetch(s.base + "/api/door/hive/" + what, {
    method: "POST", body: JSON.stringify(body),
    headers: { Authorization: "Bearer " + pass, "Content-Type": "application/json", "X-Abracadabra-Agent": "lead", "X-Abracadabra-Room": s.room },
  }).then(res => res.json());
  const first = await call("delegate", { agent: "worker", task: "wait" });
  const next = await call("delegate", { agent: "worker", task: "wait too" });
  assert.deepEqual([first.status, next.status], ["running", "queued"]);
  const ids = [first.id, next.id];
  const pending = await call("wait", { ids, timeoutSeconds: 1 });
  assert.deepEqual(pending.pending, ids);
  assert.equal((await s.post(url + "/stop")).body.stopped, 2);
  const done = await call("wait", { ids, timeoutSeconds: 8 });
  assert.deepEqual(done.delegations.map(d => d.status), ["stopped", "stopped"]);
  assert.equal(s.prompts(path.join(s.dir, "work.log")).length, 1);
  assert.equal(s.prompts(path.join(s.dir, "lead.log")).length, 1);
});
