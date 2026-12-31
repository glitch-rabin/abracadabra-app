// One way to write a file that other things rely on: all of it, or nothing. A crash, a full disk or a mistake in
// the middle leaves the file as it was, never half of the new one.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeWhole } from "../write.mjs";

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-write-"));

test("the new text takes the old one's place whole, and nothing else is left in the folder", () => {
  const dir = folder();
  const file = path.join(dir, "rooms.json");
  writeWhole(file, "first");
  assert.equal(fs.readFileSync(file, "utf8"), "first");
  writeWhole(file, "second, and longer than the first");
  assert.equal(fs.readFileSync(file, "utf8"), "second, and longer than the first");
  writeWhole(file, Buffer.from([1, 2, 3]));
  assert.deepEqual([...fs.readFileSync(file)], [1, 2, 3]);
  assert.deepEqual(fs.readdirSync(dir), ["rooms.json"]);
});

test("the new text is on the disk before it takes the old one's place", (t) => {
  const dir = folder();
  const file = path.join(dir, "rooms.json");
  fs.writeFileSync(file, "old");
  const steps = [];
  const real = { flush: fs.fsyncSync, move: fs.renameSync };
  t.mock.method(fs, "fsyncSync", (fd) => (steps.push("flushed"), real.flush.call(fs, fd)));
  t.mock.method(fs, "renameSync", (from, to) => (steps.push(`moved onto ${path.basename(to)} while the file still said "${fs.readFileSync(file, "utf8")}"`), real.move.call(fs, from, to)));
  writeWhole(file, "new");
  assert.deepEqual(steps, ["flushed", 'moved onto rooms.json while the file still said "old"']);
  assert.equal(fs.readFileSync(file, "utf8"), "new");
});

test("a write that cannot finish leaves the file as it was, says so, and leaves nothing half-written behind", (t) => {
  const dir = folder();
  const file = path.join(dir, "rooms.json");
  fs.writeFileSync(file, "old");
  // The disk is full in the middle of the write.
  const write = fs.writeFileSync;
  const full = t.mock.method(fs, "writeFileSync", (target, ...rest) => {
    if (typeof target === "number") {
      write.call(fs, target, "ne"); // half of it got through
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    }
    return write.call(fs, target, ...rest);
  });
  assert.throws(() => writeWhole(file, "new"), /ENOSPC/);
  full.mock.restore();
  assert.equal(fs.readFileSync(file, "utf8"), "old");
  assert.deepEqual(fs.readdirSync(dir), ["rooms.json"]);
  // It cannot take the old one's place (here: a folder stands where the file should go).
  const taken = path.join(dir, "taken");
  fs.mkdirSync(path.join(taken, "inside"), { recursive: true });
  assert.throws(() => writeWhole(taken, "new"));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["rooms.json", "taken"]);
});

test("the file keeps who may read it", () => {
  const dir = folder();
  const file = path.join(dir, "private.json");
  fs.writeFileSync(file, "old", { mode: 0o600 });
  writeWhole(file, "new");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  writeWhole(path.join(dir, "fresh.json"), "new");
  assert.equal(fs.statSync(path.join(dir, "fresh.json")).mode & 0o777, 0o644);
});
