// The Studio: a tab of its own next to the inbox and the chats.
// - Its wall shows everything made in a project, newest first: what you made there with words, and the pages,
//   pictures and videos agents made in the project's chats. A page runs in a locked frame, a video plays.
// - The box at the bottom orders a picture or a video; what is being made shows on the wall, then the result.
// - A picture can be the start of the next thing, and anything can be handed to an agent.
// Where things are made (Kie, Higgsfield, an account you added) and the one step each needs has checks of its own:
// studio-sources.test.mjs.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents and a stand-in for the generation service. Nothing is spent.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeKie } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage, NO_CLASSIC } from "./window.mjs";

let kie;
let s; // has a key for the service
let wall; // a project with one of everything: { id, room, first }
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  needsTheTool();
  kie = await fakeKie();
  const studio = { base: kie.base, uploads: kie.base, pollMs: 40 };
  const agents = (dir) => [fakeAgent("maker", path.join(dir, "maker.jsonl"))];
  s = await startServer({ config: { studio }, env: { KIE_API_KEY: "stand-in-key" }, agents });

  // One of everything, oldest first: a page, a picture and a video from chats, then a picture from the Studio.
  const project = (await s.post("/api/projects", { name: "Wall" })).body;
  const errand = async (text) => {
    const room = (await s.post("/api/rooms", { project: project.id })).body.id;
    await s.post(`/api/rooms/${room}/messages`, { text, to: ["maker"] });
    return { room, answer: await s.answerFrom(room, "maker") };
  };
  const first = await errand("make page: Launch plan");
  await errand("make picture: Logo");
  const clip = await errand("make video: Teaser");
  await done((await s.post("/api/studio-jobs", { project: project.id, kind: "picture", prompt: "A red kite over a harbour", shape: "9:16", model: "nano-banana" })).body.id);
  wall = { id: project.id, room: first.room, first, clip };
});

after(async () => {
  await s?.stop();
  kie?.stop();
});

/** Wait until a job is over. */
async function done(id) {
  for (let tries = 0; tries < 300; tries++) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed"].includes(job.state)) return job;
    await sleep(30);
  }
  throw new Error("the job did not end in time");
}
const emptyProject = async (name, server = s) => {
  const project = (await server.post("/api/projects", { name })).body;
  return { id: project.id, room: (await server.post("/api/rooms", { project: project.id })).body.id };
};

// The window never shows, so after about four seconds its timers tick only once a second: from then on a step
// costs a second. The time a look is given counts that in. LOOK_TIMES=1 prints when each step was over.
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); const began = Date.now(); window.__took = []; ${lines.map((line) => `${line}; await wait(350); window.__took.push(Date.now() - began);`).join(" ")} })(); "started"`;
async function look(server, room, read, flow, wait = 4200, size = "1180x800") {
  const got = await watchPage(`${server.base.endsWith(".html") ? server.base : server.base + "/"}#${room}`, { first: flow, open: wait, read: `({ took: window.__took || [], seen: ${read} })`, dir: server.dir, size });
  if (process.env.LOOK_TIMES) console.log(`steps over after: ${got.took.join(", ")} ms of ${wait}`);
  return got.seen;
}
const STUDIO = `[...document.querySelectorAll("#side-tabs .nav-label")].find(el => el.textContent.trim() === "Studio").closest("button").click()`;
const OPEN = `${STUDIO}; await wait(900)`;
const tidy = (scope, selector) => `(${scope}.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;
// What is on the wall, in order: "picture", "video", "page", or a job that is being made or did not work.
const TILES = `[...document.querySelectorAll("#wall .tile")].map((tile) => (tile.classList.contains("is-failed") ? "failed" : tile.classList.contains("is-making") ? "making" : [...tile.classList].find((name) => /^is-(picture|video|page)$/.test(name)).slice(3)))`;
const type = (text) => `{ const box = document.querySelector("#make-input"); box.focus(); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event("input", { bubbles: true })); }`;
const pressIn = (scope, words) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find((node) => node.textContent.includes(${JSON.stringify(words)})).click()`;

test("the Studio is a tab of its own: it takes the chat's place, and the chat comes back", async () => {
  const seen = await look(
    s,
    wall.room,
    `({ before: window.__before, studio: window.__studio, after: { stage: !document.querySelector("#stage").hidden, studio: !document.querySelector("#studio").hidden, tab: document.querySelector('#side-tabs [aria-selected="true"]').textContent.trim() } })`,
    steps(
      `window.__before = { tabs: [...document.querySelectorAll('#side-tabs [role="tab"]')].map((tab) => tab.textContent.trim()), stage: !document.querySelector("#stage").hidden, studio: !document.querySelector("#studio").hidden }`,
      OPEN,
      // In the Studio the list on the side is your projects, each with how many things were made there.
      `window.__studio = { stage: !document.querySelector("#stage").hidden, studio: !document.querySelector("#studio").hidden, title: ${tidy("document", ".studio-title")}, project: ${tidy("document", "#studio-project")}, side: [...document.querySelectorAll("#tree .chat-row")].map((row) => [row.querySelector(".chat-title").textContent, row.querySelector(".studio-count")?.textContent || "", row.classList.contains("is-current")]).filter(([name]) => name === "Wall") }`,
      `document.querySelectorAll('#side-tabs [role="tab"]')[1].click()`,
    ),
  );
  assert.deepEqual(seen.before, { tabs: ["Inbox", "Chats", "Studio", "Socials", "Growth"], stage: true, studio: false });
  assert.deepEqual(seen.studio, { stage: false, studio: true, title: "Studio", project: "Wall", side: [["Wall", "4", true]] });
  assert.deepEqual(seen.after, { stage: true, studio: false, tab: "Chats" });
});

test("the wall shows everything made in the project, newest first, and each thing really shows", async () => {
  const seen = await look(
    s,
    wall.room,
    `({ tiles: ${TILES}, day: ${tidy("document", ".wall-head")}, picture: (() => { const img = document.querySelector(".tile.is-picture img"); return { drawn: img.naturalWidth > 0, from: new URL(img.src).pathname.replace(/^.*\\/projects\\/[^/]+\\//, "") }; })(), video: (() => { const video = document.querySelector(".tile.is-video video"); return { loaded: video.readyState >= 1, wide: video.videoWidth, quiet: video.muted, length: ${tidy("document", ".tile.is-video .tile-kind")} }; })(), page: (() => { const frame = document.querySelector(".tile.is-page iframe"); return { locked: frame.getAttribute("sandbox"), from: new URL(frame.src).pathname.replace(/^.*\\/projects\\/[^/]+\\//, ""), badge: ${tidy("document", ".tile.is-page .tile-kind")} }; })(), names: [...document.querySelectorAll("#wall .tile-open")].map((button) => button.getAttribute("aria-label")), said: window.__said || null })`,
    steps(
      // The stand-in page tells the window around it what it could reach. Listen first, then open the Studio.
      'window.addEventListener("message", (event) => { if (event.data && event.data.made) window.__said = event.data; })',
      OPEN,
      "await wait(900)",
    ),
    5200,
  );
  assert.deepEqual(seen.tiles, ["picture", "video", "picture", "page"]);
  assert.equal(seen.day, "Today");
  assert.deepEqual(seen.picture, { drawn: true, from: "artifact" });
  assert.deepEqual(seen.video, { loaded: true, wide: 96, quiet: true, length: "0:01" });
  assert.deepEqual(seen.page, { locked: "allow-scripts", from: "artifact", badge: "Page" });
  assert.deepEqual(seen.said, { made: "Launch plan", api: "blocked", top: "blocked" }, "the page on the wall ran, and could not reach the app or the window around it");
  // Every tile says what it is and who made it, for someone who cannot see the picture.
  assert.match(seen.names[0], /^Open a-red-kite-over-a-harbour-[a-z0-9]+\.png, made by Sam$/);
  assert.deepEqual(seen.names.slice(1), ["Open Teaser.mp4, made by Maker", "Open Logo.png, made by Maker", "Open Launch plan.html, made by Maker"]);
});

test("what the wall shows can be narrowed to pictures, videos or pages", async () => {
  const seen = await look(
    s,
    wall.room,
    `({ all: window.__all, videos: window.__videos, pages: window.__pages, pictures: ${TILES}, picked: document.querySelector('#studio-filter [aria-selected="true"]').textContent.trim() })`,
    steps(OPEN, `window.__all = ${TILES}`, pressIn("#studio-filter .seg-item", "Videos"), `window.__videos = ${TILES}`, pressIn("#studio-filter .seg-item", "Pages"), `window.__pages = ${TILES}`, pressIn("#studio-filter .seg-item", "Pictures")),
    4800,
  );
  assert.deepEqual(seen.all, ["picture", "video", "picture", "page"]);
  assert.deepEqual(seen.videos, ["video"]);
  assert.deepEqual(seen.pages, ["page"]);
  assert.deepEqual([seen.pictures, seen.picked], [["picture", "picture"], "Pictures"]);
});

test("a video opens big with its player, and is gone from the big view once that closes", async () => {
  const seen = await look(
    s,
    wall.room,
    `({ open: window.__open, closed: { open: document.querySelector("#viewer").open, left: document.querySelector("#viewer").children.length } })`,
    steps(
      OPEN,
      'document.querySelector(".tile.is-video .tile-open").click()',
      `window.__open = (() => { const box = document.querySelector("#viewer"); const video = box.querySelector("video.viewer-video"); return { open: box.open, name: ${tidy("box", ".viewer-name")}, player: Boolean(video) && video.controls, from: video ? new URL(video.src).pathname.replace(/^.*\\/projects\\/[^/]+\\//, "") : "", buttons: [...box.querySelectorAll(".viewer-bar .btn")].map((node) => node.textContent.trim()) }; })()`,
      'document.querySelector("#viewer .icon-btn").click()',
    ),
    5000,
  );
  assert.deepEqual(seen.open, { open: true, name: "Teaser.mp4", player: true, from: "artifact", buttons: ["Add to the box", "Draft in Socials", "Hand to an agent", "Go to the chat", "Open", "Show in folder"] });
  assert.deepEqual(seen.closed, { open: false, left: 0 }, "nothing keeps playing behind the wall");
});

test("a picture can be the start of the next thing: to change it, or to bring it to life as a video", async () => {
  const seen = await look(
    s,
    wall.room,
    `({ big: window.__big, change: window.__change, life: { open: document.querySelector("#viewer").open, kind: document.querySelector('.make-kind [aria-selected="true"]').textContent.trim(), from: ${tidy("document", "#make-from .tray-name")}, name: document.querySelector("#make-from .thing-face")?.title || "", shape: Boolean(document.querySelector(".make-shape")), hint: document.querySelector("#make-input").placeholder, thumb: document.querySelector("#make-from img")?.naturalWidth > 0 }, gone: window.__gone })`,
    steps(
      OPEN,
      // The Studio's own picture is the first tile.
      'document.querySelector(".tile.is-picture .tile-open").click()',
      `window.__big = { buttons: [...document.querySelectorAll("#viewer .viewer-bar .btn")].map((node) => node.textContent.trim()), words: ${tidy("document", "#viewer .viewer-words span")}, model: ${tidy("document", "#viewer .viewer-words small")}, drawn: document.querySelector("#viewer img").naturalWidth > 0 }`,
      pressIn("#viewer .viewer-bar .btn", "Change it"),
      `window.__change = { kind: document.querySelector('.make-kind [aria-selected="true"]').textContent.trim(), from: ${tidy("document", "#make-from .tray-name")}, shape: Boolean(document.querySelector(".make-shape")), hint: document.querySelector("#make-input").placeholder }`,
      // Take it back, then start a video from the same picture.
      'document.querySelector("#make-from .icon-btn").click()',
      'window.__gone = document.querySelector("#make-from").hidden',
      'document.querySelector(".tile.is-picture .tile-open").click()',
      pressIn("#viewer .viewer-bar .btn", "Bring it to life"),
    ),
    6200,
  );
  assert.deepEqual(seen.big, { buttons: ["Change it", "Bring it to life", "Add to the box", "Draft in Socials", "Hand to an agent", "Open", "Show in folder"], words: "A red kite over a harbour", model: "Nano Banana", drawn: true });
  // The picture sits in the model's place for it: this model takes several pictures in one place.
  assert.deepEqual(seen.change, { kind: "Picture", from: "Pictures", shape: true, hint: "Say what to change in the picture" });
  assert.equal(seen.gone, true);
  assert.equal(seen.life.open, false, "the big view steps aside for the box");
  assert.deepEqual([seen.life.kind, seen.life.from, seen.life.hint, seen.life.thumb], ["Video", "First frame", "Say what should happen in the video", true]);
  assert.match(seen.life.name, /^a-red-kite-over-a-harbour-[a-z0-9]+\.png\. Click to say what it is for\.$/, "the picture says its name, and that a click says what it is for");
  assert.equal(seen.life.shape, false, "a video that starts from a picture takes the picture's shape: there is none to pick");
});

test("Make orders it: the wall says it is being made, then the result is the first thing on it", async () => {
  const project = await emptyProject("Orders");
  const from = kie.calls.length;
  kie.control.steps = 12; // slow enough to see it being made
  try {
    const seen = await look(
      s,
      project.room,
      `({ start: window.__start, menu: window.__menu, during: window.__during, after: { tiles: ${TILES}, box: document.querySelector("#make-input").value, count: [...document.querySelectorAll("#tree .chat-row")].find((row) => row.textContent.includes("Orders")).querySelector(".studio-count")?.textContent || "", credits: document.querySelector("#studio-credits").hidden ? "hidden" : ${tidy("document", "#studio-credits")}, drawn: document.querySelector(".tile.is-picture img")?.naturalWidth > 0, flash: ${tidy("document", "#make-flash")} } })`,
      steps(
        OPEN,
        `window.__start = { tiles: ${TILES}, empty: ${tidy("document", ".wall-empty h2")}, send: [document.querySelector("#make-send").textContent.trim(), document.querySelector("#make-send").disabled], keys: [...document.querySelectorAll("#make-keys .seg-item, #make-keys .make-pill")].map((node) => node.textContent.trim()) }`,
        // Pick the tall shape from its menu, then say what to make and press Make.
        'document.querySelector(".make-shape").click()',
        'window.__menu = [...document.querySelectorAll("#menu .menu-item")].map((item) => [item.textContent.trim(), item.getAttribute("aria-checked")])',
        pressIn("#menu .menu-item", "9:16"),
        type("A paper boat on a puddle"),
        'document.querySelector("#make-send").click()',
        `window.__during = { tiles: ${TILES}, title: ${tidy("document", ".tile.is-making b")}.replace(/\\d+:\\d+$/, "").trim(), words: ${tidy("document", ".tile.is-making .tile-words")}, clock: /^\\d:\\d\\d$/.test(${tidy("document", ".tile.is-making .timer")}), box: document.querySelector("#make-input").value }`,
        "await wait(2600)",
      ),
      10500,
    );
    assert.deepEqual(seen.start, { tiles: [], empty: "Create in Orders", send: ["Make", false], keys: ["Picture", "Video", "Sound", "Kie", "Nano Banana 2.1", "1:1"] });
    // The shapes are the model's own (here: Nano Banana 2.1), in the model's order.
    assert.deepEqual(
      seen.menu.map(([label, on]) => label + (on === "true" ? " *" : "")),
      ["Square, 1:1 *", "Photo, upright, 2:3", "Photo, 3:2", "1:4", "4:1", "Classic, upright, 3:4", "Classic, 4:3", "Portrait, 4:5", "5:4", "1:8", "8:1", "Tall, 9:16", "Wide, 16:9", "Cinema, 21:9", "Auto: the model decides"],
    );
    assert.deepEqual(seen.during, { tiles: ["making"], title: "Making the picture", words: "A paper boat on a puddle", clock: true, box: "" });
    assert.deepEqual(seen.after, { tiles: ["picture"], box: "", count: "1", credits: "100 credits", drawn: true, flash: "" });
    const [asked] = kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");
    assert.deepEqual([asked.body.model, asked.body.input.prompt, asked.body.input.aspect_ratio], ["nano-banana-2-1", "A paper boat on a puddle", "9:16"]);
  } finally {
    kie.control.steps = 1;
  }
});

test("a video is ordered with its own model and length, and Return in the box orders it", async () => {
  const project = await emptyProject("Clips");
  const from = kie.calls.length;
  const seen = await look(
    s,
    project.room,
    `({ keys: window.__keys, lengths: window.__lengths, after: { tiles: ${TILES}, length: ${tidy("document", ".tile.is-video .tile-kind")} } })`,
    steps(
      OPEN,
      pressIn(".make-kind .seg-item", "Video"),
      `window.__keys = { keys: [...document.querySelectorAll("#make-keys .seg-item, #make-keys .make-pill")].map((node) => node.textContent.trim()), hint: document.querySelector("#make-input").placeholder }`,
      'document.querySelector(".make-seconds").click()',
      'window.__lengths = [...document.querySelectorAll("#menu .menu-item")].map((item) => item.textContent.trim())',
      pressIn("#menu .menu-item", "10 seconds"),
      type("She holds the bottle up and smiles"),
      'document.querySelector("#make-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))',
      "await wait(1800)",
    ),
    10000,
  );
  assert.deepEqual(seen.keys, { keys: ["Picture", "Video", "Sound", "Kie", "Seedance 2.5 Flash", "9:16", "5 seconds"], hint: "Describe the video: who is in it, what happens, what is said" });
  // The lengths are the model's own (here: Seedance 2.5 Flash, 4 to 30 seconds).
  assert.deepEqual(seen.lengths, ["4 seconds", "5 seconds", "6 seconds", "7 seconds", "8 seconds", "9 seconds", "10 seconds", "15 seconds", "20 seconds", "25 seconds", "30 seconds"]);
  assert.deepEqual(seen.after, { tiles: ["video"], length: "0:01" });
  const [asked] = kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");
  assert.deepEqual([asked.body.model, asked.body.input.duration, asked.body.input.aspect_ratio], ["bytedance/seedance-2-5-flash", 10, "9:16"]);
});

test("a job that did not work says why on the wall, and can be removed", async () => {
  const project = await emptyProject("Refused");
  await done((await s.post("/api/studio-jobs", { project: project.id, kind: "picture", prompt: "fail: The picture was flagged", shape: "1:1", model: "nano-banana" })).body.id);
  const seen = await look(
    s,
    project.room,
    `({ failed: window.__failed, after: { tiles: ${TILES}, empty: ${tidy("document", ".wall-empty h2")} } })`,
    steps(
      OPEN,
      `window.__failed = { tiles: ${TILES}, title: ${tidy("document", ".tile.is-failed b")}, why: ${tidy("document", ".tile.is-failed .tile-why")}, buttons: [...document.querySelectorAll(".tile.is-failed .btn")].map((node) => node.textContent.trim()), corner: document.querySelector(".tile.is-failed .tile-remove").getAttribute("aria-label") }`,
      `document.querySelector(".tile.is-failed .tile-remove").click()`,
    ),
    4600,
  );
  // It failed on Kie's side and Kie is the only service here, so what is offered instead is a sister model on Kie:
  // its key names that model. "Try on Kie" would send you back to where it just failed.
  const [instead, ...keys] = seen.failed.buttons;
  assert.match(instead, /^Try Nano Banana \S/, "the key names the sister model, not the service it failed on");
  // Taking it off the wall is the key in the tile's corner, where Stop was while it was being made.
  assert.deepEqual({ ...seen.failed, buttons: keys }, { tiles: ["failed"], title: "That did not work", why: "Kie could not make it: The picture was flagged", buttons: ["Try again"], corner: "Remove" });
  assert.deepEqual(seen.after, { tiles: [], empty: "Create in Refused" });
  assert.deepEqual((await s.get("/api/studio")).body.jobs.filter((job) => job.project === project.id), [], "it is off the server's list too");
});

test("a job that was ordered and given up on is looked for again with its number: nothing is ordered twice", async () => {
  const there = await fakeKie();
  const own = await startServer({ config: { studio: { base: there.base, uploads: there.base, pollMs: 40, limitSeconds: 0.3 } }, env: { KIE_API_KEY: "stand-in-key" } });
  try {
    const project = await emptyProject("Given up", own);
    there.control.hold = true; // it is being made for longer than the app waits
    const { id } = (await own.post("/api/studio-jobs", { project: project.id, kind: "picture", prompt: "A slow kite", shape: "1:1", model: "nano-banana" })).body;
    for (let tries = 0; tries < 200 && !(await own.get("/api/studio")).body.jobs.some((job) => job.id === id && job.state === "failed"); tries++) await sleep(30);
    there.control.hold = false;
    const KEYS = '[...document.querySelectorAll(".tile.is-failed .btn")].map((node) => node.textContent.trim())';
    const seen = await look(own, project.room, `({ before: window.__before, tiles: ${TILES} })`, steps(
      OPEN,
      `window.__before = { keys: ${KEYS}, why: ${tidy("document", ".tile.is-failed .tile-why")} }`,
      '[...document.querySelectorAll(".tile.is-failed .btn")].find((node) => node.textContent.trim() === "Look again").click(); await wait(1200)',
    ), 5200);
    assert.deepEqual(seen.before.keys, ["Look again"]);
    assert.match(seen.before.why, /^This was ordered, but/);
    assert.deepEqual(seen.tiles, ["picture"]);
    assert.equal(there.calls.filter((call) => call.path === "/api/v1/jobs/createTask").length, 1);
  } finally {
    await own.stop();
    there.stop();
  }
});

// 8 Dec 2026: a failed tile with three keys was too full. The keys took two rows, so what it said was higher than
// the tile, and being centred it ran over at both ends: the heading touched the top edge, the keys the bottom.
// Now it has one row of keys and is as wide as that row, "Remove" is the key in its corner, and how many lines of
// the reason show goes by the height of the row.
test("a failed tile keeps what it says inside it: one row of keys, and fewer lines of the reason in a lower row", async () => {
  const project = await emptyProject("Too full");
  // As much as a tile can have to say: a reason as long as the Studio keeps one, words that were asked for, and a
  // key for what to make it with instead.
  const WHY = "The provider refused the request after three tries: the reference picture shows a face that could not be matched to the person in the words, so nothing was made and nothing was charged (4217)";
  await done((await s.post("/api/studio-jobs", { project: project.id, kind: "picture", prompt: `fail: ${WHY}`, shape: "4:5", model: "nano-banana" })).body.id);
  // Where everything on the tile is: inside its padding or not, and the key in the corner clear of the heading.
  const FIT = `(() => {
    const tile = document.querySelector("#wall .tile.is-failed");
    const box = tile.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(tile).paddingTop);
    const why = tile.querySelector(".tile-why");
    const keys = [...tile.querySelectorAll(".tile-acts button")];
    const parts = [tile.querySelector(".tile-job > b"), why, tile.querySelector(".tile-words"), ...keys].map((node) => node.getBoundingClientRect());
    const corner = tile.querySelector(".tile-remove").getBoundingClientRect();
    const heading = document.createRange();
    heading.selectNodeContents(tile.querySelector(".tile-job > b"));
    const words = heading.getBoundingClientRect();
    return {
      inside: parts.every((part) => part.height > 0 && part.top >= box.top + pad - 0.5 && part.bottom <= box.bottom - pad + 0.5 && part.left >= box.left + pad - 0.5 && part.right <= box.right - pad + 0.5),
      keys: keys.map((node) => node.textContent.trim().replace(/^Try Nano Banana .*$/, "Try Nano Banana")),
      rows: new Set(keys.map((node) => Math.round(node.getBoundingClientRect().top))).size,
      lines: Math.round(why.getBoundingClientRect().height / parseFloat(getComputedStyle(why).lineHeight)),
      whole: why.title === why.textContent,
      cornerClear: !(words.left < corner.right && corner.left < words.right && words.top < corner.bottom && corner.top < words.bottom),
      high: Math.round(box.height),
    };
  })()`;
  const at = async (size) => look(s, project.room, FIT, steps(OPEN), 4200, size);
  const wide = await at("1180x800");
  const narrow = await at("820x700"); // a narrow Studio: its rows are lower
  const { high: tall, ...usual } = wide;
  const { high: low, ...small } = narrow;
  assert.deepEqual(usual, { inside: true, keys: ["Try Nano Banana", "Try again"], rows: 1, lines: 3, whole: true, cornerClear: true });
  assert.deepEqual(small, { inside: true, keys: ["Try Nano Banana", "Try again"], rows: 1, lines: 1, whole: true, cornerClear: true });
  assert.ok(low < tall, `the narrow Studio's row is the lower one (${low} against ${tall})`);
});

test("an empty wall says how to begin, and a starter writes the first words for you", async () => {
  const project = await emptyProject("Fresh");
  const seen = await look(
    s,
    project.room,
    `({ empty: window.__empty, after: { kind: document.querySelector('.make-kind [aria-selected="true"]').textContent.trim(), shape: ${tidy("document", ".make-shape")}, box: document.querySelector("#make-input").value, focus: document.activeElement.id } })`,
    steps(OPEN, `window.__empty = { title: ${tidy("document", ".wall-empty h2")}, line: ${tidy("document", ".wall-empty-line")}, starts: [...document.querySelectorAll(".wall-starts .btn")].map((node) => node.textContent.trim()) }`, pressIn(".wall-starts .btn", "A clip for socials")),
    4200,
  );
  assert.deepEqual(seen.empty, { title: "Create in Fresh", line: "Drop an image, video or audio file here, or start with a prompt.", starts: ["A product shot", "A clip for socials", "A poster", "A voiceover"] });
  assert.deepEqual(seen.after, { kind: "Video", shape: "9:16", box: "A person holds the product up to the camera, smiles and says: ", focus: "make-input" });
});

test("Classic Studio’s local example opens as real editable work and is findable by name on return", { skip: NO_CLASSIC }, async () => {
  const project = await emptyProject("Film club");
  const jobsBefore = (await s.get("/api/studio")).body.jobs.length;
  const result = await look({base:s.base + "/classic/index.html",dir:s.dir}, project.room,
    `({ headline: window.__headline, found: window.__found, reopened: document.querySelector('[data-text="headline"]')?.value })`,
    steps(`[...document.querySelectorAll('#side-tabs button')].find(n=>n.textContent.includes("Studio")).click(); await wait(900)`,
      `document.querySelector(".studio-example .btn").click()`,
      `window.__headline = document.querySelector('[data-text="headline"]')?.value; document.querySelector("#run-back").click()`,
      `document.querySelector(".studio-find").click(); const input = document.querySelector("#palette-input"); input.value = "night shift"; input.dispatchEvent(new Event("input"))`,
      `const hit = [...document.querySelectorAll(".palette-item")].find(item => item.textContent.includes("Open editor")); window.__found = hit?.textContent; hit?.click()`),
    5500);
  assert.equal(result.headline, "Night Shift");
  assert.match(result.found, /Night Shift.*Open editor.*Film club/);
  assert.equal(result.reopened, "Night Shift");
  assert.equal((await s.get("/api/studio")).body.jobs.length, jobsBefore);
});

test("handing it to an agent opens a new chat with the words in the prompt box, and sends nothing", async () => {
  const project = await emptyProject("Hand over");
  const roomsBefore = (await s.get("/api/state")).body.rooms.filter((room) => room.project === project.id).length;
  const seen = await look(
    s,
    project.room,
    `({ stage: !document.querySelector("#stage").hidden, studio: !document.querySelector("#studio").hidden, tab: document.querySelector('#side-tabs [aria-selected="true"]').textContent.trim(), box: document.querySelector("#input").value, project: ${tidy("document", "#crumb-project")}, said: document.querySelectorAll("#blocks .take, #blocks .mine").length, focus: document.activeElement.id })`,
    steps(OPEN, type("Cut the teaser into three shorts with captions"), 'document.querySelector("#make-hand").click()', "await wait(900)"),
    5200,
  );
  assert.deepEqual(seen, { stage: true, studio: false, tab: "Chats", box: "Cut the teaser into three shorts with captions", project: "Hand over", said: 0, focus: "input" });
  const rooms = (await s.get("/api/state")).body.rooms.filter((room) => room.project === project.id);
  assert.ok(rooms.length <= roomsBefore + 1);
  assert.ok(rooms.every((room) => room.count === 0), "nothing was sent: you read it first, then ask");
});

test("something an agent made leads back to the answer that made it, and can be handed on with the file attached", async () => {
  const seen = await look(
    s,
    wall.room,
    `({ menu: window.__menu, handed: window.__handed, back: window.__back })`,
    steps(
      OPEN,
      'document.querySelector(".tile.is-video .tile-open").click()',
      pressIn("#viewer .viewer-bar .btn", "Hand to an agent"),
      'window.__menu = [...document.querySelectorAll("#menu .menu-item")].map((item) => item.textContent.trim())',
      pressIn("#menu .menu-item", "Add captions"),
      "await wait(900)",
      'window.__handed = { file: document.querySelector("#attached:not([hidden]) .chip-file:not(.is-adding) .chip-name")?.textContent, stage: !document.querySelector("#stage").hidden, viewer: document.querySelector("#viewer").open, box: document.querySelector("#input").value, said: document.querySelectorAll("#blocks .take").length }',
      // Back to the Studio, and from the same video to the chat it came from.
      OPEN,
      'document.querySelector(".tile.is-video .tile-open").click()',
      pressIn("#viewer .viewer-bar .btn", "Go to the chat"),
      "await wait(900)",
      'window.__back = { stage: !document.querySelector("#stage").hidden, studio: !document.querySelector("#studio").hidden, room: location.hash.slice(1), answer: document.querySelector("#blocks .take .made-card.is-video video") ? "has the video" : "no video" }',
    ),
    15000, // a long walk: twelve steps and four waits
  );
  assert.deepEqual(seen.menu, ["Cut it into short clips", "Add captions", "Make it tall, 9:16", "Something else"]);
  assert.equal(seen.handed.stage, true);
  assert.equal(seen.handed.viewer, false);
  assert.equal(seen.handed.said, 0, "nothing was sent");
  assert.equal(seen.handed.box, "Add burned-in captions to this video. Save the result next to it and name the file.");
  assert.equal(seen.handed.file, path.basename(wall.clip.answer.files[0]));
  assert.deepEqual(seen.back, { stage: true, studio: false, room: wall.clip.room, answer: "has the video" });
});

test("in a chat, a video an agent made shows under its answer and opens with a player", async () => {
  const seen = await look(
    s,
    wall.clip.room,
    `({ card: window.__card, big: window.__big })`,
    steps(
      "await wait(600)",
      `window.__card = (() => { const card = document.querySelector(".take .made-card"); const video = card.querySelector("video"); return { kind: [...card.classList].find((name) => name.startsWith("is-")), name: ${tidy("card", ".made-name")}, loaded: video.readyState >= 1, from: new URL(video.src).pathname.replace(/^.*\\/rooms\\/[^/]+\\//, "") }; })()`,
      'document.querySelector(".take .made-open").click()',
      'window.__big = { open: document.querySelector("#viewer").open, player: Boolean(document.querySelector("#viewer video.viewer-video[controls]")), buttons: [...document.querySelectorAll("#viewer .viewer-bar .btn")].map((node) => node.textContent.trim()) }',
    ),
    4600,
  );
  assert.deepEqual(seen.card, { kind: "is-video", name: "Teaser.mp4", loaded: true, from: "artifact" });
  assert.deepEqual(seen.big, { open: true, player: true, buttons: ["Open", "Show in folder"] });
});

test("the Studio is in front again when the page is opened anew", async () => {
  const seen = await look(s, wall.room, `({ stage: !document.querySelector("#stage").hidden, studio: !document.querySelector("#studio").hidden, tab: document.querySelector('#side-tabs [aria-selected="true"]')?.textContent.trim(), tiles: ${TILES}, reloaded: sessionStorage.getItem("again") })`, steps(`if (!sessionStorage.getItem("again")) { ${OPEN}; sessionStorage.setItem("again", "yes"); location.reload(); }`), 6200);
  assert.deepEqual(seen, { stage: false, studio: true, tab: "Studio", tiles: ["picture", "video", "picture", "page"], reloaded: "yes" });
});

test("the Studio stays in front when the connection drops and comes back", async () => {
  // The page is opened on the Studio; then the server is stopped and started again, as after a restart of the app.
  // The page's notice is watched from the page's first moment, before the Studio is opened: the server is stopped
  // at a fixed time, and how long the window takes to open the page differs from day to day. (Watched only after
  // the Studio was open, the notice came 50 ms before the watch on a slower day, and was missed.)
  const seeing = look(
    s,
    wall.room,
    `({ stage: !document.querySelector("#stage").hidden, studio: !document.querySelector("#studio").hidden, tab: document.querySelector('#side-tabs [aria-selected="true"]')?.textContent.trim(), tiles: ${TILES}, lost: window.__lost, offline: !document.querySelector("#offline").hidden })`,
    steps('window.__lost = !document.querySelector("#offline").hidden; new MutationObserver(() => { if (!document.querySelector("#offline").hidden) window.__lost = true; }).observe(document.querySelector("#offline"), { attributes: true })', OPEN),
    13000,
  );
  await sleep(3200);
  await s.restart();
  const seen = await seeing;
  assert.equal(seen.lost, true, "the page did notice that the connection was gone");
  assert.deepEqual([seen.offline, seen.stage, seen.studio, seen.tab], [false, false, true, "Studio"], "back, and the Studio is still in front");
  assert.deepEqual(seen.tiles, ["picture", "video", "picture", "page"]);
});

test("while the wall is still being read it does not say that nothing was made", async () => {
  const seen = await look(
    s,
    wall.room,
    `({ early: window.__early, late: { tiles: ${TILES}, empty: Boolean(document.querySelector(".wall-empty")) } })`,
    steps(
      // The list of what was made is held back for a moment, as on a slow day.
      'const plain = window.fetch; window.fetch = (address, options) => (String(address).includes("/made") ? new Promise((done) => setTimeout(done, 1500)).then(() => plain(address, options)) : plain(address, options))',
      `${STUDIO}; await wait(500); window.__early = { tiles: ${TILES}, empty: Boolean(document.querySelector(".wall-empty")) }`,
      "await wait(2200)",
    ),
    6200,
  );
  assert.deepEqual(seen.early, { tiles: [], empty: false }, "nothing yet, and no word that there is nothing");
  assert.deepEqual(seen.late, { tiles: ["picture", "video", "picture", "page"], empty: false });
});

test("the bar on top of the Studio never has one thing lying over another: in a narrow window the project's name shortens and the rest steps aside", async () => {
  const project = await emptyProject("Autumn launch campaign creative review"); // a name that fits where there is room, and not where there is none
  const was = kie.control.credits;
  kie.control.credits = 13055.5; // a balance as long as a real one
  // Each part of the bar that shows, from left to right: where it starts and ends.
  const READ = `(() => {
    const shown = (sel) => { const node = document.querySelector(sel); if (!node || node.hidden || getComputedStyle(node).display === "none") return null; const at = node.getBoundingClientRect(); return at.width ? [Math.round(at.left), Math.round(at.right)] : null; };
    const name = document.querySelector("#studio-project span");
    const word = document.querySelector("#studio-credits .credit-word");
    return { parts: { name: shown(".studio-title"), project: shown("#studio-project"), templates: shown("#studio-templates"), assets: shown("#studio-library-open"), settings: shown("#studio-provider-settings"), credits: shown("#studio-credits") }, toolbar: ["#studio-filter",".studio-browse"].map(sel=>{ const rect=document.querySelector(sel).getBoundingClientRect();return [rect.left,rect.top,rect.right,rect.bottom]; }), cut: name.scrollWidth > name.clientWidth, word: Boolean(word) && getComputedStyle(word).display !== "none", bar: shown(".studio-top"), sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  })()`;
  const at = (width) => watchPage(`${s.base}/#${project.room}`, { first: steps(OPEN, `for (let from = Date.now(); Date.now() - from < 4000 && document.querySelector("#studio-credits").hidden; ) await wait(100)`), open: 4200, read: READ, dir: s.dir, size: `${width}x700` });
  try {
    const seen = {};
    for (const width of [1180, 960, 760, 665, 480]) seen[width] = await at(width);
    for (const [width, one] of Object.entries(seen)) {
      const boxes = Object.values(one.parts).filter(Boolean);
      for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i][0] >= boxes[i - 1][1], `at ${width} wide nothing lies over the thing before it: ${JSON.stringify(one.parts)}`);
      assert.ok(boxes.at(-1)[1] <= one.bar[1] && !one.sideways, `at ${width} wide everything is inside the bar`);
    }
    for (const [width, one] of Object.entries(seen)) {
      for (const part of ["project","templates","assets","settings"]) assert.ok(one.parts[part], part+" remains available at "+width);
      const [filters, browse] = one.toolbar;
      assert.ok(filters[2] > filters[0] && browse[2] > browse[0] && browse[2] <= Number(width));
      assert.ok(filters[2] <= browse[0]+1 || filters[3] <= browse[1]+1, "search and filters never overlap at "+width);
    }
    assert.ok(seen[1180].parts.name && seen[1180].parts.credits && seen[1180].word);
    assert.equal(seen[1180].cut, false);
    assert.equal(seen[480].parts.name, null);
    assert.equal(seen[480].parts.credits, null);
    assert.equal(seen[480].cut, true);
  } finally {
    kie.control.credits = was;
  }
});
