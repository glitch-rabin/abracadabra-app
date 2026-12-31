// The Studio's models, in the page: a picker with every model of the source, and each model's own settings.
// - The model pill opens a picker: the models under their makers, a box to find one, the ones used lately first.
// - Picking a model brings its own shapes and lengths to the box, and its own settings to the picker. What you
//   set shows on the pill and goes with the order.
// - A model that starts from a picture says so, and Make waits for the picture. One that takes no words needs none.
// - Higgsfield's models are picked the same way, with the program's own choices as settings. One that needs
//   something this app cannot set says so under the box, and Make waits.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with stand-ins for Kie and for Higgsfield's program. Nothing is spent.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeKie, fakeHiggsfield } from "../../server/tests/helpers.mjs";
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

const place = async (name) => {
  const project = (await s.post("/api/projects", { name })).body;
  return { id: project.id, room: (await s.post("/api/rooms", { project: project.id })).body.id };
};
/** Wait until a job is over, then give it back. */
async function done(id) {
  for (let tries = 0; tries < 400; tries++) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(40);
  }
  throw new Error("the job did not end in time");
}
/** A project with one picture on its wall, to start the next thing from. */
async function withPicture(name) {
  const at = await place(name);
  await done((await s.post("/api/studio-jobs", { project: at.id, source: "kie", kind: "picture", model: "nano-banana-2-1", prompt: "A red kite over a harbour", shape: "1:1" })).body.id);
  return at;
}

// The steps a check takes in the page. The page says when it is through them, or where it stopped.
// The window never shows, so after about four seconds its timers tick only once a second: from then on a step
// costs a second. The time a look is given counts that in, with room to spare. The page keeps when each step was
// over, so a run that is not through in time says where the time went (LOOK_TIMES=1 prints it for every look).
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); const began = Date.now(); window.__took = []; try { ${lines.map((line) => `${line}; await wait(350); window.__took.push(Date.now() - began);`).join(" ")} window.__finished = true; } catch (err) { window.__stopped = String(err); } })(); "started"`;
/**
 * Open the Studio's page, let it take its steps, and read it after `wait` ms. The page is read at a fixed
 * time, so a check first makes sure the page was through its steps by then: on a slow or busy Mac a check
 * says "not in time" here, and never compares a page that was still on its way.
 */
async function look(room, read, flow, wait = 8000) {
  const got = await watchPage(`${s.base}/#${room}`, { first: flow, open: wait, read: `({ finished: window.__finished === true, stopped: window.__stopped || "", took: window.__took || [], seen: ${read} })`, dir: s.dir });
  if (process.env.LOOK_TIMES) console.log(`steps over after: ${got.took.join(", ")} ms of ${wait}`);
  assert.equal(got.stopped, "", "the steps in the page ran without an error");
  assert.equal(got.finished, true, `the page was through its steps within ${wait} ms (each step was over after: ${got.took.join(", ")} ms)`);
  return got.seen;
}
const until = (what, ms = 8000) => `for (let from = Date.now(); Date.now() - from < ${ms} && !(${what}); ) await wait(100)`;
const tidy = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;
const type = (selector, text) => `{ const box = document.querySelector(${JSON.stringify(selector)}); box.focus(); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event("input", { bubbles: true })); }`;
const pressIn = (scope, words) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find((node) => node.textContent.includes(${JSON.stringify(words)}))?.click()`;
// The Studio, once the box knows what its model takes (its shape shows then).
const studioTab = `[...document.querySelectorAll("#side-tabs .nav-label")].find(el => el.textContent.trim() === "Studio")`;
const OPEN = `${until(studioTab)}; ${studioTab}.closest("button").click(); ${until('document.querySelector("#studio:not([hidden]) #make .make-model")')}; await wait(400)`;
const KEYS = `[...document.querySelectorAll("#make-keys .seg-item, #make-keys .make-pill")].map((node) => node.textContent.trim())`;
const MENU = `[...document.querySelectorAll("#menu .menu-item")].map((item) => item.textContent.trim() + (item.getAttribute("aria-checked") === "true" ? " *" : ""))`;
// The picker of models: its rows (name, the line under it, picked or not, dimmed or not), its makers, and the
// settings of the model that is picked (a star marks the choice in use).
const ROWS = `[...document.querySelectorAll("#models .pick-models .picker-item")].map((row) => [row.querySelector("b").textContent.trim(), row.querySelector("small")?.textContent.trim() || "", row.getAttribute("aria-selected") === "true", row.classList.contains("is-off")])`;
const GROUPS = `[...document.querySelectorAll("#models .models-group")].map((node) => node.textContent.trim())`;
const SETTINGS = `[...document.querySelectorAll("#models .models-setting")].map((group) => [group.querySelector(".menu-title").textContent.trim(), [...group.querySelectorAll(".picker-item")].map((row) => row.querySelector("b").textContent.trim() + (row.getAttribute("aria-selected") === "true" ? " *" : ""))])`;
const PICKER = `{ open: document.querySelector("#models").matches(":popover-open"), find: Boolean(document.querySelector("#models .picker-find")) && !document.querySelector("#models .picker-find").hidden, whose: ${tidy("#models .pick-settings .pick-who")}, groups: ${GROUPS}, rows: ${ROWS}, settings: ${SETTINGS}, note: ${tidy("#models .pick-settings .picker-note")} }`;
const openModels = 'document.querySelector(".make-model").click()';
const find = (text) => type("#models .picker-find", text);
const pickModel = (name) => `[...document.querySelectorAll("#models .pick-models .picker-item")].find((row) => row.querySelector("b").textContent.trim() === ${JSON.stringify(name)})?.click(); ${until(`${KEYS}.some((key) => key.startsWith(${JSON.stringify(name)})) && document.querySelector("#models .pick-settings .pick-who")?.textContent.trim() === ${JSON.stringify(name)}`)}`;
const pickSetting = (name, choice) => `[...[...document.querySelectorAll("#models .models-setting")].find((group) => group.querySelector(".menu-title").textContent.trim() === ${JSON.stringify(name)}).querySelectorAll(".picker-item")].find((row) => row.querySelector("b").textContent.trim() === ${JSON.stringify(choice)}).click()`;
const closeModels = 'document.querySelector("#models").hidePopover()';
// What the box says about making it: the note under it, whether Make is on, and the words in the empty box.
const BOX = `{ note: document.querySelector("#make-note").hidden ? "" : ${tidy("#make-note")}, off: document.querySelector("#make-send").disabled, hint: document.querySelector("#make-input").placeholder }`;
const orders = (from) => kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");

test("the model pill opens a picker: every model under its maker, with a box to find one", async () => {
  const at = await place("Picker");
  const onOffer = (await s.get("/api/studio")).body.sources.find((one) => one.id === "kie").models.filter((one) => one.kind === "picture");
  const seen = await look(
    at.room,
    `({ first: window.__first, found: window.__found, picked: window.__picked, back: window.__back, shapes: window.__shapes, errors: window.__errors || [] })`,
    steps(
      'window.__errors = []; window.addEventListener("error", (event) => window.__errors.push(event.message))',
      OPEN,
      openModels,
      `window.__first = { picker: ${PICKER}, keys: ${KEYS}, held: document.activeElement.className }`,
      find("seedream 4.5"),
      `window.__found = ${ROWS}`,
      pickModel("Seedream 4.5"),
      `window.__picked = { picker: ${PICKER}, keys: ${KEYS} }`,
      closeModels,
      'document.querySelector(".make-shape").click()',
      `window.__shapes = ${MENU}`,
      'document.querySelector("#menu").hidePopover()',
      // A model from far down the list, found by typing. With the whole list back, it must not be out of sight.
      openModels,
      find("minimax"),
      pickModel("MiniMax H3"),
      find(""),
      `{ const list = document.querySelector("#models .picker-list").getBoundingClientRect(); const row = document.querySelector('#models .pick-models .picker-item[aria-selected="true"]').getBoundingClientRect(); window.__back = { inView: row.top >= list.top - 1 && row.bottom <= list.bottom + 1, scrolled: document.querySelector("#models .picker-list").scrollTop > 200 }; }`,
    ),
    17500,
  );
  assert.deepEqual(seen.errors, []);
  const { picker } = seen.first;
  assert.deepEqual([picker.open, picker.find], [true, true], "it opens, with a box to find a model");
  assert.equal(picker.rows.length, onOffer.length, "every picture model of the source is listed");
  assert.ok(picker.rows.length >= 40, `a long list (${picker.rows.length})`);
  assert.deepEqual(picker.rows[0], ["Nano Banana 2.1", "", true, false], "the model in use comes first and is ticked");
  assert.deepEqual(picker.rows.filter((row) => row[1]).map((row) => row[1]).filter((line, at, all) => all.indexOf(line) === at), ["Needs a picture", "Needs two pictures"], "a row says something under its name only where it matters");
  assert.equal(picker.groups[0], "Google", "under its maker");
  for (const maker of ["Seedream", "GPT Image", "Flux-2", "Qwen", "Ideogram", "Topaz"]) assert.ok(picker.groups.includes(maker), `${maker} has its own group`);
  assert.equal(new Set(picker.groups).size, picker.groups.length, "each maker once");
  assert.match(seen.first.held, /picker-find/, "the keyboard is in the box to find one");
  // The model in use shows its own settings next to the list.
  assert.deepEqual([picker.whose, picker.settings], ["Nano Banana 2.1", [["Resolution", ["1K *", "2K", "4K"]], ["File type", ["PNG", "JPEG *"]]]]);

  assert.deepEqual(seen.found, [["Seedream 4.5", "", false, false]], "typing narrows the list");
  assert.deepEqual(seen.back, { inView: true, scrolled: true }, "with the whole list back, the model in use is brought into view");
  // Picking applies at once and the picker stays open, so the model's settings can be set in the same go.
  assert.deepEqual(seen.picked.keys, ["Picture", "Video", "Sound", "Kie", "Seedream 4.5", "1:1"]);
  assert.deepEqual([seen.picked.picker.open, seen.picked.picker.whose, seen.picked.picker.settings], [true, "Seedream 4.5", [["Quality", ["Basic *", "High"]]]]);
  // The box offers the model's own shapes.
  assert.deepEqual(seen.shapes, ["Square, 1:1 *", "Classic, 4:3", "Classic, upright, 3:4", "Wide, 16:9", "Tall, 9:16", "Photo, upright, 2:3", "Photo, 3:2", "Cinema, 21:9"]);
});

test("a model's own settings are set in the picker, show on the pill, and go with the order", async () => {
  const at = await place("Settings");
  const from = kie.calls.length;
  const seen = await look(
    at.room,
    `({ pill: window.__pill, again: window.__again, title: window.__title })`,
    steps(
      OPEN,
      openModels,
      find("seedream 4.5"),
      pickModel("Seedream 4.5"),
      pickSetting("Quality", "High"),
      `window.__pill = ${KEYS}`,
      'window.__title = document.querySelector(".make-model").title',
      closeModels,
      type("#make-input", "A red kite over a harbour"),
      'document.querySelector("#make-send").click()',
      "await wait(1500)",
      // Opened again, the picker still knows what was set.
      openModels,
      `window.__again = ${SETTINGS}`,
    ),
    15500,
  );
  assert.deepEqual(seen.pill, ["Picture", "Video", "Sound", "Kie", "Seedream 4.5, High", "1:1"], "what you set shows on the pill");
  assert.equal(seen.title, "The model that makes it, and its settings. Quality: High");
  assert.deepEqual(seen.again, [["Quality", ["Basic", "High *"]]]);
  const [asked] = orders(from);
  assert.deepEqual(asked.body, { model: "seedream/4.5-text-to-image", input: { prompt: "A red kite over a harbour", aspect_ratio: "1:1", quality: "high" } });
  const job = (await s.get("/api/studio")).body.jobs.find((one) => one.project === at.id);
  assert.deepEqual([job.modelName, job.settings], ["Seedream 4.5", { quality: "high" }]);
});

test("a video model brings its own lengths, shapes and switches", async () => {
  const at = await place("Clips");
  const seen = await look(
    at.room,
    `({ start: window.__start, kling: window.__kling })`,
    steps(
      OPEN,
      pressIn(".make-kind .seg-item", "Video"),
      until(`document.querySelector(".make-seconds")`),
      'document.querySelector(".make-seconds").click()',
      `window.__start = { keys: ${KEYS}, lengths: ${MENU} }`,
      'document.querySelector("#menu").hidePopover()',
      openModels,
      find("kling 2.6"),
      pickModel("Kling 2.6"),
      `window.__kling = { keys: ${KEYS}, settings: ${SETTINGS}, rows: ${ROWS} }`,
      closeModels,
      'document.querySelector(".make-seconds").click()',
      `window.__kling.lengths = ${MENU}`,
      'document.querySelector("#menu").hidePopover()',
      'document.querySelector(".make-shape").click()',
      `window.__kling.shapes = ${MENU}`,
    ),
    16500,
  );
  assert.deepEqual(seen.start.keys, ["Picture", "Video", "Sound", "Kie", "Seedance 2.5 Flash", "9:16", "5 seconds"]);
  assert.deepEqual(seen.start.lengths, ["4 seconds", "5 seconds *", "6 seconds", "7 seconds", "8 seconds", "9 seconds", "10 seconds", "15 seconds", "20 seconds", "25 seconds", "30 seconds"]);
  assert.deepEqual(seen.kling.keys, ["Picture", "Video", "Sound", "Kie", "Kling 2.6", "9:16", "5 seconds"]);
  assert.deepEqual(seen.kling.rows, [
    ["Kling 2.6", "", true, false],
    ["Kling 2.6 Motion Control", "Needs a picture and a video", false, true],
  ]);
  assert.deepEqual(seen.kling.settings, [["Sound", ["On", "Off *"]]], "a yes or no of the model is a switch");
  assert.deepEqual([seen.kling.lengths, seen.kling.shapes], [["5 seconds *", "10 seconds"], ["Square, 1:1", "Wide, 16:9", "Tall, 9:16 *"]]);
});

test("a model that starts from a picture says so, and one that takes no words needs none", async () => {
  const at = await withPicture("Tools");
  const from = kie.calls.length;
  const seen = await look(
    at.room,
    `({ alone: window.__alone, row: window.__row, withIt: window.__with, after: { box: ${BOX}, tiles: document.querySelectorAll("#wall .tile").length } })`,
    steps(
      OPEN,
      openModels,
      find("topaz"),
      `window.__row = ${ROWS}`,
      pickModel("Topaz Image Upscale"),
      closeModels,
      `window.__alone = ${BOX}`,
      // Start from the picture on the wall: now there is something to enlarge.
      'document.querySelector(".tile.is-picture .tile-open").click()',
      pressIn("#viewer .viewer-bar .btn", "Change it"),
      `window.__with = { box: ${BOX}, keys: ${KEYS} }`,
      'document.querySelector("#make-send").click()',
      "await wait(1800)",
    ),
    14500,
  );
  assert.deepEqual(seen.row, [["Topaz Image Upscale", "Needs a picture", false, true]], "the list says it before you pick it");
  assert.deepEqual(seen.alone, { note: "Topaz Image Upscale starts from a picture. Add one with the paperclip, or pick another model.", off: true, hint: "Add a picture to start from" });
  assert.deepEqual(seen.withIt.box, { note: "", off: false, hint: "No words needed: press Make" });
  assert.deepEqual(seen.withIt.keys, ["Picture", "Video", "Sound", "Kie", "Topaz Image Upscale"], "it has no shape of its own to pick");
  const [asked] = orders(from);
  assert.equal(asked.body.model, "topaz/image-upscale");
  assert.deepEqual(Object.keys(asked.body.input).sort(), ["image_url", "upscale_factor"]);
  assert.equal(seen.after.tiles, 2, "what it made is on the wall");
});

test("with a picture in the box, a model made from words only is marked, and the box says what to do", async () => {
  const at = await withPicture("Words only");
  const seen = await look(
    at.room,
    `({ box: window.__box, rows: window.__rows, back: ${BOX} })`,
    steps(
      OPEN,
      openModels,
      find("imagen 4 ultra"),
      pickModel("Imagen 4 Ultra"),
      closeModels,
      'document.querySelector(".tile.is-picture .tile-open").click()',
      pressIn("#viewer .viewer-bar .btn", "Change it"),
      `window.__box = ${BOX}`,
      openModels,
      find("imagen 4"),
      `window.__rows = ${ROWS}`,
      closeModels,
      // Taking the picture away makes the model fit again.
      'document.querySelector("#make-from .icon-btn").click()',
    ),
    13000,
  );
  assert.deepEqual(seen.box, { note: "Imagen 4 Ultra does not start from a picture. Pick another model, or take the picture away.", off: true, hint: "Say what to change in the picture" });
  assert.deepEqual(seen.rows, [
    ["Imagen 4 Fast", "Not from a picture", false, true],
    ["Imagen 4 Ultra", "Not from a picture", true, true],
    ["Imagen 4", "Not from a picture", false, true],
  ]);
  assert.deepEqual(seen.back, { note: "", off: false, hint: "Describe the picture" });
});

test("the models used lately come first in the list", async () => {
  const at = await place("Lately");
  const seen = await look(
    at.room,
    `({ groups: window.__groups, top: window.__top, typed: window.__typed })`,
    steps(
      OPEN,
      openModels,
      find("seedream 4.5"),
      pickModel("Seedream 4.5"),
      find("flux-2 pro"),
      pickModel("Flux-2 Pro"),
      closeModels,
      openModels,
      `window.__groups = ${GROUPS}.slice(0, 2)`,
      `window.__top = ${ROWS}.slice(0, 3).map((row) => row[0])`,
      // While you look for one, the list is just what you typed for.
      find("flux-2"),
      `window.__typed = { groups: ${GROUPS}, rows: ${ROWS}.map((row) => row[0]) }`,
    ),
    13000,
  );
  assert.deepEqual(seen.groups, ["Used lately", "Google"]);
  assert.deepEqual(seen.top, ["Flux-2 Pro", "Seedream 4.5", "Nano Banana 2.1"], "the newest pick first, then the list as it is");
  assert.deepEqual(seen.typed, { groups: ["Flux-2"], rows: ["Flux-2 Pro", "Flux-2 Flex"] });
});

test("trying a job again orders it as it was, with its settings", async () => {
  const at = await place("Again");
  await done((await s.post("/api/studio-jobs", { project: at.id, source: "kie", kind: "picture", model: "seedream/4.5-text-to-image", prompt: "fail: The picture was flagged", shape: "16:9", settings: { quality: "high" } })).body.id);
  const from = kie.calls.length;
  const seen = await look(at.room, `({ tiles: document.querySelectorAll("#wall .tile").length })`, steps(OPEN, `${pressIn(".tile.is-failed .btn", "Try again")}; ${pressIn(".tile.is-failed .btn", "Try again")}`, "await wait(1500)"), 9000);
  assert.equal(seen.tiles, 1, "the new try takes the place of the old one");
  assert.equal(orders(from).length, 1, "pressed twice, it is ordered once");
  const [asked] = orders(from);
  assert.deepEqual([asked.body.model, asked.body.input.aspect_ratio, asked.body.input.quality], ["seedream/4.5-text-to-image", "16:9", "high"]);
});

test("two windows that try the same job again order it once, the older page's too", async () => {
  for (const page of hasClassic ? ["", "classic/index.html?studio=classic"] : [""]) {
    const at = await place(`Two windows ${page}`);
    await done((await s.post("/api/studio-jobs", { project: at.id, source: "kie", kind: "picture", model: "nano-banana-2-1", prompt: "fail: The picture was flagged", shape: "1:1" })).body.id);
    const from = kie.calls.length;
    // The other window's press: the same words to the server, held back in this page until its own press went out.
    const twice = `{ const ask = window.fetch; window.fetch = (address, options) => { if (String(address).endsWith("/api/studio-jobs") && options?.method === "POST") { window.__named = JSON.parse(options.body).requestId; void ask(address, options); } return ask(address, options); }; }`;
    const failed = `document.querySelector(".tile.is-failed .btn")`;
    const flow = steps(page ? until(failed) : OPEN, twice, pressIn(".tile.is-failed .btn", "Try again"), "await wait(1500)");
    const seen = await watchPage(`${s.base}/${page}#${at.room}`, { first: flow, open: 11000, read: `({ finished: window.__finished === true, stopped: window.__stopped || "", named: window.__named || "" })`, dir: s.dir });
    assert.deepEqual([seen.finished, seen.stopped], [true, ""], page);
    assert.match(seen.named, /^again-[a-z0-9]{12}$/, page);
    assert.equal(orders(from).length, 1, page || "the page");
  }
});

test("Higgsfield's models are picked the same way, with the program's own choices as settings", async () => {
  const at = await place("Other source");
  const before = higgs.asked().filter((words) => words[1] === "create").length;
  const seen = await look(
    at.room,
    `({ picker: window.__picker, pill: window.__pill })`,
    steps(
      OPEN,
      'document.querySelector(".make-source").click()',
      pressIn("#menu .menu-item", "Higgsfield"),
      until(`${KEYS}.includes("Nano Banana Pro") && document.querySelector(".make-shape")`),
      openModels,
      `window.__picker = ${PICKER}`,
      pickSetting("Resolution", "4K"),
      `window.__pill = ${KEYS}`,
      closeModels,
      type("#make-input", "A red kite"),
      'document.querySelector("#make-send").click()',
      "await wait(1800)",
    ),
    15000,
  );
  assert.deepEqual([seen.picker.open, seen.picker.find, seen.picker.groups], [true, false, []], "a short list needs no box to find one, and has no makers");
  assert.deepEqual(seen.picker.rows, [
    ["Nano Banana Pro", "", true, false],
    ["Words Only", "", false, false],
    ["Background Remover", "", false, false],
  ]);
  assert.deepEqual(seen.picker.settings, [["Resolution", ["1K", "2K *", "4K"]]]);
  assert.deepEqual(seen.pill, ["Picture", "Video", "Sound", "Higgsfield", "Nano Banana Pro, 4K", "1:1"]);
  const created = higgs.asked().filter((words) => words[1] === "create");
  assert.equal(created.length, before + 1);
  assert.deepEqual(created.at(-1).slice(2), ["nano_banana_2", "--prompt", "A red kite", "--aspect_ratio", "1:1", "--resolution", "4k", "--json"]);
});

test("a Higgsfield model that needs something this app cannot set says so under the box, and Make waits", async () => {
  const at = await place("Cannot set");
  const models = higgs.state().models;
  const creates = () => higgs.asked().filter((words) => words[1] === "create").length;
  // Copied from a real one: an upscaler that needs the size it should make, as two plain numbers.
  higgs.set({ models: [...models, { job_type: "topaz_image", display_name: "Topaz", type: "image", params: [{ name: "image_references", type: "array", default: null, required: false }, { name: "output_height", type: "integer", default: null, required: true }, { name: "output_width", type: "integer", default: null, required: true }], rules: [] }] });
  try {
    await s.post("/api/studio-sources/higgsfield/check", {});
    const before = creates();
    const seen = await look(
      at.room,
      `({ box: window.__box, keys: window.__keys })`,
      steps(
        OPEN,
        'document.querySelector(".make-source").click()',
        pressIn("#menu .menu-item", "Higgsfield"),
        until(`${KEYS}.includes("Higgsfield") && document.querySelector(".make-model")`),
        openModels,
        pickModel("Topaz"),
        closeModels,
        type("#make-input", "Make it sharp"),
        "await wait(400)",
        `window.__box = ${BOX}; window.__keys = ${KEYS}`,
        'document.querySelector("#make-send").click()',
        "await wait(900)",
      ),
      15000,
    );
    assert.ok(seen.keys.includes("Topaz"), `the model is picked: ${seen.keys.join(", ")}`);
    assert.deepEqual([seen.box.note, seen.box.off], ["Topaz needs something this app cannot set yet (output_height, output_width). Use it at higgsfield.ai for now.", true]);
    assert.equal(creates(), before, "nothing was ordered");
  } finally {
    higgs.set({ models });
    await s.post("/api/studio-sources/higgsfield/check", {});
  }
});
