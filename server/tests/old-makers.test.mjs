// The three old Studio makers (picture ad, ad run, timeline editor) load only with the old page. A copy of the
// app that has no old page has none of their files either, and must start and work all the same:
// - the project's wall of made things answers as always
// - the makers' own addresses say "not here" instead of failing
// This check runs in both kinds of copy and says which one it is in.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer, fakeAgent } from "./helpers.mjs";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["picture-ads.mjs", "studio-presets.mjs", "studio-example.mjs"];
const here = FILES.every((name) => fs.existsSync(path.join(serverDir, name)));

let s;
let project;
before(async () => {
  s = await startServer({ agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"))] });
  project = (await s.post("/api/projects", { name: "Shop" })).body.id;
});
after(async () => {
  await s?.stop();
});

test(`the wall of made things answers (this copy ${here ? "has" : "does not have"} the old makers)`, async () => {
  const made = await s.get(`/api/projects/${project}/made`);
  assert.equal(made.status, 200);
  assert.deepEqual(made.body.items, []);
});

test("the old makers' addresses: answered where the makers are, a plain \"not here\" where they are not", async () => {
  const NOT_HERE = /not part of this copy/;
  for (const address of ["picture-ads", "picture-choice", "studio-presets"]) {
    const got = await s.get(`/api/projects/${project}/${address}`);
    if (here) assert.equal(got.status, 200, address);
    else {
      assert.equal(got.status, 404, address);
      assert.match(got.body.error, NOT_HERE, address);
    }
  }
  // An address that changes something: where the makers are it reads what it was sent, elsewhere it does nothing.
  const example = await s.post(`/api/projects/${project}/picture-example`, { id: "not-an-id" });
  if (here) assert.equal(example.status, 400);
  else {
    assert.equal(example.status, 404);
    assert.match(example.body.error, NOT_HERE);
  }
});
