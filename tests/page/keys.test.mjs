// The row of agent keys under the prompt box, and where the model's name shows.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on a private server with free stand-in agents.
// It needs the Mac test tool: `npm run test:mac` builds it (build/shell-tests).
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { asOwner, startServer, fakeAgent, fakeModelServer, root } from "../../server/tests/helpers.mjs";

const tool = path.join(root, "build/shell-tests");
const LONG = "a-chat-model-with-a-very-long-name-7b";
const everyone = ["codex", "claude", "grok", "hermes", "local"];
let s;
let server;
let named; // a second private server: three agents with model names as long as real ones, all slow to answer
let slow;

before(async () => {
  assert.ok(fs.existsSync(tool), "build the Mac test tool first: npm run test:mac");
  server = await fakeModelServer([LONG, "tiny"], { waitMs: 9000 }); // slow, so its answer can be seen while it is written
  s = await startServer({
    agents: (dir) => [
      ...["codex", "claude", "grok"].map((id) => fakeAgent(id, path.join(dir, `${id}.jsonl`), { models: "option" })),
      fakeAgent("hermes", path.join(dir, "hermes.jsonl"), { models: "own" }),
      { id: "local", name: "Local", kind: "openai", baseUrl: server.baseUrl, model: LONG },
    ],
  });
});

before(async () => {
  slow = await fakeModelServer(["Fable 5.1", "6.2 Astra", "solar-mini4:free"], { waitMs: 9000 });
  named = await startServer({
    agents: () => [
      { id: "claude", name: "Claude", kind: "openai", baseUrl: slow.baseUrl, model: "Fable 5.1" },
      { id: "codex", name: "Codex", kind: "openai", baseUrl: slow.baseUrl, model: "6.2 Astra" },
      { id: "hermes", name: "Hermes", kind: "openai", baseUrl: slow.baseUrl, model: "solar-mini4:free" },
    ],
  });
});

after(async () => {
  await s?.stop();
  server?.stop();
  await named?.stop();
  slow?.stop();
});

/** A chat with these agents picked, as the page will show it. */
async function roomWith(to) {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { to });
  return room;
}

/** A chat that is under way: its prompt box sits at the bottom, and is wider than in a new chat. */
async function runningRoomWith(to) {
  const room = await roomWith(to);
  await s.post(`/api/rooms/${room}/messages`, { text: "A note.", to: [] });
  return room;
}

/** Open a chat in the window, run `first` in the page, wait, then give back what `read` says. `on`: which private server. */
function inPage(room, read, { size = "1180x800", first = "", wait = 500, on = s } = {}) {
  const shot = path.join(on.dir, `page-${Math.random().toString(36).slice(2, 8)}.png`);
  return new Promise((resolve, reject) => {
    execFile(tool, ["look", asOwner(`${on.base}/#${room}`), shot, size, first, String(wait), `JSON.stringify(${read})`], { timeout: 60_000 }, (err, stdout) => {
      if (err) return reject(new Error(`the page could not be opened: ${err.message}\n${stdout}`));
      const said = /^after the wait: (.*)$/m.exec(stdout)?.[1];
      const errors = /^page errors: (.*)$/m.exec(stdout)?.[1];
      try {
        assert.equal(errors, "[]", "the page ran without errors");
        resolve(JSON.parse(said));
      } catch (problem) {
        reject(new Error(`${problem.message}\n${stdout}`));
      }
    });
  });
}

test("in the picker a long model name ends in … and its tooltip is the whole name", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { one: true, to: ["local"] });
  const seen = await inPage(
    room,
    `(() => {
      const row = [...document.querySelectorAll('#crew .crew-col[data-col="model"] .crew-row')].find((r) => r.querySelector(".crew-name")?.textContent.trim() === ${JSON.stringify(LONG)});
      const name = row?.querySelector(".crew-name");
      return {
        found: Boolean(name),
        tip: name?.title || "",
        ellipsis: name ? getComputedStyle(name).textOverflow === "ellipsis" && name.scrollWidth > name.clientWidth : false,
      };
    })()`,
    { first: `document.querySelector("#crew-chip").click()`, wait: 900 },
  );
  assert.deepEqual(seen, { found: true, tip: LONG, ellipsis: true });
});

test("an answer that is still being written names its model, in the same place as a finished one", async () => {
  const room = await roomWith(["local"]);
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["local"] });
  const live = await inPage(
    room,
    `[...document.querySelectorAll(".take.is-live")].map((take) => ({ who: take.querySelector(".strip-name").textContent, model: take.querySelector(".strip-meta .strip-model")?.textContent ?? null, shown: take.querySelector(".strip-meta .strip-model")?.offsetWidth > 0 }))`,
  );
  assert.deepEqual(live, [{ who: "Local", model: LONG, shown: true }]);
});

/**
 * The top line of every answer in view: does all of it stay within its answer, and is a long model name cut short
 * to make room? An answer has no box around it, so its top line may end right at the answer's edge, but not past it:
 * what is past it lies over the answer next to it.
 */
const STRIPS = `[...document.querySelectorAll(".take")].map((take) => {
  const card = take.getBoundingClientRect();
  const model = take.querySelector(".strip-meta .strip-model");
  const last = take.querySelector(".strip").lastElementChild.getBoundingClientRect(); // the Stop button, or the time
  return { who: take.querySelector(".strip-name").textContent, live: take.classList.contains("is-live"), width: Math.round(card.width), lastPartInside: last.right <= card.right + 0.5 && last.left >= card.left && last.width > 20, modelCutShort: Boolean(model) && model.scrollWidth > model.clientWidth };
})`;

test("three answers side by side name their model in full while they are written", async () => {
  const three = ["claude", "codex", "hermes"];
  const room = await named.newRoom();
  await named.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: three });
  const takes = await inPage(room, STRIPS, { on: named });
  assert.deepEqual(takes.map((take) => take.who), ["Claude", "Codex", "Hermes"]);
  for (const take of takes) {
    assert.ok(take.live && take.width < 320, `${take.who} is still writing, in a narrow answer (${take.width} wide)`);
    assert.ok(take.lastPartInside, `${take.who}'s Stop button is in view`);
  }
  // Names as long as "Fable 5.1" fit. A much longer one is cut short instead of pushing the Stop button out.
  assert.deepEqual(takes.map((take) => take.modelCutShort), [false, false, true]);
});

test("in a narrow answer a long model name is cut short, so the Stop button and the time stay in view", async () => {
  const three = ["codex", "claude", "local"];
  const room = await roomWith(three);
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: three });
  // Three answers side by side. Local, with its long model name, is still writing.
  const during = (await inPage(room, STRIPS)).find((take) => take.who === "Local");
  assert.ok(during.width < 320, `three answers side by side are narrow: ${during.width}`);
  assert.deepEqual({ live: during.live, lastPartInside: during.lastPartInside, modelCutShort: during.modelCutShort }, { live: true, lastPartInside: true, modelCutShort: true });
  // And once it has finished.
  await s.answerFrom(room, "local");
  const done = (await inPage(room, STRIPS)).find((take) => take.who === "Local");
  assert.deepEqual({ live: done.live, lastPartInside: done.lastPartInside, modelCutShort: done.modelCutShort }, { live: false, lastPartInside: true, modelCutShort: true });
});
