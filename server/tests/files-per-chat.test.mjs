// Which files an answer lists: what one chat made must not show under an answer of another chat.
// An answer that ran a command lists the files that changed in its project's folder
// while it ran. Two chats of one project share that folder, so an answer in one could get
// the files that an agent was making at that moment in the other.
// - When another chat of the same project was at work as a file was written, the file goes only to an answer whose
//   own steps worked in that file's folder. A file in no such folder is listed by neither.
// - Alone in its project, an answer still lists what changed while it ran, as before.
// These checks use a stand-in agent (server/tests/fake-agent.mjs: "make files", "run slowly"). Nothing is spent.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let s;

before(async () => {
  s = await startServer({ agents: (dir) => [fakeAgent("claude", path.join(dir, "claude.jsonl"))] });
});

after(async () => {
  await s?.stop();
});

/** A project with a folder of its own. `chat()` makes a chat in it (the app hands back a chat that is still empty, so make the next one after the first has a message). */
async function project(name) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-files-"));
  const made = (await s.post("/api/projects", { name })).body;
  assert.equal((await s.post(`/api/projects/${made.id}`, { folder })).status, 200);
  return { folder, chat: async () => (await s.post("/api/rooms", { project: made.id })).body.id };
}
// The chat puts the time and your name before the first line of a message: the stand-in reads its words on a line of their own.
const say = (room, text) => s.post(`/api/rooms/${room}/messages`, { text: `Go.\n${text}`, to: ["claude"] });
const names = (answer) => (answer.files || []).map((file) => path.basename(file)).sort();

test("two chats of one project at work at once: the slides go to the chat that made them, not to the one next door", async () => {
  const { folder, chat } = await project("Two chats");
  const tiktok = await chat();
  await say(tiktok, "make files: artifacts/claude/tiktok/slides | 3 | 900");
  const naming = await chat();
  assert.notEqual(naming, tiktok, "two chats");
  await sleep(100);
  await say(naming, "run slowly: whois example.com | 1600");
  // Meanwhile something lands in the folder that neither chat's steps worked in.
  await sleep(400);
  fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
  fs.writeFileSync(path.join(folder, "notes", "loose.txt"), "made by someone else");
  const made = await s.answerFrom(tiktok, "claude", 0);
  const checked = await s.answerFrom(naming, "claude", 0);
  assert.equal(checked.text, "Ran it slowly.");
  assert.deepEqual(names(checked), [], "none of the slides, and not the loose file");
  assert.equal(made.text, "Made 3 files.");
  assert.deepEqual(names(made), ["01.jpg", "02.jpg", "03.jpg"], "its own slides, and not the loose file");
});

test("alone in its project, an answer still lists the files that changed while it ran", async () => {
  const { folder, chat } = await project("Alone");
  const room = await chat();
  await say(room, "run slowly: python3 render.py | 900");
  await sleep(300);
  fs.writeFileSync(path.join(folder, "out.txt"), "what its command made");
  const answer = await s.answerFrom(room, "claude", 0);
  assert.deepEqual(names(answer), ["out.txt"]);
});
