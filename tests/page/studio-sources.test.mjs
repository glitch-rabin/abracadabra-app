// The Studio's sources, in the page: where a picture or a video is made, and the one step each source needs.
// - The box has a picker for the source ("Kie", "Higgsfield", an account you added). Picking one changes the
//   models that are offered, and the credits that show.
// - Kie: you paste your key in the app and press Save. No Terminal. A key Kie refuses says so right there.
// - Higgsfield: one button starts its own sign-in. The models are there by themselves once it is done.
//   A program that is too old to sign in gets one button too: it updates it, and the sign-in is next.
// - Another Kie account is added from the picker under its own name, and can be removed there.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with stand-ins for Kie, for the Mac's Keychain and for Higgsfield's program. Nothing is spent, no real Keychain
// is touched, and no Terminal window opens.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeKie, fakeKeychain, fakeHiggsfield } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage, hasClassic } from "./window.mjs";

const KEY = "stand-in-key-0001";
const SECOND = "second-account-key-0002";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let higgs;
let keychain;
let s; // keeps its keys in the stand-in Keychain, and has Higgsfield's stand-in program
let plain; // no Higgsfield program on "this Mac"

before(async () => {
  needsTheTool();
  kie = await fakeKie({ key: [KEY, SECOND] });
  higgs = await fakeHiggsfield({ signedIn: false });
  keychain = fakeKeychain();
  const studio = { base: kie.base, uploads: kie.base, pollMs: 40, signInPollMs: 80 };
  s = await startServer({ config: { studio }, env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool }, prepare: ({ bin }) => higgs.install(bin) });
  plain = await startServer({ config: { studio }, env: { KIE_API_KEY: KEY } });
});

after(async () => {
  await s?.stop();
  await plain?.stop();
  kie?.stop();
  higgs?.stop();
});

const place = async (name, server = s) => {
  const project = (await server.post("/api/projects", { name })).body;
  return { id: project.id, room: (await server.post("/api/rooms", { project: project.id })).body.id };
};
/** The Studio as the checks want it before a page opens: which keys and sign-ins are there. */
async function arrange({ kieKey = KEY, signedIn = true, version = "1.2.2" } = {}) {
  for (const one of (await s.get("/api/studio")).body.sources) if (one.own) await s.post(`/api/studio-sources/${one.id}/remove`, {});
  if (kieKey) await s.post("/api/studio-sources/kie/key", { key: kieKey });
  else await s.post("/api/studio-sources/kie/forget", {});
  higgs.set({ signedIn, version, broken: "", hold: false });
  await s.post("/api/studio-sources/higgsfield/check", {});
}

// The window never shows, so after about four seconds its timers tick only once a second: from then on a step
// costs a second. The time a look is given counts that in. LOOK_TIMES=1 prints when each step was over.
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); const began = Date.now(); window.__took = []; ${lines.map((line) => `${line}; await wait(350); window.__took.push(Date.now() - began);`).join(" ")} })(); "started"`;
async function look(server, room, read, flow, wait = 5200, route = "/") {
  const got = await watchPage(`${server.base}${route}#${room}`, { first: flow, open: wait, read: `({ took: window.__took || [], seen: ${read} })`, dir: server.dir });
  if (process.env.LOOK_TIMES) console.log(`steps over after: ${got.took.join(", ")} ms of ${wait}`);
  return got.seen;
}
const tidy = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;
const until = (what, ms = 8000) => `for (let from = Date.now(); Date.now() - from < ${ms} && !(${what}); ) await wait(100)`;
const studioTab = `[...document.querySelectorAll("#side-tabs .nav-label")].find(el => el.textContent.trim() === "Studio")`;
const OPEN = `${until(studioTab)}; ${studioTab}.closest("button").click(); ${until('document.querySelector("#studio:not([hidden]) #make .make-source")')}; await wait(400)`;
const pressIn = (scope, words) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find((node) => node.textContent.includes(${JSON.stringify(words)}))?.click()`;
const type = (selector, text) => `{ const box = document.querySelector(${JSON.stringify(selector)}); box.focus(); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event("input", { bubbles: true })); }`;
const TILES = `[...document.querySelectorAll("#wall .tile")].map((tile) => (tile.classList.contains("is-failed") ? "failed" : tile.classList.contains("is-making") ? "making" : [...tile.classList].find((name) => /^is-(picture|video|page)$/.test(name)).slice(3)))`;
// The pills of the box, in order, and the menu that is open.
const KEYS = `[...document.querySelectorAll("#make-keys .seg-item, #make-keys .make-pill")].map((node) => node.textContent.trim())`;
const MENU = `[...document.querySelectorAll("#menu .menu-item")].map((item) => [item.querySelector(".menu-label").textContent.trim(), item.querySelector("small")?.textContent.trim() || "", item.getAttribute("aria-checked") || ""])`;
const providerRows = [
  ...["fal", "FLORA", "Magnific", "Runway", "Photoroom", "Recraft", "Topaz Labs", "ElevenLabs"]
    .map(name => [name, "Set up an MCP connector", ""]),
  ["Add custom provider", "", ""],
  ["Manage Studio providers", "", ""],
];
const providerLabels = providerRows.map(row => row[0]);
// The card with a source's one step, and what is around it.
const CARD = `{ shown: !document.querySelector("#make-setup").hidden, title: ${tidy("#make-setup b")}, says: ${tidy("#make-setup p")}, others: ${tidy("#make-setup .setup-others")}, line: ${tidy("#make-setup code")}, fields: [...document.querySelectorAll("#make-setup input")].map((field) => [field.type, field.placeholder]), buttons: [...document.querySelectorAll("#make-setup .btn")].map((node) => node.textContent.trim()), wrong: ${tidy("#make-setup .setup-wrong")}, send: document.querySelector("#make-send").disabled, credits: document.querySelector("#studio-credits").hidden ? "" : ${tidy("#studio-credits")} }`;
const HIDDEN = { shown: false, title: "", says: "", others: "", line: "", fields: [], buttons: [], wrong: "" };
/** In the page: tell this check "now", by making a project of that name. Here: wait until the page has told it. */
const tell = (name) => `await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: ${JSON.stringify(name)} }) })`;
async function told(server, name) {
  for (let tries = 0; tries < 400; tries++) {
    if ((await server.get("/api/state")).body.projects.some((project) => project.name === name)) return true;
    await sleep(50);
  }
  return false;
}

test("the box says where it is made: a picker lists the sources with their state, and picking one changes what is offered", async () => {
  await arrange();
  const at = await place("Picker");
  const seen = await look(
    s,
    at.room,
    `({ start: window.__start, menu: window.__menu, other: window.__other, models: window.__models, back: { keys: ${KEYS}, credits: ${tidy("#studio-credits")} } })`,
    steps(
      OPEN,
      until(`!document.querySelector("#studio-credits").hidden`),
      `window.__start = { keys: ${KEYS}, credits: ${tidy("#studio-credits")}, card: !document.querySelector("#make-setup").hidden }`,
      'document.querySelector(".make-source").click()',
      `window.__menu = { title: ${tidy("#menu .menu-title")}, items: ${MENU} }`,
      pressIn("#menu .menu-item", "Higgsfield"),
      // What a Higgsfield model takes is read when it is picked: its own shapes show a moment later.
      until(`document.querySelector(".make-shape") && ${tidy("#studio-credits")}.startsWith("1,234")`),
      `window.__other = { keys: ${KEYS}, credits: ${tidy("#studio-credits")}, card: !document.querySelector("#make-setup").hidden }`,
      // The models of the source are in the picker the model pill opens (its own checks: studio-models.test.mjs).
      'document.querySelector(".make-model").click()',
      `window.__models = [...document.querySelectorAll("#models .pick-models .picker-item")].map((row) => [row.querySelector("b").textContent.trim(), row.querySelector("small")?.textContent.trim() || "", row.getAttribute("aria-selected")])`,
      pressIn("#models .pick-models .picker-item", "Words Only"),
      until(`${KEYS}.includes("Words Only")`),
      'document.querySelector("#models").hidePopover()',
      // Back to Kie: its own models and its own credits again.
      'document.querySelector(".make-source").click()',
      pressIn("#menu .menu-item", "Kie"),
      until(`${tidy("#studio-credits")}.startsWith("100")`),
    ),
    14500,
  );
  assert.deepEqual(seen.start, { keys: ["Picture", "Video", "Sound", "Kie", "Nano Banana 2.1", "1:1"], credits: "100 credits", card: false });
  assert.deepEqual(seen.menu, {
    title: "Make it with",
    items: [
      ["Auto", "Available Studio account", "true"],
      ["Kie", "Ready", "false"],
      ["Higgsfield", "Ready, Plus plan", "false"],
      ...providerRows,
      ["Add another Kie account", "", ""],
      ["Take the Kie key away", "", ""],
    ],
  });
  assert.deepEqual(seen.other, { keys: ["Picture", "Video", "Sound", "Higgsfield", "Nano Banana Pro", "1:1"], credits: "1,234 credits", card: false });
  assert.deepEqual(seen.models, [
    ["Nano Banana Pro", "", "true"],
    ["Words Only", "", "false"],
    ["Background Remover", "", "false"],
  ]);
  assert.deepEqual(seen.back, { keys: ["Picture", "Video", "Sound", "Kie", "Nano Banana 2.1", "1:1"], credits: "100 credits" });
});

for (const classic of hasClassic ? [false, true] : [false]) test(`${classic ? "Classic" : "Desktop"} Studio: open Kie setup, reject a typo and save a working key without Terminal`, async () => {
  await arrange({ kieKey: "", signedIn: false }); // a first run: nothing is connected yet
  const at = await place("Paste");
  const from = kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").length;
  const seen = await look(
    s,
    at.room,
    `({ entry: window.__entry, first: window.__first, tried: window.__tried, wrong: window.__wrong, saved: window.__saved, after: { tiles: ${TILES}, keyOnPage: document.documentElement.innerHTML.includes(${JSON.stringify(KEY)}), terminal: /Terminal/.test(document.querySelector("#studio").textContent) } })`,
    steps(
      classic ? 'document.querySelectorAll("#side-tabs [role=tab]")[2].click()' : OPEN,
      until(`!document.querySelector("#make-setup").hidden`),
      ...classic ? [] : [
        `const door = document.querySelector("#studio-setup-open");
         window.__entry = { visible: !!door.getClientRects().length, label: door.textContent.trim(), fields: document.querySelectorAll("#make-setup input").length };
         door.click();
         window.__entry.focus = document.activeElement.id`
      ],
      `window.__first = ${CARD}`,
      // Nothing can be ordered yet, and the box says what is missing.
      type("#make-input", "A kite"),
      'document.querySelector("#make-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))',
      `window.__tried = { flash: ${tidy("#make-flash")}, tiles: ${TILES}, box: document.querySelector("#make-input").value }`,
      // A key with a typo: Kie is asked, and says no.
      type("#make-key", "stand-in-key-000X"),
      pressIn("#make-setup .btn", "Save"),
      until(`${tidy("#make-setup .setup-wrong")}`),
      `window.__wrong = { ...${CARD}, field: document.querySelector("#make-key").value }`,
      // The right one.
      type("#make-key", KEY),
      pressIn("#make-setup .btn", "Save"),
      until(`document.querySelector("#make-setup").hidden && !document.querySelector("#studio-credits").hidden`),
      `window.__saved = ${CARD}`,
      'document.querySelector("#make-send").click()',
      until(`${TILES}.includes("picture")`),
    ),
    17500,
    classic ? "/classic/index.html" : "/",
  );
  if (!classic) assert.deepEqual(seen.entry, { visible: true, label: "Set up Kie", fields: 0, focus: "make-key" });
  assert.deepEqual(seen.first, {
    shown: true,
    title: "Connect Kie",
    says: "Paste your Kie key. The app checks it and keeps it in this Mac's Keychain. It only ever goes to Kie.",
    others: "Or make it with Higgsfield.",
    line: "",
    fields: [["password", "Your Kie key"]],
    buttons: ["Save"],
    wrong: "",
    send: true,
    credits: "",
  });
  assert.deepEqual(seen.tried, { flash: "Add your Kie key first: the one step is shown above.", tiles: [], box: "A kite" }, "what you typed stays in the box");
  assert.deepEqual({ wrong: seen.wrong.wrong, shown: seen.wrong.shown, field: seen.wrong.field, send: seen.wrong.send }, { wrong: "Kie did not accept this key. Check it at kie.ai/api-key.", shown: true, field: "", send: true }, "the card stays, and the field is empty again");
  assert.deepEqual(seen.saved, { ...HIDDEN, send: false, credits: "100 credits" });
  assert.deepEqual(seen.after, { tiles: ["picture"], keyOnPage: false, terminal: false });
  assert.equal(keychain.get("abracadabra.kie"), KEY);
  assert.equal(kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").length, from + 1, "one order, made with the saved key");
});

test("a job Kie refuses for its key brings the card for the key back at once, and when Kie is down the key is not blamed", async () => {
  await arrange();
  const at = await place("Replaced");
  try {
    const watching = look(
      s,
      at.room,
      `({ before: window.__before, after: ${CARD}, tiles: ${TILES}, words: ${tidy("#wall .tile.is-failed")} })`,
      steps(
        OPEN,
        until(`!document.querySelector("#studio-credits").hidden`),
        `window.__before = ${CARD}`,
        // The key is replaced at the service (the check does that when it is told): the one on this Mac is old now.
        tell("the service has another key"),
        until(`(await fetch("/api/studio-credits?source=kie")).status === 401`),
        type("#make-input", "A kite"),
        'document.querySelector("#make-send").click()',
        until(`!document.querySelector("#make-setup").hidden`),
      ),
      14000,
    );
    const heard = await told(s, "the service has another key");
    kie.control.key = ["the-new-key-0003"];
    const seen = await watching;
    assert.deepEqual(seen.before, { ...HIDDEN, send: false, credits: "100 credits" });
    assert.ok(heard, "the page got as far as the replaced key");
    assert.deepEqual({ title: seen.after.title, says: seen.after.says, fields: seen.after.fields, buttons: seen.after.buttons, send: seen.after.send, credits: seen.after.credits }, { title: "Kie did not accept this key", says: "Check it at kie.ai/api-key, then paste the right one here.", fields: [["password", "Your Kie key"]], buttons: ["Save"], send: true, credits: "" });
  } finally {
    kie.control.key = [KEY, SECOND];
  }

  // Trouble that is not about the key: no card, and Make stays on.
  await arrange();
  kie.control.down = true;
  try {
    const down = await look(s, (await place("Down")).room, `(${CARD})`, steps(OPEN, "await wait(900)"), 5200);
    assert.deepEqual(down, { ...HIDDEN, send: false, credits: "" });
  } finally {
    kie.control.down = false;
  }
});

test("Higgsfield that is not signed in shows one button for it: its own sign-in starts, and its models are there by themselves once it is done", async () => {
  await arrange({ signedIn: false });
  const at = await place("Sign in");
  const watching = look(
    s,
    at.room,
    `({ card: window.__card, during: window.__during, ready: window.__ready, after: { tiles: ${TILES} } })`,
    steps(
      OPEN,
      'document.querySelector(".make-source").click()',
      `window.__menu = ${MENU}`,
      pressIn("#menu .menu-item", "Higgsfield"),
      until(`!document.querySelector("#make-setup").hidden`),
      `window.__card = { ...${CARD}, keys: ${KEYS}, menu: window.__menu.find((item) => item[0] === "Higgsfield") }`,
      pressIn("#make-setup .btn", "Sign in"),
      until(`${tidy("#make-setup p")}.startsWith("Finish")`),
      `window.__during = ${CARD}`,
      // You say yes in the browser (the check does that when it is told).
      tell("said yes in the browser"),
      until(`document.querySelector("#make-setup").hidden && document.querySelector(".make-model")`, 10000),
      until(`document.querySelector(".make-shape") && !document.querySelector("#studio-credits").hidden`),
      `window.__ready = { ...${CARD}, keys: ${KEYS} }`,
      type("#make-input", "A kite over the sea"),
      'document.querySelector("#make-send").click()',
      until(`${TILES}.includes("picture")`),
    ),
    20000,
  );
  const heard = await told(s, "said yes in the browser");
  higgs.set({ signedIn: true });
  const seen = await watching;
  assert.deepEqual(seen.card, {
    shown: true,
    title: "Connect Higgsfield",
    says: "Higgsfield works through its own program on this Mac, on your Higgsfield sign-in. There is no key to paste.",
    others: "Or make it with Kie.",
    line: "",
    fields: [],
    buttons: ["Sign in"],
    wrong: "",
    send: true,
    credits: "",
    keys: ["Picture", "Video", "Sound", "Higgsfield"],
    menu: ["Higgsfield", "Needs a sign-in", "false"],
  });
  assert.deepEqual({ says: seen.during.says, buttons: seen.during.buttons, send: seen.during.send }, { says: "Finish the sign-in in the browser window that opened. This updates by itself.", buttons: ["Open it again", "Check again"], send: true });
  assert.ok(heard, "the page got as far as the sign-in");
  assert.deepEqual(seen.ready, { ...HIDDEN, send: false, credits: "1,234 credits", keys: ["Picture", "Video", "Sound", "Higgsfield", "Nano Banana Pro", "1:1"] });
  assert.deepEqual(seen.after, { tiles: ["picture"] });
  assert.deepEqual(higgs.asked().filter((words) => words[1] === "create").at(-1).slice(2), ["nano_banana_2", "--prompt", "A kite over the sea", "--aspect_ratio", "1:1", "--json"]);
});

test("when Higgsfield's program is not on this Mac, the card says so with its maker's own line", async () => {
  const at = await place("None", plain);
  const seen = await look(
    plain,
    at.room,
    `(window.__card)`,
    steps(OPEN, 'document.querySelector(".make-source").click()', `window.__menu = ${MENU}`, pressIn("#menu .menu-item", "Higgsfield"), until(`!document.querySelector("#make-setup").hidden`), `window.__card = { ...${CARD}, menu: window.__menu.find((item) => item[0] === "Higgsfield") }`),
    6000,
  );
  assert.deepEqual(seen, {
    shown: true,
    title: "Higgsfield's program is not on this Mac",
    says: "Higgsfield works through its own program. This is its maker's line that installs it: paste it into Terminal, then press Check again.",
    others: "Or make it with Kie.",
    line: "npm install -g @higgsfield/cli",
    fields: [],
    buttons: ["Copy", "Check again"],
    wrong: "",
    send: true,
    credits: "",
    menu: ["Higgsfield", "Its program is not on this Mac", "false"],
  });
});

test("a Higgsfield program that is too old to sign in shows one button for it: its maker's own line updates it, and the sign-in is next by itself", async () => {
  await arrange({ signedIn: false, version: "0.1.28" });
  const at = await place("Old program");
  try {
    const watching = look(
      s,
      at.room,
      `({ card: window.__card, during: window.__during, next: window.__next })`,
      steps(
        OPEN,
        'document.querySelector(".make-source").click()',
        `window.__menu = ${MENU}`,
        pressIn("#menu .menu-item", "Higgsfield"),
        until(`!document.querySelector("#make-setup").hidden`),
        // The line that is about to be run is shown whole: nothing of it is cut off at the side.
        `window.__card = { ...${CARD}, menu: window.__menu.find((item) => item[0] === "Higgsfield"), whole: (() => { const code = document.querySelector("#make-setup code"); return code.scrollWidth <= code.clientWidth; })() }`,
        pressIn("#make-setup .btn", "Update it"),
        until(`${tidy("#make-setup p")}.startsWith("A Terminal window is")`),
        `window.__during = ${CARD}`,
        // The Terminal window does its work (the check does that when it is told).
        tell("the program is updated"),
        until(`${tidy("#make-setup b")} === "Connect Higgsfield"`, 10000),
        `window.__next = ${CARD}`,
      ),
      16000,
    );
    const heard = await told(s, "the program is updated");
    higgs.set({ version: "1.2.2" });
    const seen = await watching;
    assert.deepEqual(seen.card, {
      shown: true,
      title: "Higgsfield's program needs an update",
      says: "The one on this Mac is version 0.1.28. Higgsfield no longer lets it sign in. One click updates it: a Terminal window runs this line of its maker.",
      others: "Or make it with Kie.",
      line: "curl -fsSL https://raw.githubusercontent.com/higgsfield-ai/cli/main/install.sh | sh",
      fields: [],
      buttons: ["Update it", "Check again"],
      wrong: "",
      send: true,
      credits: "",
      menu: ["Higgsfield", "Its program needs an update", "false"],
      whole: true,
    });
    assert.deepEqual({ says: seen.during.says, buttons: seen.during.buttons, send: seen.during.send }, { says: "A Terminal window is updating it. This goes on by itself when it is done.", buttons: ["Open it again", "Check again"], send: true });
    assert.ok(heard, "the page got as far as the update");
    assert.deepEqual({ title: seen.next.title, buttons: seen.next.buttons, line: seen.next.line }, { title: "Connect Higgsfield", buttons: ["Sign in"], line: "" });
  } finally {
    higgs.set({ version: "1.2.2" });
  }
});

test("another Kie account is added from the picker under its own name, makes things with its own key, and is removed there", async () => {
  await arrange();
  const at = await place("Two accounts");
  const asked = () => kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").at(-1)?.auth;
  const seen = await look(
    s,
    at.room,
    `({ card: window.__card, added: window.__added, made: window.__made, menu: window.__last, sure: window.__sure, removed: window.__removed, gone: { keys: ${KEYS}, menu: window.__end } })`,
    steps(
      OPEN,
      until(`!document.querySelector("#studio-credits").hidden`),
      'document.querySelector(".make-source").click()',
      pressIn("#menu .menu-item", "Add another Kie account"),
      until(`document.querySelector("#make-name")`),
      `window.__card = ${CARD}`,
      type("#make-name", "Design team"),
      type("#make-key", SECOND),
      pressIn("#make-setup .btn", "Save"),
      until(`${KEYS}.includes("Design team")`),
      `window.__added = { keys: ${KEYS}, card: !document.querySelector("#make-setup").hidden }`,
      type("#make-input", "A kite"),
      'document.querySelector("#make-send").click()',
      until(`${TILES}.includes("picture")`),
      `window.__made = ${TILES}`,
      'document.querySelector(".make-source").click()',
      `window.__last = ${MENU}`,
      pressIn("#menu .menu-item", "Remove Design team"),
      `window.__sure = { title: ${tidy("#menu .menu-title")}, items: ${MENU}.map((item) => item[0]) }`,
      pressIn("#menu .menu-item", "Yes, remove it"),
      // Removal must not silently switch the project to another billing account.
      until(`${KEYS}.includes("Unavailable")`),
      `window.__removed = { source: ${tidy(".make-source")}, disabled: document.querySelector("#make-send").disabled }`,
      'document.querySelector(".make-source").click()',
      pressIn("#menu .menu-item", "Auto"),
      until(`${KEYS}.includes("Kie") && ${KEYS}.includes("1:1")`),
      'document.querySelector(".make-source").click()',
      `window.__end = ${MENU}.map((item) => item[0])`,
    ),
    26500,
  );
  assert.deepEqual(seen.card, {
    shown: true,
    title: "Add another Kie account",
    says: "Give it a name you will know it by, and paste its key. The app checks the key and keeps it in this Mac's Keychain.",
    others: "",
    line: "",
    fields: [
      ["text", "Its name, for example Team"],
      ["password", "Its Kie key"],
    ],
    buttons: ["Save", "Cancel"],
    wrong: "",
    send: false,
    credits: "100 credits",
  });
  assert.deepEqual(seen.added, { keys: ["Picture", "Video", "Sound", "Design team", "Nano Banana 2.1", "1:1"], card: false });
  assert.deepEqual(seen.made, ["picture"]);
  assert.equal(asked(), `Bearer ${SECOND}`, "it was made with the second account's key");
  assert.deepEqual(seen.menu.map((item) => item[0]), ["Auto", "Kie", "Design team", "Higgsfield", ...providerLabels, "Add another Kie account", "Remove Design team"]);
  assert.equal(seen.menu.find(([label]) => label === "Design team")[2], "true");
  assert.deepEqual(seen.sure, { title: "Remove Design team and its key?", items: ["Yes, remove it", "No, keep it"] }, "it asks once more before a key is gone");
  assert.deepEqual(seen.removed, { source: "Unavailable", disabled: true });
  assert.deepEqual(seen.gone, { keys: ["Picture", "Video", "Sound", "Kie", "Nano Banana 2.1", "1:1"], menu: ["Auto", "Kie", "Higgsfield", ...providerLabels, "Add another Kie account", "Take the Kie key away"] });
  assert.equal(keychain.get("abracadabra.kie.kie-2"), "", "its key left the Keychain with it");
});
