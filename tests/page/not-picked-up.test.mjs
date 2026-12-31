// An agent whose program could not open its session in a chat (another program holds it, its setup changed, a
// service did not answer) says so in the chat. What it knows is kept: the note offers to ask again, or to let the
// agent start fresh there. Nothing starts over behind your back (server/tests/held-agents.test.mjs).
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with a stand-in program that does what a file says (server/tests/scripted-agent.mjs).
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
let act;
let log;
const HELD = { error: { code: -32603, message: "Internal error", data: { details: "Thread is locked by another writer" } } };
before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => {
      const script = path.join(dir, "does.json");
      log = path.join(dir, "log.jsonl");
      act = (does) => fs.writeFileSync(script, JSON.stringify(does));
      act({});
      fs.writeFileSync(log, "");
      return [{ id: "helper", name: "Helper", kind: "acp", command: process.execPath, args: [path.join(root, "server/tests/scripted-agent.mjs"), script, log] }];
    },
  });
});
after(async () => {
  await s?.stop();
});
const did = (method) => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.method === method);
/** The sessions a question was sent to, in order. (The page also opens one of its own now and then, to read a list of models.) */
const askedIn = () => did("session/prompt").map((line) => line.params.sessionId);
const notes = async (room) => (await s.get(`/api/rooms/${room}/messages`)).body.filter((m) => m.kind === "note");
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line};`).join(" ")} })(); "started"`;

/** A chat its agent answered in, whose session cannot be opened after a restart. */
async function heldChat() {
  act({});
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello", to: ["helper"] });
  await s.answerFrom(room, "helper");
  act({ resume: HELD });
  await s.restart();
  await s.post(`/api/rooms/${room}/messages`, { text: "And now?", to: ["helper"] });
  for (let i = 0; i < 200 && !(await notes(room)).length; i++) await new Promise((done) => setTimeout(done, 25));
  const [note] = await notes(room);
  assert.match(note.text, /could not pick this chat back up: .*locked by another writer.* Nothing is lost: ask again, or let Helper start fresh/);
  return room;
}
const BUTTONS = `[...document.querySelectorAll(".note-again, .note-fresh")].map((button) => button.textContent)`;

test("ask again: once the trouble is over the same session goes on, and the note's buttons are gone", async () => {
  const room = await heldChat();
  act({});
  const asked = askedIn();
  const seen = await watchPage(`${s.base}/#${room}`, { first: steps(`window.__before = ${BUTTONS}`, 'document.querySelector(".note-again").click()', "await wait(1500)"), open: 2600, read: `({ before: window.__before, after: ${BUTTONS} })`, dir: s.dir });
  assert.deepEqual(seen, { before: ["Ask Helper again", "Start fresh"], after: [] });
  assert.deepEqual(askedIn(), [...asked, asked.at(-1)], "the same session, once more");
});

test("start fresh: the agent begins a new session in this chat, because you said so", async () => {
  const room = await heldChat();
  const asked = askedIn();
  const after = await watchPage(`${s.base}/#${room}`, { first: steps('document.querySelector(".note-fresh").click()', "await wait(1500)"), open: 2600, read: BUTTONS, dir: s.dir });
  assert.deepEqual(after, []);
  assert.equal(askedIn().length, asked.length + 1);
  assert.ok(!asked.includes(askedIn().at(-1)), "a new session");
});
