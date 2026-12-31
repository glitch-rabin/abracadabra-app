// A file that is handed to Kie (a picture, a video of up to 200 MB) is sent from the disk as it goes out. It is
// not read into memory whole first: a big video would take that much memory twice over while it is sent.
// Checked inside one process, so it can be seen how the file is read. The service is a stand-in: nothing is spent.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fakeKie } from "./helpers.mjs";

process.env.ABRACADABRA_KEYCHAIN = "0"; // a check never reads the real Keychain
process.env.KIE_API_KEY = "stand-in-key";
const { KieSource } = await import("../studio-kie.mjs");
let kie;

before(async () => {
  kie = await fakeKie({ key: "stand-in-key" });
});
after(() => kie?.stop());

test("what you add to the box goes to Kie whole, read from the disk as it is sent and never all at once", async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-upload-")), "My Holiday Clip.MP4");
  const bytes = randomBytes(3_000_000);
  fs.writeFileSync(file, bytes);
  const source = new KieSource({ id: "kie", name: "Kie", where: { base: kie.base, uploads: kie.base } });
  const go = await source.open();

  const whole = []; // every file that is read into memory in one go while the order runs
  const read = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (target, ...rest) => (whole.push(String(target)), read.call(fs, target, ...rest)));
  const task = await go.start({ prompt: "Make it loop", given: [{ kind: "video", place: "video_url", file }] }, { task: ({ given }) => ({ model: "stand-in", input: { prompt: "Make it loop", video_url: given[0].address } }) }, () => true);
  t.mock.restoreAll();

  assert.ok(task, "it was ordered");
  const sent = kie.uploads.at(-1);
  assert.equal(sent.name, "video.mp4", "under a plain name: what your file is called stays on your Mac");
  assert.equal(sent.bytes.length, bytes.length);
  assert.ok(sent.bytes.equals(bytes), "every byte arrived");
  assert.deepEqual(whole.filter((name) => name === file), [], "the file was not read into memory whole");
});
