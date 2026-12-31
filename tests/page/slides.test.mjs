// The slide maker in the page: TikTok slides made in the person's own template (web/slides.js draws them,
// web/slide-rules.js says what one is).
// - A slide is drawn as a JPEG of 1080 x 1350, in its four fonts.
// - TikTok's editor makes slides: a cover, a point, the outro. A press on a slide shows its words beside the preview,
//   and what you type shows at once, in the preview and in the strip.
// - A kept draft's slides are drawn by the page and handed to the server: they are its pictures, in order.
// - A picture for a slide comes from the shelf; the outro picture you pick is kept for your next carousels.
// - Slides an agent saved are drawn by the open window.
// Checked in the app's own hidden window, with stand-ins for the posting service and the Studio: nothing goes online.
// Run with: node --test tests/page/slides.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeKie } from "../../server/tests/helpers.mjs";
import { fakeZernio } from "../../server/tests/fake-zernio.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
const TIKTOK = "1003";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let zernio;
let kie;
let s;

before(async () => {
  needsTheTool();
  zernio = await fakeZernio({ key: KEY });
  kie = await fakeKie();
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40 }, socials: { base: zernio.base, pollMs: 40, creatorMs: 0 } }, env: { KIE_API_KEY: "stand-in-key", ZERNIO_API_KEY: KEY } });
});
after(async () => {
  await s?.stop();
  kie?.stop();
  zernio?.stop();
});

// What a check does in the page (as in tests/page/socials.test.mjs). open(net): Socials, with that network in front.
// write(): the editor, for a new post.
const HELP = `
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const q = (sel) => document.querySelector(sel);
  const all = (sel) => [...document.querySelectorAll(sel)];
  const text = (node) => (node ? node.textContent.replace(/\\s+/g, " ").trim() : "");
  const until = async (what, ms = 6000) => { for (let from = Date.now(); Date.now() - from < ms && !what(); ) await wait(100); };
  const front = () => q('#net-tabs [aria-selected="true"]')?.dataset.net || "";
  const go = async (net) => { if (front() !== net) q('#net-tabs [data-net="' + net + '"]').click(); await until(() => front() === net && q("#deck .deck-col")); await wait(150); };
  const open = async (net = "tiktok") => { all("#side-tabs [role=tab]")[3].click(); await until(() => q("#net-tabs .net-tab") && q("#deck .deck-col")); await go(net); };
  const write = async () => { q("#post-new").click(); await until(() => !q("#post").hidden); await wait(100); };
  const button = (root, words) => all(root + " button").find((node) => text(node) === words);
  const put = (sel, words) => { const field = q(sel); field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const head = () => text(q("#post-slide .slide-head b"));
  const kinds = () => all("#post-slide .slide-kind").map((node) => text(node) + (node.getAttribute("aria-pressed") === "true" ? " (on)" : ""));
  const labels = () => all("#post-slide .edit-label").map(text);`;
const flow = (body) => `(async () => { ${HELP} try { ${body} } catch (err) { window.__failed = String((err && err.message) || err) + " at " + String((err && err.stack) || ""); } })(); "started"`;
const look = async (server, body, open = 8000) => {
  const got = await watchPage(`${server.base}/`, { first: flow(body), open, read: `({ failed: window.__failed || "", seen: window.__seen || null, slip: /\\[object \\w+\\]/.exec(document.querySelector("#socials")?.textContent || "")?.[0] || "" })`, dir: server.dir });
  assert.equal(got.failed, "", "the steps of the check ran through");
  assert.equal(got.slip, "", "no part of Socials shows a label of the code in place of what it holds");
  assert.ok(got.seen, "the steps of the check got to their end");
  return got.seen;
};
const postsOf = async () => (await s.get("/api/socials")).body.posts;
async function settled(good, ms = 8000) {
  for (const from = Date.now(); Date.now() - from < ms; ) {
    const post = (await postsOf()).find(good);
    if (post) return post;
    await sleep(50);
  }
  return null;
}

test("a slide is drawn in the template as a JPEG of 1080 x 1350, in its four fonts, with its words where they stand", async () => {
  const seen = await look(
    s,
    `const slides = await import(location.origin + "/slides.js");
     await slides.ready();
     const fonts = [...document.fonts].filter((face) => /^"?Slide /.test(face.family)).map((face) => face.family.replace(/"/g, "") + " " + face.status).sort();
     const made = await slides.draw({ kind: "point", title: "one desk", words: "every model i already pay for." }, { look: { tag: "@northwind" }, src: () => "" });
     const img = new Image(); img.src = URL.createObjectURL(made.blob); await img.decode();
     const canvas = document.createElement("canvas"); canvas.width = 1080; canvas.height = 1350;
     const pen = canvas.getContext("2d"); pen.drawImage(img, 0, 0);
     const ink = (x, y, w, h) => { const d = pen.getImageData(x, y, w, h).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) n++; return n; };
     const rows = []; for (let y = 0; y < 1350; y += 10) if (ink(300, y, 480, 10)) rows.push(y); // the middle: the tag stands to its left
     // An outro without a picture of its own, and with none kept, cannot be drawn.
     const none = await slides.draw({ kind: "outro" }, { look: {}, src: () => "" });
     window.__seen = { type: made.blob.type, size: [img.naturalWidth, img.naturalHeight], over: made.over, fonts, first: rows[0], last: rows.at(-1), corner: ink(0, 0, 60, 60), tag: ink(40, 1270, 240, 50) > 0, none };`,
  );
  assert.deepEqual([seen.type, seen.size, seen.over], ["image/jpeg", [1080, 1350], false]);
  assert.deepEqual(seen.fonts, ["Slide Archivo loaded", "Slide Caveat loaded", "Slide Inter loaded", "Slide Mono loaded"]);
  // A short slide sits a little above the middle: its title from 330 px down, its words well above the tag's line.
  assert.ok(seen.first >= 320 && seen.first <= 360, `the title starts at ${seen.first}`);
  assert.ok(seen.last > seen.first + 100 && seen.last < 700, `the words end at ${seen.last}`);
  assert.equal(seen.corner, 0, "white where nothing stands");
  assert.equal(seen.tag, true, "the handwritten tag, bottom left");
  assert.equal(seen.none, null);
});

test("TikTok's editor makes slides in the template: a cover, a point, the outro; a press shows a slide's words, and what you type shows at once", async () => {
  const seen = await look(
    s,
    `await open(); await write();
     button("#post-plan", "Slides").click();
     await until(() => all("#post-media .slide-mini .slide").length === 3);
     const first = { minis: all("#post-media .slide-mini").length, head: head(), kinds: kinds(), labels: labels(), live: Boolean(q("#post-slide-live .slide")), cover: text(q("#post-media .post-cover")) };
     put("#slide-top", "(my actual setup)"); put("#slide-title", "6 AI AGENTS"); put("#slide-words", "in one window");
     await until(() => text(q("#post-slide-live .big")) === "6 AI AGENTS");
     await until(() => text(q('#post-media .slide-mini[data-at="0"] .big')) === "6 AI AGENTS");
     const typed = { live: [...all("#post-slide-live .hd .s").map(text), text(q("#post-slide-live .big"))], mini: text(q('#post-media .slide-mini[data-at="0"] .big')) };
     all("#post-media .post-show")[1].click(); await until(() => head() === "Slide 2 of 3");
     const second = { kinds: kinds(), labels: labels(), more: all("#post-slide .slide-more button").map(text) };
     put("#slide-title", "one desk"); put("#slide-words", "every model i **already** pay for.");
     await until(() => text(q("#post-slide-live b")) === "already");
     const point = { title: text(q("#post-slide-live h1")), bold: text(q("#post-slide-live b")), tag: text(q("#post-slide-live .tag")) };
     q("#slide-open-prompt").click(); await until(() => q("#slide-prompt"));
     put("#slide-prompt", "Camera: slow push-in."); await until(() => text(q("#post-slide-live .code .k")) === "Camera:");
     button("#post-media", "Add a slide").click(); await until(() => head() === "Slide 3 of 4");
     const added = { minis: all("#post-media .slide-mini").length, kinds: kinds() };
     put("#slide-title", "one memory");
     // A moment after you stop, it is kept, and its slides are drawn. The outro waits for your picture.
     await until(() => /outro picture/.test(text(q("#post-hint"))), 7000);
     window.__seen = { first, typed, second, point, added, hint: text(q("#post-hint")) };`,
    12000,
  );
  assert.deepEqual(seen.first, { minis: 3, head: "Slide 1 of 3", kinds: ["Cover (on)", "Point", "Outro"], labels: ["Your photo", "Small line on top", "Big line", "Small line under it"], live: true, cover: "Cover" });
  assert.deepEqual(seen.typed, { live: ["(my actual setup)", "in one window", "6 AI AGENTS"], mini: "6 AI AGENTS" });
  assert.deepEqual(seen.second, { kinds: ["Cover", "Point (on)", "Outro"], labels: ["Title on the slide", "Words", "Pictures"], more: ["Prompt box", "Words under the pictures"] });
  assert.deepEqual(seen.point, { title: "one desk", bold: "already", tag: "@northwind" });
  assert.deepEqual(seen.added, { minis: 4, kinds: ["Cover", "Point (on)", "Outro"] });
  assert.equal(seen.hint, "Slide 4 needs your outro picture: press it, and pick one.");
  // The server has the draft, with its slides drawn as they are now: they are its pictures, in order. Not the outro.
  const post = await settled((one) => one.plan?.slides?.[0]?.title === "6 AI AGENTS" && one.plan.slides.slice(0, 3).every((slide) => slide.drawn?.fresh));
  assert.ok(post, "the kept draft's slides were drawn");
  assert.deepEqual(post.plan.slides.map((slide) => [slide.kind, Boolean(slide.drawn?.fresh)]), [["cover", true], ["point", true], ["point", true], ["outro", false]]);
  assert.deepEqual(post.plan.slides[1], { kind: "point", title: "one desk", words: "every model i **already** pay for.", prompt: "Camera: slow push-in.", drawn: post.plan.slides[1].drawn });
  assert.equal(post.media.length, 3);
  assert.deepEqual(post.media.map((item) => item.kind), ["picture", "picture", "picture"]);
  assert.deepEqual(post.to, [TIKTOK]);
});

test("a picture for a slide comes from the shelf, and the outro picture you pick is kept for your next carousels", async () => {
  const project = (await s.post("/api/projects", { name: "Carousel pictures" })).body;
  const job = (await s.post("/api/studio-jobs", { project: project.id, kind: "picture", model: "nano-banana", prompt: "Me at my desk, peace sign" })).body;
  for (let tries = 0; tries < 200 && (await s.get("/api/studio")).body.jobs.find((one) => one.id === job.id)?.state !== "done"; tries++) await sleep(25);
  const seen = await look(
    s,
    `await open(); await write();
     button("#post-plan", "Slides").click(); await until(() => head() === "Slide 1 of 3");
     q("#slide-photo").click(); await until(() => text(q(".post-shelf-head b")) === "Your photo for the cover" && !/Looking/.test(text(q("#post-shelf"))));
     // The shelf shows the draft's own project: the picture is in another one, picked the way you pick it.
     if (text(q(".post-shelf-project")) !== "Carousel pictures") {
       q(".post-shelf-project").click(); await until(() => all("#menu .menu-item").length);
       all("#menu .menu-item").find((node) => text(node) === "Carousel pictures").click();
       await until(() => q(".post-shelf-item"));
     }
     const shelf = { asked: text(q(".post-shelf-head b")), things: all(".post-shelf-item").length };
     q(".post-shelf-item").click(); await until(() => q("#post-slide-live .bg"));
     const cover = { shelf: !q("#post-shelf").hidden, photo: Boolean(q("#post-slide .slide-thumb img")), key: text(q("#slide-photo")) };
     all("#post-media .post-show")[2].click(); await until(() => head() === "Slide 3 of 3");
     q("#slide-outro").click(); await until(() => q(".post-shelf-item"));
     const outroAsked = text(q(".post-shelf-head b"));
     q(".post-shelf-item").click(); await until(() => q("#post-slide-live .full"));
     put("#post-input", "Kept outro");
     await until(() => !/outro picture/.test(text(q("#post-hint"))), 6000);
     window.__seen = { shelf, cover, outroAsked, note: text(q("#post-slide .edit-note")) };`,
    12000,
  );
  assert.deepEqual(seen.shelf, { asked: "Your photo for the cover", things: 1 });
  assert.deepEqual(seen.cover, { shelf: false, photo: true, key: "Another photo" });
  assert.equal(seen.outroAsked, "Your outro picture");
  assert.equal(seen.note, "The outro picture you pick is kept for your next carousels.");
  // Kept: the next carousel's outro shows it, without a picture of its own.
  let look_ = null;
  for (let tries = 0; tries < 100 && !look_?.outro; tries++) {
    look_ = (await s.get("/api/socials")).body.look;
    await sleep(50);
  }
  assert.equal(look_.outro.project, project.id);
});

test("slides an agent saved are drawn by the open window: the draft's card shows them", async () => {
  const project = (await s.post("/api/projects", { name: "Agent slides" })).body;
  const saved = (await s.post("/api/socials-posts", { text: "From an agent", to: [TIKTOK], for: "tiktok", project: project.id, plan: { kind: "slides", slides: [{ kind: "cover", title: "ONE WINDOW" }, { kind: "point", title: "the problem", words: "claude in one tab." }] } })).body;
  assert.equal(saved.media.length, 0);
  const seen = await look(
    s,
    `await open();
     // Opening Socials retains the active project. Select this draft's project,
     // as the user would, rather than searching every account.
     q("#socials-scope").click();
     await until(() => all(".menu-label").some(n => text(n) === "Agent slides"));
     all(".menu-label").find(n => text(n) === "Agent slides").closest("button").click();
     await until(() => all("#deck .post-card").some((card) => text(card).includes("From an agent") && card.querySelectorAll(".post-pic img").length === 2), 7000);
     const card = all("#deck .post-card").find((one) => text(one).includes("From an agent"));
     const photos = [...card.querySelectorAll(".post-pic img")];
     await Promise.all(photos.map(image => image.decode()));
     window.__seen = { project: new URL(location.href).searchParams.get("project"), id: card.dataset.id,
       pictures: photos.filter(image => image.naturalWidth > 0).length, needs: all(".post-need").filter((node) => card.contains(node)).map(text) };`,
    10000,
  );
  assert.deepEqual(seen, { project: project.id, id: saved.id, pictures: 2, needs: ["Slides", "Pictures"] });
  const post = (await postsOf()).find((one) => one.id === saved.id);
  assert.deepEqual(post.plan.slides.map((slide) => slide.drawn?.fresh), [true, true]);
});
