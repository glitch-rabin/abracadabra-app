// Every file the app relies on is written whole or not at all. When a write stops in the middle (the process is
// stopped, the disk is full), the file still holds what it held before: the list of chats, the list of projects,
// About you, a brief, which memory folders and connectors are on, where each agent left off. A note that could
// not be saved leaves no half note behind. The Studio's list of jobs too: it names what was ordered and paid for.
// Here a write is made to stop halfway: half of the text gets onto the disk, then the write fails.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../store.mjs";
import { Memory } from "../memory.mjs";
import { Connectors } from "../connectors.mjs";
import { Places } from "../places.mjs";
import { Studio } from "../studio.mjs";

process.env.ABRACADABRA_KEYCHAIN = "0"; // a check never reads the real Keychain (nothing here asks for a key anyway)

const folder = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `abracadabra-${name}-`));
/**
 * From now on every write of a whole file stops halfway, as when the process is stopped or the disk is full.
 * A line added to the end of a file (a message in its chat's log) still goes through. Gives the way back.
 */
function stopWrites(t) {
  const write = fs.writeFileSync;
  const mock = t.mock.method(fs, "writeFileSync", (target, content, ...rest) => {
    if (rest[0]?.flag === "a") return write.call(fs, target, content, ...rest);
    const all = typeof content === "string" ? content : Buffer.from(content);
    write.call(fs, target, all.slice(0, Math.ceil(all.length / 2)), ...rest);
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  });
  return () => mock.mock.restore();
}
/** Everything in a folder, with what each file says. */
const all = (dir) => Object.fromEntries(fs.readdirSync(dir).sort().map((name) => [name, fs.statSync(path.join(dir, name)).isFile() ? fs.readFileSync(path.join(dir, name), "utf8") : "(folder)"]));

test("the lists of chats and projects, About you and a brief hold what they held when a write stops in the middle", (t) => {
  const home = folder("store");
  const store = new Store(home);
  const project = store.createProject("Site");
  store.createRoom({ project: project.id, name: "First chat" });
  store.setAbout("I skate and I make films.");
  store.setBrief(project, "Every file starts with a comment.");
  const before = { rooms: fs.readFileSync(path.join(home, "rooms.json"), "utf8"), projects: fs.readFileSync(path.join(home, "projects.json"), "utf8") };

  const back = stopWrites(t);
  assert.throws(() => store.createRoom({ project: project.id, name: "Second chat" }), /ENOSPC/);
  assert.throws(() => store.createProject("Another one"), /ENOSPC/);
  assert.throws(() => store.setAbout("Something much longer than what stood there before, so half of it is still text."), /ENOSPC/);
  assert.throws(() => store.setBrief(project, "A new brief that is also longer than the one before it was."), /ENOSPC/);
  back();

  assert.equal(fs.readFileSync(path.join(home, "rooms.json"), "utf8"), before.rooms);
  assert.equal(fs.readFileSync(path.join(home, "projects.json"), "utf8"), before.projects);
  assert.equal(store.about(), "I skate and I make films.");
  assert.equal(store.brief(project), "Every file starts with a comment.");
  // What is on the disk still loads: the chats and projects from before.
  const again = new Store(home);
  assert.deepEqual([...again.rooms.values()].map((room) => room.name).filter((name) => name !== "New chat"), ["First chat"]);
  assert.ok([...again.projects.values()].some((one) => one.name === "Site"));
  assert.ok(!Object.keys(all(home)).some((name) => name.endsWith(".next")), "and no half-written file lies next to them");
});

test("a message that reached its chat's log but not the list of chats still dates the chat after a restart", (t) => {
  const home = folder("dated");
  const store = new Store(home);
  const project = [...store.projects.values()][0];
  const older = store.createRoom({ project: project.id, name: "Older" });
  const newer = store.createRoom({ project: project.id, name: "Newer" });
  store.append(newer.id, { from: "you", text: "Said in the newer chat." });
  // The list of chats cannot be written: the message is in the chat's log, the list still says the old time.
  const back = stopWrites(t);
  assert.throws(() => store.append(older.id, { from: "you", text: "The latest thing said anywhere." }), /ENOSPC/);
  back();

  const again = new Store(home);
  const said = again.rooms.get(older.id).messages.at(-1);
  assert.equal(said.text, "The latest thing said anywhere.", "the message was kept");
  assert.equal(again.rooms.get(older.id).updatedAt, said.ts, "and the chat is dated by it");
  assert.ok(again.rooms.get(older.id).updatedAt > again.rooms.get(newer.id).updatedAt, "so it is listed first, as the chat that was written in last");

  // A line that was cut off in the middle (the process stopped while it was added) is passed over: the chat
  // loads with everything before it.
  fs.appendFileSync(again.rooms.get(newer.id).log, '{"id":"cut","room":"x","kind":"msg","from":"you","te');
  const after = new Store(home);
  const texts = (store) => store.rooms.get(newer.id).messages.map((message) => message.text);
  assert.deepEqual(texts(after), ["Said in the newer chat."]);
  // What is said next is not joined to that half line: it is there after the next start, and so is a change to it.
  const next = after.append(newer.id, { from: "you", text: "After the crash." });
  after.patch(newer.id, next.id, { text: "After the crash, changed." });
  after.append(newer.id, { from: "you", text: "And one more." });
  assert.deepEqual(texts(new Store(home)), ["Said in the newer chat.", "After the crash, changed.", "And one more."]);
  assert.doesNotMatch(fs.readFileSync(after.rooms.get(newer.id).log, "utf8"), /\n\n/, "one line end is put in, once");
});

test("a message that got only half onto a full disk does not take the next one with it", (t) => {
  const home = folder("full");
  const store = new Store(home);
  const room = store.createRoom({ project: [...store.projects.keys()][0], name: "Full" });
  store.append(room.id, { from: "you", text: "One." });
  const add = fs.appendFileSync;
  const mock = t.mock.method(fs, "appendFileSync", (file, line) => {
    add.call(fs, file, line.slice(0, Math.ceil(line.length / 2)));
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  });
  assert.throws(() => store.append(room.id, { from: "you", text: "Two." }), /ENOSPC/);
  mock.mock.restore();
  store.append(room.id, { from: "you", text: "Three." });
  store.append(room.id, { from: "you", text: "Four." });
  assert.deepEqual(new Store(home).rooms.get(room.id).messages.map((message) => message.text), ["One.", "Three.", "Four."]);
});

test("which memory folders are on holds what it held, and a note that could not be saved leaves no half note", (t) => {
  const [home, userHome] = [folder("memory"), folder("mac")];
  const notes = path.join(userHome, ".claude/projects/-Users-you-site/memory");
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, "likes.md"), "---\nname: likes\n---\nShort answers.\n");
  const memory = new Memory({ home, userHome });
  const source = memory.overview().sources[0].id;
  memory.turn(source, true);
  memory.save({ title: "The first note", text: "It is kept." });
  const before = { settings: fs.readFileSync(path.join(home, "memory.json"), "utf8"), notes: all(path.join(home, "memory")) };

  const back = stopWrites(t);
  assert.throws(() => memory.turn(source, false), /ENOSPC/);
  assert.throws(() => memory.save({ title: "The second note", text: "A long text, so that the half of it that gets through is still a readable piece of a note." }), /ENOSPC/);
  back();

  assert.equal(fs.readFileSync(path.join(home, "memory.json"), "utf8"), before.settings);
  assert.deepEqual(all(path.join(home, "memory")), before.notes);
  assert.deepEqual(new Memory({ home, userHome }).overview().sources.map((one) => one.on), [true], "after a restart the folder is still on");
});

test("the Studio's list of jobs holds what it held", (t) => {
  const home = folder("studio");
  const jobs = ["first", "second"].map((id, at) => ({ id, project: "site", source: "kie", kind: "picture", model: "nano-banana", prompt: `The ${id} kite`, state: "done", files: [], at: `2026-11-0${at + 1}T10:00:00.000Z` }));
  fs.writeFileSync(path.join(home, "studio.json"), JSON.stringify({ jobs, sources: [] }));
  const studio = new Studio({ home, store: { projects: new Map() }, emit: () => {}, claim: () => {}, pageIn: () => "", programs: { dirs: () => [], path: () => "" } });
  studio.remove("first");
  const before = fs.readFileSync(path.join(home, "studio.json"), "utf8");
  assert.deepEqual(JSON.parse(before).jobs.map((job) => job.id), ["second"]);

  const back = stopWrites(t);
  assert.throws(() => studio.remove("second"), /ENOSPC/);
  back();

  assert.equal(fs.readFileSync(path.join(home, "studio.json"), "utf8"), before);
  assert.deepEqual(fs.readdirSync(home), ["studio.json"]);
});

test("which connectors are on, and where each agent left off, hold what they held", (t) => {
  const [home, userHome] = [folder("connectors"), folder("mac")];
  fs.writeFileSync(path.join(userHome, ".claude.json"), JSON.stringify({ mcpServers: { weather: { type: "stdio", command: "node", args: ["weather.js"] }, notes: { type: "stdio", command: "node", args: ["notes.js"] } } }));
  const connectors = new Connectors({ home, userHome });
  assert.deepEqual(connectors.set("weather", true), { ok: true });
  const places = new Places({ home });
  places.set("codex", "room-1", { session: "abc" });
  const before = all(home);

  const back = stopWrites(t);
  assert.throws(() => connectors.set("notes", true), /ENOSPC/);
  assert.throws(() => places.set("codex", "room-2", { session: "a second place that is long enough to be cut in half" }), /ENOSPC/);
  back();

  assert.deepEqual(all(home), before);
  assert.deepEqual(JSON.parse(before["connectors.json"]).on, ["weather"]);
  assert.equal(new Places({ home }).get("codex", "room-1").session, "abc");
});
