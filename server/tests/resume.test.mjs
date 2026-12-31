// An agent keeps its place in a chat. When the server is started again (or the agent's own program was stopped),
// the agent picks its session back up through its program's own way of doing that, and is sent only what is new.
// Without this it started fresh each time and was told the last messages of the chat again.
// Where each agent is in each chat is kept in one small file: ids and counts, never a word of a chat.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s;
const logs = {};
const IDS = ["keeper", "careful", "loader", "plain", "loser", "forgetful", "quitter", "silent", "mover", "quiet"];

before(async () => {
  s = await startServer({
    agents: (dir) => {
      for (const id of IDS) logs[id] = path.join(dir, `${id}.jsonl`);
      return [
        fakeAgent("keeper", logs.keeper, { keeps: "resume" }), // like the real programs: it can resume a session
        // It has models, an effort and permission modes. The config picks a model and an effort; a project picks the mode.
        fakeAgent("careful", logs.careful, { keeps: "resume", models: "option", hasModes: true, model: "small", effort: "low", modes: { ask: "careful", edit: "auto" } }),
        fakeAgent("loader", logs.loader, { keeps: "load" }), // it can only load a session, and plays the conversation back first
        fakeAgent("plain", logs.plain), // it can do neither
        fakeAgent("loser", logs.loser, { keeps: "resume" }), // its kept sessions get deleted in a check
        fakeAgent("forgetful", logs.forgetful, { keeps: "resume" }),
        fakeAgent("quitter", logs.quitter, { keeps: "resume" }), // its program ends when told to
        // Like "careful", but it says nothing about a session's settings when it gives one back.
        fakeAgent("silent", logs.silent, { keeps: "resume-bare", models: "option", hasModes: true, model: "small", effort: "low", modes: { ask: "careful", edit: "auto" } }),
        fakeAgent("mover", logs.mover, { keeps: "resume" }),
        // It says nothing about a session's settings either, and only an effort is picked for it: no model, no mode.
        fakeAgent("quiet", logs.quiet, { keeps: "resume-bare", models: "option", effort: "low" }),
      ];
    },
  });
});

after(async () => {
  await s?.stop();
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** Say something to one agent in a chat and wait for its answer. `nth`: how many answers it had given there before. */
const say = async (room, agent, text, nth = 0) => {
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return s.answerFrom(room, agent, nth);
};
const lines = (id) => s.lines(logs[id]);
const lastPrompt = (id) => lines(id).findLast((line) => line.prompt);
const textOf = (line) => line.prompt.filter((block) => block.type === "text").map((block) => block.text).join("\n");
/** What the program wrote down since `from` lines ago: was a new session opened, was one picked up? */
const since = (id, from) => {
  const fresh = lines(id).slice(from);
  return { opened: fresh.filter((line) => line.handed).length, pickedUp: fresh.filter((line) => line.pickedUp).map((line) => line.pickedUp) };
};
const places = () => JSON.parse(fs.readFileSync(path.join(s.home, "places.json"), "utf8"));

test("after a restart an agent picks its chat back up: the same session, and only what is new is sent", async () => {
  const room = await s.newRoom();
  await say(room, "keeper", "The secret word is KIWI.");
  const first = lastPrompt("keeper");
  assert.match(textOf(first), /KIWI/);
  const mark = lines("keeper").length;

  await s.restart();
  await say(room, "keeper", "Second message.", 1);

  const second = lastPrompt("keeper");
  assert.deepEqual(since("keeper", mark), { opened: 0, pickedUp: ["resume"] }, "no new session: the kept one was resumed");
  assert.equal(second.session, first.session);
  assert.match(textOf(second), /Second message\./);
  assert.doesNotMatch(textOf(second), /KIWI/, "the chat so far is not told again: the session still holds it");

  // And it goes on like any chat: the next message is sent in the same session, with only itself.
  await say(room, "keeper", "Third message.", 2);
  assert.equal(lastPrompt("keeper").session, first.session);
  assert.doesNotMatch(textOf(lastPrompt("keeper")), /Second message/);
});

test("where an agent is in a chat is kept in one file: ids and counts, not a word of the chat", async () => {
  const room = await s.newRoom();
  await say(room, "keeper", "The secret word is MANGO.");
  const kept = places().keeper?.[room];
  assert.equal(kept.session, lastPrompt("keeper").session);
  assert.equal(kept.seen, 1, "your message; its own answer is not counted, it wrote that itself");
  assert.ok(kept.folder && kept.at);
  assert.doesNotMatch(fs.readFileSync(path.join(s.home, "places.json"), "utf8"), /MANGO|KIWI|secret/);
});

test("what was picked for the agent still holds after the pick-up: its model, its effort, and the project's ask-first", async () => {
  const project = (await s.post("/api/projects", { name: "Careful work" })).body.id;
  await s.post(`/api/projects/${project}`, { hands: "ask" });
  const room = (await s.post("/api/rooms", { project })).body.id;
  await say(room, "careful", "First.");
  const first = lastPrompt("careful");
  assert.deepEqual([first.model, first.effort, first.mode], ["small", "low", "careful"]);
  const mark = lines("careful").length;

  await s.restart();
  await say(room, "careful", "Second.", 1);

  // The stand-in gives a picked-up session back with its own settings (big, high, auto), as a program may. They are set again.
  const second = lastPrompt("careful");
  assert.deepEqual(since("careful", mark).pickedUp, ["resume"]);
  assert.equal(second.session, first.session);
  assert.deepEqual([second.model, second.effort, second.mode], ["small", "low", "careful"]);
});

test("a program that gives a session back without a word about its settings: your picks and the ask-first are put back all the same", async () => {
  const project = (await s.post("/api/projects", { name: "Quiet work" })).body.id;
  await s.post(`/api/projects/${project}`, { hands: "ask" });
  const room = (await s.post("/api/rooms", { project })).body.id;
  await say(room, "silent", "First.");
  const first = lastPrompt("silent");
  assert.deepEqual([first.model, first.effort, first.mode], ["small", "low", "careful"]);
  const mark = lines("silent").length;

  await s.restart();
  await say(room, "silent", "Second.", 1);

  const second = lastPrompt("silent");
  assert.deepEqual(since("silent", mark).pickedUp, ["resume"]);
  assert.equal(second.session, first.session);
  assert.deepEqual([second.model, second.effort, second.mode], ["small", "low", "careful"]);
});

test("an effort alone is put back too, where the program says nothing about the session it gives back", async () => {
  const room = await s.newRoom();
  await say(room, "quiet", "First.");
  const first = lastPrompt("quiet");
  assert.deepEqual([first.model, first.effort], ["big", "low"]);
  const mark = lines("quiet").length;

  await s.restart();
  await say(room, "quiet", "Second.", 1);

  // The stand-in gives the session back at its own effort ("high") and does not say so. What it offers is known from its list.
  const second = lastPrompt("quiet");
  assert.deepEqual(since("quiet", mark).pickedUp, ["resume"]);
  assert.equal(second.session, first.session);
  assert.deepEqual([second.model, second.effort], ["big", "low"]);
});

test("a session belongs to its folder: a place kept for another folder is not picked up", async () => {
  const room = await s.newRoom();
  await say(room, "mover", "The secret word is GRAPE.");
  const first = lastPrompt("mover");
  // The place says another folder than the chat works in now (as after the project moved while the server was off).
  const file = path.join(s.home, "places.json");
  const all = JSON.parse(fs.readFileSync(file, "utf8"));
  all.mover[room].folder = path.join(s.dir, "somewhere-else");
  fs.writeFileSync(file, JSON.stringify(all));
  const mark = lines("mover").length;

  await s.restart();
  await say(room, "mover", "Second message.", 1);

  assert.deepEqual(since("mover", mark), { opened: 1, pickedUp: [] });
  assert.notEqual(lastPrompt("mover").session, first.session);
  assert.match(textOf(lastPrompt("mover")), /GRAPE/, "starting fresh, it is told the chat so far");
});

test("a program that can only load a session: the conversation it plays back is not taken for an answer", async () => {
  const room = await s.newRoom();
  await say(room, "loader", "The secret word is PLUM.");
  const first = lastPrompt("loader");
  const mark = lines("loader").length;

  await s.restart();
  const answer = await say(room, "loader", "Second message.", 1);

  assert.deepEqual(since("loader", mark), { opened: 0, pickedUp: ["load"] });
  assert.equal(lastPrompt("loader").session, first.session);
  assert.doesNotMatch(textOf(lastPrompt("loader")), /PLUM/);
  assert.doesNotMatch(answer.text, /PLAYED BACK/);
  const all = (await s.get(`/api/rooms/${room}/messages`)).body.filter((m) => m.kind === "msg");
  assert.deepEqual(all.map((m) => m.from), ["you", "loader", "you", "loader"], "what was played back added nothing to the chat");
  assert.ok(all.every((m) => !/PLAYED BACK/.test(m.text)));
});

test("a program that can do neither starts fresh, as before: it is told the chat so far", async () => {
  const room = await s.newRoom();
  await say(room, "plain", "The secret word is FIG.");
  const first = lastPrompt("plain");
  const mark = lines("plain").length;

  await s.restart();
  // No place is kept for a program that cannot pick a session up: the page is told it will get the chat again.
  assert.equal((await s.get(`/api/rooms/${room}/context`)).body.agents.find((item) => item.agent === "plain").state, "new");
  assert.equal(places().plain, undefined);
  await say(room, "plain", "Second message.", 1);

  assert.deepEqual(since("plain", mark), { opened: 1, pickedUp: [] });
  assert.match(textOf(lastPrompt("plain")), /FIG/);
  assert.match(textOf(lastPrompt("plain")), /Second message\./);
  assert.ok(first);
});

test("a session the program has lost: the agent starts fresh with the chat so far, and keeps its place from there", async () => {
  const room = await s.newRoom();
  await say(room, "loser", "The secret word is PEAR.");
  const first = lastPrompt("loser");
  fs.rmSync(`${logs.loser}.sessions.json`); // the program no longer has any session it kept
  const mark = lines("loser").length;

  await s.restart();
  await say(room, "loser", "Second message.", 1);

  const second = lastPrompt("loser");
  assert.deepEqual(since("loser", mark), { opened: 1, pickedUp: [] }, "the pick-up failed, so a new session was opened");
  assert.notEqual(second.session, first.session);
  assert.match(textOf(second), /PEAR/, "starting fresh, it is told the chat so far");
  assert.equal(places().loser[room].session, second.session, "its place is the new session now");

  // After one more restart it is that new session that is picked up.
  const again = lines("loser").length;
  await s.restart();
  await say(room, "loser", "Third message.", 2);
  assert.deepEqual(since("loser", again), { opened: 0, pickedUp: ["resume"] });
  assert.equal(lastPrompt("loser").session, second.session);
});

test("\"start fresh\" still means fresh, also after a restart", async () => {
  const room = await s.newRoom();
  await say(room, "forgetful", "The secret word is LIME.");
  assert.ok(places().forgetful?.[room]);
  assert.equal((await s.post(`/api/rooms/${room}/forget`, { agent: "forgetful" })).status, 200);
  assert.equal(places().forgetful?.[room], undefined, "its place in this chat is dropped");
  const mark = lines("forgetful").length;

  await s.restart();
  await say(room, "forgetful", "Second message.", 1);

  assert.deepEqual(since("forgetful", mark), { opened: 1, pickedUp: [] });
  assert.match(textOf(lastPrompt("forgetful")), /LIME/);
});

test("the page is told where the agent stands after a restart: up to date, or how far behind", async () => {
  const room = await s.newRoom();
  await say(room, "keeper", "One.");
  await s.restart();
  const of = async (agent) => (await s.get(`/api/rooms/${room}/context`)).body.agents.find((item) => item.agent === agent);
  assert.deepEqual([(await of("keeper")).state, (await of("keeper")).behind], ["kept", 0], "nothing was asked since the restart, and it is not new to this chat");
  await s.post(`/api/rooms/${room}/messages`, { text: "A note for later.", to: [] });
  assert.equal((await of("keeper")).behind, 1);
  assert.equal((await of("plain")).state, "new", "an agent that was never asked here is new to it");
});

test("an agent whose program stopped picks its chat back up as well, with no restart of the server", async () => {
  const room = await s.newRoom();
  await say(room, "quitter", "The secret word is DATE.\nstop yourself");
  const first = lastPrompt("quitter");
  await sleep(600); // the program is gone by now
  const mark = lines("quitter").length;

  await say(room, "quitter", "Second message.", 1);

  assert.deepEqual(since("quitter", mark), { opened: 0, pickedUp: ["resume"] });
  assert.equal(lastPrompt("quitter").session, first.session);
  assert.doesNotMatch(textOf(lastPrompt("quitter")), /DATE/);
});
