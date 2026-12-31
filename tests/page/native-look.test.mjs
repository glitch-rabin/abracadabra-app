// The look of a native Mac app, in Liquid Glass: the Mac's own typeface, floating panels of glass,
// no hairline boxes, and a chat that runs under the top bar and under the prompt box without anything
// getting hidden there. (How the chat itself reads, without bubbles, is checked in plain-chat.test.mjs.)
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on a private server with free stand-in agents.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, root } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";
import { COLOURS } from "./colours.mjs";

let s;

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      fakeAgent("codex", path.join(dir, "codex.jsonl"), { color: "#19B35B" }),
      fakeAgent("claude", path.join(dir, "claude.jsonl"), { color: "#FF5A1F" }),
      fakeAgent("grok", path.join(dir, "grok.jsonl"), { color: "#000000" }), // a black agent: its face must not vanish
    ],
  });
});

after(async () => {
  await s?.stop();
});

/** Things done in the page one after the other, each a moment after the one before. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const page = async (read, { flow = "", room, wait, size, route = "/" } = {}) => watchPage(`${s.base}${route}#${room || (await s.newRoom())}`, { first: flow, open: wait ?? (flow ? 1500 : 400), read, dir: s.dir, size });

/** A chat with this many questions, each answered by one agent. */
async function chat(rounds, to = ["codex"]) {
  const room = await s.newRoom();
  for (let at = 1; at <= rounds; at++) {
    await s.post(`/api/rooms/${room}/messages`, { text: `Question ${at}: what would you cut from the pricing page?`, to });
    for (const agent of to) await s.answerFrom(room, agent);
  }
  return room;
}

test("the page is set in the Mac's own typeface; only the app's own headings speak in the site's two", async () => {
  const type = await page(`({
    body: getComputedStyle(document.body).fontFamily,
    heading: getComputedStyle(document.querySelector("#desk .hero h2")).fontFamily,
    fetched: performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname).filter((name) => name.startsWith("/fonts/")),
  })`);
  assert.match(type.body, /^(-apple-system|system-ui)/, `the page's typeface is the Mac's own (${type.body})`);
  assert.match(type.heading, /^"?Instrument Serif/, `the heading is in the site's serif (${type.heading})`);
  assert.deepEqual(type.fetched.sort(), ["/fonts/geist-pixel.woff2", "/fonts/instrument-serif.woff2"], "both come from this app, and nothing else is fetched");
});

test("the line over an empty box is ink, with no gradient", async () => {
  const word = await page(`(() => { const style = getComputedStyle(document.querySelector("#desk .hero h2")); return { paint: style.backgroundImage.includes("gradient"), letters: style.webkitTextFillColor, ink: style.color }; })()`);
  assert.deepEqual(word, { paint: false, letters: word.ink, ink: word.ink });
});

test("the list on the left is a floating panel of glass: round corners, space around it, no line beside it", async () => {
  const list = await page(`(() => {
    const side = document.querySelector("#side");
    const box = side.getBoundingClientRect();
    const style = getComputedStyle(side);
    return {
      corner: parseFloat(style.borderTopLeftRadius),
      spaceLeft: box.left, spaceOver: box.top, spaceUnder: innerHeight - box.bottom,
      glass: (style.webkitBackdropFilter || style.backdropFilter || "none") !== "none",
      lineBeside: parseFloat(getComputedStyle(document.querySelector("#stage")).borderLeftWidth),
    };
  })()`);
  assert.ok(list.corner >= 16, `round corners (${list.corner})`);
  assert.ok(list.spaceLeft >= 6 && list.spaceOver >= 6 && list.spaceUnder >= 6, `space around it (${list.spaceLeft}, ${list.spaceOver}, ${list.spaceUnder})`);
  assert.equal(list.glass, true, "it blurs what is behind it");
  assert.equal(list.lineBeside, 0);
});

test("nothing is boxed in with hair lines: the top bar, an answer and its two rows carry no drawn line", async () => {
  const room = await chat(1);
  const lines = await page(
    `(() => {
      const width = (query, side) => parseFloat(getComputedStyle(document.querySelector(query))["border" + side + "Width"]);
      const take = getComputedStyle(document.querySelector(".take"));
      return { topBar: width("#stage > .top", "Bottom"), answer: parseFloat(take.borderTopWidth), answerHead: width(".strip", "Bottom"), answerFoot: width(".acts", "Top"), promptArea: width("#desk", "Top") };
    })()`,
    { room },
  );
  assert.deepEqual(lines, { topBar: 0, answer: 0, answerHead: 0, answerFoot: 0, promptArea: 0 });
});

// The old page (web/classic) is not part of every copy of the app. Where it is absent, the few checks that open
// it are skipped and the rest runs.
const hasClassic = fs.existsSync(path.join(root, "web/classic/index.html"));
const classic = { route: "/classic/index.html" };

test("the prompt box is one piece of glass, with capsule actions in both workspaces", async () => {
  const shapes = async (open, action) => page(`(() => {
    const surface = getComputedStyle(document.querySelector(".surface"));
    const round = (query) => { const node = document.querySelector(query); const height = node.getBoundingClientRect().height; return height > 0 && parseFloat(getComputedStyle(node).borderTopLeftRadius) >= height / 2 - 0.5; };
    return { glass: (surface.webkitBackdropFilter || surface.backdropFilter || "none") !== "none", corner: parseFloat(surface.borderTopLeftRadius) >= 22, action: round(${JSON.stringify(action)}), send: round("#send"), chip: round("#crew-chip") };
  })()`, open);
  const expected = { glass: true, corner: true, action: true, send: true, chip: true };
  assert.deepEqual(await shapes({}, "#stage-toggle"), expected);
  if (hasClassic) assert.deepEqual(await shapes(classic, "#brief-open"), expected);
  // New chat changed from a capsule to a sidebar row, aligned with Search.
  const nav = await page(`["#new-chat", "#find"].map(selector => {
    const button = document.querySelector(selector);
    return [button.getBoundingClientRect().height, parseFloat(getComputedStyle(button).borderTopLeftRadius)];
  })`);
  assert.deepEqual(nav, [[32, 8], [32, 8]]);
  if (hasClassic) assert.deepEqual(await shapes(classic, "#new-chat"), expected);
});

test("a face is its agent's own logo, loaded, and it is named", async () => {
  const faces = await page(`[...document.querySelectorAll(".face")].map((face) => {
    const logo = face.querySelector(".buddy.has-icon img.buddy-icon");
    return { who: face.title.split(":")[0], logo: (logo?.getAttribute("src") || "").split("/").pop(), loaded: Boolean(logo?.complete && logo.naturalWidth), seen: logo ? logo.getBoundingClientRect().width >= 12 : false };
  })`);
  assert.deepEqual(faces, ["Codex", "Claude", "Grok"].map((who) => ({ who, logo: `${who.toLowerCase()}.svg`, loaded: true, seen: true })));
});

/** Where the chat ends and starts, against the two things that float over it. */
const EDGES = `(() => {
  const box = (query) => document.querySelector(query).getBoundingClientRect();
  const thread = document.querySelector("#thread");
  const blocks = [...document.querySelectorAll("#blocks > *")];
  const end = { scrolls: thread.scrollHeight > thread.clientHeight + 40, lastEndsOverThePromptBox: blocks.at(-1).getBoundingClientRect().bottom <= box("#desk").top + 1, promptBoxHeight: Math.round(box("#desk").height) };
  thread.scrollTop = 0;
  return { runsUnderTheTopBar: box("#thread").top <= box("#stage > .top").top + 1, runsUnderThePromptBox: box("#thread").bottom >= box("#desk").bottom - 1, ...end, firstStartsUnderTheTopBar: blocks[0].getBoundingClientRect().top >= box("#stage > .top").bottom - 1 };
})()`;

test("a chat runs under the top bar and under the prompt box, and nothing is hidden there: not its first line, not its last", async () => {
  const room = await chat(8);
  const { promptBoxHeight, ...edges } = await page(EDGES, { room });
  assert.deepEqual(edges, { runsUnderTheTopBar: true, runsUnderThePromptBox: true, scrolls: true, lastEndsOverThePromptBox: true, firstStartsUnderTheTopBar: true });
});

test("when the prompt box grows, the end of the chat moves up with it", async () => {
  const room = await chat(8);
  const type = `const box = document.querySelector("#input"); box.focus(); box.value = ["one", "two", "three", "four", "five", "six", "seven", "eight"].join("\\n"); box.dispatchEvent(new Event("input", { bubbles: true }))`;
  const edges = await page(EDGES, { room, flow: steps(type), wait: 1500 });
  assert.ok(edges.promptBoxHeight > 250, `the prompt box grew (${edges.promptBoxHeight})`);
  assert.equal(edges.lastEndsOverThePromptBox, true, "the last line of the chat is still over the prompt box");
});

test("small print can be read, in dark and in light: at least 4.5 to 1 against what is behind it", async () => {
  const room = await chat(1);
  // A second conversation in the same project makes the inactive title visible in the tree.
  const project = (await s.get("/api/state")).body.rooms.find(r => r.id === room).project;
  const other = (await s.post("/api/rooms", { project })).body.id;
  await s.post(`/api/rooms/${other}/messages`, { text: "A different thread", to: ["codex"] });
  await s.answerFrom(other, "codex");
  const small = [".buddies-head small", ".proj-name", ".chat-row:not(.is-current) .chat-title", ".crumb-project", ".you-head time", ".strip-meta", ".act"];
  const contrast = (queries, options = {}) => page(
    `(() => {
      ${COLOURS}
      const calm = document.createElement("style"); calm.textContent = "* { transition: none !important; }"; document.head.append(calm);
      const out = {};
      for (const theme of ["dark", "light"]) {
        document.documentElement.dataset.theme = theme;
        out[theme] = ${JSON.stringify(queries)}.map((query) => {
          const node = document.querySelector(query);
          if (!node?.getClientRects().length) return query + ": not visible";
          const behind = ground(node);
          const ratio = apart(over(parse(getComputedStyle(node).color), behind), behind);
          return ratio >= 4.5 ? null : query + ": " + (Math.round(ratio * 10) / 10) + " to 1";
        }).filter(Boolean);
      }
      return out;
    })()`,
    { room, ...options },
  );
  const readable = { dark: [], light: [] };
  assert.deepEqual(await contrast(small), readable);
  assert.deepEqual(await contrast(["#memory-open .settings-row-left", ".set-seg [role=radio][aria-checked=true]"], {
    flow: steps('document.querySelector("#settings-open").click()', 'document.querySelector("#settings-general").click()'),
  }), readable);
  if (hasClassic) assert.deepEqual(await contrast([...small, ".toggle", "#memory-open small"], classic), readable);
});

test("in a small window the list opens over the chat as a floating panel, and a click beside it closes it", async () => {
  const list = `(() => { const app = document.querySelector("#app"); const side = document.querySelector("#side"); const box = side.getBoundingClientRect(); return { open: !app.classList.contains("is-side-closed") && box.width > 0, spaceLeft: Math.round(box.left), spaceOver: Math.round(box.top), corner: parseFloat(getComputedStyle(side).borderTopLeftRadius) >= 16 }; })()`;
  const opened = await page(list, { size: "700x800", flow: steps('document.querySelector("#side-open").click()') });
  assert.equal(opened.open, true);
  assert.ok(opened.spaceLeft >= 6 && opened.spaceOver >= 6 && opened.corner, `it floats (${opened.spaceLeft}, ${opened.spaceOver})`);
  const closed = await page(list, { size: "700x800", flow: steps('document.querySelector("#side-open").click()', 'document.querySelector("#scrim").click()') });
  assert.equal(closed.open, false);
});
