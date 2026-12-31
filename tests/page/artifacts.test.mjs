// Artifacts in the chat: a page or a picture an agent made shows right under its answer. A page runs live, in a
// frame that is locked: its own scripts run, and it cannot reach the app or the window around it. A click opens
// it big. A whole page in a code block of an answer shows the same way.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
const BLOCK = ["Here is the page.", "", "```html", "<!doctype html>", "<html><head><title>From a block</title></head><body><h1>Hello</h1></body></html>", "```"].join("\n");

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      fakeAgent("maker", path.join(dir, "maker.jsonl")), // makes a page or a picture when told to
      fakeAgent("writer", path.join(dir, "writer.jsonl"), { says: BLOCK }), // answers with a whole page in a code block
      // Names the file it made as a link, the way Codex does: the path in pointed brackets, because it has a space.
      fakeAgent("linker", path.join(dir, "linker.jsonl"), { says: "Done. See [the plan](<artifacts/Launch plan.html>) and [some notes](artifacts/notes.txt)." }),
    ],
  });
});

after(async () => {
  await s?.stop();
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const look = (room, read, flow = steps("await wait(300)"), wait = 3600) => watchPage(`${s.base}/#${room}`, { first: flow, open: wait, read, dir: s.dir });
const tidy = (scope, selector) => `(${scope}.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;
/** A chat in which that agent was told this and has answered. */
const chatWith = async (agent, text) => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  const answer = await s.answerFrom(room, agent);
  return { room, answer };
};
// The preview card of the first answer: what kind it is, its name, and how its frame is set.
const CARD = `(() => { const card = document.querySelector(".take .made-card"); if (!card) return null; const frame = card.querySelector("iframe"); const picture = card.querySelector("img"); return { kind: card.classList.contains("is-page") ? "page" : "picture", name: ${tidy("card", ".made-name")}, locked: frame ? frame.getAttribute("sandbox") : "", from: (frame || picture).getAttribute("src").replace(/^.*\\/api\\/rooms\\/[^/]+\\//, "").replace(/\\?.*$/, "").replace(/messages\\/[^/]+\\//, "messages/ID/"), drawn: picture ? picture.naturalWidth > 0 : null }; })()`;

test("a page an agent made shows under its answer as a live preview, in a locked frame", async () => {
  const { room } = await chatWith("maker", "make page: Launch plan");
  // The stand-in page tells the window around it what it could reach. Listen first, then load the frame again.
  const seen = await look(
    room,
    `({ card: ${CARD}, said: window.__said || null, files: [...document.querySelectorAll(".take .file-chip")].map((node) => node.textContent.trim()) })`,
    steps('window.addEventListener("message", (event) => { if (event.data && event.data.made) window.__said = event.data; })', '{ const frame = document.querySelector(".take .made-card iframe"); frame.src = frame.src; }', "await wait(1200)"),
    4600,
  );
  assert.deepEqual(seen.card, { kind: "page", name: "Launch plan.html", locked: "allow-scripts", from: "artifact", drawn: null });
  assert.deepEqual(seen.said, { made: "Launch plan", api: "blocked", top: "blocked" }, "its script ran; the app's address and the window around it were out of reach");
  assert.deepEqual(seen.files, ["Launch plan.html"], "the file is still listed, to read its code");
});

test("a click opens the page big, with its name and a way to open it in the browser; then it closes", async () => {
  const { room } = await chatWith("maker", "make page: Launch plan");
  const seen = await look(
    room,
    `({ open: window.__open, closed: !document.querySelector("#viewer").open, flash: ${tidy("document", "#flash")} })`,
    steps(
      'document.querySelector(".take .made-open").click()',
      `window.__open = (() => { const box = document.querySelector("#viewer"); const frame = box.querySelector("iframe.viewer-page"); const at = frame?.getBoundingClientRect(); return { open: box.open, name: ${tidy("box", ".viewer-name")}, locked: frame?.getAttribute("sandbox") || "", big: at ? at.width > 600 && at.height > 380 : false, buttons: [...box.querySelectorAll(".viewer-bar .btn")].map((node) => node.textContent.trim()) }; })()`,
      '[...document.querySelectorAll("#viewer .viewer-bar .btn")].find((node) => node.textContent.includes("Open in browser")).click()',
      'document.querySelector("#viewer .icon-btn").click()',
    ),
    4600,
  );
  assert.deepEqual(seen.open, { open: true, name: "Launch plan.html", locked: "allow-scripts", big: true, buttons: ["Open in browser", "Show in folder", "Code"] });
  assert.deepEqual([seen.closed, seen.flash], [true, ""], "it closed, and opening in the browser gave no error");
});

test("a picture an agent made shows as a picture, and opens big", async () => {
  const { room } = await chatWith("maker", "make picture: Logo");
  const seen = await look(room, `({ card: ${CARD}, big: window.__big })`, steps('document.querySelector(".take .made-open").click()', 'window.__big = { open: document.querySelector("#viewer").open, picture: Boolean(document.querySelector("#viewer img")), frame: Boolean(document.querySelector("#viewer iframe")) }'), 4200);
  assert.deepEqual(seen.card, { kind: "picture", name: "Logo.png", locked: "", from: "artifact", drawn: true });
  assert.deepEqual(seen.big, { open: true, picture: true, frame: false });
});

test("a whole page in a code block of an answer shows the same way", async () => {
  const { room } = await chatWith("writer", "A page please.");
  const seen = await look(room, CARD);
  assert.deepEqual(seen, { kind: "page", name: "Page", locked: "allow-scripts", from: "messages/ID/page", drawn: null });
});

test("an answer that made nothing to look at has no preview", async () => {
  const { room } = await chatWith("maker", "Hello.");
  assert.equal(await look(room, CARD), null);
});

test("a link to a file in an answer is a link, not a raw path: a page opens big, another file opens to read", async () => {
  // One project, so one folder. In its first chat the page is made; in a second chat an agent links to it.
  // (Two chats, because the stand-in agent acts on "make page" wherever it reads those words, also in the chat so far.)
  const project = (await s.post("/api/projects", { name: "Linked" })).body.id;
  const first = (await s.post("/api/rooms", { project })).body.id;
  await s.post(`/api/rooms/${first}/messages`, { text: "make page: Launch plan", to: ["maker"] });
  await s.answerFrom(first, "maker");
  const room = (await s.post("/api/rooms", { project })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "Where is it?", to: ["linker"] });
  await s.answerFrom(room, "linker");
  const LINKS = `[...document.querySelectorAll(".take .text-file")].map((node) => node.textContent.trim())`;
  const seen = await look(
    room,
    `({ links: window.__links, raw: window.__raw, page: window.__page, read: ${tidy("document", "#panel .panel-head h2")} })`,
    steps(
      `window.__links = ${LINKS}`,
      'window.__raw = [...document.querySelectorAll(".take")].at(-1).textContent.includes("artifacts/Launch plan.html")',
      'document.querySelector(".take .text-file").click(); await wait(900)',
      `window.__page = { open: document.querySelector("#viewer").open, name: ${tidy("document", "#viewer .viewer-name")}, frame: Boolean(document.querySelector("#viewer iframe.viewer-page")) }`,
      'document.querySelector("#viewer .icon-btn").click()',
      '[...document.querySelectorAll(".take .text-file")][1].click(); await wait(900)',
    ),
    6200,
  );
  assert.deepEqual(seen.links, ["the plan", "some notes"]);
  assert.equal(seen.raw, false, "the path itself is not printed in the answer");
  assert.deepEqual(seen.page, { open: true, name: "Launch plan.html", frame: true });
  assert.equal(seen.read, "notes.txt", "a file that is not a page opens in the side panel");
});


test("a file that is only shown in the Finder says so where you clicked, over the big picture too", async () => {
  // The server says "shown" for every file here, whatever it is: this is about where the page says it.
  const answers = 'window.__fetch = window.fetch; window.fetch = (url, ...rest) => /\\/open(-file)?$/.test(String(url)) ? Promise.resolve(new Response(JSON.stringify({ ok: true, shown: true }), { status: 200, headers: { "Content-Type": "application/json" } })) : window.__fetch(url, ...rest)';
  const { room } = await chatWith("maker", "make page: Launch plan");
  const made = await look(room, "window.__said", steps(answers, 'document.querySelector(".take .made-open").click()', '[...document.querySelectorAll("#viewer .viewer-bar .btn")].find((node) => node.textContent.includes("Open in browser")).click()', `window.__said = ${tidy("document", "#viewer [role=alert]")}`), 4600);
  assert.match(made, /shown in the Finder/);

  // A file that went with a message is read in the side panel, which leaves the page's own line in sight.
  const chat = await s.newRoom();
  const kept = (await s.upload(chat, "hello.command", "echo hi")).body;
  await s.post(`/api/rooms/${chat}/messages`, { text: "Look at this.", attached: [{ id: kept.id, name: kept.name }], to: ["writer"] });
  await s.answerFrom(chat, "writer");
  const sent = await look(chat, "window.__said", steps(answers, '[...document.querySelectorAll("button")].find((node) => node.textContent.includes("hello.command")).click()', '[...document.querySelectorAll(".btn")].find((node) => node.textContent.trim() === "Open" && node.offsetParent).click()', `window.__said = ${tidy("document", "#flash")}`), 4600);
  assert.match(sent, /shown in the Finder/);
});
