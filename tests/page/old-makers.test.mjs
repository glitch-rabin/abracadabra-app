// The three old Studio makers (picture ad, ad run, timeline editor) on the regular page.
// They load only at ?studio=classic. A copy of the app that carries their files loads them there, as it always
// did. A copy without them opens the regular page at that address instead of a blank one.
// This check runs in both kinds of copy and says which one it is in.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web");
const here = ["studio-editor.js", "studio-run.js", "studio-picture.js"].every((name) => fs.existsSync(path.join(webDir, name)));

let s;
before(async () => {
  needsTheTool();
  s = await startServer({ agents: (dir) => [fakeAgent("helper", path.join(dir, "helper.jsonl"))] });
});
after(async () => {
  await s?.stop();
});

const READ = `({ app: Boolean(document.querySelector("#side") && document.querySelector("#input")), waiting: document.querySelectorAll("template[data-studio-classic]").length, cover: Boolean(document.querySelector("#launch:not([hidden])")) })`;

test(`?studio=classic on the regular page (this copy ${here ? "has" : "does not have"} the old makers)`, async () => {
  const seen = await watchPage(`${s.base}/?studio=classic`, { first: `"started"`, open: 3600, read: READ, dir: s.dir });
  assert.equal(seen.app, true, "the page is there, not a blank one");
  if (here) assert.equal(seen.waiting, 0, "the makers' parts of the page were put in place");
  else assert.ok(seen.waiting > 0, "the makers' parts of the page stay put away");
});

test("the regular page loads none of the old makers", async () => {
  const seen = await watchPage(`${s.base}/`, { first: `"started"`, open: 3600, read: READ, dir: s.dir });
  assert.equal(seen.app, true);
  assert.ok(seen.waiting > 0);
});
