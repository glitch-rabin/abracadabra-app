// The shared memory reads a note from the disk once, and again only when the note changed (its time or its
// size). Before, every search read every shared note anew: with a few hundred notes that is a few hundred files
// for each question an agent asks the memory. Which notes there are is still looked up fresh every time, so a
// note a tool just wrote is found at once and one that is gone is not.
// Checked inside one process, so it can be seen which files are read.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Memory } from "../memory.mjs";

test("project folders are scoped before reading and ranking, even inside an enabled parent vault", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-scoped-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, "projects");
  const sources = ["alpha", "beta"].map((project) => {
    const where = path.join(root, project, "notes");
    fs.mkdirSync(where, { recursive: true });
    const file = path.join(where, "launch.md");
    fs.writeFileSync(file, `---\ntype: feedback\ndescription: ${project} style\n---\nLaunch copy for ${project}.`);
    return { id: `project-notes:${project}`, name: project, where, files: [file] };
  });
  const memory = new Memory({ home, userHome: path.join(home, "user"), extraSources: () => sources });
  memory.mount(root);
  const alpha = { project: "alpha" };
  const beta = { project: "beta" };
  const original = fs.readFileSync;
  const reads = [];
  t.mock.method(fs, "readFileSync", (file, ...args) => {
    if (String(file).endsWith(".md")) reads.push(file);
    return original.call(fs, file, ...args);
  });
  assert.deepEqual(memory.search("launch", 8, alpha).map((n) => n.id), ["project-notes:alpha/launch"]);
  assert.deepEqual(reads, sources[0].files);
  assert.equal(memory.read("project-notes:beta/launch", alpha), null);
  assert.equal(memory.read("launch", alpha).text, "Launch copy for alpha.");
  assert.deepEqual(memory.card(beta).person.map((n) => n.description), ["beta style"]);
  assert.deepEqual(memory.card(alpha).person.map((n) => n.description), ["alpha style"]);
  assert.equal(memory.search("launch").length, 2);
  memory.turn("project-notes:alpha", false);
  assert.equal(memory.card(alpha).empty, true);
  assert.equal(memory.search("launch", 1, alpha).length, 0);
  assert.equal(memory.search("launch", 1, beta)[0].source, "beta");
});

test("project ownership survives restart, and only the user or Chief sees unassigned agent notes", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-owners-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const open = () => new Memory({ home, userHome: path.join(home, "user") });
  const alpha = { project: "alpha" };
  const beta = { project: "beta" };
  const chief = { ...beta, chief: true };
  const writer = open();
  writer.save({ title: "Concise", text: "Short replies", kind: "user" });
  writer.save({ title: "Account", text: "Account currency", kind: "user", by: "Codex" }, alpha);
  writer.save({ title: "Digest", text: "Combined figures", kind: "feedback", by: "Claude" }, chief);
  const legacy = path.join(home, "memory", "legacy.md");
  const raw = "---\nby: Codex\ntype: project\n---\nOld account figures.";
  fs.writeFileSync(legacy, raw);

  const memory = open();
  assert.deepEqual(memory.card(alpha).person.map((n) => n.name).sort(), ["account", "concise"]);
  assert.deepEqual(memory.card(beta).person.map((n) => n.name), ["concise"]);
  assert.equal(memory.read("account", beta), null);
  assert.equal(memory.read("here/digest", beta), null);
  assert.equal(memory.read("here/digest", chief).text, "Combined figures");
  assert.equal(memory.read("here/account", chief).text, "Account currency");
  assert.equal(memory.read("legacy", alpha), null);
  assert.equal(memory.read("legacy", chief).text, "Old account figures.");
  assert.equal(memory.read("legacy").text, "Old account figures.");
  assert.equal(fs.readFileSync(legacy, "utf8"), raw);
  assert.throws(() => memory.card({}), /needs a project/);
});

test("a note is read once, and again only when it changed", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-memory-"));
  const userHome = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-mac-"));
  const notes = path.join(userHome, ".claude/projects/-Users-you-site/memory");
  fs.mkdirSync(notes, { recursive: true });
  const note = (name, text) => fs.writeFileSync(path.join(notes, `${name}.md`), `---\nname: ${name}\n---\n${text}\n`);
  note("skating", "He skates the river banks.");
  note("films", "He cuts films on weekends.");
  note("coffee", "Flat white, no sugar.");
  const reads = []; // every note file that is read, from here on
  const real = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (target, ...rest) => (String(target).endsWith(".md") && reads.push(path.basename(String(target), ".md")), real.call(fs, target, ...rest)));
  const readSince = () => reads.splice(0).sort();
  const memory = new Memory({ home, userHome });
  memory.turn(memory.overview().sources[0].id, true);
  memory.save({ title: "Saved here", text: "A note of the app's own." });
  const found = (words) => memory.search(words).map((hit) => hit.name);

  assert.deepEqual(found("river"), ["skating"]);
  assert.deepEqual(readSince(), ["coffee", "films", "saved-here", "skating"], "each note was read once: when it was first looked at");
  assert.deepEqual(found("weekends"), ["films"]);
  assert.equal(memory.list().length, 4);
  assert.equal(memory.read("claude:-Users-you-site/coffee").text.trim(), "Flat white, no sugar.");
  assert.deepEqual(readSince(), [], "after that nothing is read again");

  // A note that got longer is read again, and only that one.
  note("coffee", "Flat white, no sugar. An espresso after lunch.");
  assert.deepEqual(found("espresso"), ["coffee"]);
  assert.deepEqual(readSince(), ["coffee"]);
  // A note that changed but is as long as before is read again too: its time changed.
  note("films", "He cuts music on weekends.");
  fs.utimesSync(path.join(notes, "films.md"), new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(found("music"), ["films"]);
  assert.deepEqual(readSince(), ["films"]);
  // And one that changed within the same instant (the same time on the file, another length) as well.
  const when = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(notes, "coffee.md"), when, when);
  assert.deepEqual(found("espresso"), ["coffee"]);
  assert.deepEqual(readSince(), ["coffee"], "its time changed: read again, and kept in mind with that time");
  note("coffee", "Tea.");
  fs.utimesSync(path.join(notes, "coffee.md"), when, when);
  assert.deepEqual(found("tea"), ["coffee"]);
  assert.deepEqual(readSince(), ["coffee"]);
  // A new note is found at once; a note that is gone is not found any more, and is not kept in mind either.
  note("travel", "Lisbon in spring.");
  fs.unlinkSync(path.join(notes, "skating.md"));
  assert.deepEqual(found("lisbon"), ["travel"]);
  assert.deepEqual(found("river"), []);
  assert.deepEqual(readSince(), ["travel"]);
  const inMind = () => [...memory.kept.keys()].map((file) => path.basename(file, ".md")).sort();
  assert.deepEqual(inMind(), ["coffee", "films", "saved-here", "travel"]);
  // A folder you stop sharing is let go of: its notes are not found, and not kept in mind.
  memory.turn(memory.overview().sources[0].id, false);
  assert.deepEqual(found("lisbon"), []);
  assert.deepEqual(inMind(), ["saved-here"]);
});
