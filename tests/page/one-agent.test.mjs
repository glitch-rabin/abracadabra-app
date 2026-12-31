// Who answers, in one place: One, Compare and Swarm in a switch, and one chip that opens the crew picker
// for the agent, its model and its effort, or the agents to compare. A pick belongs to its chat.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer } from "../../server/tests/helpers.mjs";
import { needsTheTool } from "./window.mjs";
import { look as calmLook, oldShape, steps, CLICK, FOCUS, TYPE, ENTER, KEY, MODE, CHIP } from "./calm.mjs";

let s;
let alone; // only one ready agent (codex) + one not-installed (ghost)
let many;
const MANY = Array.from({ length: 12 }, (_, i) => `tiny-${String(i + 1).padStart(2, "0")}`);
const agentNow = async (id) => (await s.get("/api/state")).body.agents.find((agent) => agent.id === id);
const roomNow = async (id) => (await s.get("/api/state")).body.rooms.find((room) => room.id === id);

const signedIn = { signInCheck: { command: "echo signed-in", ok: "signed-in" } }; // the real ones have a check too
before(async () => {
  needsTheTool();
  many = await fakeModelServer(MANY);
  s = await startServer({
    agents: (dir) => [
      { ...fakeAgent("codex", path.join(dir, "codex.jsonl"), { models: "option", effort: "low", status: true }), ...signedIn },
      { ...fakeAgent("claude", path.join(dir, "claude.jsonl"), { models: "option" }), ...signedIn },
      { ...fakeAgent("grok", path.join(dir, "grok.jsonl")), ...signedIn },
      { id: "local", name: "Local", kind: "openai", baseUrl: many.baseUrl, model: MANY[0] },
      { id: "ghost", name: "Ghost", kind: "acp", command: "/nowhere/ghost-agent", args: [] },
    ],
  });
  alone = await startServer({
    agents: (dir) => [
      { ...fakeAgent("codex", path.join(dir, "codex.jsonl"), { models: "option", effort: "low" }), ...signedIn },
      { id: "ghost", name: "Ghost", kind: "acp", command: "/nowhere/ghost-agent", args: [] },
    ],
  });
});

after(async () => {
  await s?.stop();
  await alone?.stop();
  many?.stop();
});

const look = (room, read, flow = "", opts = {}) => calmLook(s, room, read, { flow, ...opts });
const lookAlone = (read, flow = "", opts = {}) => calmLook(alone, alone.room, read, { flow, ...opts });
const chat = async (fields) => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, fields);
  return room;
};

const SEND = 'document.querySelector("#send").textContent.trim()';
const HOLDER = 'document.querySelector("#input").placeholder';
const BOX = `({ mode: ${MODE}, chip: ${CHIP}, send: ${SEND}, holder: ${HOLDER} })`;

const SWITCH = (name) => `[...document.querySelectorAll(".crew-mode")].find((b) => b.textContent.trim() === ${JSON.stringify(name)}).click()`;
const CHIP_OPEN = 'document.querySelector("#crew-chip").click(); await wait(700)';
// The first picker open requests /status from fake Codex. Later opens may
// already have its plan. Check the same settled state when running one test alone.
const OPEN_WITH_PLAN = `document.querySelector("#crew-chip").click();
  for (let i = 0; i < 50 && ![...document.querySelectorAll("#crew .crew-who small")].some(el => el.textContent.includes("% left")); i++) await wait(40)`;
const SELECTED_MODEL = `[...document.querySelectorAll("#crew-chip .crew-txt > b, #crew-chip .crew-soft")].map(n => n.textContent).join("")`;
const USAGE = 'document.querySelector("#crew-chip .pm-usage")?.textContent';
const ROW = (col, name) => `[...document.querySelectorAll('#crew .crew-col[data-col="' + ${JSON.stringify(col)} + '"] .crew-row')].find((r) => (r.querySelector(".crew-name")?.textContent.trim() || "") === ${JSON.stringify(name)}).click(); await wait(600)`;
const TICK = (name) => `[...document.querySelectorAll('#crew .crew-row[role="checkbox"]')].find((r) => (r.querySelector(".crew-name")?.textContent.trim() || "") === ${JSON.stringify(name)}).click(); await wait(500)`;
const FIND_TYPE = (text) => TYPE(text, "#crew .crew-find");

const MODEL_ROWS = `[...document.querySelectorAll('#crew .crew-col[data-col="model"] .crew-row')].map((r) => r.querySelector(".crew-name").textContent.trim() + (r.getAttribute("aria-checked") === "true" ? " (picked)" : ""))`;
const PICKER = `(() => {
  const pop = document.querySelector("#crew");
  const chip = document.querySelector("#crew-chip");
  const glass = document.querySelector("#desk .surface");
  const pr = pop.getBoundingClientRect();
  const cr = chip.getBoundingClientRect();
  const gr = glass.getBoundingClientRect();
  const colRows = (name) => [...pop.querySelectorAll('.crew-col[data-col="' + name + '"] .crew-row')];
  return {
    usage: ${USAGE},
    heads: [...pop.querySelectorAll(".crew-col .crew-head")].map((h) => h.textContent.trim()),
    agent: colRows("agent").map((r) => {
      const nm = r.querySelector(".crew-name")?.textContent.trim() || "";
      const st = r.querySelector(".crew-who small")?.textContent.trim() || "";
      const picked = r.getAttribute("aria-checked") === "true" ? " (picked)" : "";
      const fix = r.querySelector(".crew-fix")?.textContent.trim() || "";
      return [nm, st + picked, ...(fix ? [fix] : [])].join(" | ");
    }),
    model: ${MODEL_ROWS},
    effort: colRows("effort").map((r) => r.querySelector(".crew-name").textContent.trim() + (r.getAttribute("aria-checked") === "true" ? " (picked)" : "")),
    width: Math.round(pr.width),
    gap8: Math.abs(gr.top - pr.bottom - 8) <= 1,
    atChip: Math.abs(pr.left - cr.left) <= 1,
    frame: getComputedStyle(pop).borderTopWidth,
    expanded: chip.getAttribute("aria-expanded"),
    chevron: chip.lastElementChild?.tagName?.toLowerCase() === "svg",
  };
})()`;

const COMPARE_ROWS = `[...document.querySelectorAll('#crew .crew-row[role="checkbox"]')].map((r) => [
  r.getAttribute("aria-checked") === "true" ? "on" : "off",
  r.querySelector(".crew-name").textContent.trim(),
  r.querySelector(".crew-who small")?.textContent.trim() || "",
  r.querySelector(".crew-me")?.textContent.replace(/\\s+/g, " ").trim() || "",
].join(" | "))`;

const ROW2 = `(() => {
  const row = document.querySelector("#box-row");
  const modes = document.querySelector("#crew-modes");
  const fold = document.querySelector("#crew-fold");
  const chip = document.querySelector("#crew-chip");
  const send = document.querySelector("#send");
  const surf = document.querySelector("#desk .surface");
  const rad = document.querySelector("#desk .radiance");
  const shown = [...row.children].filter((c) => !c.classList.contains("box-grow") && c.getClientRects().length > 0 && getComputedStyle(c).display !== "none");
  const mids = shown.map((c) => { const r = c.getBoundingClientRect(); return Math.round((r.top + r.height / 2) / 4); });
  const folded = getComputedStyle(modes).display === "none" && getComputedStyle(fold).display !== "none";
  return {
    lines: new Set(mids).size,
    folded,
    foldSays: folded ? fold.textContent.trim() : "",
    sendInside: send.getBoundingClientRect().right <= surf.getBoundingClientRect().right + 0.5,
    chipFits: chip.scrollWidth <= chip.clientWidth + 1,
    sideways: document.documentElement.scrollWidth > innerWidth,
    box: Math.round(rad.getBoundingClientRect().width),
  };
})()`;

test("one switch, One, Compare and Swarm: a radiogroup whose parts name their keys", async () => {
  const seen = await look(await chat({ one: true, to: ["codex"] }), `({ group: document.querySelector("#crew-modes").getAttribute("role"), label: document.querySelector("#crew-modes").getAttribute("aria-label"), parts: [...document.querySelectorAll(".crew-mode")].map((p) => [p.textContent.trim(), p.getAttribute("aria-checked"), p.title]) })`);
  assert.deepEqual(seen, { group: "radiogroup", label: "Who answers", parts: [["One", "true", "One  ⌥⌘1"], ["Compare", "false", "Compare  ⌥⌘2"], ["Swarm", "false", "Swarm  ⌥⌘3"]] });
});

test("One: the chip names the agent, its model and its effort; Compare names up to three, then counts; Swarm says who leads and how many work", async () => {
  assert.deepEqual(await look(await chat({ one: true, to: ["codex"] }), BOX), { mode: "One", chip: "Codex · Big 2 · Low", send: "Ask", holder: "Ask Codex" });
  assert.deepEqual(await look(await chat({ one: false, to: ["codex", "claude", "grok"] }), BOX), { mode: "Compare", chip: "Codex, Claude, Grok", send: "Ask 3", holder: "Ask Codex, Claude and Grok" });
  assert.equal(await look(await chat({ one: false, to: ["codex", "claude", "grok", "local"] }), CHIP), "4 agents");
  assert.deepEqual(await look(await chat({ one: true, lead: "codex", to: ["codex"], workerConfig: { claude: { count: 2 }, grok: { count: 1 }, local: { count: 0 } } }), BOX), { mode: "Swarm", chip: "Codex leads · 3 workers", send: "Run", holder: "Give Codex the goal" });
});

test("the chip opens the crew picker: in One, Agent, Model and Effort, with Auto first in Model; 512 wide, 8 px over the box's glass, at the chip's left", async () => {
  const seen = await look(await chat({ one: true, to: ["codex"] }), PICKER, steps(OPEN_WITH_PLAN), { wait: 3200 });
  assert.deepEqual(seen.heads, ["Agent", "Model", "Effort"]);
  assert.equal(seen.usage, "82% left · 5h limit");
  assert.deepEqual(seen.agent, ["Codex | Ready · 82% left (picked)", "Claude | Ready", "Grok | Ready", "Local | Ready", "Ghost | Not installed | Install it"]);
  assert.deepEqual(seen.model, ["Auto (picked)", "Big 2", "Small 1"], "no pick here and no saved model: the program's own, Auto");
  assert.deepEqual(seen.effort, ["Low (picked)", "Medium", "High"]);
  assert.deepEqual([seen.width, seen.gap8, seen.atChip, seen.frame, seen.expanded, seen.chevron], [512, true, true, "0px", "true", true]);
});

test("with no pick of its own the Model column checks the model that answers; Auto is a pick of its own", async () => {
  await alone.post("/api/agents/codex/model", { model: "small" }); // alone's Codex now has a saved model
  const seen = await lookAlone(`({ before: window.__before, after: [${CHIP}, ${MODEL_ROWS}] })`, steps(SWITCH("One"), CHIP_OPEN, `window.__before = [${CHIP}, ${MODEL_ROWS}]`, ROW("model", "Auto")));
  assert.deepEqual(seen.before, ["Codex · Small 1 · Low", ["Auto", "Big 2", "Small 1 (picked)"]]);
  assert.deepEqual(seen.after, ["Codex · Auto · Low", ["Auto (picked)", "Big 2", "Small 1"]]);
});

test("a pick applies at once, belongs to this chat, and the picker stays open", async () => {
  const [a, b] = [await chat({ one: true, to: ["codex"] }), await chat({ one: true, to: ["codex"] })];
  const seen = await look(a, `({ chip: ${CHIP}, open: document.querySelector("#crew").matches(":popover-open") })`, steps(OPEN_WITH_PLAN, ROW("agent", "Claude"), ROW("model", "Small 1"), ROW("effort", "Medium")), { wait: 6100 });
  assert.deepEqual(seen, { chip: "Claude · Small 1 · Medium", open: true });
  assert.equal((await agentNow("claude")).model, "", "the agent's own pick is untouched");
  assert.deepEqual(await look(b, `({ selection: ${SELECTED_MODEL}, usage: ${USAGE} })`),
    { selection: "Codex · Big 2 · Low", usage: "82% left · 5h limit" }, "the other chat keeps its model and the same account limits");
});

test("a not-ready agent is grey with what it needs; its button opens Agents", async () => {
  assert.equal(await look(await chat({ one: true, to: ["codex"] }), `document.querySelector("#settings-sheet[open] #settings-content h2")?.textContent`, steps(CHIP_OPEN, CLICK('#crew .crew-row.is-off .crew-fix'), "await wait(500)")), "Agents");
});

test("the keyboard in the picker: left and right change column, up and down stay in it and go round", async () => {
  const press = `window.__path = [document.activeElement?.dataset?.key || ""]; for (const key of ["ArrowRight", "ArrowDown", "ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "ArrowLeft"]) { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); window.__path.push(document.activeElement?.dataset?.key || ""); }`;
  assert.deepEqual(await look(await chat({ one: true, to: ["codex"] }), "window.__path", steps(CHIP_OPEN, press)),
    ["agent:codex", "model:auto", "model:big", "model:small", "effort:low", "effort:high", "model:auto", "agent:codex"]);
});

test("a redraw keeps the row that has the keyboard", async () => {
  try {
    const seen = await look(await chat({ one: true, to: ["codex"] }), "document.activeElement?.dataset?.key", steps(CHIP_OPEN, 'document.querySelectorAll(\'#crew .crew-col[data-col="model"] .crew-row\')[2].focus()', 'await fetch("/api/agents/codex/effort", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ effort: "medium" }) }); await wait(800)'));
    assert.equal(seen, "model:small");
  } finally {
    await s.post("/api/agents/codex/effort", { effort: "low" });
  }
});

test("over 8 models a Find a model field appears and narrows the list; Auto stays first", async () => {
  const seen = await look(await chat({ one: true, to: ["local"] }), `({ find: document.querySelector("#crew .crew-find")?.placeholder, rows: [...document.querySelectorAll('#crew .crew-col[data-col="model"] .crew-row .crew-name')].map((n) => n.textContent) })`, steps(CHIP_OPEN, FIND_TYPE("07")));
  assert.deepEqual(seen, { find: "Find a model", rows: ["Auto", "tiny-07"] });
});

test("Compare: one list with a tick, the model and effort at the right, and Pick all; one agent stays ticked", async () => {
  const room = await chat({ one: false, to: ["codex"] });
  const seen = await look(room, `({ rows: ${COMPARE_ROWS}, flash: document.querySelector("#flash").textContent, chip: ${CHIP} })`, steps(OPEN_WITH_PLAN, TICK("Codex")), { wait: 3800 });
  assert.deepEqual(seen.rows[0], "on | Codex | Ready · 82% left | Big 2 · Low");
  assert.equal(seen.flash, "One agent stays ticked");
  assert.equal(await look(room, CHIP, steps(CHIP_OPEN, TICK("Ghost"))), "Codex", "a row that is not ready cannot be ticked");
  assert.equal(await look(room, CHIP, steps(CHIP_OPEN, CLICK("#crew-pick-all"))), "4 agents");
});

test("⌥0 ticks every ready agent in Compare; Esc closes the picker, and with none of the box's popovers open Esc is left to the browser", async () => {
  const room = await chat({ one: false, to: ["codex"] });
  assert.equal(await look(room, CHIP, steps("document.activeElement.blur()", KEY({ code: "Digit0", key: "º", altKey: true }))), "4 agents");
  assert.equal(await look(room, `document.querySelector("#crew").matches(":popover-open")`, steps(CHIP_OPEN, KEY({ key: "Escape" }))), false);
  const free = `window.__done = !document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`;
  assert.equal(await look(room, "window.__done", steps("document.activeElement.blur()", free)), false, "not cancelled: the deck's menus, the viewer and the Studio's list close as the browser closes them");
});

test("Compare's ▾ swaps the list for that agent's Model and Effort, and Agents goes back", async () => {
  const seen = await look(await chat({ one: false, to: ["codex"] }), `({ title: document.querySelector("#crew .crew-title")?.textContent.trim(), heads: [...document.querySelectorAll("#crew .crew-col .crew-head")].map((h) => h.textContent.trim()), back: document.querySelector("#crew .crew-back")?.textContent.trim() })`, steps(CHIP_OPEN, CLICK("#crew .crew-me")));
  assert.deepEqual(seen, { title: "Codex", heads: ["Model", "Effort"], back: "Agents" });
});

test("⌥⌘1, ⌥⌘2 and ⌥⌘3 switch; with fewer than two ready agents Swarm is grey and says why", async () => {
  assert.equal(await look(await chat({ one: true, to: ["codex"] }), MODE, steps(KEY({ code: "Digit2", key: "2", altKey: true, metaKey: true }))), "Compare");
  const seen = await lookAlone(`({ disabled: document.querySelector('.crew-mode[data-mode="swarm"]').disabled, tip: document.querySelector('.crew-mode[data-mode="swarm"]').title, after: ${MODE}, flash: document.querySelector("#flash").textContent })`, steps(SWITCH("One"), KEY({ code: "Digit3", key: "3", altKey: true, metaKey: true })));
  assert.deepEqual(seen, { disabled: true, tip: "Swarm needs two ready agents.", after: "One", flash: "Swarm needs two ready agents." });
});

test("a new chat starts with the crew used last, picks included", async () => {
  const seen = await look(await chat({ one: true, to: ["codex"] }), `({ chip: ${CHIP}, empty: document.querySelector("#stage").classList.contains("is-empty") })`,
    steps(CHIP_OPEN, ROW("agent", "Claude"), ROW("model", "Small 1"), KEY({ key: "Escape" }), KEY({ key: "n", code: "KeyN", altKey: true }), "await wait(900)"));
  assert.equal(seen.empty, true);
  assert.match(seen.chip, /^Claude · Small 1/);
});

test("old saved choices: one: true starts new chats in One, and the old keys move to the new one", async () => {
  const flow = steps(`localStorage.setItem("abracadabra.prefs", JSON.stringify({ one: true })); if (!sessionStorage.getItem("r")) { sessionStorage.setItem("r", "1"); location.reload(); }`);
  const seen = await look(await chat({ one: false, to: ["codex", "claude"] }), `JSON.parse(localStorage.getItem("abracadabra.prefs"))`, flow, { wait: 3000 });
  assert.equal(seen.one, undefined);
  assert.equal(seen.crew.mode, "one");
});

// Review Focus 1, 2, 3, 4, 5:
test("a chat saved before modes opens in the mode its old fields say, and opening it writes nothing", async () => {
  for (const [old, want] of [[{ one: false, to: ["codex", "grok"] }, ["Compare", "Codex, Grok"]], [{ one: true, to: ["claude"] }, ["One", /^Claude · /]], [{ one: true, lead: "claude", to: ["claude"] }, ["Swarm", /^Claude leads · /]]]) {
    const room = await chat(old);
    const before = await roomNow(room);
    const seen = await look(room, `[${MODE}, ${CHIP}]`);
    assert.equal(seen[0], want[0]);
    typeof want[1] === "string" ? assert.equal(seen[1], want[1]) : assert.match(seen[1], want[1]);
    assert.deepEqual(await roomNow(room), before);
  }
});

test("a chat whose One agent is not ready: grey in the chip, Send never lights, and Return keeps the words", async () => {
  const room = await chat({ one: true, to: ["ghost"] });
  const seen = await look(room, `({ chip: ${CHIP}, lit: document.querySelector("#send").classList.contains("is-lit"), flash: document.querySelector("#flash").textContent, words: document.querySelector("#input").value })`, steps(TYPE("Hello there"), ENTER()));
  assert.deepEqual(seen, { chip: "Ghost · Not installed", lit: false, flash: "Ghost is not ready. Pick another agent.", words: "Hello there" });
  assert.equal((await s.get(`/api/rooms/${room}/messages`)).body.length, 0);
});

test("a chat whose lead is not ready: the chip shows it grey, Send never lights, and Return keeps the words", async () => {
  const room = await chat({ one: true, lead: "ghost", to: ["ghost"] });
  const seen = await look(room, `({ chip: ${CHIP}, off: document.querySelector("#crew-chip").classList.contains("is-off"), lit: document.querySelector("#send").classList.contains("is-lit"), flash: document.querySelector("#flash").textContent, words: document.querySelector("#input").value })`, steps(TYPE("Hello there"), ENTER()));
  assert.match(seen.chip, /^Ghost leads/);
  assert.deepEqual({ off: seen.off, lit: seen.lit, flash: seen.flash, words: seen.words }, { off: true, lit: false, flash: "Ghost is not ready. Pick another lead.", words: "Hello there" });
  assert.equal((await s.get(`/api/rooms/${room}/messages`)).body.length, 0);
});

test("a worker that is not ready shows its status and its fix button, and no dots", async () => {
  const room = await chat({ one: true, lead: "codex", to: ["codex"] });
  const seen = await look(room, `(() => { const r = document.querySelector('.crew-wrow[data-worker="ghost"]'); return { why: r?.querySelector(".crew-why")?.textContent.trim() || "", fix: r?.querySelector(".crew-fix")?.textContent.trim() || "", dots: r?.querySelectorAll(".crew-dots").length ?? -1 }; })()`, steps(CHIP_OPEN));
  assert.deepEqual(seen, { why: "Not installed", fix: "Install it", dots: 0 });
});

test("every switch also writes the old fields, so a server that knows no modes keeps up", async () => {
  const room = await chat({ one: true, to: ["codex"] });
  const old = async () => { const r = await roomNow(room); return { one: r.one, lead: r.lead || "", to: r.to }; };
  await look(room, "1", steps(SWITCH("Compare"), CHIP_OPEN, TICK("Grok"), "await wait(700)"));
  assert.deepEqual(await old(), { one: false, lead: "", to: ["codex", "grok"] });
  await look(room, "1", steps(SWITCH("Swarm"), "await wait(700)"));
  assert.deepEqual(await old(), { one: true, lead: "codex", to: ["codex"] });
  await look(room, "1", steps(SWITCH("One"), "await wait(700)"));
  assert.deepEqual(await old(), { one: true, lead: "", to: ["codex"] });
});

test("⌥ and a digit while typing types the Mac's character; outside a text field it picks and types nothing", async () => {
  const room = await chat({ one: true, to: ["codex"] });
  const press = (target) => `window.__done = !${target}.dispatchEvent(new KeyboardEvent("keydown", { key: "£", code: "Digit3", altKey: true, bubbles: true, cancelable: true }))`;
  assert.deepEqual(await look(room, `({ prevented: window.__done, chip: ${SELECTED_MODEL} })`, steps(FOCUS("#input"), press('document.querySelector("#input")'))), { prevented: false, chip: "Codex · Big 2 · Low" });
  const out = await look(room, `({ prevented: window.__done, chip: ${CHIP} })`, steps("document.activeElement.blur()", press("document.body")));
  assert.equal(out.prevented, true);
  assert.match(out.chip, /^Grok/);
});

const FOLDS = { "1440x900": false, "1180x800": false, "980x800": false, "700x800": true, "420x480": true }; // 980 x 800 gives a box of about 652 px
for (const [size, folds] of Object.entries(FOLDS)) {
  test(`Row 2 never wraps; below a 640 px box the switch folds into one button that names the mode (${size})`, async () => {
    const seen = await look(await chat({ one: false, to: ["codex", "claude", "grok", "local"] }), ROW2, "", { size });
    assert.equal(seen.box < 640, folds, `${size}: a ${seen.box} px box`);
    assert.deepEqual({ lines: seen.lines, folded: seen.folded, foldSays: seen.foldSays, sendInside: seen.sendInside, chipFits: seen.chipFits, sideways: seen.sideways },
      { lines: 1, folded: folds, foldSays: folds ? "Compare" : "", sendInside: true, chipFits: true, sideways: false });
  });
}

test("after a reload a chat still has the setups of the modes it is not in", async () => {
  const room = await chat({ one: false, to: ["codex"] });
  await look(room, "1", steps(CHIP_OPEN, TICK("Grok"), "await wait(700)", SWITCH("One"), "await wait(700)"));
  const back = await look(room, CHIP, steps(SWITCH("Compare"), "await wait(500)"));
  assert.equal(back, "Codex, Grok");
});

test("after a reload an applied combo still names the chip, before the picker opens", async () => {
  const room = await chat({ one: true, lead: "claude", to: ["claude"] });
  const named = await look(room, "window.__named", steps(CHIP_OPEN, "await wait(600)", 'document.querySelectorAll("#crew .crew-combo")[1].click()', "await wait(700)", `window.__named = ${CHIP}`));
  assert.ok(named && !/^Claude leads · /.test(named), `got ${named}`);
  const after = await look(room, CHIP);
  assert.equal(after, named);
});

test("on a server that knows no modes, old chats read right and every switch writes one, lead and to", async () => {
  const old = await oldShape(s);
  try {
    const via = (room, read, flow) => calmLook({ ...s, base: old.base }, room, read, { flow }); // calm.mjs's look, imported as calmLook
    for (const [fields, want] of [[{ one: false, to: ["codex", "grok"] }, ["Compare", "Codex, Grok"]], [{ one: true, to: ["claude"] }, ["One", /^Claude · /]], [{ one: true, lead: "claude", to: ["claude"] }, ["Swarm", /^Claude leads · /]]]) {
      const seen = await via(await chat(fields), `[${MODE}, ${CHIP}]`);
      assert.equal(seen[0], want[0]);
      typeof want[1] === "string" ? assert.equal(seen[1], want[1]) : assert.match(seen[1], want[1]);
    }
    const room = await chat({ one: true, to: ["codex"] });
    const old3 = async () => { const r = await roomNow(room); return { one: r.one, lead: r.lead || "", to: r.to }; };
    await via(room, "1", steps(SWITCH("Compare"), CHIP_OPEN, TICK("Grok"), "await wait(700)"));
    assert.deepEqual(await old3(), { one: false, lead: "", to: ["codex", "grok"] });
    await via(room, "1", steps(SWITCH("Swarm"), "await wait(700)"));
    assert.deepEqual(await old3(), { one: true, lead: "codex", to: ["codex"] });
  } finally {
    await old.stop();
  }
});

test("the chip's model is the one that answers", async () => {
  const room = await chat({ one: true, to: ["codex"] });
  const seen = await look(
    room,
    `({ chip: ${CHIP}, model: document.querySelector(".strip-meta .strip-model")?.textContent.trim() || "" })`,
    steps(CHIP_OPEN, ROW("model", "Small 1"), KEY({ key: "Escape" }), TYPE("Hello"), ENTER(), "await wait(1200)"),
    { wait: 5000 },
  );
  assert.match(seen.chip, /^Codex · Small 1/);
  assert.equal(seen.model, "Small 1");
});

test("switching into Compare brings the agent picked in One", async () => {
  const room = await chat({ one: true, to: ["codex"] });
  assert.deepEqual(await look(room, `[${MODE}, ${CHIP}]`, steps(CHIP_OPEN, ROW("agent", "Claude"), SWITCH("Compare"))), ["Compare", "Claude"]);
});

test("a message sent right after a switch goes out with the new crew", async () => {
  const room = await chat({ mode: "swarm", swarmLead: "claude", one: true, lead: "claude", to: ["claude"], workerConfig: { codex: { count: 1 } } });
  // The switch, the words and Return in one go: no pause for the crew to be saved first.
  await look(room, "1", steps(`${SWITCH("One")}; ${TYPE("Quick after a switch")}; ${ENTER()}`, "await wait(1500)"));
  const log = path.join(s.dir, "claude.jsonl");
  let prompt = "";
  for (let i = 0; i < 100 && !prompt; i++) {
    prompt = s.prompts(log).map((blocks) => blocks.map((b) => b.text || "").join("\n")).find((text) => text.includes("Quick after a switch")) || "";
    if (!prompt) await new Promise((done) => setTimeout(done, 50));
  }
  assert.ok(prompt, "Claude was asked");
  assert.doesNotMatch(prompt, /SWARM LEAD/, "the switch to One reached the server before the message");
});
