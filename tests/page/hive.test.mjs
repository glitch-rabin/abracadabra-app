// Liquid Glass photographic wallpapers, Antigravity-style composer Swarm pill + right panel,
// worker pool toggle enforcement, /swarm trigger, Shared Memory Obsidian vault badges,
// and Studio's project Assets and Classic Higgsfield Library panels.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, root } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";
import { CLICK, TYPE, ENTER, MODE, CHIP } from "./calm.mjs";

let s;

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      fakeAgent("claude", path.join(dir, "claude.jsonl"), { models: "option" }),
      fakeAgent("codex", path.join(dir, "codex.jsonl"), { models: "option", effort: "low" }),
      fakeAgent("grok", path.join(dir, "grok.jsonl")),
    ],
  });
});

after(async () => {
  await s?.stop();
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
// The old page (web/classic) is not part of every copy of the app. Where it is absent, the few checks that open
// it are skipped and the rest runs.
const hasClassic = fs.existsSync(path.join(root, "web/classic/index.html"));
const NO_CLASSIC = !hasClassic && "the old page is not part of this copy of the app";
const open = async (read, { flow = "", room, wait = 2600, size, classic = false } = {}) =>
  watchPage(`${s.base}/${classic ? "classic/index.html" : ""}#${room || (await s.newRoom())}`, { first: flow, open: wait, read, dir: s.dir, size });
// Settings uses separate elements for the name and current value, with the value hidden on narrow rows.
const rowWords = id => `[...document.querySelectorAll("#${id} > .settings-row-left, #${id} > .settings-row-right")].map(el => el.textContent.trim()).join(" ")`;

test("Wallpaper panel switches photographic Liquid Glass presets and remembers the choice across reload", async () => {
  const READ = `({
    wp: document.documentElement.dataset.wallpaper || "",
    door: ${rowWords("look-open")},
    selected: document.querySelector("#settings-sheet[open] .wp-swatch[aria-pressed=true]")?.textContent.trim(),
  })`;
  const seen = await open(`(${CLICK("#settings-open")}, ${CLICK("#look-open")}, ${READ})`, {
    flow: steps(
      CLICK("#settings-open"), CLICK("#look-open"),
      '[...document.querySelectorAll(".wp-swatch")].find((b) => b.textContent.trim() === "Dusk Horizon").click()',
      'location.reload()',
    ),
    wait: 3800,
  });
  assert.equal(seen.wp, "dusk");
  assert.equal(seen.door, "Wallpaper Dusk Horizon");
  assert.equal(seen.selected, "Dusk Horizon");
});

test("the crew picker's Swarm section: combos, the lead by its model and its app, a row per seat with dots, and a way to add a model; a pick is saved with the chat", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { one: true, lead: "claude", to: ["claude"] });
  const seen = await open(`({ heads: [...document.querySelectorAll("#crew .crew-head > span:first-child")].map((h) => h.textContent.trim()), combos: [...document.querySelectorAll("#crew .crew-combo")].map((c) => c.textContent.trim()), lead: document.querySelector("#crew-lead-pick").textContent.trim(), rows: [...document.querySelectorAll("#crew .crew-wrow")].map((r) => [r.dataset.worker, r.querySelector(".crew-dots")?.getAttribute("aria-valuenow") ?? "", r.querySelector(".crew-cnt")?.textContent || "", r.querySelector(".crew-ovr .crew-me")?.textContent.trim() || ""]), names: [...document.querySelectorAll("#crew .crew-wrow .crew-nm")].map((n) => n.textContent.trim()), right: document.querySelector("#crew .crew-head-me").textContent.trim(), add: document.querySelector("#crew-seat-add").textContent.trim(), side: document.querySelector("#crew-side")?.matches(":popover-open") || false, mode: document.querySelector('.crew-mode[aria-checked="true"]').textContent.trim() })`,
    { room, flow: steps(CLICK("#crew-chip"), "await wait(600)", `document.querySelector('.crew-wrow[data-worker="codex"] .crew-dot[data-k="2"]').click()`, `document.querySelector('.crew-wrow[data-worker="grok"] .crew-dot[data-k="1"]').click()`, CLICK('.crew-wrow[data-worker="codex"] .crew-ovr .crew-me'), "await wait(500)"), wait: 4600 });
  assert.deepEqual(seen.heads, ["Combos", "Lead", "Workers"]);
  assert.deepEqual(seen.combos, ["Full crew", "Research ×3", "Build and review"]);
  assert.equal(seen.lead, "Big 2 · Claude", "the lead is named by its model, then by the app it runs in");
  assert.deepEqual(seen.rows, [["codex", "2", "×2", "Any work"], ["grok", "0", "", ""]]);
  assert.deepEqual([seen.names, seen.right, seen.add], [["Auto · Codex", "Grok"], "Role · effort", "Add a model"], "a seat that works is named by its model and its app; an app at ×0 by its name");
  assert.deepEqual([seen.side, seen.mode], [true, "Swarm"]);
  const saved = (await s.get("/api/state")).body.rooms.find((r) => r.id === room);
  assert.deepEqual([saved.lead, saved.workerConfig.codex.count, saved.workerConfig.grok.count], ["claude", 2, 0]);
});

test("Save names your own combo; a new lead leaves the old lead working ×1", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { one: true, lead: "claude", to: ["claude"], workerConfig: { codex: { count: 0 }, grok: { count: 0 } } });
  const named = await open(`({ field: window.__field, combos: [...document.querySelectorAll("#crew .crew-combo")].map((c) => c.textContent.trim()), mode: ${MODE} })`,
    { room, flow: steps(CLICK("#crew-chip"), "await wait(600)", CLICK("#crew-combo-save"), 'window.__field = document.querySelector("#crew .crew-combo-name").placeholder', TYPE("Night shift", "#crew .crew-combo-name"), ENTER({}, "#crew .crew-combo-name"), "await wait(800)"), wait: 4200 });
  assert.deepEqual([named.field, named.combos.includes("Night shift"), named.mode], ["Name this combo", true, "Swarm"]);
  const rows = await open(`[...document.querySelectorAll("#crew .crew-wrow")].map((r) => [r.dataset.worker, r.querySelector(".crew-cnt")?.textContent || ""])`,
    { room, flow: steps(CLICK("#crew-chip"), "await wait(600)", CLICK("#crew-lead-pick"), "await wait(400)", CLICK('#crew-side .crew-row[data-key="from:codex:auto"]'), "await wait(700)"), wait: 4200 });
  assert.deepEqual(rows.find(([id]) => id === "claude"), ["claude", "×1"]);
  assert.equal((await s.get("/api/state")).body.rooms.find((r) => r.id === room).lead, "codex");
});

test("an applied combo names the chip until a count changes (→ on the focused dots); it never changes the mode", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { one: true, lead: "claude", to: ["claude"] });
  const seen = await open(`({ clicked: window.__clicked, named: window.__named, after: ${CHIP}, mode: ${MODE} })`,
    { room, flow: steps(CLICK("#crew-chip"), "await wait(600)", 'const c = [...document.querySelectorAll("#crew .crew-combo")][1]; window.__clicked = c.textContent.trim(); c.click()', "await wait(600)", `window.__named = ${CHIP}`, 'const d = document.querySelector(\'.crew-wrow[data-worker="grok"] .crew-dots\'); d.focus(); d.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }))', "await wait(400)"), wait: 4600 });
  assert.equal(seen.named, seen.clicked);
  assert.match(seen.after, /^Claude leads · \d+ workers?$/);
  assert.equal(seen.mode, "Swarm");
});

test("a seat's role, model and effort open 8 px right of the picker, 320 wide; both stay over the box's glass; the lead's effort opens '{Lead} leads'", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { one: true, lead: "claude", to: ["claude"], workerConfig: { codex: { count: 2 }, grok: { count: 0 } } });
  const PLACED = `(() => { const c = document.querySelector("#crew").getBoundingClientRect(), d = document.querySelector("#crew-side").getBoundingClientRect(), g = document.querySelector("#desk .surface").getBoundingClientRect(); return { beside: Math.abs(d.left - c.right - 8) <= 1, inside: d.right <= innerWidth - 8 + 1, width: Math.round(d.width), over: c.bottom <= g.top - 7 && d.bottom <= g.top - 7, frame: getComputedStyle(document.querySelector("#crew-side")).borderTopWidth, title: document.querySelector("#crew-side .crew-title")?.textContent.trim() }; })()`;
  const worker = await open(PLACED, { room, size: "1440x900", wait: 3200, flow: steps(CLICK("#crew-chip"), "await wait(600)", CLICK('.crew-wrow[data-worker="codex"] .crew-ovr .crew-me'), "await wait(500)") });
  assert.deepEqual(worker, { beside: true, inside: true, width: 320, over: true, frame: "0px", title: "Auto · Codex ×2" });
  const lead = await open(PLACED, { room, size: "1440x900", wait: 3200, flow: steps(CLICK("#crew-chip"), "await wait(600)", CLICK("#crew-lead-effort"), "await wait(500)") });
  assert.equal(lead.title, "Claude leads");
});

const SEAT = (key) => `[...document.querySelectorAll("#crew .crew-wrow")].find((r) => r.dataset.worker === ${JSON.stringify(key)})`;
const ROWS = `[...document.querySelectorAll("#crew .crew-wrow")].map((r) => [r.dataset.worker, r.querySelector(".crew-nm").textContent.trim(), r.querySelector(".crew-cnt")?.textContent || "", r.querySelector(".crew-ovr .crew-me")?.textContent.trim() || ""])`;

test("Add a model: every model stands under the app it runs in, and is found by its name; the lead's own app takes a seat, with a role; all of it is saved with the chat", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { one: true, lead: "claude", to: ["claude"] });
  const seen = await open(`({ from: window.__from, found: window.__found, rows: ${ROWS}, title: document.querySelector("#crew-side .crew-title")?.textContent.trim() || "", role: [...document.querySelectorAll('#crew-side .crew-role[aria-checked="true"]')].map((n) => n.textContent.trim()), roles: [...document.querySelectorAll("#crew-side .crew-role")].map((n) => n.textContent.trim()), chip: ${CHIP} })`,
    { room, wait: 6800, flow: steps(
      CLICK("#crew-chip"), "await wait(300)",
      CLICK("#crew-seat-add"), "await wait(300)",
      'window.__from = [...document.querySelectorAll("#crew-side .crew-from")].map((n) => n.textContent.trim())',
      TYPE("small", "#crew-side .crew-find"),
      'window.__found = [...document.querySelectorAll("#crew-side .crew-row")].map((n) => n.dataset.key)',
      CLICK('#crew-side .crew-row[data-key="from:claude:small"]'),
      `${SEAT("claude+small")}.querySelector(".crew-ovr .crew-me").click()`,
      CLICK('#crew-side .crew-role[data-role="Builder"]'),
    ) });
  assert.deepEqual(seen.from, ["Claude", "Codex", "Grok"], "every app, in its own order");
  assert.deepEqual(seen.found, ["from:claude:small", "from:codex:small"], "a name finds the model in every app that has it");
  assert.deepEqual(seen.rows, [["claude+small", "Small 1 · Claude", "×1", "Builder"], ["codex", "Auto · Codex", "×1", "Any work"], ["grok", "Auto · Grok", "×1", "Any work"]], "the lead's own app works beside the lead");
  assert.deepEqual([seen.title, seen.role, seen.roles], ["Small 1 · Claude ×1", ["Builder"], ["Any work", "Builder", "Reviewer", "Research", "Writer", "Design"]]);
  assert.equal(seen.chip, "Claude leads · 3 workers");
  const saved = (await s.get("/api/state")).body.rooms.find((r) => r.id === room);
  assert.deepEqual(saved.extraSeats, [{ agent: "claude", model: "small", effort: "", role: "Builder", count: 1 }]);
});

test("the lead is picked by its model, under the app it runs in; an extra seat set to ×0 is gone", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { mode: "swarm", swarmLead: "claude", extraSeats: [{ agent: "claude", model: "small", count: 1 }] });
  const seen = await open(`({ before: window.__before, gone: window.__gone, checked: window.__checked, lead: document.querySelector("#crew-lead-pick").textContent.trim(), rows: ${ROWS}.map((row) => row.slice(0, 3)), side: document.querySelector("#crew-side")?.matches(":popover-open") || false })`,
    { room, wait: 6400, flow: steps(
      CLICK("#crew-chip"), "await wait(300)",
      'window.__before = [...document.querySelectorAll("#crew .crew-wrow")].map((r) => r.dataset.worker)',
      `${SEAT("claude+small")}.querySelector('.crew-dot[data-k="1"]').click()`,
      'window.__gone = [...document.querySelectorAll("#crew .crew-wrow")].map((r) => r.dataset.worker)',
      CLICK("#crew-lead-pick"), "await wait(300)",
      'window.__checked = document.querySelector(\'#crew-side .crew-row[aria-checked="true"]\')?.dataset.key || ""',
      CLICK('#crew-side .crew-row[data-key="from:codex:small"]'),
    ) });
  assert.deepEqual([seen.before, seen.gone], [["claude+small", "codex", "grok"], ["codex", "grok"]], "a click on its only lit dot takes an extra seat away");
  assert.equal(seen.checked, "from:claude:auto", "the chooser marks the lead's model");
  assert.deepEqual([seen.lead, seen.side], ["Small 1 · Codex", false]);
  assert.deepEqual(seen.rows, [["claude", "Auto · Claude", "×1"], ["grok", "Auto · Grok", "×1"]], "the old lead works ×1, and the new lead has no row of its own");
  const saved = (await s.get("/api/state")).body.rooms.find((r) => r.id === room);
  assert.deepEqual([saved.lead, saved.picks.codex.model, saved.extraSeats], ["codex", "small", undefined]);
});

test("a worker's answer wears the role of its seat ('Builder · read'); with no role it says 'Worker'", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { mode: "swarm", swarmLead: "claude", extraSeats: [{ agent: "claude", model: "small", role: "Builder", count: 1 }] });
  await s.post(`/api/rooms/${room}/messages`, { text: "Plan it.", to: ["claude"] });
  await s.answerFrom(room, "claude");
  // The lead's own door for this chat, as the stand-in was handed it.
  // (A session that only read the list of models was handed no door: those lines are left out.)
  const env = s.lines(path.join(s.dir, "claude.jsonl")).flatMap((line) => (line.handed || []).filter((tool) => tool.name === "shared-memory")).map((door) => Object.fromEntries(door.env.map((one) => [one.name, one.value]))).findLast((one) => one.ABRACADABRA_ROOM === room && !one.ABRACADABRA_WORKER);
  const headers = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "Content-Type": "application/json", "X-Abracadabra-Agent": "claude", "X-Abracadabra-Room": room };
  const hand = (body) => fetch(`${s.base}/api/door/hive/delegate`, { method: "POST", headers, body: JSON.stringify(body) }).then((res) => res.json());
  const built = await hand({ agent: "claude", model: "small", task: "Build the page." });
  const checked = await hand({ agent: "codex", task: "Check the page." });
  const waited = await fetch(`${s.base}/api/door/hive/wait`, { method: "POST", headers, body: JSON.stringify({ ids: [built.id, checked.id], timeoutSeconds: 8 }) }).then((res) => res.json());
  assert.equal(waited.settled, true);
  const WORKERS = [["Claude", "Builder · read"], ["Codex", "Worker · read"]];
  if (hasClassic) {
    const seen = await open(`[...document.querySelectorAll(".take.is-delegation")].map((n) => [n.querySelector(".strip-name").textContent.trim(), n.querySelector(".delegation-tag").textContent.trim()])`, { room, classic: true, wait: 2600 });
    assert.deepEqual(seen.sort(), WORKERS);
  }
  const active = await open(`({
    rows: [...document.querySelectorAll(".run-head[aria-expanded=true]")].map(n => [n.querySelector(".run-who b").textContent.trim(), n.querySelector(".run-who small").textContent.trim()]),
    bodies: [...document.querySelectorAll(".run-body")].filter(node => node.textContent.trim()).length,
  })`, { room, flow: steps(
    CLICK('.runs-head[aria-expanded="false"]'),
    CLICK('.run-head[title="Build the page."]'),
    CLICK('.run-head[title="Check the page."]'),
  ) });
  assert.deepEqual(active.rows.sort(), WORKERS);
  assert.equal(active.bodies, 2);
});

test("Shared Memory displays Mount folder / Obsidian vault button and Obsidian badge for mounted vaults", async () => {
  const vault = path.join(s.userHome, "ObsidianBrain");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  fs.writeFileSync(path.join(vault, "strategy.md"), "# Strategy\nFocus on [[WebMCP]] distribution.\n");
  const mounted = (await s.post("/api/memory/mount", { folder: vault })).body.mounted;
  try {
    const seen = await open(
      `({
        mountBtn: document.querySelector(".mem-mount-row .btn")?.textContent.trim() || "",
        badges: [...document.querySelectorAll(".mem-badge")].map((n) => n.textContent.trim()),
        unmountBtns: document.querySelectorAll(".mem-unmount").length,
      })`,
      { flow: steps(CLICK("#settings-open"), CLICK("#memory-open")), wait: 2600 },
    );
    assert.equal(seen.mountBtn, "Mount folder / Obsidian vault");
    assert.deepEqual(seen.badges, ["Obsidian"]);
    assert.equal(seen.unmountBtns, 1);
  } finally {
    await s.post("/api/memory/unmount", { id: mounted.id });
  }
});

test("Studio Assets starts in this project, with cloud libraries available separately", async () => {
  const seen = await open(`({
    title: document.querySelector("#panel h2").textContent.trim(),
    selected: document.querySelector("#panel .asset-source option:checked").textContent,
    sources: [...document.querySelectorAll("#panel .asset-source option")].map(n => n.textContent),
    attach: document.querySelector("#panel .asset-browser .btn").textContent.trim(),
    refreshHidden: document.querySelector('#panel [aria-label="Refresh library"]').hidden,
  })`, { flow: steps(CLICK("#side-tabs [data-nav=studio]"), CLICK("#studio-library-open")) });
  assert.deepEqual([seen.title, seen.selected, seen.attach, seen.refreshHidden], ["Assets", "This project", "Attach files", true]);
  assert.ok(seen.sources.some(name => name.startsWith("Higgsfield")));
});

test("Classic Studio Library button opens the Higgsfield Library panel cleanly", { skip: NO_CLASSIC }, async () => {
  const seen = await open(
    `({
      title: document.querySelector("#panel h2")?.textContent || "",
      refreshBtn: document.querySelector("#panel .btn")?.textContent.trim() || "",
    })`,
    {
      classic: true,
      flow: steps(
        'document.querySelectorAll("#side-tabs [role=tab]")[2].click()',
        'document.querySelector("#studio-library-open").click()',
      ),
      wait: 2800,
    },
  );
  assert.equal(seen.title, "Higgsfield Library");
  assert.ok(seen.refreshBtn.length > 0);
});

test("Dynamic Sky preset sets live sky phase, Tools panel runs Markdown → X Thread, and Brief creates Project Notes & color icon", async () => {
  const seen = await open(
    `({
      wp: document.documentElement.dataset.wallpaper || "",
      skyPhase: document.documentElement.dataset.skyPhase || "",
      toolsDoor: ${rowWords("tools-open")},
      threadOut: window.__threadOut || "",
      noteTitle: document.querySelector("#project-notes-list b")?.textContent.trim() || "",
      crumbBadge: Boolean(document.querySelector("#crumb-project .proj-badge")),
      crumbText: document.querySelector("#crumb-project")?.textContent.trim() || "",
    })`,
    {
      flow: steps(
        CLICK("#settings-open"), CLICK("#look-open"),
        '[...document.querySelectorAll(".wp-swatch")].find((b) => b.textContent.trim() === "Dynamic Sky").click()',
        'document.querySelector("#tools-open").click()',
        'document.querySelector(\'[data-tool="builtin:thread-splitter"] .tool-meta\').click()',
        'const ta = document.querySelector(\'[data-tool="builtin:thread-splitter"] textarea\'); ta.value = "First point about building personal tools fast. ".repeat(7) + "\\n\\n" + "Second point about Liquid Glass calm UX. ".repeat(7); ta.dispatchEvent(new Event("input", { bubbles: true }))',
        'document.querySelector(\'[data-tool="builtin:thread-splitter"] .tool-run-btn\').click()',
        'window.__threadOut = document.querySelector(".tool-out pre")?.textContent || ""',
        CLICK("#settings-close"), CLICK("#crumb-project"),
        'document.querySelector("#proj-note-new").click()',
        'document.querySelector("#proj-note-title").value = "Design Manifesto"; document.querySelector("#proj-note-body").value = "Calm horizons, zero hairline clutter."; document.querySelector("#proj-note-save").click()',
        'document.querySelector(".proj-color-dot").click()',
      ),
      wait: 8900,
    },
  );

  const stateAfter = (await s.get("/api/state")).body;
  const activeProj = stateAfter.projects.find((p) => p.iconColor);
  assert.equal(seen.wp, "sky");
  assert.ok(["dawn", "day", "dusk", "night"].includes(seen.skyPhase), `got skyPhase=${seen.skyPhase}`);
  assert.match(seen.toolsDoor, /^Tools \d+ tools$/);
  assert.match(seen.threadOut, /^1\//);
  assert.equal(seen.noteTitle, "Design Manifesto");
  assert.equal(seen.crumbBadge, true, "color icon badge renders in top breadcrumb");
  assert.equal(seen.crumbText, activeProj?.name || "General", "color badge never pollutes breadcrumb textContent");
});

test("Settings names the Swarm lead and workers and opens the saved crews", async () => {
  const seen = await open(`({
    before: window.__before,
    after: ${rowWords("swarm-open")},
    title: document.querySelector("#settings-sheet[open] #settings-content h2").textContent,
    names: [...document.querySelectorAll("#settings-content .crew-item:has(.crew-badge) .crew-item-text b")].map(el => el.textContent),
  })`, { flow: steps(
    `window.__before = ${rowWords("swarm-open")}`, CLICK('.crew-mode[data-mode="swarm"]'),
    "await wait(600)", CLICK("#settings-open"), CLICK("#swarm-open"),
  ), wait: 3600 });
  assert.equal(seen.before, "Swarm Off");
  assert.match(seen.after, /^Swarm \w+ · \d+ workers?$/);
  assert.equal(seen.title, "Swarm crews");
  assert.deepEqual(seen.names, ["Full crew", "Research ×3", "Build and review"]);
});

test("Classic sidebar Swarm row opens the panel with runs and decisions only, and names the lead and its workers", { skip: NO_CLASSIC }, async () => {
  const seen = await open(`({ before: window.__before, after: document.querySelector("#swarm-open").innerText.replace(/\\s+/g, " ").trim(), title: document.querySelector("#panel h2")?.textContent, setup: document.querySelectorAll("#panel .swarm-combo, #swarm-enable-btn, #panel .dot-step, #panel select.swarm-select").length })`,
    { classic: true, flow: steps('window.__before = document.querySelector("#swarm-open").innerText.replace(/\\s+/g, " ").trim()', CLICK('.crew-mode[data-mode="swarm"]'), "await wait(600)", CLICK("#swarm-open")), wait: 3600 });
  assert.equal(seen.before, "Swarm Off");
  assert.match(seen.after, /^Swarm \w+ · \d+ workers?$/);
  assert.deepEqual([seen.title, seen.setup], ["Swarm", 0]);
});

test("Phone QR Bridge renders a scannable SVG, Chief opens cross-project chat and the guide dismisses", async () => {
  const seen = await open(
    `({
      qrSvg: window.__qrSvg || false,
      phoneDoorOn: window.__phoneDoorOn || "",
      chiefPill: window.__chiefPill || "",
      guideCount: window.__guideCount || 0,
      guideHiddenAfterDismiss: document.querySelector("#guide-open")?.hidden ?? false,
    })`,
    {
      flow: steps(
        CLICK("#settings-open"), CLICK("#phone-open"),
        'document.querySelector("#phone-toggle-btn").click()',
        'window.__qrSvg = Boolean(document.querySelector("#phone-qr-card svg"))',
        `window.__phoneDoorOn = ${rowWords("phone-open")}`,
        'document.querySelector("#phone-toggle-btn").click()',
        CLICK("#settings-close"),
        CLICK("#nav-chief"),
        'window.__chiefPill = document.querySelector("#crumb-project")?.innerText.trim() || ""',
        CLICK("#settings-open"),
        'document.querySelector("#guide-open").click()',
        'window.__guideCount = document.querySelectorAll("#guide-list .guide-item").length',
        'document.querySelector("#guide-dismiss").click()',
      ),
      wait: 8000,
    },
  );
  assert.equal(seen.qrSvg, true, "Phone panel renders crisp SVG QR code");
  assert.match(seen.phoneDoorOn, /^Phone Ready to scan/);
  assert.equal(seen.chiefPill, "All projects");
  assert.equal(seen.guideCount, 7);
  assert.equal(seen.guideHiddenAfterDismiss, true);
});

test("Classic Edit video opens the editor where the wall is", { skip: NO_CLASSIC }, async () => {
  const editing = await open('document.querySelector("#studio").classList.contains("is-editing")', {
    classic: true,
    flow: steps('document.querySelectorAll("#side-tabs [role=tab]")[2].click()', CLICK("#studio-video-open")),
  });
  assert.equal(editing, true, "Edit video opens the editor where the wall is (tests/page/studio-editor.test.mjs)");
});
