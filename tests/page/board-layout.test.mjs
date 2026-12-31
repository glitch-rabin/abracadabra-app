// Where you put the pictures on a project's board is kept in the window, per project.
// - It was kept under the app's old code name before the rename. That place is read while the new one holds nothing,
//   or something that cannot be read. It is never written to, and never taken away.
// - What you arrange now is kept in the new place, and wins.
// The same for what the window looks like is in calm-sky.test.mjs.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { png, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
let one;
let two;
before(async () => {
  needsTheTool();
  s = await startServer();
  const project = async (name) => {
    const { id, folder } = (await s.post("/api/projects", { name })).body;
    const file = path.join(folder.replace(/^~/, os.homedir()), "kite.png");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, png(40, 50));
    const kept = await fetch(`${s.base}/api/projects/${id}/made`, { method: "POST", headers: { Cookie: s.pass, "Content-Type": "application/octet-stream", "X-File-Name": "kite.png" }, body: png(40, 50, [200, 40, 40]) }).then((res) => res.json());
    const room = (await s.post("/api/rooms", { project: id })).body.id;
    const [item] = (await s.get(`/api/projects/${id}/made`)).body.items;
    assert.ok(kept && item, "there is a picture to put on the board");
    return { id, room, key: item.file || item.id };
  };
  [one, two] = [await project("One"), await project("Two")];
});
after(async () => {
  await s?.stop();
});

const NEW = (at) => `abracadabra.board.v2.${at.id}`;
const OLD = (at) => `crosstalk.board.v2.${at.id}`;
const layout = (at, x, y) => JSON.stringify({ [at.key]: { x, y } });
/** Opens the board of a project in a window that has this saved, and says where its picture lies and what is saved then. */
const board = (at, saved, more = "") =>
  watchPage(`${s.base}/#${at.room}`, {
    first: `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); for (const [key, value] of Object.entries(${JSON.stringify(saved)})) localStorage.setItem(key, value); if (!document.querySelector(".canvas-card, .board-tile")) document.querySelector("#stage-toggle").click(); await wait(900); [...document.querySelectorAll("#panel button")].find((button) => button.textContent.trim() === "Board")?.click(); })(); "started"`,
    open: 2400,
    read: `(() => { const tile = document.querySelector(".board-tile"); ${more} return { at: tile ? [tile.style.left, tile.style.top] : null, now: localStorage.getItem(${JSON.stringify(NEW(at))}), before: localStorage.getItem(${JSON.stringify(OLD(at))}) }; })()`,
    dir: s.dir,
  });

test("a layout from before the rename still counts, for its own project, and stays where it was", async () => {
  const saved = { [OLD(one)]: layout(one, 311, 122) };
  assert.deepEqual(await board(one, saved), { at: ["311px", "122px"], now: null, before: saved[OLD(one)] });
  const other = await board(two, saved);
  assert.deepEqual([other.now, other.before], [null, null]);
  assert.notDeepEqual(other.at, ["311px", "122px"], "another project keeps its own order");
});

test("what was arranged since wins over the one from before", async () => {
  assert.deepEqual((await board(one, { [OLD(one)]: layout(one, 311, 122), [NEW(one)]: layout(one, 77, 88) })).at, ["77px", "88px"]);
});

test("a layout that cannot be read counts as none: the one from before is used, and with neither the board opens in its own order", async () => {
  for (const broken of ["{ nope", "[]", "null", '"text"']) {
    assert.deepEqual((await board(one, { [OLD(one)]: layout(one, 311, 122), [NEW(one)]: broken })).at, ["311px", "122px"], broken);
  }
  assert.ok((await board(one, { [OLD(one)]: "{ nope", [NEW(one)]: "{ nope" })).at, "the board opens");
});

test("arranging saves in the new place and leaves the old one alone", async () => {
  const drag = `const press = (type, x, y) => tile.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y })); tile.setPointerCapture = () => {}; press("pointerdown", 100, 100); press("pointermove", 140, 130); press("pointerup", 140, 130);`;
  const seen = await board(one, { [OLD(one)]: layout(one, 311, 122) }, drag);
  assert.deepEqual(seen.at, ["351px", "152px"]);
  assert.deepEqual(JSON.parse(seen.now), { [one.key]: { x: 351, y: 152 } });
  assert.equal(seen.before, layout(one, 311, 122));
});
