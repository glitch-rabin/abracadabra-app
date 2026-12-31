// The page inside the Mac app's window. The page runs under the title bar, so:
// - it keeps room for the window's three buttons, inside its list, and lines its top strip up with them
// - a press on an empty part of that strip moves the window, a double press does what a title bar does
// - the list is the one see-through part: there the desktop shows, everywhere else the window is solid
// - the window's own parts follow the page's light or dark setting
// Checked in the Mac app's own window code (build/shell-tests), in a window that never shows on screen,
// on a private server with free stand-in agents. Presses are real presses of the mouse button.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchWindow } from "./window.mjs";

let s;

before(async () => {
  needsTheTool();
  s = await startServer({ agents: (dir) => ["codex", "claude", "grok"].map((id) => fakeAgent(id, path.join(dir, `${id}.jsonl`))) });
});

after(async () => {
  await s?.stop();
});

/** Things done in the page one after the other, each a moment after the one before. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const inWindow = async (read, { flow = "", size, press, wait } = {}) => watchWindow(`${s.base}/#${await s.newRoom()}`, { first: flow, open: wait ?? (flow || press ? 1500 : 500), read, dir: s.dir, size, press });

/** Where things sit against the window's three buttons. `lights` is what the window told the page about them. */
const ROOM = `(() => {
  const told = (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  const box = (query) => document.querySelector(query).getBoundingClientRect();
  const offLine = (query) => { const b = box(query); return Math.round(Math.abs(b.top + b.height / 2 - told("--lights-mid"))); };
  const shown = (query) => box(query).width > 0;
  return {
    inTheMacWindow: document.documentElement.dataset.shell === "mac",
    lights: { right: told("--lights-right"), mid: told("--lights-mid") },
    listShown: shown("#side"),
    nameStartsAfterTheButtons: shown("#side") ? Math.round(box(".brand").left - told("--lights-right")) : null,
    nameFromTheListEdge: shown("#side") ? Math.round(box(".brand").left - box("#side").left) : null,
    listHeadOffTheButtonsLine: shown("#side") ? offLine(".side-head") : null,
    topBarOffTheButtonsLine: offLine("#stage > .top"),
    topBarStartsAfterTheButtons: Math.round(box(shown("#side-open") ? "#side-open" : ".crumb").left - told("--lights-right")),
    topBarFromTheStageEdge: Math.round(box(shown("#side-open") ? "#side-open" : ".crumb").left - box("#stage").left),
  };
})()`;

test("in the Mac window the list keeps room for the window's three buttons, and its head sits on their line", async () => {
  const { read } = await inWindow(ROOM);
  assert.equal(read.inTheMacWindow, true);
  assert.ok(read.lights.right > 60 && read.lights.mid > 20, `the window said where its buttons are (${JSON.stringify(read.lights)})`);
  assert.ok(read.nameStartsAfterTheButtons >= 6 && read.nameStartsAfterTheButtons <= 24, `the name starts right after the buttons (${read.nameStartsAfterTheButtons})`);
  assert.ok(read.listHeadOffTheButtonsLine <= 1, `the list's head is on the buttons' line (off by ${read.listHeadOffTheButtonsLine})`);
  assert.ok(read.topBarOffTheButtonsLine <= 1, `so is the top bar of the chat (off by ${read.topBarOffTheButtonsLine})`);
});

test("with the list away, the top bar starts after the buttons instead", async () => {
  const { read } = await inWindow(ROOM, { flow: steps('document.querySelector("#side-close").click()') });
  assert.equal(read.listShown, false);
  assert.ok(read.topBarStartsAfterTheButtons >= 6, `the top bar starts after the buttons (${read.topBarStartsAfterTheButtons})`);
  assert.ok(read.topBarOffTheButtonsLine <= 1, `and sits on their line (off by ${read.topBarOffTheButtonsLine})`);
});

test("in a small window, where the list lies over the chat, both keep that room", async () => {
  const closed = (await inWindow(ROOM, { size: "700x800" })).read;
  assert.equal(closed.listShown, false);
  assert.ok(closed.topBarStartsAfterTheButtons >= 6, `the top bar starts after the buttons (${closed.topBarStartsAfterTheButtons})`);
  const open = (await inWindow(ROOM, { size: "700x800", flow: steps('document.querySelector("#side-open").click()') })).read;
  assert.equal(open.listShown, true);
  assert.ok(open.nameStartsAfterTheButtons >= 6, `the list's name starts after the buttons (${open.nameStartsAfterTheButtons})`);
  // A panel fills a small window, buttons and all.
  const panel = (await inWindow(`Math.round(document.querySelector(".panel-head h2").getBoundingClientRect().left - parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--lights-right")))`, { size: "700x800", flow: steps('document.querySelector("#crumb-project").click()') })).read;
  assert.ok(panel >= 6, `a panel's title starts after the buttons (${panel})`);
});

test("in full screen the buttons are gone, so no room is kept for them", async () => {
  const full = 'document.documentElement.dataset.fullscreen = "true"';
  const withList = (await inWindow(ROOM, { flow: steps(full) })).read;
  assert.ok(withList.nameFromTheListEdge < 30, `the name sits at the list's edge (${withList.nameFromTheListEdge})`);
  const without = (await inWindow(ROOM, { flow: steps(full, 'document.querySelector("#side-close").click()') })).read;
  assert.ok(without.topBarFromTheStageEdge < 30, `the top bar starts at the edge (${without.topBarFromTheStageEdge})`);
});

test("a press on an empty part of the top strip moves the window: on the chat's top bar, and on the list's head", async () => {
  assert.deepEqual((await inWindow("1", { press: "#stage > .top" })).asked, ["move"]);
  assert.deepEqual((await inWindow("1", { press: ".side-head" })).asked, ["move"]);
});

test("a press on a button in the top strip is a click on that button, and moves nothing", async () => {
  const { read, asked } = await inWindow(`!document.querySelector("#panel").hidden`, { press: "#crumb-project" });
  assert.deepEqual(asked, []);
  assert.equal(read, true, "the project title opened Brief: the panel is open");
});

test("a press anywhere else moves nothing", async () => {
  assert.deepEqual((await inWindow("1", { press: ".hero h2" })).asked, []);
});

test("a double press on the top strip does what a double click on a title bar does", async () => {
  // The first press of the two starts a move that ends at once; the second is the double click.
  assert.deepEqual((await inWindow("1", { press: "#stage > .top|2" })).asked, ["move", "double click"]);
});

/**
 * What is painted where. The page has no backing; the window is painted by the page itself, in the window's
 * paint (the window's colour, as solid as the glass switch says), everywhere but on the list.
 */
const PAINT = `(() => {
  const probe = document.createElement("i"); probe.style.color = "var(--window-paint)"; document.body.append(probe);
  const windowColour = getComputedStyle(probe).color; probe.remove();
  const clear = (colour) => colour === "rgba(0, 0, 0, 0)" || colour === "transparent";
  const side = document.querySelector("#side");
  const shadows = side.getBoundingClientRect().width > 0 ? getComputedStyle(side).boxShadow : "";
  // One of the list's shadows is a flat sheet in the window's paint that reaches far beyond the window:
  // it paints everything around the list, and leaves the list itself open to the desktop.
  const sheet = shadows.split(/,(?![^(]*\\))/).map((part) => part.trim()).find((part) => part.startsWith(windowColour) && !part.includes("inset"));
  const reach = sheet ? Math.max(...sheet.replace(windowColour, "").trim().split(/\\s+/).map(parseFloat)) : 0;
  return {
    page: clear(getComputedStyle(document.documentElement).backgroundColor) && clear(getComputedStyle(document.body).backgroundColor) ? "see-through" : "solid",
    aroundTheList: reach >= Math.max(innerWidth, innerHeight) ? "the window's paint" : "open",
    everythingWhenTheListIsAway: getComputedStyle(document.querySelector("#app")).backgroundColor === windowColour ? "the window's paint" : "open",
  };
})()`;

test("the page has no backing of its own, and everything around the list is painted by the list's sheet", async () => {
  const { read } = await inWindow(PAINT);
  assert.deepEqual({ page: read.page, aroundTheList: read.aroundTheList }, { page: "see-through", aroundTheList: "the window's paint" });
});

test("the sheet that paints the window lies under the chat, not over it: the words are drawn", async () => {
  const dark = 'document.documentElement.dataset.theme = "dark"';
  const first = await watchWindow(`${s.base}/#${await s.newRoom()}`, { first: steps(dark), open: 1200, read: "1", dir: s.dir, inkIn: [".hero h2"] });
  assert.ok(first.ink[".hero h2"] > 0.08, `the heading is drawn (${first.ink[".hero h2"]} of it stands out)`);
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "What would you cut from the pricing page, and why would you cut it?", to: ["codex"] });
  await s.answerFrom(room, "codex");
  const chat = await watchWindow(`${s.base}/#${room}`, { first: steps(dark), open: 1200, read: "1", dir: s.dir, inkIn: [".you .prose", ".take .body .prose"] });
  assert.ok(chat.ink[".you .prose"] > 0.04, `what you wrote is drawn (${chat.ink[".you .prose"]})`);
  assert.ok(chat.ink[".take .body .prose"] > 0.02, `and so is the answer (${chat.ink[".take .body .prose"]})`);
});

test("with the list away, or lying over the chat in a small window, the whole window is painted", async () => {
  const away = (await inWindow(PAINT, { flow: steps('document.querySelector("#side-close").click()') })).read;
  assert.equal(away.everythingWhenTheListIsAway, "the window's paint");
  const small = (await inWindow(PAINT, { size: "700x800", flow: steps('document.querySelector("#side-open").click()') })).read;
  assert.equal(small.everythingWhenTheListIsAway, "the window's paint");
});

test("in a plain browser, with no Mac window around the page, nothing is see-through and no room is kept", async () => {
  const plain = "delete document.documentElement.dataset.shell";
  const paint = (await inWindow(PAINT, { flow: steps(plain) })).read;
  assert.equal(paint.page, "solid");
  const room = (await inWindow(ROOM, { flow: steps(plain) })).read;
  assert.ok(room.nameFromTheListEdge < 30, `the name sits at the list's edge (${room.nameFromTheListEdge})`);
});

test("the window's own parts follow the page's light or dark setting", async () => {
  const general = 'document.querySelector("#settings-open").click(); document.querySelector("#settings-sheet[open] #settings-general").click()';
  const group = '#settings-sheet[open] [role=radiogroup][aria-label=Theme]';
  const theme = `document.querySelector("${group}").getAttribute("aria-label") + ": " +
    [...document.querySelectorAll("${group} [aria-checked=true]")].map(b => b.textContent).join()`;
  const select = label => `[...document.querySelectorAll("${group} [role=radio]")].find(b => b.getClientRects().length && b.textContent === "${label}").click()`;
  const asTheMac = await inWindow(theme, { flow: steps(general) });
  assert.deepEqual([asTheMac.read, asTheMac.looks], ["Theme: Auto", "as the Mac"]);
  const once = await inWindow(theme, { flow: steps(general, select("Light")) });
  const twice = await inWindow(theme, { flow: steps(general, select("Light"), select("Dark")) });
  assert.deepEqual([once.read, twice.read], ["Theme: Light", "Theme: Dark"]);
  for (const { read, looks } of [once, twice]) {
    assert.ok(["Theme: Light", "Theme: Dark"].includes(read), `the page was set to light or dark (${read})`);
    assert.equal(looks, read === "Theme: Light" ? "light" : "dark");
  }
  assert.notEqual(once.read, twice.read);
});
