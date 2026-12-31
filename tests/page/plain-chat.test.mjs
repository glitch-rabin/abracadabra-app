// The chat reads like a page of text, not like a messenger. An answer is plain words on the page: no box, no
// glass, no ring. What you wrote sits on the right in a quiet grey block. A chat with one agent is one narrow
// column in the middle; answers of several agents stand side by side, with room between them.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on a private server with free stand-in agents.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";
import { COLOURS } from "./colours.mjs";

// A long answer, a middling one and a very short one: side by side they end at three different heights.
const LONG = [
  "Cut these three:",
  "",
  "- **The second headline.** It repeats the first in other words, and a reader who has understood the first one skips it.",
  '- **"Trusted by teams everywhere."** No names, no numbers, so it reads as filler.',
  "- **The feature table under the plans.** Half the rows are the same in every plan.",
  "",
  "Keep the price, the one-line promise and the button. Everything on the page should either say what it costs, say what you get for it, or let you buy it. The class to remove is `plans-compare`:",
  "",
  "```css\n.plans-compare {\n  display: none;\n}\n```",
].join("\n");
const MIDDLE = ["The page says the same thing four times. I would keep one of each:", "", "1. One promise at the top, in plain words.", "2. One price per plan.", "3. One button."].join("\n");
const SHORT = "Cut it.";
const ASK = "What would you cut from the pricing page? Keep `plans-compare` in mind.";

let s;
let project;

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      fakeAgent("codex", path.join(dir, "codex.jsonl"), { color: "#19B35B", says: LONG }),
      fakeAgent("claude", path.join(dir, "claude.jsonl"), { color: "#FF5A1F", says: MIDDLE }),
      fakeAgent("grok", path.join(dir, "grok.jsonl"), { color: "#000000", says: SHORT }),
      fakeAgent("hermes", path.join(dir, "hermes.jsonl"), { color: "#7A3EF0", waitMs: 3_600_000 }), // never finishes: an answer being written
      fakeAgent("asker", path.join(dir, "asker.jsonl"), { color: "#0A84FF", permissions: "ask", asks: "named" }), // asks for an OK before it runs a command
    ],
  });
  project = (await s.post("/api/projects", { name: "site-v3" })).body.id;
});

after(async () => {
  await s?.stop();
});

const say = (room, text, to) => s.post(`/api/rooms/${room}/messages`, { text, to });
/** A chat with several agents: one message, answered by each of `to`. Gives back the chat and the answers. */
async function chat(to, text = ASK) {
  const room = (await s.post("/api/rooms", { project })).body.id;
  await say(room, text, to);
  const answers = {};
  for (const agent of to) answers[agent] = await s.answerFrom(room, agent);
  return { room, answers };
}
/** A chat with one agent, with one message and its answer. */
async function chatWithOne(agent = "claude") {
  const room = (await s.post("/api/rooms", { project, to: [agent], one: true })).body.id;
  await say(room, ASK, [agent]);
  await s.answerFrom(room, agent);
  return room;
}
/** Open a chat and read from its page. `first`: something done in the page before the wait. */
const page = (read, { room, wait = 600, size = "1440x900", first = "" } = {}) => watchPage(`${s.base}/#${room}`, { first, open: wait, read, dir: s.dir, size });

/** In the page: is nothing painted behind this part, and nothing drawn around it? */
const BARE = `const bare = (node) => { const style = getComputedStyle(node); return { paint: (parse(style.backgroundColor)?.a ?? 0) > 0 || style.backgroundImage !== "none", shadow: style.boxShadow, glass: (style.webkitBackdropFilter || style.backdropFilter || "none") !== "none", lines: ["Top", "Right", "Bottom", "Left"].map((side) => parseFloat(style["border" + side + "Width"])).join(" ") }; };`;
const NOTHING = { paint: false, shadow: "none", glass: false, lines: "0 0 0 0" };

test("an answer is plain words on the page: no box around it, no glass, no shadow, and its words start where its name starts", async () => {
  const { room } = await chat(["codex"]);
  const answer = await page(
    `(() => {
      ${COLOURS}
      ${BARE}
      const take = document.querySelector(".take");
      const edge = take.getBoundingClientRect().left;
      const from = (query) => Math.round(take.querySelector(query).getBoundingClientRect().left - edge);
      // The first action's sign stands on that edge too: the space a button keeps around its sign is taken back.
      return { ...bare(take), corner: parseFloat(getComputedStyle(take).borderTopLeftRadius), nameFromItsEdge: from(".strip .buddy"), wordsFromItsEdge: from(".body .prose"), actionsFromItsEdge: from(".acts .act svg"), says: take.querySelector(".body .prose").textContent.slice(0, 16) };
    })()`,
    { room },
  );
  assert.deepEqual(answer, { ...NOTHING, corner: 0, nameFromItsEdge: 0, wordsFromItsEdge: 0, actionsFromItsEdge: 0, says: "Cut these three:" });
});

test("an answer that stands alone in a wide chat is no wider than a page of text, and the line under it ends where it ends", async () => {
  const { room } = await chat(["codex"]);
  const alone = await page(
    `(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const take = document.querySelector(".take").getBoundingClientRect();
      const column = document.querySelector("#blocks").getBoundingClientRect();
      const foot = document.querySelector(".round-foot").getBoundingClientRect();
      return { column: Math.round((column.width / rem) * 10) / 10, answer: Math.round((take.width / rem) * 10) / 10, startsAtTheColumnsEdge: Math.round(take.left - column.left), footEndsWithIt: Math.round(foot.right - take.right) };
    })()`,
    { room },
  );
  assert.deepEqual(alone, { column: 62, answer: 44, startsAtTheColumnsEdge: 0, footEndsWithIt: 0 });
});

test("what you wrote sits on the right in a quiet grey block: not in your colour, with four like corners, and not shaped like a button", async () => {
  const { room } = await chat(["codex"]);
  const mine = await page(
    `(() => {
      ${COLOURS}
      const you = document.querySelector(".you");
      const block = you.querySelector(".prose");
      const lane = document.querySelector("#blocks").getBoundingClientRect();
      const box = block.getBoundingClientRect();
      const style = getComputedStyle(block);
      const fill = parse(style.backgroundColor);
      return {
        says: block.textContent,
        fromTheRight: Math.round(lane.right - box.right),
        fromTheLeft: Math.round(box.left - lane.left),
        // A block is painted, in one flat tone, and that tone is a grey: its red, green and blue are about the same.
        painted: Boolean(fill && fill.a > 0),
        flat: style.backgroundImage === "none",
        grey: Boolean(fill) && Math.max(fill.r, fill.g, fill.b) - Math.min(fill.r, fill.g, fill.b) <= 12,
        corners: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].map(parseFloat),
        height: Math.round(box.height),
        // Your name is on the card at the top of the list. It must not be repeated over each of your messages.
        nameShown: you.querySelector(".you-head").textContent.includes(document.querySelector("#me .me-name").firstChild.textContent.trim()),
      };
    })()`,
    { room },
  );
  assert.equal(mine.says, "What would you cut from the pricing page? Keep plans-compare in mind.");
  assert.equal(mine.fromTheRight, 0, "the block ends at the right edge of the chat");
  assert.ok(mine.fromTheLeft > 100, `and starts well away from the left edge (${mine.fromTheLeft})`);
  assert.deepEqual({ painted: mine.painted, flat: mine.flat, grey: mine.grey, nameShown: mine.nameShown }, { painted: true, flat: true, grey: true, nameShown: false });
  const [corner] = mine.corners;
  assert.deepEqual(mine.corners, [corner, corner, corner, corner], "its four corners are alike: no tail");
  // Buttons here are capsules: their ends are half circles. A line of yours must not look like one of them.
  assert.ok(corner >= 8 && corner <= mine.height / 2 - 4, `its corners are round, but it is no capsule (corner ${corner}, height ${mine.height})`);
});

test("what you wrote can be read in its block, in dark and in light, also where it holds code", async () => {
  const { room } = await chat(["codex"]);
  const weak = await page(
    `(() => {
      ${COLOURS}
      const calm = document.createElement("style"); calm.textContent = "* { transition: none !important; }"; document.head.append(calm);
      const block = document.querySelector(".you > .prose");
      const out = {};
      for (const theme of ["dark", "light"]) {
        document.documentElement.dataset.theme = theme;
        const told = (node) => { const behind = ground(node); return Math.round(apart(over(parse(getComputedStyle(node).color), behind), behind) * 10) / 10; };
        // And the block itself can be told from the page behind it: it is there, and it is quiet.
        const page = ground(block.parentElement);
        out[theme] = { words: told(block), code: told(block.querySelector("code")), blockFromThePage: Math.round(apart(ground(block), page) * 100) / 100 };
      }
      return out;
    })()`,
    { room },
  );
  for (const theme of ["dark", "light"]) {
    assert.ok(weak[theme].words >= 7, `${theme}: the words stand out (${weak[theme].words} to 1)`);
    assert.ok(weak[theme].code >= 4.5, `${theme}: code in it stands out (${weak[theme].code} to 1)`);
    assert.ok(weak[theme].blockFromThePage >= 1.12 && weak[theme].blockFromThePage <= 1.6, `${theme}: the block is seen, and stays quiet (${weak[theme].blockFromThePage} to 1)`);
  }
});

test("answers to one message stand side by side with room between them, and each one's actions follow its own words", async () => {
  const { room } = await chat(["codex", "claude", "grok"]);
  const row = await page(
    `(() => {
      const takes = [...document.querySelectorAll(".round .take")];
      const boxes = takes.map((take) => take.getBoundingClientRect());
      const under = (take, query) => take.querySelector(query).getBoundingClientRect();
      return {
        who: takes.map((take) => take.querySelector(".strip-name").textContent),
        sideBySide: boxes.every((box) => Math.abs(box.top - boxes[0].top) < 1),
        roomBetween: boxes.slice(1).map((box, at) => Math.round(box.left - boxes[at].right)),
        actionsAfterWords: takes.map((take) => Math.round(under(take, ".acts").top - under(take, ".body").bottom)),
        wordsEndAt: takes.map((take) => Math.round(under(take, ".body").bottom)),
      };
    })()`,
    { room },
  );
  assert.deepEqual(row.who, ["Codex", "Claude", "Grok"]);
  assert.equal(row.sideBySide, true, "the three answers start on one line");
  for (const gap of row.roomBetween) assert.ok(gap >= 28, `there is room between two answers (${row.roomBetween.join(", ")})`);
  assert.ok(row.wordsEndAt[0] - row.wordsEndAt[2] > 120, `the long answer ends well under the short one (${row.wordsEndAt.join(", ")})`);
  for (const gap of row.actionsAfterWords) assert.ok(gap >= 0 && gap <= 12, `each one's actions come right after its words (${row.actionsAfterWords.join(", ")})`);
  // The window the app opens with is narrower: three answers still stand side by side there.
  const opensWith = await page(`(() => { const tops = [...document.querySelectorAll(".round .take")].map((take) => Math.round(take.getBoundingClientRect().top)); return { answers: tops.length, lines: new Set(tops).size }; })()`, { room, size: "1180x800" });
  assert.deepEqual(opensWith, { answers: 3, lines: 1 });
});

/** In the page: press "Stack" under the answers, as soon as it is there. */
const PRESS_STACK = `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); const stack = () => [...document.querySelectorAll(".round-foot .act")].find((button) => button.textContent.trim() === "Stack"); for (let tries = 0; tries < 30 && !stack(); tries++) await wait(100); stack().click(); })(); "started"`;

test("Stack puts the answers under each other, and each one stays as wide as a page of text", async () => {
  const { room } = await chat(["codex", "claude", "grok"]);
  const pressStack = PRESS_STACK;
  const stacked = await page(
    `(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const takes = [...document.querySelectorAll(".round .take")];
      return { answers: takes.length, lines: new Set(takes.map((take) => Math.round(take.getBoundingClientRect().top))).size, widths: takes.map((take) => Math.round((take.getBoundingClientRect().width / rem) * 10) / 10), turnsBack: [...document.querySelectorAll(".round-foot .act")].at(-1).textContent.trim() };
    })()`,
    { room, first: pressStack, wait: 1400 },
  );
  assert.deepEqual(stacked, { answers: 3, lines: 3, widths: [44, 44, 44], turnsBack: "Side by side" });
});

test("the names of answers side by side stand on one line, whether an answer is done or still being written", async () => {
  const room = (await s.post("/api/rooms", { project })).body.id;
  await say(room, "Give me three names for the coffee app.", ["codex", "hermes"]);
  await s.answerFrom(room, "codex");
  const names = await page(`[...document.querySelectorAll(".round .take")].map((take) => ({ who: take.querySelector(".strip-name").textContent, live: take.classList.contains("is-live"), nameAt: Math.round(take.querySelector(".strip-name").getBoundingClientRect().top * 2) / 2 }))`, { room, wait: 900 });
  assert.deepEqual(
    names.map(({ who, live }) => ({ who, live })),
    [
      { who: "Codex", live: false },
      { who: "Hermes", live: true },
    ],
  );
  assert.equal(names[0].nameAt, names[1].nameAt, "both names stand at the same height");
});

test("the answer you picked wears its flag, and the ones passed over fold to a line: none of them is ringed or boxed", async () => {
  const { room, answers } = await chat(["codex", "claude", "grok"]);
  await s.post(`/api/rooms/${room}/pick`, { message: answers.codex.id, picked: true });
  const seen = await page(
    `(() => {
      ${COLOURS}
      ${BARE}
      const picked = document.querySelector(".take.is-picked");
      const folded = [...document.querySelectorAll(".take.is-folded")];
      return {
        picked: { who: picked.querySelector(".strip-name").textContent, flag: picked.querySelector(".flag")?.textContent.trim(), ...bare(picked) },
        folded: folded.map((take) => ({ who: take.querySelector(".strip-name").textContent, wordsShown: Boolean(take.querySelector(".body")?.offsetParent), opens: take.querySelector(".strip .act")?.textContent, ...bare(take) })),
        foldedIsOneLine: folded.every((take) => take.getBoundingClientRect().height <= 48),
        foldedUnderThePicked: folded.every((take) => take.getBoundingClientRect().top >= picked.getBoundingClientRect().bottom - 1),
        // The folded lines are one short list: close to each other, and no wider than the answer over them.
        roomBetweenFolded: Math.round(folded[1].getBoundingClientRect().top - folded[0].getBoundingClientRect().bottom),
        foldedEndWithThePicked: folded.map((take) => Math.round(take.querySelector(".strip").getBoundingClientRect().right - picked.getBoundingClientRect().right)),
        // "Picked" is a filled pill: its own edge stands where the words start.
        pickedPillFromItsEdge: Math.round(picked.querySelector('.acts .act[aria-pressed="true"]').getBoundingClientRect().left - picked.getBoundingClientRect().left),
      };
    })()`,
    { room },
  );
  assert.ok(seen.roomBetweenFolded >= 4 && seen.roomBetweenFolded <= 14, `the folded lines stand close (${seen.roomBetweenFolded})`);
  assert.deepEqual({ foldedEndWithThePicked: seen.foldedEndWithThePicked, pickedPillFromItsEdge: seen.pickedPillFromItsEdge }, { foldedEndWithThePicked: [0, 0], pickedPillFromItsEdge: 0 });
  assert.deepEqual(seen.picked, { who: "Codex", flag: "Picked", ...NOTHING });
  assert.deepEqual(
    seen.folded,
    ["Claude", "Grok"].map((who) => ({ who, wordsShown: false, opens: "Show", ...NOTHING })),
  );
  assert.deepEqual({ foldedIsOneLine: seen.foldedIsOneLine, foldedUnderThePicked: seen.foldedUnderThePicked }, { foldedIsOneLine: true, foldedUnderThePicked: true });
});

test("an answer being written and one that waits for your OK are told apart by their own marks, not by a ring; the question stays a card", async () => {
  // Two chats: in one an agent that never finishes, in the other one that asks before it runs a command.
  const writing = (await s.post("/api/rooms", { project })).body.id;
  await say(writing, "Give me three names for the coffee app.", ["hermes"]);
  const asking = (await s.post("/api/rooms", { project })).body.id;
  await say(asking, "Tidy the header. When you are ready, run: ls -la", ["asker"]);
  const there = (state) => state.asks.some((ask) => ask.room === asking) && state.turns.some((turn) => turn.room === writing);
  for (let tries = 0; tries < 200 && !there((await s.get("/api/state")).body); tries++) await sleep(25);

  const live = await page(
    `(() => {
      ${COLOURS}
      ${BARE}
      const shown = (node) => Boolean(node?.offsetParent);
      const take = document.querySelector(".take.is-live");
      const doing = take.querySelector(".doing");
      return { who: take.querySelector(".strip-name").textContent, lamp: shown(take.querySelector(".onair")), stop: shown(take.querySelector(".act-stop")), saysWhatItDoes: doing.textContent.startsWith("Hermes is "), ...bare(take), lineUnderWhatItDoes: parseFloat(getComputedStyle(doing).borderBottomWidth), whatItDoesFromItsEdge: Math.round(doing.firstElementChild.getBoundingClientRect().left - take.getBoundingClientRect().left) };
    })()`,
    { room: writing, wait: 900 },
  );
  assert.deepEqual(live, { who: "Hermes", lamp: true, stop: true, saysWhatItDoes: true, ...NOTHING, lineUnderWhatItDoes: 0, whatItDoesFromItsEdge: 0 });

  const waits = await page(
    `(() => {
      ${COLOURS}
      ${BARE}
      const take = document.querySelector(".take.is-asking");
      const card = take.querySelector(".ask");
      const style = getComputedStyle(card);
      return {
        take: { who: take.querySelector(".strip-name").textContent, mark: take.querySelector(".needs")?.textContent, ...bare(take) },
        card: { painted: (parse(style.backgroundColor)?.a ?? 0) > 0, round: parseFloat(style.borderTopLeftRadius) >= 10, fromItsEdge: Math.round(card.getBoundingClientRect().left - take.getBoundingClientRect().left), firstButton: card.querySelector(".btn").textContent },
      };
    })()`,
    { room: asking, wait: 900 },
  );
  assert.deepEqual(waits.take, { who: "Asker", mark: "needs your OK", ...NOTHING });
  assert.deepEqual(waits.card, { painted: true, round: true, fromItsEdge: 0, firstButton: "Allow once" });
});

test("the steps of an answer are a quiet line of their own, with no line drawn under them", async () => {
  const { room } = await chat(["codex"], "Tidy the header. When you are ready, run: ls -la");
  const steps = await page(
    `(() => {
      const take = document.querySelector(".take");
      const steps = take.querySelector(".steps");
      const summary = steps.querySelector("summary");
      // The little arrow in front of the steps stands where the answer's name line starts.
      return { says: summary.textContent.replace(/\\s+/g, " ").trim(), lineUnder: parseFloat(getComputedStyle(steps).borderBottomWidth), arrowFromItsEdge: Math.round(summary.firstElementChild.getBoundingClientRect().left - take.getBoundingClientRect().left) };
    })()`,
    { room },
  );
  assert.deepEqual(steps, { says: "1 step· ls -la", lineUnder: 0, arrowFromItsEdge: 0 });
});

/** In the page: how wide the chat's column and the prompt box are, in the page's own unit, and where they stand. */
const COLUMN = `(() => {
  const box = (query) => document.querySelector(query).getBoundingClientRect();
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const wide = (part) => Math.round((part.width / rem) * 10) / 10;
  const column = box("#blocks");
  const thread = box("#thread");
  const desk = box("#desk .desk-in");
  return {
    column: wide(column),
    promptBox: wide(desk),
    boxCentred: Math.abs((desk.left + desk.right) / 2 - (thread.left + thread.right) / 2) <= 10,
    inTheMiddle: Math.abs((column.left + column.right) / 2 - (thread.left + thread.right) / 2) <= 10,
    yoursEndsAtItsEdge: Math.round(column.right - box(".you > .prose").right),
    wordsStayInIt: [...document.querySelectorAll(".take .prose")].every((words) => words.getBoundingClientRect().right <= column.right + 0.5),
  };
})()`;

test("a chat with one agent is one narrow column in the middle: your block ends at its edge, and the prompt box stays 48 wide", async () => {
  const room = await chatWithOne("codex");
  assert.deepEqual(await page(COLUMN, { room }), { column: 44, promptBox: 48, boxCentred: true, inTheMiddle: true, yoursEndsAtItsEdge: 0, wordsStayInIt: true });
});

test("the first screen of a chat with one agent keeps its own width: the box is 48 wide", async () => {
  const room = (await s.post("/api/rooms", { project, to: ["codex"], one: true })).body.id;
  const first = await page(
    `(() => { const rem = parseFloat(getComputedStyle(document.documentElement).fontSize); return { firstScreen: document.querySelector("#stage").classList.contains("is-empty"), withOneAgent: document.querySelector('.crew-mode[aria-checked="true"]')?.textContent.trim() === "One", promptBox: Math.round((document.querySelector("#desk .desk-in").getBoundingClientRect().width / rem) * 10) / 10 }; })()`,
    { room },
  );
  assert.deepEqual(first, { firstScreen: true, withOneAgent: true, promptBox: 48 });
});

test("a chat with several agents keeps the wide column, for answers side by side", async () => {
  const { room } = await chat(["codex", "claude", "grok"]);
  assert.deepEqual(await page(COLUMN, { room }), { column: 62, promptBox: 48, boxCentred: true, inTheMiddle: true, yoursEndsAtItsEdge: 0, wordsStayInIt: true });
});

test("a chat with one agent that still shows two answers side by side keeps the wide column, so each has room; stacked, or with one picked, it is one narrow column again", async () => {
  // A chat that went on with one agent after two were asked: its first message has two answers.
  const room = (await s.post("/api/rooms", { project, to: ["codex"], one: true })).body.id;
  await say(room, ASK, ["codex", "claude"]);
  const answers = { codex: await s.answerFrom(room, "codex"), claude: await s.answerFrom(room, "claude") };
  const SEEN = `(() => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const wide = (node) => Math.round((node.getBoundingClientRect().width / rem) * 10) / 10;
    const open = [...document.querySelectorAll(".round .take:not(.is-folded)")];
    return { withOneAgent: document.querySelector('.crew-mode[aria-checked="true"]')?.textContent.trim() === "One", column: wide(document.querySelector("#blocks")), promptBox: wide(document.querySelector("#desk .desk-in")), answers: open.map(wide), lines: new Set(open.map((take) => Math.round(take.getBoundingClientRect().top))).size };
  })()`;
  assert.deepEqual(await page(SEEN, { room }), { withOneAgent: true, column: 62, promptBox: 48, answers: [30, 30], lines: 1 });
  assert.deepEqual(await page(SEEN, { room, first: PRESS_STACK, wait: 1400 }), { withOneAgent: true, column: 44, promptBox: 48, answers: [44, 44], lines: 2 });
  await s.post(`/api/rooms/${room}/pick`, { message: answers.codex.id, picked: true });
  assert.deepEqual(await page(SEEN, { room }), { withOneAgent: true, column: 44, promptBox: 48, answers: [44], lines: 1 });
});

test("in a small window nothing in the chat sticks out sideways, and in the smallest the answers stand under each other", async () => {
  const { room } = await chat(["codex", "claude", "grok"]);
  const one = await chatWithOne("codex");
  // (The chat itself is looked at here. The bar on top of it is not part of this check.)
  const FITS = `(() => {
    const thread = document.querySelector("#thread");
    const column = document.querySelector("#blocks").getBoundingClientRect();
    const parts = [...document.querySelectorAll(".take, .you, .take .prose > *, .you > .prose")];
    const tops = [...document.querySelectorAll(".round .take")].map((take) => Math.round(take.getBoundingClientRect().top));
    return { chatScrollsSideways: thread.scrollWidth > thread.clientWidth + 1, stickOut: parts.filter((part) => { const box = part.getBoundingClientRect(); return box.right > column.right + 0.5 || box.left < column.left - 0.5; }).length, columnFits: column.right <= innerWidth && column.left >= 0, rows: new Set(tops).size };
  })()`;
  const FINE = { chatScrollsSideways: false, stickOut: 0, columnFits: true };
  const small = await page(FITS, { room, size: "700x800" });
  assert.deepEqual({ ...small, rows: 0 }, { ...FINE, rows: 0 });
  const smallest = await page(FITS, { room, size: "420x480" });
  assert.deepEqual(smallest, { ...FINE, rows: 3 });
  const smallestWithOne = await page(FITS, { room: one, size: "420x480" });
  assert.deepEqual(smallestWithOne, { ...FINE, rows: 1 });
});
