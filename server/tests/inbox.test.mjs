// The inbox holds what arrives, like mail: an agent that needs your OK, answers you have not seen, and your
// tasks. A task is a chat that stays in the inbox until you finish it; any other chat is just a chat.
// The server keeps what the page cannot work out by itself: whether a chat is a task, whether it is done,
// whether any agent has answered in it yet, and its latest line, so a list can say where each one stands
// without loading every chat.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s;

before(async () => {
  s = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl")), fakeAgent("slow", path.join(dir, "slow.jsonl"), { waitMs: 700 })],
  });
});

after(async () => {
  await s?.stop();
});

const chat = async (id) => (await s.get("/api/state")).body.rooms.find((room) => room.id === id);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

test("a chat with only your own note is a to-do: nobody has answered, and its latest line is your note", async () => {
  const room = await s.newRoom();
  assert.deepEqual({ answers: (await chat(room)).answers, last: (await chat(room)).last }, { answers: 0, last: null }, "an empty chat has nothing to say");
  await s.post(`/api/rooms/${room}/messages`, { text: "Call the printer about the flyers", to: [] });
  const now = await chat(room);
  assert.equal(now.answers, 0);
  assert.deepEqual({ from: now.last.from, text: now.last.text }, { from: "you", text: "Call the printer about the flyers" });
  assert.equal(now.done, false);
});

test("once an agent has answered, the chat says so and its latest line is the agent's", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "One line on pricing.", to: ["codex"] });
  const answer = await s.answerFrom(room, "codex");
  const now = await chat(room);
  assert.equal(now.answers, 1);
  assert.deepEqual({ from: now.last.from, text: now.last.text }, { from: "codex", text: answer.text });
});

test("a long latest line is cut short, on one line", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: `First line of the note.\n\nSecond part.   ${"More words. ".repeat(40)}`, to: [] });
  const { last } = await chat(room);
  assert.ok(last.text.startsWith("First line of the note. Second part. More words."), last.text);
  assert.ok(last.text.length <= 161, `at most 160 letters and a sign that it goes on (${last.text.length})`);
  assert.ok(last.text.endsWith("…"));
  assert.ok(!last.text.includes("\n"));
});

test("a chat can be marked done and opened again, and says when it was done", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Send the invoice", to: [] });
  const done = await s.post(`/api/rooms/${room}`, { done: true });
  assert.equal(done.status, 200);
  assert.equal(done.body.done, true);
  assert.ok(Date.now() - new Date(done.body.doneAt).getTime() < 5000, "done just now");
  assert.equal((await chat(room)).done, true);
  const open = await s.post(`/api/rooms/${room}`, { done: false });
  assert.deepEqual({ done: open.body.done, doneAt: open.body.doneAt }, { done: false, doneAt: "" });
});

test("done is still done after a restart", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Renew the domain", to: [] });
  await s.post(`/api/rooms/${room}`, { done: true });
  await s.restart();
  const now = await chat(room);
  assert.equal(now.done, true);
  assert.ok(now.doneAt);
});

test("writing in a done chat opens it again", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Book the venue", to: [] });
  await s.post(`/api/rooms/${room}`, { done: true });
  await s.post(`/api/rooms/${room}/messages`, { text: "They moved the date, look again", to: [] });
  assert.equal((await chat(room)).done, false);
});

test("an answer that arrives in a done chat opens it again", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "One line on pricing.", to: ["slow"] });
  await sleep(150); // the agent is still writing
  await s.post(`/api/rooms/${room}`, { done: true });
  assert.equal((await chat(room)).done, true);
  await s.answerFrom(room, "slow");
  assert.equal((await chat(room)).done, false, "there is something new to look at");
});

test("an empty chat cannot be marked done: there is nothing to finish", async () => {
  const room = await s.newRoom();
  const tried = await s.post(`/api/rooms/${room}`, { done: true });
  assert.equal(tried.status, 400);
  assert.match(tried.body.error, /empty/i);
});

test("a to-do is written down in one go: a new chat in the project with your note, and nobody is asked", async () => {
  const project = (await s.post("/api/projects", { name: "Errands" })).body.id;
  const made = await s.post("/api/todos", { project, text: "Call the printer about the flyers" });
  assert.equal(made.status, 200);
  assert.deepEqual({ project: made.body.project, name: made.body.name, count: made.body.count, answers: made.body.answers, done: made.body.done }, { project, name: "Call the printer about the flyers", count: 1, answers: 0, done: false });
  assert.deepEqual({ from: made.body.last.from, text: made.body.last.text }, { from: "you", text: "Call the printer about the flyers" });
  // Each to-do is a chat of its own.
  const second = await s.post("/api/todos", { project, text: "Renew the domain" });
  assert.notEqual(second.body.id, made.body.id);
  assert.deepEqual((await s.get("/api/state")).body.rooms.filter((room) => room.project === project).map((room) => room.name).sort(), ["Call the printer about the flyers", "Renew the domain"]);
});

test("a to-do that names an agent with @ still asks nobody: it is only written down", async () => {
  const project = (await s.post("/api/projects", { name: "Later" })).body.id;
  const made = await s.post("/api/todos", { project, text: "Ask @Codex to tidy the footer" });
  await sleep(300);
  const state = (await s.get("/api/state")).body;
  assert.equal(state.turns.filter((turn) => turn.room === made.body.id).length, 0, "no agent is writing");
  assert.equal(state.rooms.find((room) => room.id === made.body.id).answers, 0);
});

test("a to-do needs words, and a project that exists", async () => {
  const project = (await s.post("/api/projects", { name: "Empty" })).body.id;
  const blank = await s.post("/api/todos", { project, text: "   " });
  assert.equal(blank.status, 400);
  assert.match(blank.body.error, /Write the to-do first/);
  assert.equal((await s.post("/api/todos", { project: "nowhere", text: "Something" })).status, 404);
});

test("a to-do is a task: it stays in the inbox until it is done, also once an agent has answered in it", async () => {
  const project = (await s.post("/api/projects", { name: "Tasks" })).body.id;
  const made = (await s.post("/api/todos", { project, text: "Draft the launch post" })).body;
  assert.equal(made.task, true);
  await s.post(`/api/rooms/${made.id}/messages`, { text: "Go ahead and draft it.", to: ["codex"] });
  await s.answerFrom(made.id, "codex");
  const now = await chat(made.id);
  assert.deepEqual({ task: now.task, answers: now.answers, done: now.done }, { task: true, answers: 1, done: false });
});

test("a chat you only asked something in is not a task", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "One line on pricing.", to: ["codex"] });
  await s.answerFrom(room, "codex");
  assert.equal((await chat(room)).task, false);
});

test("a note you wrote with nobody asked counts as a task too, until an agent answers in it", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Remember to renew the licence", to: [] });
  assert.equal((await chat(room)).task, true);
});

test("any chat can be kept in the inbox as a task, and taken out again; that is kept across a restart", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "One line on pricing.", to: ["codex"] });
  await s.answerFrom(room, "codex");
  const kept = await s.post(`/api/rooms/${room}`, { task: true });
  assert.equal(kept.body.task, true);
  await s.restart();
  assert.equal((await chat(room)).task, true);
  assert.equal((await s.post(`/api/rooms/${room}`, { task: false })).body.task, false);
  // Taken out by hand, a note-only chat stays out too.
  const note = await s.newRoom();
  await s.post(`/api/rooms/${note}/messages`, { text: "Just a thought", to: [] });
  assert.equal((await s.post(`/api/rooms/${note}`, { task: false })).body.task, false);
});

test("what was written later is the more recent one, always: also two to-dos written within the same instant", async () => {
  const home = (await s.post("/api/projects", { name: "Quick hands" })).body.id;
  const pairs = [];
  for (let i = 0; i < 60; i++) {
    const first = (await s.post("/api/todos", { project: home, text: `first ${i}` })).body;
    const second = (await s.post("/api/todos", { project: home, text: `second ${i}` })).body;
    pairs.push([first, second]);
  }
  // The inbox lists the most recent first. With the same time on both, their order would be a coin toss.
  const ties = pairs.filter(([first, second]) => !(second.updatedAt > first.updatedAt)).length;
  assert.equal(ties, 0, "every later to-do carries a later time than the one before it");
});

