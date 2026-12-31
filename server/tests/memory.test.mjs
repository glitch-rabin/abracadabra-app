// The shared memory: one set of notes that every agent can look things up in.
// It reads the notes your AI tools already keep on this Mac (only the folders you switch on),
// and keeps the notes that are saved here in a folder of its own.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer } from "./helpers.mjs";

let s;
const SHOP = "claude:-Users-test-Documents-Shop";

/** Write stand-in notes the way Claude Code keeps them: one fact per file, with a few lines on top. */
function claudeNotes(home, folder, notes) {
  const dir = path.join(home, ".claude/projects", folder, "memory");
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, { description, type, text }] of Object.entries(notes)) {
    fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\nmetadata:\n  type: ${type}\n---\n\n${text}\n`);
  }
  fs.writeFileSync(path.join(dir, "MEMORY.md"), Object.keys(notes).map((name) => `- [${name}](${name}.md)`).join("\n"));
}

before(async () => {
  s = await startServer();
  claudeNotes(s.userHome, "-Users-test-Documents-Shop", {
    "user-short-answers": { description: "Wants short answers with headers", type: "user", text: "Sam reads on a phone. Keep every reply short and structured.\n\nNever write a wall of text." },
    "shop-launch": { description: "The shop opens on 3 March", type: "project", text: "The launch date moved twice. It is now 3 March.\n\nThe payment page is still missing." },
    "payment-provider": { description: "Where the payment settings are", type: "reference", text: "The payment dashboard is at pay.example.com.\nThe test key is standin0key0for0the0memory0check0000 and must never be shared." },
  });
  claudeNotes(s.userHome, "-Users-test-Documents-Blog", {
    "blog-voice": { description: "How the blog should sound", type: "feedback", text: "Plain words. No fluff." },
  });
  fs.mkdirSync(path.join(s.userHome, ".hermes/memories"), { recursive: true });
  fs.writeFileSync(path.join(s.userHome, ".hermes/memories/USER.md"), "Sam keeps a paper notebook.\nHe rows on weekends.\n");
  fs.writeFileSync(path.join(s.userHome, ".hermes/memories/MEMORY.md"), "The server room is on floor 2.\n");
});

after(async () => {
  await s?.stop();
});

const memory = async () => (await s.get("/api/memory")).body;
const search = async (words) => (await s.get(`/api/memory/search?q=${encodeURIComponent(words)}`)).body.hits;
const turn = (id, on) => s.post("/api/memory/source", { id, on });

test("nothing is shared at first: the folders your tools keep notes in are found, all switched off", async () => {
  const found = await memory();
  assert.deepEqual(
    found.sources.map(({ id, name, notes, on }) => ({ id, name, notes, on })),
    [
      { id: SHOP, name: "Claude Code: Shop", notes: 3, on: false },
      { id: "hermes", name: "Hermes", notes: 2, on: false },
      { id: "claude:-Users-test-Documents-Blog", name: "Claude Code: Blog", notes: 1, on: false },
    ],
  );
  assert.equal(found.notes, 0, "no note is shared yet");
  assert.deepEqual(await search("short answers"), []);
});

test("switching a folder on shares its notes: they are counted, found and readable", async () => {
  assert.equal((await turn(SHOP, true)).status, 200);
  const found = await memory();
  assert.equal(found.notes, 3);
  assert.equal(found.sources.find((source) => source.id === SHOP).on, true);
  const [hit] = await search("short answers");
  assert.deepEqual(hit, {
    id: `${SHOP}/user-short-answers`,
    name: "user-short-answers",
    description: "Wants short answers with headers",
    kind: "user",
    source: "Claude Code: Shop",
    snippet: "Sam reads on a phone. Keep every reply short and structured.",
  });
  const note = (await s.get(`/api/memory/note?id=${encodeURIComponent(hit.id)}`)).body;
  assert.equal(note.text, "Sam reads on a phone. Keep every reply short and structured.\n\nNever write a wall of text.");
  assert.equal(note.description, "Wants short answers with headers");
});

test("a folder is named after the project it belongs to, without the path in front of it", async () => {
  const names = {
    "-Users-test-Documents-Field-Notes-Desk": "Claude Code: Field Notes Desk",
    "-Users-test-Desktop-site": "Claude Code: site",
    "-Users-test-claude": "Claude Code: claude",
    "-Users-test-Documents": "Claude Code: Documents",
    "-private-tmp-scratch": "Claude Code: private tmp scratch",
  };
  for (const folder of Object.keys(names)) claudeNotes(s.userHome, folder, { one: { description: "A note", type: "project", text: "Text." } });
  const found = (await memory()).sources;
  for (const [folder, name] of Object.entries(names)) assert.equal(found.find((source) => source.id === `claude:${folder}`).name, name);
  for (const folder of Object.keys(names)) fs.rmSync(path.join(s.userHome, ".claude/projects", folder), { recursive: true });
});

test("two folders whose names come out the same are told apart by a number", async () => {
  claudeNotes(s.userHome, "-Users-test-Documents-Twin", { one: { description: "A note", type: "project", text: "Text." }, two: { description: "Another", type: "project", text: "Text." } });
  claudeNotes(s.userHome, "-Users-test-Documents-Twin-", { one: { description: "A note", type: "project", text: "Text." } });
  const twins = (await memory()).sources.filter((source) => source.id.includes("Twin"));
  assert.deepEqual(twins.map(({ name, notes }) => ({ name, notes })), [{ name: "Claude Code: Twin", notes: 2 }, { name: "Claude Code: Twin (2)", notes: 1 }]);
  for (const folder of ["-Users-test-Documents-Twin", "-Users-test-Documents-Twin-"]) fs.rmSync(path.join(s.userHome, ".claude/projects", folder), { recursive: true });
});

test("a folder that is switched off again is no longer shared", async () => {
  await turn("hermes", true);
  assert.equal((await search("paper notebook")).length, 1);
  await turn("hermes", false);
  assert.deepEqual(await search("paper notebook"), []);
});

test("a search looks in the name, the description and the text, and puts the best match first", async () => {
  await turn(SHOP, true);
  const hits = await search("payment");
  assert.deepEqual(hits.map((hit) => hit.name), ["payment-provider", "shop-launch"], "a note named after it comes before one that only mentions it");
  assert.equal(hits[1].snippet, "The payment page is still missing.", "the snippet is the line that matched");
  assert.deepEqual((await search("LAUNCH date")).map((hit) => hit.name), ["shop-launch"], "capital letters make no difference");
  assert.deepEqual(await search("zebra"), []);
});

test("a search gives the 8 best notes, and more when asked for more (the page's find box does)", async () => {
  const notes = Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`recipe-${String(n).padStart(2, "0")}`, { description: `Soup recipe ${n}`, type: "reference", text: "Boil it." }]));
  claudeNotes(s.userHome, "-Users-test-Documents-Kitchen", notes);
  await turn("claude:-Users-test-Documents-Kitchen", true);
  assert.equal((await search("soup recipe")).length, 8);
  assert.equal((await s.get("/api/memory/search?q=soup%20recipe&limit=40")).body.hits.length, 12);
  assert.equal((await s.get("/api/memory/search?q=soup%20recipe&limit=9999")).body.hits.length, 12, "never more than 50 at once");
  fs.rmSync(path.join(s.userHome, ".claude/projects/-Users-test-Documents-Kitchen"), { recursive: true });
});

test("files that are not one-fact notes count as one note each (Hermes keeps two such files)", async () => {
  await turn("hermes", true);
  const [hit] = await search("rows weekends");
  assert.equal(hit.id, "hermes/USER");
  assert.equal(hit.kind, "user");
  assert.equal(hit.description, "Sam keeps a paper notebook.");
  assert.equal(hit.snippet, "He rows on weekends.");
  await turn("hermes", false);
});

test("what looks like a key or a password is left out of what the memory hands over", async () => {
  await turn(SHOP, true);
  const note = (await s.get(`/api/memory/note?id=${encodeURIComponent(`${SHOP}/payment-provider`)}`)).body;
  assert.ok(!note.text.includes("standin0key0for0the0memory0check0000"), "the key is not handed over");
  assert.match(note.text, /The test key is \[left out: looks like a key\] and must never be shared\./);
  const [hit] = await search("test key");
  assert.ok(!JSON.stringify(hit).includes("0key0for0the0memory0check"));
});

test("a note saved here lands in abracadabra's own folder, as a plain file, and is found at once", async () => {
  const saved = await s.post("/api/memory/save", { title: "Invoices go out on Fridays", text: "Sam sends invoices every Friday morning.", kind: "user" });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.id, "here/invoices-go-out-on-fridays");
  const file = path.join(s.home, "memory", "invoices-go-out-on-fridays.md");
  assert.ok(fs.existsSync(file), "it is a file in the memory folder");
  assert.match(fs.readFileSync(file, "utf8"), /^---\nname: invoices-go-out-on-fridays\ndescription: "Invoices go out on Fridays"\ntype: user\nby: you\nsaved: \d{4}-\d\d-\d\d\n---\n\nSam sends invoices every Friday morning\.\n$/);
  const [hit] = await search("invoices");
  assert.equal(hit.id, "here/invoices-go-out-on-fridays");
  assert.equal(hit.source, "Saved here");
  assert.equal((await memory()).here, 1);
});

test("a second note with the same title does not overwrite the first", async () => {
  const again = await s.post("/api/memory/save", { title: "Invoices go out on Fridays", text: "Now on Thursdays.", kind: "user" });
  assert.equal(again.body.id, "here/invoices-go-out-on-fridays-2");
  assert.equal((await search("invoices")).length, 2);
});

test("a note saved here can be removed; a note that belongs to one of your tools cannot", async () => {
  assert.equal((await s.post("/api/memory/remove", { id: "here/invoices-go-out-on-fridays-2" })).status, 200);
  assert.equal((await search("invoices")).length, 1);
  const refused = await s.post("/api/memory/remove", { id: `${SHOP}/shop-launch` });
  assert.equal(refused.status, 400);
  assert.ok(fs.existsSync(path.join(s.userHome, ".claude/projects/-Users-test-Documents-Shop/memory/shop-launch.md")), "the tool's own file is untouched");
});

test("a note without a title or without text is refused, and so is a folder that does not exist", async () => {
  assert.equal((await s.post("/api/memory/save", { title: "", text: "Something." })).status, 400);
  assert.equal((await s.post("/api/memory/save", { title: "Empty", text: "  " })).status, 400);
  assert.equal((await turn("claude:-Users-nobody", true)).status, 400);
});

test("what is switched on is still on after a restart", async () => {
  await turn(SHOP, true);
  await s.restart();
  const found = await memory();
  assert.equal(found.sources.find((source) => source.id === SHOP).on, true);
  assert.equal(found.sources.find((source) => source.id === "hermes").on, false);
  assert.equal(found.here, 1);
});
