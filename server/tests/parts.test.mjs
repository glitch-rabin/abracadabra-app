// The parts of the app you can switch on and off (server/parts.mjs). Chats, your agents, the shared memory,
// briefs and notes are always there. Everything else is a part: off on a new machine until you pick it, and on,
// as it always was, on a machine that already has chats.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Parts, PARTS, partsOfAddress, partOfDoor } from "../parts.mjs";

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "abra-parts-"));
const ids = PARTS.map((part) => part.id);

test("failed writes still stop a disabled part, allow a retry and never enable a part", () => {
  const dir = scratch(), file = path.join(dir, "parts.json"), changes = [];
  try {
    const parts = new Parts({ file, fresh: false, onChange: (...args) => changes.push(args) });
    fs.renameSync(file, file + ".old");
    fs.mkdirSync(file);
    assert.throws(() => parts.set("phone", false));
    assert.equal(parts.on("phone"), false);
    assert.deepEqual(changes, [["phone", false]]);
    assert.throws(() => parts.set("phone", true));
    assert.equal(parts.on("phone"), false);
    fs.rmdirSync(file);
    fs.renameSync(file + ".old", file);
    parts.set("phone", false);
    assert.equal(new Parts({ file, fresh: false }).on("phone"), false);
    assert.deepEqual(changes, [["phone", false]]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("every part says what it is and what it needs, in plain words", () => {
  assert.deepEqual(ids, ["studio", "socials", "analytics", "team", "connections", "tools", "phone", "mac"]);
  for (const part of PARTS) {
    assert.ok(part.name && part.about && part.needs, `${part.id} is described`);
    assert.doesNotMatch(`${part.about} ${part.needs}`, /—|!/);
  }
});

test("a new machine: every part is off, and the welcome has not been seen", () => {
  const dir = scratch();
  try {
    const parts = new Parts({ file: path.join(dir, "parts.json"), fresh: true });
    assert.equal(parts.view().welcomed, false);
    assert.ok(ids.every((id) => !parts.on(id)));
    // It is written down at once: by the next start the data folder has a first chat in it, and would look
    // like a machine from before parts existed.
    const again = new Parts({ file: path.join(dir, "parts.json"), fresh: false });
    assert.equal(again.view().welcomed, false, "a restart before the welcome ended is still a new machine");
    assert.ok(ids.every((id) => !again.on(id)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a machine that already has chats: every part is on, as it always was, and no welcome", () => {
  const dir = scratch();
  try {
    const parts = new Parts({ file: path.join(dir, "parts.json"), fresh: false });
    assert.equal(parts.view().welcomed, true);
    assert.ok(ids.every((id) => parts.on(id)));
    assert.deepEqual(parts.view().parts.map((part) => part.on), ids.map(() => true));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a switch is kept across a restart, and tells who listens", () => {
  const dir = scratch();
  try {
    const file = path.join(dir, "parts.json");
    const heard = [];
    const parts = new Parts({ file, fresh: true, onChange: (id, on) => heard.push([id, on]) });
    parts.set("studio", true);
    parts.set("studio", true); // again: nothing new to tell
    assert.deepEqual(heard, [["studio", true]]);
    assert.ok(parts.on("studio") && !parts.on("socials"));
    const again = new Parts({ file, fresh: false }); // it has chats by now: what you chose still holds
    assert.ok(again.on("studio") && !again.on("socials"));
    again.set("studio", false);
    assert.ok(!new Parts({ file, fresh: false }).on("studio"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a part says since which switch it is on: 0 while it is off, and another number each time it is on again", () => {
  const dir = scratch();
  try {
    const file = path.join(dir, "parts.json");
    const parts = new Parts({ file, fresh: true });
    assert.equal(parts.since("socials"), 0);
    parts.set("socials", true);
    const first = parts.since("socials");
    assert.ok(first > 0);
    parts.set("socials", true); // it was on: nothing was switched
    parts.set("studio", true);
    assert.equal(parts.since("socials"), first, "another part's switch says nothing about this one");
    parts.set("socials", false);
    assert.equal(parts.since("socials"), 0);
    parts.set("socials", true);
    assert.ok(parts.since("socials") > 0 && parts.since("socials") !== first);
    // On since the start: a number too. One that nobody knows is off.
    const again = new Parts({ file, fresh: false });
    assert.ok(again.since("socials") > 0);
    assert.equal(again.since("blender"), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the welcome is over once you say so, and stays over", () => {
  const dir = scratch();
  try {
    const file = path.join(dir, "parts.json");
    const parts = new Parts({ file, fresh: true });
    parts.welcome();
    assert.equal(parts.view().welcomed, true);
    assert.equal(new Parts({ file, fresh: true }).view().welcomed, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a part nobody knows is refused, in plain words", () => {
  const parts = new Parts({ file: path.join(scratch(), "parts.json"), fresh: true });
  assert.throws(() => parts.set("blender", true), /no part named/i);
});

test("a setting can name the parts that are on, for a check or a script: all, none, or a list", () => {
  const file = path.join(scratch(), "parts.json");
  assert.ok(ids.every((id) => new Parts({ file, fresh: true, named: "all" }).on(id)));
  assert.ok(ids.every((id) => !new Parts({ file, fresh: false, named: "none" }).on(id)));
  const some = new Parts({ file, fresh: true, named: "studio, phone" });
  assert.deepEqual(ids.filter((id) => some.on(id)), ["studio", "phone"]);
  assert.equal(some.view().welcomed, true, "a machine set up by a setting needs no welcome");
});

// A choice that was made and is lost is not the same as a machine that never had one: nobody's yes to spending
// credits or sending posts is left to go by, so everything is off, and the page is told to say so.
test("a choice that cannot be read, or is gone, switches every part off and says so, also on a machine with chats", () => {
  for (const [what, lose] of [
    ["not JSON", (file) => fs.writeFileSync(file, "{ nope")],
    ["empty", (file) => fs.writeFileSync(file, "")],
    ["another shape", (file) => fs.writeFileSync(file, "[]")],
    ["no list in it", (file) => fs.writeFileSync(file, '{"welcomed":"yes"}')],
    ["gone", (file) => fs.rmSync(file)],
    ["a folder in its place", (file) => (fs.rmSync(file), fs.mkdirSync(file))],
  ]) {
    const dir = scratch();
    try {
      const file = path.join(dir, "parts.json");
      new Parts({ file, fresh: true }).set("phone", true); // a choice was made here once
      lose(file);
      if (what === "a folder in its place") {
        assert.throws(() => new Parts({ file, fresh: false }), "nothing can be written down there: it does not start as if all were well");
        continue;
      }
      const parts = new Parts({ file, fresh: false });
      assert.deepEqual(parts.list(), [], what);
      assert.deepEqual([parts.view().partsLost, parts.view().welcomed], [true, true], what);
      if (!["gone"].includes(what)) assert.ok(fs.existsSync(`${file}.unreadable`), `${what}: the file is kept`);
      // It stays said, and off, over a restart, until you choose.
      const again = new Parts({ file, fresh: false });
      assert.deepEqual([again.list(), again.view().partsLost], [[], true], what);
      again.set("tools", true);
      assert.deepEqual([again.list(), again.view().partsLost], [["tools"], undefined], what);
      assert.equal(new Parts({ file, fresh: false }).view().partsLost, undefined, what);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("a machine from before parts existed keeps every part, once: from then on its choice is written down", () => {
  const dir = scratch();
  try {
    const file = path.join(dir, "parts.json");
    assert.equal(new Parts({ file, fresh: false }).list().length, ids.length);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).on, ids);
    fs.rmSync(file);
    assert.deepEqual(new Parts({ file, fresh: false }).list(), [], "gone now is lost, not from before");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a new machine whose choice cannot be read asks in its welcome again", () => {
  const dir = scratch();
  try {
    const file = path.join(dir, "parts.json");
    fs.writeFileSync(file, "{ nope");
    const parts = new Parts({ file, fresh: true });
    assert.deepEqual([parts.list(), parts.view().welcomed, parts.view().partsLost], [[], false, undefined]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("which part an address belongs to: only addresses that are a part's own", () => {
  const of = (address) => partsOfAddress(address.split("/").filter(Boolean)).join(" ");
  assert.equal(of("/api/studio"), "studio");
  assert.equal(of("/api/studio-jobs"), "studio");
  assert.equal(of("/api/studio-library/x"), "studio");
  assert.equal(of("/api/projects/p1/picture-ads"), "studio");
  assert.equal(of("/api/projects/p1/studio-presets"), "studio");
  for (const address of ["made", "video/render", "video/sequence", "studio-reviews"]) assert.equal(of(`/api/projects/p1/${address}`), "studio", address);
  assert.equal(of("/api/projects/p1/refs"), "studio socials", "there while either is on");
  assert.equal(of("/api/socials"), "socials");
  assert.equal(of("/api/socials-posts/x/send"), "socials");
  assert.equal(of("/api/feeds-columns"), "socials");
  assert.equal(of("/api/x-signin"), "socials");
  assert.equal(of("/api/projects/p1/social-results"), "socials");
  assert.equal(of("/api/growth-data/p1"), "analytics");
  assert.equal(of("/api/projects/p1/experiments"), "analytics");
  assert.equal(of("/api/project-inbox/p1"), "team");
  assert.equal(of("/api/tools"), "tools");
  assert.equal(of("/api/draft-schedules/p1"), "tools");
  assert.equal(of("/api/phone/start"), "phone");
  assert.equal(of("/api/app-control/p1"), "mac");
  // The core, and what several parts share, belongs to no part.
  for (const address of ["/api/state", "/api/rooms/r1/messages", "/api/projects/p1", "/api/memory", "/api/agents/claude/sign-in", "/api/connectors", "/api/integrations/p1", "/api/workbench/p1", "/api/parts", "/api/swarms", "/", "/app.js"]) assert.equal(of(address), "", address);
});

test("which part an agent's door call belongs to", () => {
  assert.equal(partOfDoor(["api", "door", "studio", "make"]), "studio");
  assert.equal(partOfDoor(["api", "door", "studio", "app-control"]), "mac");
  assert.equal(partOfDoor(["api", "door", "tools", "run"]), "tools");
  assert.equal(partOfDoor(["api", "door", "connections", "read"]), "connections");
  assert.equal(partOfDoor(["api", "door", "workspace", "socials-draft"]), "socials");
  assert.equal(partOfDoor(["api", "door", "memory", "search"]), "");
  assert.equal(partOfDoor(["api", "door", "hive", "delegate"]), "");
  assert.equal(partOfDoor(["api", "door", "workspace", "status"]), "");
});

// ---------------------------------------------------------------- on a running server
import { startServer, fakeAgent } from "./helpers.mjs";

test("a new machine's server: the page is told to welcome, parts are off, and a part that is off refuses changes", async () => {
  const s = await startServer({ agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"))], env: { ABRACADABRA_PARTS: "" } });
  try {
    const state = (await s.get("/api/state")).body;
    assert.equal(state.welcomed, false);
    assert.ok(state.parts.every((part) => part.on === false));
    // The page is told which file changes the list of agents on this machine (the Agents panel names it).
    assert.equal(state.configFile, s.dir.startsWith(os.homedir()) ? `~${path.join(s.dir, "config.json").slice(os.homedir().length)}` : path.join(s.dir, "config.json"));
    // Reading stays open (the page may ask), changing does not.
    assert.equal((await s.get("/api/studio")).status, 200);
    const refused = await s.post("/api/studio-sources/kie/check", {});
    assert.equal(refused.status, 404);
    assert.match(refused.body.error, /Studio is switched off here/);
    // The core is untouched.
    const room = await s.newRoom();
    await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["helper"] });
    assert.ok(await s.answerFrom(room, "helper"));
    // Switch the Studio on: it is kept, and its addresses answer.
    const on = await s.post("/api/parts", { id: "studio", on: true });
    assert.equal(on.status, 200);
    assert.equal(on.body.parts.find((part) => part.id === "studio").on, true);
    assert.doesNotMatch(JSON.stringify((await s.post("/api/studio-sources/kie/check", {})).body), /switched off/);
    assert.equal((await s.post("/api/parts", { id: "nope", on: true })).status, 404);
    // The welcome ends once, and stays ended across a restart.
    assert.equal((await s.post("/api/welcome", {})).body.welcomed, true);
    await s.restart();
    const after = (await s.get("/api/state")).body;
    assert.equal(after.welcomed, true);
    assert.deepEqual(after.parts.filter((part) => part.on).map((part) => part.id), ["studio"]);
  } finally {
    await s.stop();
  }
});

test("an agent is only told about, and only handed, the tools of parts that are on", async () => {
  const log = {};
  const s = await startServer({ agents: (dir) => [fakeAgent("helper", (log.file = path.join(dir, "helper.jsonl")))], env: { ABRACADABRA_PARTS: "socials" } });
  try {
    const room = await s.newRoom();
    await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["helper"] });
    await s.answerFrom(room, "helper");
    const sent = fs.readFileSync(log.file, "utf8");
    assert.match(sent, /socials_draft/, "the part that is on is named");
    assert.doesNotMatch(sent, /studio_library|studio_video_edit|tools_create/, "parts that are off are not");
    assert.match(sent, /ABRACADABRA_PARTS|socials/, "the door is told which parts are on");
  } finally {
    await s.stop();
  }
});
