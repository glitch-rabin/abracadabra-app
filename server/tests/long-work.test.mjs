// How long an answer may take, and when an agent has to wait for your OK.
//
// An answer used to be stopped after ten minutes, whatever the agent was doing, also while it was waiting for
// your OK. Now an answer is stopped only when the agent shows no sign of life for a long while (half an hour,
// "quietSeconds" in the config). The time it waits for your OK does not count. A limit on the whole answer exists
// only when the config sets one ("turnLimitSeconds"). The old "turnTimeoutSeconds" no longer does anything.
//
// A project can be set to "Don't ask": then no agent waits for your OK there.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s; // quiet limit of one second, and the old setting at one second too
let capped; // a limit on the whole answer
const logs = {};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  s = await startServer({
    config: { quietSeconds: 1, turnTimeoutSeconds: 1 },
    agents: (dir) => {
      for (const id of ["worker", "sleeper", "asker", "moded", "wild"]) logs[id] = path.join(dir, `${id}.jsonl`);
      return [
        fakeAgent("worker", logs.worker, { ticks: "6:400" }), // busy for about two and a half seconds, and it shows
        fakeAgent("sleeper", logs.sleeper, { waitMs: 4000 }), // silent for four seconds
        fakeAgent("asker", logs.asker, { permissions: "ask", asks: "named" }), // asks for an OK before it runs a command
        // The stand-in starts a session in its mode "auto". Here "careful" is its mode for changing freely.
        fakeAgent("moded", logs.moded, { hasModes: true, modes: { ask: "auto", edit: "careful" } }),
        fakeAgent("wild", logs.wild, { hasModes: true, modes: { ask: "auto", edit: "auto", free: "careful" } }), // the config names a mode of its own for "Don't ask"
      ];
    },
  });
  capped = await startServer({
    config: { turnLimitSeconds: 2, quietSeconds: 30 },
    agents: (dir) => [fakeAgent("busy", path.join(dir, "busy.jsonl"), { ticks: "12:400" })], // busy for almost five seconds
  });
});

after(async () => {
  await s?.stop();
  await capped?.stop();
});

const messages = async (server, room) => (await server.get(`/api/rooms/${room}/messages`)).body;
const notes = async (server, room) => (await messages(server, room)).filter((m) => m.kind === "note").map((m) => m.text);
const lastPrompt = (id) => s.lines(logs[id]).findLast((line) => line.prompt);
/** Wait until a chat has a note (the agent was stopped) or an answer from that agent. */
const outcome = async (server, room, agent) => {
  for (let tries = 0; tries < 400; tries++) {
    const all = await messages(server, room);
    const answer = all.find((m) => m.from === agent);
    const note = all.find((m) => m.kind === "note");
    if (answer || note) return { answer: answer?.text || "", note: note?.text || "" };
    await sleep(25);
  }
  throw new Error("nothing happened in the chat");
};
/** Wait until the chat says an agent was stopped. Gives that line, and whether anything the agent still wrote is marked as stopped. */
const stopped = async (server, room, agent) => {
  for (let tries = 0; tries < 400; tries++) {
    const all = await messages(server, room);
    const note = all.find((m) => m.kind === "note");
    if (note) return { note: note.text, finished: all.some((m) => m.from === agent && !m.stopped) };
    await sleep(25);
  }
  throw new Error("the chat never said the agent was stopped");
};
const projectWith = async (server, hands) => {
  const id = (await server.post("/api/projects", { name: `P-${hands}-${Math.random().toString(36).slice(2, 6)}` })).body.id;
  const set = await server.post(`/api/projects/${id}`, { hands, ...(hands === "free" ? { agreed: true } : {}) });
  return { id, set, room: (await server.post("/api/rooms", { project: id })).body.id };
};

test("an agent that keeps working is not stopped, however long the quiet limit or the old ten-minute setting is passed in total", async () => {
  const room = await s.newRoom();
  const started = Date.now();
  await s.post(`/api/rooms/${room}/messages`, { text: "A long job.", to: ["worker"] });
  const got = await outcome(s, room, "worker");
  assert.deepEqual(got, { answer: "Got it. Pictures: 0.", note: "" });
  assert.ok(Date.now() - started > 2000, "it worked for longer than both one-second settings");
});

test("an agent that shows no sign of life for longer than the quiet limit is stopped, and the chat says why", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Go quiet.", to: ["sleeper"] });
  const got = await stopped(s, room, "sleeper");
  assert.match(got.note, /Sleeper showed no sign of life for 1 second, so it was stopped\./);
  assert.equal(got.finished, false, "nothing it wrote counts as a finished answer");
});

test("the time an agent waits for your OK does not count: it is still there when you answer late", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "run: ls", to: ["asker"] });
  let question;
  for (let tries = 0; tries < 200 && !question; tries++) {
    question = (await s.get("/api/state")).body.asks.find((ask) => ask.room === room);
    if (!question) await sleep(25);
  }
  assert.ok(question, "it asks for your OK");
  await sleep(2200); // more than twice the quiet limit goes by while it waits for you
  assert.deepEqual(await notes(s, room), [], "it was not stopped while it waited");
  await s.post(`/api/asks/${question.id}`, { optionId: "yes" });
  const answer = await s.answerFrom(room, "asker");
  assert.equal(answer.text, "Ran it.");
});

test("a limit on the whole answer exists only when the config sets one", async () => {
  const room = await capped.newRoom();
  await capped.post(`/api/rooms/${room}/messages`, { text: "A long job.", to: ["busy"] });
  const got = await stopped(capped, room, "busy");
  assert.match(got.note, /Busy took longer than 2 seconds, so it was stopped\./);
  assert.equal(got.finished, false);
});

test("a project set to \"Don't ask\": the agent is not held up, and nothing waits for your OK", async () => {
  const { set, room } = await projectWith(s, "free");
  assert.deepEqual([set.status, set.body.hands], [200, "free"]);
  await s.post(`/api/rooms/${room}/messages`, { text: "run: ls", to: ["asker"] });
  const answer = await s.answerFrom(room, "asker");
  assert.equal(answer.text, "Ran it.");
  assert.deepEqual((await s.get("/api/state")).body.asks.filter((ask) => ask.room === room), []);
  assert.deepEqual(await notes(s, room), [], "and no line about an OK you never gave");
});

test("switching a project to \"Don't ask\" also answers what is waiting for your OK there at that moment", async () => {
  const { id, room } = await projectWith(s, "ask");
  await s.post(`/api/rooms/${room}/messages`, { text: "run: ls", to: ["asker"] });
  let question;
  for (let tries = 0; tries < 200 && !question; tries++) {
    question = (await s.get("/api/state")).body.asks.find((ask) => ask.room === room);
    if (!question) await sleep(25);
  }
  assert.ok(question);
  // Taking a right away while an agent works: the answer says that one still goes by the old rule. Giving one does not.
  assert.equal((await s.post(`/api/projects/${id}`, { hands: "edit" })).body.working, undefined);
  assert.equal((await s.post(`/api/projects/${id}`, { hands: "ask" })).body.working, 1);
  await s.post(`/api/projects/${id}`, { hands: "free", agreed: true });
  assert.equal((await s.answerFrom(room, "asker")).text, "Ran it.");
  assert.deepEqual((await s.get("/api/state")).body.asks.filter((ask) => ask.room === room), []);
  assert.equal((await s.post(`/api/projects/${id}`, { hands: "ask" })).body.working, undefined, "nobody works any more");
});

test("the first \"Don't ask\" takes a yes that is kept on the server, whichever page or program switches it", async () => {
  const fresh = await startServer({ agents: (dir) => [fakeAgent("asker", path.join(dir, "asker.jsonl"), { permissions: "ask", asks: "command" })] });
  try {
    const { id, room } = await projectWith(fresh, "ask");
    const hands = async (project) => (await fresh.get("/api/state")).body.projects.find((one) => one.id === project).hands;
    await fresh.post(`/api/rooms/${room}/messages`, { text: "run: ls", to: ["asker"] });
    for (let tries = 0; tries < 200 && !(await fresh.get("/api/state")).body.asks.length; tries++) await sleep(25);
    // No yes: nothing of the request happens, and it says how many questions would get theirs.
    const refused = await fresh.post(`/api/projects/${id}`, { hands: "free", name: "Renamed on the way" });
    assert.deepEqual([refused.status, refused.body.needsYes, refused.body.waiting], [409, "free", 1]);
    assert.match(refused.body.error, /Nothing was changed/);
    assert.equal(await hands(id), "ask");
    assert.ok(!(await fresh.get("/api/state")).body.projects.some((one) => one.name === "Renamed on the way"));
    assert.equal((await fresh.get("/api/state")).body.asks.length, 1, "the question still waits");
    // The yes counts once it was switched, and says how many questions it answered.
    const set = await fresh.post(`/api/projects/${id}`, { hands: "free", agreed: true });
    assert.deepEqual([set.status, set.body.hands, set.body.answered], [200, "free", 1]);
    // From then on no window, page or program is asked again, also after a restart.
    const second = (await fresh.post("/api/projects", { name: "Second" })).body.id;
    assert.equal((await fresh.post(`/api/projects/${second}`, { hands: "free" })).status, 200);
    await fresh.restart();
    const third = (await fresh.post("/api/projects", { name: "Third" })).body.id;
    assert.equal((await fresh.post(`/api/projects/${third}`, { hands: "free" })).status, 200);
  } finally {
    await fresh.stop();
  }
});

test("a new machine's first project asks first, as the welcome says", async () => {
  const fresh = await startServer();
  try {
    const [general] = (await fresh.get("/api/state")).body.projects;
    assert.deepEqual([general.name, general.hands], ["General", "ask"]);
  } finally {
    await fresh.stop();
  }
});

test("in a project that asks first, the same agent still waits for you", async () => {
  const { room } = await projectWith(s, "ask");
  await s.post(`/api/rooms/${room}/messages`, { text: "run: ls", to: ["asker"] });
  let question;
  for (let tries = 0; tries < 200 && !question; tries++) {
    question = (await s.get("/api/state")).body.asks.find((ask) => ask.room === room);
    if (!question) await sleep(25);
  }
  assert.ok(question);
  await s.post(`/api/asks/${question.id}`, { optionId: "no" });
  assert.equal((await s.answerFrom(room, "asker")).text, "Not allowed.");
});

test("\"Don't ask\" puts an agent in its mode for changing freely, or in the one the config names for it", async () => {
  const free = await projectWith(s, "free");
  await s.post(`/api/rooms/${free.room}/messages`, { text: "Hello.", to: ["moded", "wild"] });
  await s.answerFrom(free.room, "moded");
  await s.answerFrom(free.room, "wild");
  assert.equal(lastPrompt("moded").mode, "careful", "no mode of its own for it in the config: the one for changing freely");
  assert.equal(lastPrompt("wild").mode, "careful", "the config names one");
});

test("only the three settings exist: anything else leaves the project as it was", async () => {
  const { id } = await projectWith(s, "ask");
  await s.post(`/api/projects/${id}`, { hands: "anything" });
  assert.equal((await s.get("/api/state")).body.projects.find((project) => project.id === id).hands, "ask");
});
