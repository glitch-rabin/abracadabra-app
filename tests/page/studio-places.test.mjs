// What you add to the Studio's box, in the page: several pictures, a first and a last frame, a video, a sound file.
// - A model has places for what you add. The box shows a tray for each place that holds something, and for each
//   place the model still needs.
// - Things come from the wall ("Add to the box") and from your Mac (the paperclip, a drop). Each finds its place;
//   a click on a picture says what it is for where the model has more than one place for it.
// - What a model cannot take sits apart, the line under the box says what to do, and Make waits.
// - With things in the box, the list of models puts the ones that have no place for them last.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with stand-ins for Kie and for Higgsfield's program. Nothing is spent.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeKie, fakeHiggsfield, png } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage, hasClassic } from "./window.mjs";

const KEY = "stand-in-key-0001";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let higgs;
let s;

before(async () => {
  needsTheTool();
  kie = await fakeKie({ key: KEY });
  higgs = await fakeHiggsfield({ signedIn: true });
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40 } }, env: { KIE_API_KEY: KEY }, prepare: ({ bin }) => higgs.install(bin) });
});

after(async () => {
  await s?.stop();
  kie?.stop();
  higgs?.stop();
});

/** Wait until a job is over, then give it back. */
async function done(id) {
  for (let tries = 0; tries < 400; tries++) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(40);
  }
  throw new Error("the job did not end in time");
}
/** A project with things on its wall to add to the box: pictures (the newest first on the wall), and a video. */
async function wall(name, { pictures = 3, video = false } = {}) {
  const project = (await s.post("/api/projects", { name })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  const make = async (fields) => done((await s.post("/api/studio-jobs", { project: project.id, source: "kie", ...fields })).body.id);
  if (video) await make({ kind: "video", model: "bytedance/seedance-2-5-flash", prompt: "A wave rolls in", shape: "9:16", seconds: 5 });
  for (let n = pictures; n >= 1; n--) await make({ kind: "picture", model: "nano-banana-2-1", prompt: `Picture number ${n}`, shape: "1:1" });
  return { id: project.id, room, folder: project.folder };
}

// The steps a check takes in the page. The page says when it is through them, or where it stopped.
// The window never shows, so after about four seconds its timers tick only once a second: from then on a step
// costs a second. The time a look is given counts that in, with room to spare. The page keeps when each step was
// over, so a run that is not through in time says where the time went (LOOK_TIMES=1 prints it for every look).
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); const began = Date.now(); window.__took = []; try { ${lines.flat().map((line) => `${line}; await wait(350); window.__took.push(Date.now() - began);`).join(" ")} window.__finished = true; } catch (err) { window.__stopped = String(err); } })(); "started"`;
/** Open the page, let it take its steps, and read it after `wait` ms: first whether it was through them by then. */
async function look(room, read, flow, wait, page = "/") {
  const got = await watchPage(`${s.base}${page}#${room}`, { first: flow, open: wait, read: `({ finished: window.__finished === true, stopped: window.__stopped || "", took: window.__took || [], seen: ${read} })`, dir: s.dir });
  if (process.env.LOOK_TIMES) console.log(`steps over after: ${got.took.join(", ")} ms of ${wait}`);
  assert.equal(got.stopped, "", "the steps in the page ran without an error");
  assert.equal(got.finished, true, `the page was through its steps within ${wait} ms (each step was over after: ${got.took.join(", ")} ms)`);
  return got.seen;
}
const until = (what, ms = 8000) => `for (let from = Date.now(); Date.now() - from < ${ms} && !(${what}); ) await wait(100)`;
const tidy = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;
const type = (selector, text) => `{ const box = document.querySelector(${JSON.stringify(selector)}); box.focus(); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event("input", { bubbles: true })); }`;
const pressIn = (scope, words) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find((node) => node.textContent.includes(${JSON.stringify(words)}))?.click()`;
// The Studio, once the wall is there and the box knows what its model takes.
const OPEN = `document.querySelectorAll('#side-tabs [role="tab"]')[2].click(); await wait(600); ${until('document.querySelector(".make-model") && document.querySelector("#wall .tile")')}; await wait(500)`;
const KEYS = `[...document.querySelectorAll("#make-keys .seg-item, #make-keys .make-pill")].map((node) => node.textContent.trim())`;
const MENU = `[...document.querySelectorAll("#menu .menu-item")].map((item) => item.textContent.trim() + (item.getAttribute("aria-checked") === "true" ? " *" : ""))`;
// The box's trays: the name of each place, the things in it, and whether it is still needed ("missing") or holds
// what the model has no place for ("off").
const TRAYS = `[...document.querySelectorAll("#make-from .tray")].map((tray) => [tray.querySelector(".tray-name").textContent.trim(), [...tray.querySelectorAll(".thing")].map((thing) => thing.className.replace("thing is-", "")), tray.classList.contains("is-missing") ? "missing" : tray.classList.contains("is-off") ? "off" : ""])`;
const BOX = `{ trays: ${TRAYS}, note: document.querySelector("#make-note").hidden ? "" : ${tidy("#make-note")}, off: document.querySelector("#make-send").disabled, hint: document.querySelector("#make-input").placeholder, shape: Boolean(document.querySelector(".make-shape")) }`;
const ROWS = `[...document.querySelectorAll("#models .pick-models .picker-item")].map((row) => [row.querySelector("b").textContent.trim(), row.querySelector("small")?.textContent.trim() || "", row.classList.contains("is-off")])`;
/** Open a thing of the wall big and add it to the box: two steps. */
const add = (kind, at) => [`[...document.querySelectorAll(".tile.is-${kind} .tile-open")][${at}].click()`, pressIn("#viewer .viewer-bar .btn", "Add to the box")];
const openModels = 'document.querySelector(".make-model").click()';
const closeModels = 'document.querySelector("#models").hidePopover()';
const find = (text) => type("#models .picker-find", text);
const pickModel = (name) => `[...document.querySelectorAll("#models .pick-models .picker-item")].find((row) => row.querySelector("b").textContent.trim() === ${JSON.stringify(name)})?.click(); ${until(`${KEYS}.some((key) => key.startsWith(${JSON.stringify(name)})) && !/Reading/.test(document.querySelector("#models .pick-settings").textContent)`)}`;
const VIDEO = `[...document.querySelectorAll(".make-kind .seg-item")].find((node) => node.textContent.includes("Video")).click(); ${until('document.querySelector(".make-seconds")')}`;
/** Pick a file in the Mac's file picker, as the paperclip does: the file is handed to the page's own picker. */
const fromMac = (name, kind) => `{ const carry = new DataTransfer(); carry.items.add(new File([new Uint8Array(3000)], ${JSON.stringify(name)}, { type: ${JSON.stringify(kind)} })); const picker = document.querySelector("#make-pick"); picker.files = carry.files; picker.dispatchEvent(new Event("change", { bubbles: true })); }`;
const send = 'document.querySelector("#make-send").click()';
const orders = (from) => kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");

test("several pictures from the wall go into the box, into the model's one place for them, and all go with the order", async () => {
  const at = await wall("Several");
  const [from, uploads] = [kie.calls.length, kie.uploads.length];
  const seen = await look(
    at.room,
    `({ one: window.__one, three: window.__three, twice: window.__twice, after: ${BOX} })`,
    steps(
      OPEN,
      add("picture", 0),
      `window.__one = { box: ${BOX}, open: document.querySelector("#viewer").open, kind: document.querySelector('.make-kind [aria-selected="true"]').textContent.trim() }`,
      add("picture", 1),
      add("picture", 2),
      `window.__three = { box: ${BOX}, drawn: [...document.querySelectorAll("#make-from img")].map((img) => img.naturalWidth > 0), names: [...document.querySelectorAll("#make-from .thing-face")].map((face) => face.title), more: document.querySelector("#make-from .thing-more")?.title || "" }`,
      // The same picture again is not added twice.
      add("picture", 2),
      `window.__twice = ${TRAYS}`,
      type("#make-input", "All three in one frame"),
      send,
      "await wait(1600)",
    ),
    17500,
  );
  assert.deepEqual(seen.one, { box: { trays: [["Pictures", ["picture"], ""]], note: "", off: false, hint: "Say what to change in the picture", shape: true }, open: false, kind: "Picture" }, "the big view steps aside, and the box stays on pictures");
  assert.deepEqual(seen.three.box, { trays: [["Pictures", ["picture", "picture", "picture"], ""]], note: "", off: false, hint: "Say what to make from these", shape: true });
  assert.deepEqual(seen.three.drawn, [true, true, true], "each one shows");
  assert.deepEqual(seen.three.names.map((name) => name.replace(/-[a-z0-9]{6}\.png$/, "")), ["picture-number-1", "picture-number-2", "picture-number-3"], "in the order they were added, each with its name");
  assert.equal(seen.three.more, "Add to Pictures: up to 10", "a place that has room says so");
  assert.deepEqual(seen.twice, [["Pictures", ["picture", "picture", "picture"], ""]]);
  assert.deepEqual(seen.after.trays, [], "ordered: the box is empty again");

  assert.deepEqual(kie.uploads.slice(uploads).map((one) => one.name), ["picture.png", "picture.png", "picture.png"]);
  const [asked] = orders(from);
  assert.deepEqual([asked.body.model, asked.body.input.prompt, asked.body.input.image_input.length], ["nano-banana-2-1", "All three in one frame", 3]);
});

test("a first and a last frame: a click on a picture says what it is for", async () => {
  const at = await wall("Frames");
  const from = kie.calls.length;
  const seen = await look(
    at.room,
    `({ two: window.__two, menu: window.__menu, first: window.__first, frames: window.__frames })`,
    steps(
      OPEN,
      VIDEO,
      openModels,
      find("seedance 2.5"),
      pickModel("Seedance 2.5"),
      `window.__takes = [...document.querySelectorAll("#models .models-takes li")].map((node) => node.textContent.trim())`,
      closeModels,
      add("picture", 0),
      add("picture", 1),
      `window.__two = { box: ${BOX}, takes: window.__takes }`,
      'document.querySelectorAll("#make-from button.thing-face")[0].click()',
      `window.__menu = [${tidy("#menu .menu-title")}, ...${MENU}]`,
      pressIn("#menu .menu-item", "First frame"),
      `window.__first = ${BOX}`,
      'document.querySelectorAll("#make-from button.thing-face")[1].click()',
      pressIn("#menu .menu-item", "Last frame"),
      `window.__frames = ${BOX}`,
      type("#make-input", "The camera pulls back"),
      send,
      "await wait(1600)",
    ),
    26000,
  );
  // Two pictures find their place together: this model keeps several pictures as references.
  assert.deepEqual(seen.two.box.trays, [["Reference pictures", ["picture", "picture"], ""]]);
  assert.equal(seen.two.box.shape, true, "references decide nothing: the shape is yours");
  assert.deepEqual(seen.two.takes, ["First frame", "Last frame", "Reference pictures, up to 30", "Reference videos, up to 10", "Reference sound, up to 10"], "the picker says what can be added for the model");
  assert.deepEqual(seen.menu, ["Use it as", "First frame", "Last frame", "Reference pictures *"]);
  assert.deepEqual(seen.first.trays, [["First frame", ["picture"], ""], ["Reference pictures", ["picture"], ""]]);
  assert.deepEqual(seen.frames.trays, [["First frame", ["picture"], ""], ["Last frame", ["picture"], ""]]);
  assert.equal(seen.frames.shape, false, "the first frame decides the shape: there is none to pick");

  const [asked] = orders(from);
  assert.equal(asked.body.model, "bytedance/seedance-2-5");
  assert.match(asked.body.input.first_frame_url, /-picture\.png$/);
  assert.match(asked.body.input.last_frame_url, /-picture\.png$/);
  assert.notEqual(asked.body.input.first_frame_url, asked.body.input.last_frame_url);
  assert.deepEqual([asked.body.input.aspect_ratio, "reference_image_urls" in asked.body.input], ["adaptive", false]);
});

test("a model that needs a sound file asks for it in the box, and a file from your Mac fills the place", async () => {
  const at = await wall("Talking", { pictures: 1 });
  const [from, uploads] = [kie.calls.length, kie.uploads.length];
  const seen = await look(
    at.room,
    `({ empty: window.__empty, half: window.__half, full: window.__full, row: window.__row })`,
    steps(
      OPEN,
      VIDEO,
      openModels,
      find("avatar standard"),
      `window.__row = ${ROWS}`,
      pickModel("Kling AI Avatar Standard"),
      closeModels,
      `window.__empty = { box: ${BOX}, asks: [...document.querySelectorAll("#make-from .thing-add")].map((node) => node.textContent.trim()) }`,
      add("picture", 0),
      `window.__half = ${BOX}`,
      fromMac("my voice.mp3", "audio/mpeg"),
      until('document.querySelector("#make-from .thing.is-sound")'),
      `window.__full = { box: ${BOX}, sound: ${tidy("#make-from .thing.is-sound .thing-name")} }`,
      type("#make-input", "She looks into the camera and speaks"),
      send,
      "await wait(1600)",
    ),
    20500,
  );
  assert.deepEqual(seen.row, [["Kling AI Avatar Standard", "Needs a picture and a sound file", true]], "the list says what it needs");
  // Nothing added yet: both places it needs are there, empty, each with its own way to add.
  assert.deepEqual(seen.empty.box.trays, [["Picture", [], "missing"], ["Sound", [], "missing"]]);
  assert.deepEqual(seen.empty.asks, ["Add a picture", "Add a sound file"]);
  assert.deepEqual([seen.empty.box.note, seen.empty.box.off, seen.empty.box.hint], ["Kling AI Avatar Standard starts from a picture and a sound file. Add them with the paperclip, or pick another model.", true, "Add a picture and a sound file to start from"]);
  assert.deepEqual([seen.half.trays, seen.half.note, seen.half.off], [[["Picture", ["picture"], ""], ["Sound", [], "missing"]], "Kling AI Avatar Standard also needs a sound file. Add one with the paperclip.", true]);
  assert.deepEqual([seen.full.box.trays, seen.full.box.note, seen.full.box.off, seen.full.sound], [[["Picture", ["picture"], ""], ["Sound", ["sound"], ""]], "", false, "my voice.mp3"]);

  assert.deepEqual(kie.uploads.slice(uploads).map((one) => one.name), ["picture.png", "sound.mp3"]);
  const [asked] = orders(from);
  assert.equal(asked.body.model, "kling/ai-avatar-standard");
  assert.deepEqual([/-picture\.png$/.test(asked.body.input.image_url), /-sound\.mp3$/.test(asked.body.input.audio_url), asked.body.input.prompt], [true, true, "She looks into the camera and speaks"]);
  // The sound file was brought into the project, next to the other things to start from.
  assert.ok(fs.existsSync(path.join(at.folder, "studio", "refs", "my voice.mp3")));
});

test("with a video in the box, the models without a place for it come last, and one of them says so under the box", async () => {
  const at = await wall("Video in the box", { pictures: 1, video: true });
  const seen = await look(
    at.room,
    `({ added: window.__added, list: window.__list, found: window.__found, cannot: window.__cannot, gone: ${BOX} })`,
    steps(
      OPEN,
      add("video", 0),
      `window.__added = { keys: ${KEYS}, kind: document.querySelector('.make-kind [aria-selected="true"]').textContent.trim(), trays: ${TRAYS}, frame: document.querySelector("#make-from video")?.videoWidth > 0 }`,
      openModels,
      `{ const all = [...document.querySelectorAll("#models .picker-list > *")]; const at = all.findIndex((node) => node.classList.contains("models-group") && node.textContent.trim() === "No place for what is in the box"); const rows = (list) => list.filter((node) => node.classList.contains("picker-item")).map((row) => row.querySelector("small")?.textContent.trim() || ""); window.__list = { at, before: [...new Set(rows(all.slice(0, at)))].sort(), after: [...new Set(rows(all.slice(at)))], makersAfter: all.slice(at + 1).filter((node) => node.classList.contains("models-group")).length, counts: [rows(all.slice(0, at)).length, rows(all.slice(at)).length] }; }`,
      find("kling 2.6"),
      `window.__found = ${ROWS}`,
      pickModel("Kling 2.6"),
      closeModels,
      `window.__cannot = ${BOX}`,
      // Taking the video away makes the model fit again.
      'document.querySelector("#make-from .thing-x").click()',
    ),
    15000,
  );
  assert.deepEqual([seen.added.kind, seen.added.trays, seen.added.frame], ["Video", [["Reference videos", ["video"], ""]], true], "a video is worked on by a video model: the box goes to videos, and the video shows its first frame");
  assert.ok(seen.list.at > 0, "the list has a part for the models without a place for a video");
  assert.deepEqual(seen.list.before, ["", "Also needs a picture", "Also needs a sound file"], "before it: models that take the video, some of which need more");
  assert.deepEqual([seen.list.after, seen.list.makersAfter], [["Takes no video"], 0], "after it: the ones that take no video, in one part");
  assert.ok(seen.list.counts[0] >= 15 && seen.list.counts[1] >= 30, `${seen.list.counts[0]} take it, ${seen.list.counts[1]} do not`);
  assert.deepEqual(seen.found, [
    ["Kling 2.6 Motion Control", "Also needs a picture", true],
    ["Kling 2.6", "Takes no video", true],
  ]);
  assert.deepEqual(seen.cannot, { trays: [["Not used by Kling 2.6", ["video"], "off"]], note: "Kling 2.6 takes no video. Pick another model, or take the video away.", off: true, hint: "Say what should happen in the video", shape: true });
  assert.deepEqual([seen.gone.trays, seen.gone.note, seen.gone.off], [[], "", false]);
});

test("a file the box cannot take says so, and a job tried again carries what was added", async () => {
  const at = await wall("Other files", { pictures: 1 });
  const seen = await look(
    at.room,
    `({ flash: document.querySelector("#make-flash").hidden ? "" : ${tidy("#make-flash")}, trays: ${TRAYS}, attach: document.querySelector("#make-attach").title, many: document.querySelector("#make-pick").multiple })`,
    steps(OPEN, fromMac("notes.txt", "text/plain"), "await wait(900)"),
    6500,
  );
  assert.deepEqual(seen, { flash: "The box takes pictures (PNG, JPEG, WebP), videos (MP4, MOV) and sound files (MP3, WAV, M4A).", trays: [], attach: "Add pictures, a video or a sound file from your Mac. You can also drop them on the window.", many: true });

  // A job that did not work is tried again as it was: with its picture and its voice, each in its place.
  const face = path.join(at.folder, "face.png");
  const voice = path.join(at.folder, "voice.mp3");
  fs.writeFileSync(face, png(8, 8, [200, 60, 10]));
  fs.writeFileSync(voice, "the bytes of a voice");
  await done((await s.post("/api/studio-jobs", { project: at.id, source: "kie", kind: "video", model: "kling/ai-avatar-standard", prompt: "fail: The voice is too short", given: [{ file: face }, { file: voice }] })).body.id);
  const from = kie.calls.length;
  await look(at.room, `({ tiles: document.querySelectorAll("#wall .tile.is-failed").length })`, steps(OPEN, pressIn(".tile.is-failed .btn", "Try again"), "await wait(1600)"), 8500);
  const [asked] = orders(from);
  assert.deepEqual([asked.body.model, Object.keys(asked.body.input).sort()], ["kling/ai-avatar-standard", ["audio_url", "image_url", "prompt"]]);
});

test("Higgsfield's models take what you add the same way: each thing goes to the program under its own flag", async () => {
  const at = await wall("Other source", { pictures: 2 });
  const before = higgs.asked().filter((words) => words[1] === "create").length;
  const seen = await look(
    at.room,
    `({ one: window.__one, two: window.__two })`,
    steps(
      OPEN,
      'document.querySelector(".make-source").click()',
      pressIn("#menu .menu-item", "Higgsfield"),
      VIDEO,
      until(`${KEYS}.includes("Kling v3.0") && document.querySelector(".make-shape")`),
      add("picture", 0),
      `window.__one = ${TRAYS}`,
      add("picture", 1),
      `window.__two = ${TRAYS}`,
      type("#make-input", "She turns around"),
      send,
      "await wait(2000)",
    ),
    18500,
  );
  assert.deepEqual(seen.one, [["First frame", ["picture"], ""]]);
  assert.deepEqual(seen.two, [["First frame", ["picture"], ""], ["Last frame", ["picture"], ""]], "the second picture is where the video ends");
  const created = higgs.asked().filter((words) => words[1] === "create");
  assert.equal(created.length, before + 1);
  const words = created.at(-1);
  assert.deepEqual(words.slice(2, 5), ["kling3_0", "--prompt", "She turns around"]);
  assert.deepEqual([path.basename(words[words.indexOf("--start-image") + 1]).replace(/-[a-z0-9]{6}\.png$/, ""), path.basename(words[words.indexOf("--end-image") + 1]).replace(/-[a-z0-9]{6}\.png$/, "")], ["picture-number-1", "picture-number-2"]);
});

for (const classic of hasClassic ? [false,true] : [false]) test(classic ? "Classic names dropped project files in the prompt" : "what is dropped on the window is added to the box, and handing the box to an agent names the files", async () => {
  const at = await wall(classic ? "Dropped Classic" : "Dropped", { pictures: 1 });
  // Two files dropped at once, as from the Finder: a picture and a video.
  const DROP = `{ const carry = new DataTransfer(); carry.items.add(new File([new Uint8Array([${[...png(9,7)]}])], "dropped one.png", { type: "image/png" })); carry.items.add(new File([new Uint8Array(2000)], "dropped clip.mp4", { type: "video/mp4" })); window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: carry, bubbles: true, cancelable: true })); window.__while = document.querySelector("#make-input").placeholder; window.dispatchEvent(new DragEvent("drop", { dataTransfer: carry, bubbles: true, cancelable: true })); }`;
  const seen = await look(
    at.room,
    `({ hint: window.__while, box: window.__box, studio: document.querySelector("#studio").hidden, words: document.querySelector("#input").value,
      names:[...document.querySelectorAll("#attached:not([hidden]) [data-kind]:not(.is-adding)")].map(n=>n.title),
      width:document.querySelector("#attached .chip-pic img")?.naturalWidth })`,
    steps(OPEN, DROP, until('document.querySelectorAll("#make-from .thing").length === 2'), `window.__box = ${BOX}`, type("#make-input", "Cut these together"), 'document.querySelector("#make-hand").click()', "await wait(1200)"),
    10000, classic ? "/classic/index.html" : "/",
  );
  assert.equal(seen.hint, "Drop pictures, a video or a sound file to add them", "while something is dragged over the window, the box says what a drop does");
  // The picture model in use takes the picture. The video has no place in it, and the box says so.
  assert.deepEqual(seen.box.trays, [["Pictures", ["picture"], ""], ["Not used by Nano Banana 2.1", ["video"], "off"]]);
  assert.deepEqual([seen.box.note, seen.box.off], ["Nano Banana 2.1 takes no video. Pick another model, or take the video away.", true]);
  // Desktop sends files to the composer as actual attachments. Only Classic puts paths in the text.
  const rooms=(await s.get("/api/state")).body.rooms.filter(room=>room.project===at.id);
  assert.ok(rooms.length && rooms.every(room=>room.count===0), "Handing off does not submit the chat.");
  assert.equal(seen.studio, true, "the Studio steps aside for the chat");
  if(!classic){
    assert.equal(seen.words,"Cut these together");
    assert.deepEqual(seen.names,["dropped one.png","dropped clip.mp4"]);
    assert.equal(seen.width,9);
    return;
  }
  const refs = path.join(at.folder, "studio", "refs");
  assert.equal(seen.words, `Cut these together\n\nStart from these files:\n- ${path.join(refs, "dropped one.png")}\n- ${path.join(refs, "dropped clip.mp4")}`);
});

test("what was added belongs to its project: in another project the box is empty", async () => {
  const at = await wall("Mine", { pictures: 1 });
  const other = await wall("Another one", { pictures: 1 });
  const seen = await look(
    at.room,
    `({ here: window.__here, there: ${TRAYS}, shows: ${tidy("#studio-project")} })`,
    steps(OPEN, add("picture", 0), `window.__here = ${TRAYS}`, `[...document.querySelectorAll(".studio-pick")].find((node) => node.textContent.includes("Another one")).click()`, "await wait(900)"),
    8500,
  );
  assert.deepEqual([seen.here, seen.there, seen.shows], [[["Pictures", ["picture"], ""]], [], "Another one"]);
  assert.ok(other.id);
});
