// Effort is shown the way each program has it: the program's own levels, in its order and its words, for the
// model in use; and the program's own extra switch (Claude's "Ultracode", Codex's "Fast mode") right under them.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents that offer what the real programs offer.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool } from "./window.mjs";
import { look as calmLook, steps, CLICK, CHIP } from "./calm.mjs";

let s;
const agentNow = async (id) => (await s.get("/api/state")).body.agents.find((agent) => agent.id === id);
const FAST = { id: "fast-mode", name: "Fast mode", description: "1.5x speed, increased usage", now: "on", options: [{ value: "off", name: "Off", description: "Default speed, normal usage" }, { value: "on", name: "On", description: "1.5x speed, increased usage" }] };
const ULTRACODE = { id: "ultracode", name: "Ultracode", description: "Dynamic workflows on every task, at any effort level", now: "off", options: [{ value: "on", name: "On" }, { value: "off", name: "Off" }] };

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      fakeAgent("codex", path.join(dir, "codex.jsonl"), {
        models: "option",
        levels: "low:Low:Fast responses with lighter reasoning,medium:Medium:Balances speed and reasoning depth,high:High:Greater reasoning depth,xhigh:Xhigh:Extra high reasoning depth,max:Max:Maximum reasoning depth,ultra:Ultra:Maximum reasoning with automatic task delegation",
        levelsSmall: "low:Low,medium:Medium,high:High,xhigh:Xhigh,max:Max",
        startsAt: "low",
        extra: FAST,
      }),
      fakeAgent("claude", path.join(dir, "claude.jsonl"), { models: "option", levels: "default:Default,low:Low,medium:Medium,high:High,xhigh:Xhigh,max:Max", levelsSmall: "none", startsAt: "xhigh", extra: ULTRACODE }),
      fakeAgent("grok", path.join(dir, "grok.jsonl"), { models: "option", levels: "xhigh:Extra High:Maximum reasoning for the hardest tasks.,high:High:Thorough reasoning and quality. Recommended.,medium:Medium:Strong quality with a faster turnaround.,low:Low:Fastest responses. Best for simple tasks.", startsAt: "xhigh" }),
      fakeAgent("hermes", path.join(dir, "hermes.jsonl"), { models: "own" }),
      // The way a later bridge of Codex offers it: more than on and off, in the group for speed.
      fakeAgent("tiers", path.join(dir, "tiers.jsonl"), { models: "option", levels: "low:Low", startsAt: "low", extra: { id: "fast-mode", name: "Speed", category: "speed", now: "off", options: [{ value: "off", name: "Standard" }, { value: "fast", name: "Fast" }, { value: "ultrafast", name: "Ultrafast" }] } }),
    ],
  });
});

after(async () => {
  await s?.stop();
});

const look = (room, read, flow = "", opts = {}) => calmLook(s, room, read, { flow, ...opts });
const chat = async (fields) => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, fields);
  return room;
};
const CHIP_OPEN = 'document.querySelector("#crew-chip").click(); await wait(800)';
const ROW = (col, name) => `[...document.querySelectorAll('#crew .crew-col[data-col="' + ${JSON.stringify(col)} + '"] .crew-row')].find((r) => (r.querySelector(".crew-name")?.textContent.trim() || "") === ${JSON.stringify(name)}).click(); await wait(700)`;

const PICKER = `(() => {
  const pop = document.querySelector("#crew");
  const effortCol = pop.querySelector('.crew-col[data-col="effort"]');
  const levels = effortCol ? [...effortCol.querySelectorAll(".crew-row")].map((r) => r.querySelector(".crew-name").textContent.trim() + (r.getAttribute("aria-checked") === "true" ? " (picked)" : "")) : [];
  const switches = effortCol ? [...effortCol.querySelectorAll(".crew-switch-row")].map((row) => ({ name: row.querySelector("span").textContent.trim(), on: row.querySelector('[role="switch"]').getAttribute("aria-checked") === "true" })) : [];
  const quiet = effortCol ? [...effortCol.querySelectorAll(".crew-quiet")].map((p) => p.textContent.trim()) : [];
  const defaults = effortCol ? [...effortCol.querySelectorAll(".crew-default")].map((b) => b.textContent.trim()) : [];
  return { open: pop.matches(":popover-open"), heads: [...pop.querySelectorAll(".crew-col .crew-head")].map((h) => h.textContent.trim()), levels, switches, quiet, defaults, chip: ${CHIP} };
})()`;

test("the Effort column lists the program's own levels in its order and words, then its own switch", async () => {
  const room = await chat({ one: true, to: ["codex"] });
  const seen = await look(room, PICKER, steps(CHIP_OPEN));
  assert.deepEqual(seen.heads, ["Agent", "Model", "Effort"]);
  assert.deepEqual(seen.levels, ["Low (picked)", "Medium", "High", "Extra high", "Max", "Ultra"]);
  assert.deepEqual(seen.switches, [{ name: "Fast mode", on: true }]);
  assert.equal(seen.chip, "Codex · Big 2 · Low");
});

test("a level picked in a chat is that chat's: the chip says it, the agent's own level stays", async () => {
  const room = await chat({ one: true, to: ["codex"] });
  const seen = await look(room, PICKER, steps(CHIP_OPEN, ROW("effort", "Ultra")));
  assert.equal(seen.chip, "Codex · Big 2 · Ultra");
  assert.deepEqual(seen.levels, ["Low", "Medium", "High", "Extra high", "Max", "Ultra (picked)"]);
  assert.equal((await agentNow("codex")).effort, "low");
});

test("Claude goes from Default to Max, and its Ultracode switch turns on for this chat only", async () => {
  const room = await chat({ one: true, to: ["claude"] });
  const other = await chat({ one: true, to: ["claude"] });
  const seen = await look(room, `({ before: window.__before, after: ${PICKER} })`, steps(CHIP_OPEN, `window.__before = ${PICKER}`, CLICK('#crew .crew-switch-row [role="switch"]'), "await wait(700)"));
  assert.deepEqual(seen.before.levels, ["Default", "Low", "Medium", "High", "Extra high (picked)", "Max"]);
  assert.deepEqual(seen.before.switches, [{ name: "Ultracode", on: false }]);
  assert.deepEqual(seen.after.switches, [{ name: "Ultracode", on: true }]);
  assert.equal((await agentNow("claude")).extras[0].value, "off", "the agent's own stays off");
  assert.deepEqual((await s.post(`/api/rooms/${room}`, {})).body.picks?.claude?.settings, { ultracode: "on" }, "the chat keeps it");
  const elsewhere = await look(other, PICKER, steps(CHIP_OPEN));
  assert.deepEqual(elsewhere.switches, [{ name: "Ultracode", on: false }], "another chat keeps it off");
});

test("under the switch, Default flips the agent's own: a chat that never flipped the switch follows it, a chat with its own keeps it", async () => {
  const own = await chat({ one: true, to: ["claude"], picks: { claude: { settings: { ultracode: "off" } } } });
  const plain = await chat({ one: true, to: ["claude"] });
  try {
    const seen = await look(plain, `({ before: window.__before, after: ${PICKER} })`, steps(CHIP_OPEN, `window.__before = ${PICKER}`, CLICK("#crew .crew-default"), "await wait(700)"));
    assert.deepEqual([seen.before.switches, seen.before.defaults], [[{ name: "Ultracode", on: false }], ["Default: Off"]]);
    assert.deepEqual([seen.after.switches, seen.after.defaults], [[{ name: "Ultracode", on: true }], ["Default: On"]], "this chat never flipped it, so it follows");
    assert.equal((await agentNow("claude")).extras[0].value, "on");
    const kept = await look(own, PICKER, steps(CHIP_OPEN));
    assert.deepEqual([kept.switches, kept.defaults], [[{ name: "Ultracode", on: false }], ["Default: On"]], "a chat with its own keeps it");
  } finally {
    await s.post("/api/agents/claude/setting", { id: "ultracode", value: "off" });
  }
});

test("Grok keeps its own order and words: each level's tooltip is what the program says", async () => {
  const room = await chat({ one: true, to: ["grok"] });
  const seen = await look(
    room,
    `({ picker: ${PICKER}, tips: [...document.querySelectorAll('#crew .crew-col[data-col="effort"] .crew-row')].map((r) => r.title) })`,
    steps(CHIP_OPEN),
  );
  assert.deepEqual(seen.picker.levels, ["Extra High (picked)", "High", "Medium", "Low"]);
  assert.deepEqual(seen.tips.slice(0, 2), ["Maximum reasoning for the hardest tasks.", "Thorough reasoning and quality. Recommended."]);
  assert.deepEqual(seen.picker.switches, []);
});

test("a program with no setting says so in one quiet line", async () => {
  const room = await chat({ one: true, to: ["hermes"] });
  const seen = await look(room, PICKER, steps(CHIP_OPEN));
  assert.deepEqual(seen.levels, []);
  assert.deepEqual(seen.switches, []);
  assert.deepEqual(seen.quiet, ["Set by Hermes"]);
});

test("Compare's ▾ opens Model and Effort for that agent, and stays open after a pick", async () => {
  const room = await chat({ one: false, to: ["codex"] });
  const seen = await look(room, `({ before: window.__before, after: ${PICKER} })`, steps(CHIP_OPEN, CLICK("#crew .crew-me"), "await wait(600)", `window.__before = ${PICKER}`, ROW("effort", "Max")));
  assert.deepEqual(seen.before.heads, ["Model", "Effort"]);
  assert.deepEqual(seen.before.levels, ["Low (picked)", "Medium", "High", "Extra high", "Max", "Ultra"]);
  assert.deepEqual(seen.before.switches, [{ name: "Fast mode", on: true }]);
  assert.equal(seen.after.open, true);
  assert.deepEqual(seen.after.levels, ["Low", "Medium", "High", "Extra high", "Max (picked)", "Ultra"]);
});

test("at 420 × 480 the picker stays inside the window, its columns stand under each other and nothing scrolls sideways; at 1180 × 800 they stand side by side", async () => {
  const room = await chat({ one: true, to: ["codex"] });
  const small = await look(
    room,
    `(() => {
      const pop = document.querySelector("#crew");
      const at = pop.getBoundingClientRect();
      const [agents, models] = [...pop.querySelectorAll(".crew-col")].map((c) => c.getBoundingClientRect());
      return {
        open: pop.matches(":popover-open"),
        under: models.top >= agents.bottom - 1 && Math.abs(models.left - agents.left) < 2,
        inside: at.left >= 0 && at.right <= innerWidth && at.bottom <= innerHeight && at.top >= 36,
        sideways: pop.scrollWidth > pop.clientWidth + 1,
      };
    })()`,
    steps(CHIP_OPEN),
    { size: "420x480" },
  );
  assert.deepEqual(small, { open: true, under: true, inside: true, sideways: false });
  const wide = await look(
    room,
    `(() => {
      const [agents, models, effort] = [...document.querySelectorAll("#crew .crew-col")].map((c) => c.getBoundingClientRect());
      return {
        sameTop: Math.abs(agents.top - models.top) < 2 && Math.abs(models.top - effort.top) < 2,
        leftToRight: agents.right <= models.left + 1 && models.right <= effort.left + 1,
      };
    })()`,
    steps(CHIP_OPEN),
    { size: "1180x800" },
  );
  assert.deepEqual(wide, { sameTop: true, leftToRight: true });
});

test("the levels follow the chat's model: Small 1 stops at Max; Claude's Small 1 has no levels and says Set by Claude", async () => {
  const codexRoom = await chat({ one: true, to: ["codex"] });
  const codex = await look(
    codexRoom,
    PICKER,
    steps(
      CHIP_OPEN,
      ROW("model", "Small 1"),
      'for (let i = 0; i < 20 && document.querySelectorAll(\'#crew .crew-col[data-col="effort"] .crew-row\').length !== 5; i++) await wait(200)',
    ),
    { wait: 5600 },
  );
  assert.deepEqual(codex.levels, ["Low (picked)", "Medium", "High", "Extra high", "Max"]);
  const claudeRoom = await chat({ one: true, to: ["claude"] });
  const claude = await look(
    claudeRoom,
    PICKER,
    steps(
      CHIP_OPEN,
      ROW("model", "Small 1"),
      'for (let i = 0; i < 20 && document.querySelectorAll(\'#crew .crew-col[data-col="effort"] .crew-row\').length > 0; i++) await wait(200)',
    ),
    { wait: 5600 },
  );
  assert.deepEqual(claude.levels, []);
  assert.deepEqual(claude.quiet, ["Set by Claude"]);
});

test("a switch with more than two choices has a default too: it says which, and a pick can be made the default", async () => {
  const room = await chat({ mode: "one", oneAgent: "tiers" });
  const DEFAULT = `(() => { const node = document.querySelector('#crew .crew-default[data-key="default:fast-mode"]'); return { text: node.textContent.trim(), off: node.disabled }; })()`;
  const seen = await look(room, `({ before: window.__before, picked: window.__picked, after: ${DEFAULT} })`, steps(CHIP_OPEN, `window.__before = ${DEFAULT}`, ROW("effort", "Fast"), `window.__picked = ${DEFAULT}`, CLICK('#crew .crew-default[data-key="default:fast-mode"]'), "await wait(700)"));
  assert.deepEqual(seen.before, { text: "Default: Standard", off: true });
  assert.deepEqual(seen.picked, { text: "Default: Standard. Make it Fast", off: false });
  assert.deepEqual(seen.after, { text: "Default: Fast", off: true });
  assert.equal((await agentNow("tiers")).extras.find((extra) => extra.id === "fast-mode").value, "fast", "and the agent keeps it");
});
