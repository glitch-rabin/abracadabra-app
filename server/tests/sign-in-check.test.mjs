// Whether an agent's program is signed in is told by a small thing the program is asked ("signInCheck" in the
// config: a command, and the words in its answer that mean "not signed in"). It costs no usage.
// - A program can say "not signed in" once while its own sign-in is being refreshed: seen with Grok right
//   after the app was restarted, when its sign-in was fine. So it is asked once more a moment later before
//   that is believed.
// - A program that is really not signed in says so both times, and the agent shows its sign-in step.
// - An agent that was already known as not signed in is asked once: nothing changed that needs a second look.
// The program here is a stand-in that counts how often it is asked. Nothing goes online.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-sign-in-"));
// The stand-in: it answers "not authenticated" as often as its file says it still should, then lists models.
const program = path.join(dir, "stand-in-signin.mjs");
fs.writeFileSync(
  program,
  `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
const file = path.join(import.meta.dirname, process.argv[2] + ".json");
const state = JSON.parse(fs.readFileSync(file, "utf8"));
state.asked += 1;
const refuse = state.refuse > 0;
if (refuse) state.refuse -= 1;
fs.writeFileSync(file, JSON.stringify(state));
if (refuse) { process.stderr.write("Error: not authenticated. Run: stand-in login\\n"); process.exit(1); }
process.stdout.write("models: small, large\\n");
`,
  { mode: 0o700 },
);
/** The file one agent's stand-in reads: how often it still says no, and how often it was asked. */
const fileOf = (id, refuse) => {
  const file = path.join(dir, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify({ refuse, asked: 0 }));
  return file;
};
const files = { once: fileOf("once", 1), never: fileOf("never", 99), fine: fileOf("fine", 0) };
const asked = (id) => JSON.parse(fs.readFileSync(files[id], "utf8")).asked;
const set = (id, refuse) => fs.writeFileSync(files[id], JSON.stringify({ refuse, asked: asked(id) }));
let s;

before(async () => {
  // The probe accepts command words, with no shell quoting. Resolve the fixture
  // via PATH so neither the Node install path nor a temporary path containing
  // spaces has to be interpolated into its argument list.
  const env = { PATH: [dir, path.dirname(process.execPath), process.env.PATH].join(path.delimiter) };
  const agent = (id, log) => fakeAgent(id, log, { signIn: "stand-in login", signInCheck: { command: `${path.basename(program)} ${id}`, fail: "not authenticated", againMs: 60 } });
  s = await startServer({ env, agents: (base) => ["once", "never", "fine"].map((id) => agent(id, path.join(base, `${id}.jsonl`))) });
});

after(async () => {
  await s?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The agents once every one of them has been looked at. */
async function settled() {
  for (let tries = 0; tries < 200; tries++) {
    const { agents } = (await s.get("/api/state")).body;
    if (agents.every((agent) => agent.status !== "checking")) return Object.fromEntries(agents.map((agent) => [agent.id, agent]));
    await sleep(25);
  }
  throw new Error("the agents were not looked at in time");
}
const again = async (id) => (await s.post(`/api/agents/${id}/check`, {})).body;

test("a program that says \"not signed in\" once, right after a start, is asked once more before that is believed", async () => {
  const agents = await settled();
  assert.deepEqual([agents.once.status, agents.once.detail], ["ready", ""], "its sign-in was fine all along");
  assert.equal(asked("once"), 2, "asked twice: the first answer was not believed");
  // A program that answers well is asked once.
  assert.deepEqual([agents.fine.status, asked("fine")], ["ready", 1]);
});

test("a program that is really not signed in says so both times, and the agent shows its sign-in step", async () => {
  const agents = await settled();
  assert.deepEqual([agents.never.status, agents.never.detail, agents.never.signIn], ["sign-in", "Never is not signed in.", "stand-in login"]);
  assert.equal(asked("never"), 2);
  // Known as not signed in: "Check again" asks once, and it stays as it is.
  const before = asked("never");
  const looked = await again("never");
  assert.deepEqual([looked.status, asked("never") - before], ["sign-in", 1]);
  // Once you signed in, the next look says so.
  set("never", 0);
  assert.equal((await again("never")).status, "ready");
});

test("an agent that was ready is not called signed out for one bad answer, but is for two", async () => {
  await settled();
  set("fine", 1);
  let before = asked("fine");
  let looked = await again("fine");
  assert.deepEqual([looked.status, asked("fine") - before], ["ready", 2], "one bad answer: asked again, and it was fine");
  set("fine", 2);
  before = asked("fine");
  looked = await again("fine");
  assert.deepEqual([looked.status, looked.detail, asked("fine") - before], ["sign-in", "Fine is not signed in.", 2], "two in a row: it is believed");
});

test("the note about a sign-in keeps the question, so it is asked again with one click once you signed in", async () => {
  await settled();
  set("never", 99);
  await again("never");
  const room = (await s.post("/api/rooms", {})).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "Name a kettle.", to: ["never"] });
  let lines = [];
  for (let tries = 0; tries < 200 && !lines.some((line) => line.kind === "note" && line.agent === "never"); tries++) {
    await sleep(25);
    lines = (await s.get(`/api/rooms/${room}/messages`)).body;
  }
  const question = lines.find((line) => line.from === "you" && line.kind === "msg");
  const note = lines.find((line) => line.kind === "note" && line.agent === "never");
  assert.deepEqual([note.text, note.command, note.round], ["Never needs a sign-in first. Sign in, then ask Never again.", "stand-in login", question.id]);
  // You sign in: the program says so at the next look, and the same question gets its answer.
  set("never", 0);
  assert.equal((await again("never")).status, "ready");
  const retry = () => s.post("/api/rooms/" + room + "/call", { message: note.round, agents: [note.agent], signInNote: note.id });
  assert.equal((await retry()).status, 200);
  assert.equal((await retry()).status, 409, "a second window cannot queue the same sign-in retry");
  await s.answerFrom(room, "never");
  const answer = (await s.get(`/api/rooms/${room}/messages`)).body.find((line) => line.kind === "msg" && line.from === "never");
  assert.equal(answer.round, question.id);
  assert.equal((await retry()).status, 409, "an answered question stays answered");
});
