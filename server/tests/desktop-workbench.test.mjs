import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorkbench } from "../workbench.mjs";
import { growthSources } from "../growth-sources.mjs";

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-workbench-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = { projects: new Map([["one", { name: "Margin Press · Actual" }], ["two", { name: "Actual" }]]) };
  const open = () => createWorkbench({ home, store, live: true });
  const db = open();
  const read = () => db.read("one");
  const act = (type, payload, version = read().version) => db.act("one", { type, payload, version });
  const root = path.join(home, "desktop-workbench");
  return { home, root, file: path.join(root, "one.json"), store, open, db, read, act };
}

test("desktop never seeds sample activity, even if a project shares the sandbox name", t => {
  const { home, store, read, act } = fixture(t);
  assert.equal(read().request, "dismissed");
  assert.deepEqual(read().rows, []);
  assert.deepEqual(read().initialRows, []);
  assert.deepEqual(act("restore").rows, []);
  assert.throws(() => act("request", { status: "new" }), { status: 400 });
  assert.throws(() => act("recheck"), { status: 400 });
  assert.deepEqual(fs.readdirSync(home), []);
  const sandbox = createWorkbench({ home, store });
  const sample = sandbox.act("one", { version: 0, type: "request", payload: { status: "accepted" } });
  assert.equal(sample.rows.length, 2);
  assert.equal(read().version, 0);
  act("brief", { text: "Independent", direction: "A" });
  assert.deepEqual(sandbox.read("one"), sample);
});

test("desktop imports persist privately and reject stale updates across open tabs", t => {
  const { home, root, file, act, db, open } = fixture(t);
  const rows = [{ direction: "B", adId: "Store", spend: 40, leads: 8, qualified: 2 }];
  const next = act("import", { rows });
  assert.deepEqual(next.rows, rows);
  assert.equal(next.version, 1);
  assert.deepEqual(open().read("one"), next);
  assert.throws(() => act("restore", {}, 0), { status: 409 });
  assert.deepEqual(db.read("two").rows, []);
  assert.deepEqual(open().read("one"), next);
  const before = fs.statSync(file);
  assert.equal(before.mode & 0o777, 0o600);
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
  assert.deepEqual(act("restore").rows, []);
  assert.notEqual(fs.statSync(file).ino, before.ino);
  assert.deepEqual(fs.readdirSync(home), ["desktop-workbench"]);
  assert.deepEqual(fs.readdirSync(root), ["one.json"]);
});

test("preview answers and receipts are explicitly simulated without network calls", t => {
  const { act, open } = fixture(t);
  const fetch = t.mock.method(globalThis, "fetch", () => { throw Error("Unexpected network request"); });
  const work = act("turn", { mode: "swarm", question: "Compare placements", agent: "codex" });
  assert.equal(work.localOnly, true);
  assert.equal(work.turns[0].simulated, true);
  assert.match(work.turns[0].answers[0].text, /no placements/);
  const revision = act("revise", { direction: "A", headline: "Headline", shape: "4:5" }).selected;
  act("approve", { id: revision });
  const draft = { network: "linkedin", revision, text: "Test draft" };
  act("draft", draft);
  const result = act("publish", draft);
  assert.equal(result.receipt.simulated, true);
  assert.match(result.log.at(-1).label, /Simulated.*locally/);
  assert.deepEqual(open().read("one"), result);
  assert.equal(fetch.mock.calls.length, 0);
});

test("invalid, foreign or linked storage is never replaced by a new project", t => {
  const { home, root, file, read, act } = fixture(t);
  const first = act("workflow", { enabled: true });
  for (const source of ["{", JSON.stringify({ ...first, projectId: "two" }),
    JSON.stringify({ ...first, version: 2 }), JSON.stringify({ ...first, schemaVersion: 2 }),
    JSON.stringify({ ...first, initialRows: [{}] }), JSON.stringify({ ...first, turns: [null] })]) {
    fs.writeFileSync(file, source);
    assert.throws(() => act("restore", {}, 1), { status: 500 });
    assert.equal(fs.readFileSync(file, "utf8"), source);
  }
  const original = path.join(home, "original.json");
  fs.renameSync(file, original);
  fs.symlinkSync(original, file);
  assert.throws(read, { status: 500 });
  const originalRoot = path.join(home, "original-dir");
  fs.renameSync(root, originalRoot);
  fs.symlinkSync(originalRoot, root);
  assert.throws(read, { status: 500 });
});

test("Growth reads only explicitly selected aggregates and strips unrelated metadata", t => {
  const { home, root } = fixture(t);
  const empty = { local: null, archive: null };
  const day = { date: "2026-12-14", rooms: 1, picture: 2, video: 0, page: 0, sound: 0 };
  const project = { label: "Project A", limited: false, days: [day] };
  const capturedAt = "2026-12-14T03:00:00.000Z";
  const data = { capturedAt, projects: [{ ...project, name: "private", days: [{ ...day, note: "private" }] }] };
  const file = path.join(home, "growth-snapshot.json");
  fs.writeFileSync(file, JSON.stringify(data));
  fs.writeFileSync(path.join(home, "growth-archive.json"), "invalid");
  assert.deepEqual(growthSources(), empty);
  assert.deepEqual(growthSources(""), empty);
  assert.deepEqual(growthSources(home), { local: { capturedAt, projects: [project] }, archive: null });
  fs.mkdirSync(root);
  fs.symlinkSync(file, path.join(root, "growth-snapshot.json"));
  assert.deepEqual(growthSources(root), empty);
  data.projects[0].label = "private";
  fs.writeFileSync(file, JSON.stringify(data));
  assert.deepEqual(growthSources(home), empty);
});
