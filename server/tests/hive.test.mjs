import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../store.mjs";
import { Hive } from "../hive.mjs";
import { Memory } from "../memory.mjs";
import { startServer, fakeAgent } from "./helpers.mjs";

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-hive-test-"));
}

test("Hive blackboard persists goals/decisions, generates prompt digest, and recovers stale running delegations on restart", () => {
  const home = tmp();
  const store = new Store(home);
  const project = store.createProject("Launch");
  const room = store.createRoom({ project: project.id, name: "Launch Plan", to: ["claude"], one: true, lead: "claude" });
  const events = [];
  const dispatched = [];
  const roster = () => [
    { id: "claude", name: "Claude", status: "ready", busy: 0, modelLabel: "Sonnet 5.5", effort: "high", plan: { lines: [{ label: "5h limit", left: 82 }] }, about: "Claude" },
    { id: "codex", name: "Codex", status: "ready", busy: 0, modelLabel: "GPT-6", effort: "medium", plan: { lines: [{ label: "5h limit", left: 95 }] }, about: "Codex" },
    { id: "grok", name: "Grok", status: "ready", busy: 0, modelLabel: "Grok 4", effort: "medium", plan: null, about: "Grok" },
  ];

  const hive1 = new Hive({
    store,
    roster,
    emit: (t, d) => events.push([t, d]),
    dispatch: (req) => dispatched.push(req),
    halt: () => true,
    isTurnActive: () => true,
    activeTurn: () => ({ round: "r1", delegation: null }),
    wakeLead: () => {},
  });

  hive1.setGoal(room.id, "Ship v2 orchestrator without breaking Socials");
  const saved = hive1.writeEntry(room.id, { key: "boundary", title: "Zero Socials edits", body: "Leave server/socials*.mjs untouched while Fable works on it.", kind: "decision", by: "Claude" });
  assert.equal(saved.entry.key, "boundary");

  // Upserting same key updates in place rather than duplicating.
  hive1.writeEntry(room.id, { key: "boundary", title: "Zero Socials edits", body: "Confirmed: isolate in abracadabra-hive.", kind: "decision", by: "Claude" });
  assert.equal(hive1.view(room.id).entries.length, 1);
  assert.match(hive1.digest(room.id), /Zero Socials edits/);

  // Dispatch one running delegation, then simulate server restart.
  const del = hive1.delegate({ id: "claude", name: "Claude" }, room, { agent: "codex", task: "Audit server routes", mode: "read" });
  assert.equal(del.status, "running");
  assert.equal(dispatched.length, 1);

  const hive2 = new Hive({
    store,
    roster,
    emit: () => {},
    dispatch: () => {},
    halt: () => true,
    isTurnActive: () => false,
    activeTurn: () => null,
    wakeLead: () => {},
  });
  const recovered = hive2.view(room.id);
  assert.equal(recovered.goal, "Ship v2 orchestrator without breaking Socials");
  assert.equal(recovered.entries.length, 1);
  assert.equal(recovered.delegations[0].status, "stopped");
  assert.match(recovered.delegations[0].error, /restarted/i);
});

test("Hive enforces parallel read workers, exclusive project write-lock, recursion guard, and auto-wakes Lead on batch finish", async () => {
  const home = tmp();
  const store = new Store(home);
  const project = store.createProject("Engine");
  const room = store.createRoom({ project: project.id, name: "Swarm", to: ["claude"], lead: "claude" });

  let leadActive = true;
  let callerTurn = { round: "round-1", delegation: null };
  const woken = [];
  const roster = () => [
    { id: "claude", name: "Claude", status: "ready", busy: 0, modelLabel: "Sonnet", effort: "high", plan: null, about: "" },
    { id: "codex", name: "Codex", status: "ready", busy: 0, modelLabel: "Codex", effort: "medium", plan: null, about: "" },
    { id: "grok", name: "Grok", status: "ready", busy: 0, modelLabel: "Grok", effort: "medium", plan: null, about: "" },
    { id: "hermes", name: "Hermes", status: "sign-in", busy: 0, modelLabel: "", effort: "", plan: null, about: "" },
  ];

  const hive = new Hive({
    store,
    roster,
    emit: () => {},
    dispatch: () => {},
    halt: () => true,
    isTurnActive: (_r, id) => id === "claude" && leadActive,
    activeTurn: () => callerTurn,
    wakeLead: (payload) => woken.push(payload),
    maxWaitMs: 2000,
  });

  // Self-delegation & offline agent rejected cleanly.
  assert.throws(() => hive.delegate({ id: "claude", name: "Claude" }, room, { agent: "claude", task: "x" }), /yourself/i);
  assert.throws(() => hive.delegate({ id: "claude", name: "Claude" }, room, { agent: "hermes", task: "x" }), /not ready/i);

  // Worker turns cannot recursively delegate.
  callerTurn = { round: "round-1", delegation: { id: "d999" } };
  assert.throws(() => hive.delegate({ id: "codex", name: "Codex" }, room, { agent: "grok", task: "sub" }), /recursively/i);
  callerTurn = { round: "round-1", delegation: null };

  // Launch 1 write worker (Codex) + 1 parallel read worker (Grok).
  const w1 = hive.delegate({ id: "claude", name: "Claude" }, room, { agent: "codex", task: "Edit server/foo.mjs", mode: "write" });
  const w2 = hive.delegate({ id: "claude", name: "Claude" }, room, { agent: "grok", task: "Check X sentiment", mode: "read" });
  assert.equal(hive.agents(room.id, "claude").writeLock.agent, "codex");

  // Second write worker on same project is refused while Codex holds write lock.
  const room2 = store.createRoom({ project: project.id, name: "Other chat", to: ["claude"], lead: "claude" });
  assert.throws(
    () => hive.delegate({ id: "claude", name: "Claude" }, room2, { agent: "grok", task: "Also edit files", mode: "write" }),
    /write lock/i,
  );

  // Lead finishes its own turn while workers are still running.
  leadActive = false;

  // Bounded hive_wait wakes immediately when workers settle.
  const waiting = hive.wait(room.id, { ids: [w1.id, w2.id], timeoutSeconds: 2 });
  setTimeout(() => {
    hive.finish(room.id, w1.id, { text: "Updated server/foo.mjs and tests pass.", files: ["~/proj/server/foo.mjs"], ms: 1200 });
    // Only 1 of 2 finished: Lead must NOT wake yet, write lock MUST be released now.
    assert.equal(woken.length, 0);
    assert.equal(hive.agents(room.id, "claude").writeLock, null);
    hive.finish(room.id, w2.id, { text: "Sentiment is bullish on WebMCP.", ms: 1400 });
  }, 30);

  const waited = await waiting;
  assert.equal(waited.settled, true);
  assert.equal(waited.delegations.length, 2);
  // Once all workers settled while Lead was idle, Lead auto-woke exactly once with both results.
  assert.equal(woken.length, 1);
  assert.equal(woken[0].leadId, "claude");
  assert.equal(woken[0].batch.length, 2);
});

test("Memory v2 mounts Obsidian vaults recursively, skips hidden/.git dirs, and ranks via BM25 + wikilinks", () => {
  const home = tmp();
  const userHome = tmp();
  const vault = path.join(userHome, "ObsidianVault");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  fs.mkdirSync(path.join(vault, ".git"), { recursive: true });
  fs.mkdirSync(path.join(vault, "gtm/playbooks"), { recursive: true });
  fs.writeFileSync(path.join(vault, ".git/ignored.md"), "# Secret git note\nnever index this");
  fs.writeFileSync(path.join(vault, "gtm/playbooks/outbound.md"), "# Outbound Engine\nUse [[Clay]] and [[WebMCP]] signals for cold outreach personalization.\n");
  fs.writeFileSync(path.join(vault, "gtm/general.md"), "# Random Notes\nSome general words about marketing and signals.\n");

  const mem = new Memory({ home, userHome });
  assert.throws(() => mem.mount(userHome), /entire home drive/i);

  const mounted = mem.mount(vault);
  assert.equal(mounted.obsidian, true);
  const overview = mem.overview();
  assert.equal(overview.notes, 2);
  const source = overview.sources.find((s) => s.id === mounted.id);
  assert.equal(source.on, true);
  assert.equal(source.obsidian, true);
  assert.equal(source.custom, true);

  // Prefix-stem + wikilink BM25 puts outbound.md first.
  const hits = mem.search("outbound personalization Clay");
  assert.ok(hits.length >= 1);
  assert.match(hits[0].id, /gtm\/playbooks\/outbound$/);

  // Persists across restart and unmounts cleanly without deleting files.
  const mem2 = new Memory({ home, userHome });
  assert.equal(mem2.overview().notes, 2);
  mem2.unmount(mounted.id);
  assert.equal(mem2.overview().notes, 0);
  assert.ok(fs.existsSync(path.join(vault, "gtm/playbooks/outbound.md")));
});


test("Live server wires Hive door, workspace status, two-way socials_draft, Obsidian vault mount, and wallpaper upload", async () => {
  const s = await startServer({
    agents: (dir) => [
      fakeAgent("claude", path.join(dir, "claude.jsonl")),
      fakeAgent("codex", path.join(dir, "codex.jsonl")),
    ],
  });
  try {
    // 1. Set room Lead + blackboard goal + decision via HTTP
    const updated = await s.post(`/api/rooms/${s.room}`, { one: true, lead: "claude", to: ["claude"] });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.lead, "claude");

    const goalRes = await s.post(`/api/rooms/${s.room}/hive/goal`, { goal: "Ship GTM campaign" });
    assert.equal(goalRes.status, 200);
    assert.equal(goalRes.body.goal, "Ship GTM campaign");

    const entryRes = await s.post(`/api/rooms/${s.room}/hive/entry`, { title: "Use Dusk glass", body: "Keep readability above 4.5:1", kind: "decision" });
    assert.equal(entryRes.status, 200);
    assert.equal(entryRes.body.entry.title, "Use Dusk glass");

    // 2. Obtain Claude's real door pass by sending one hello turn in this room
    await s.post(`/api/rooms/${s.room}/messages`, { text: "Ready.", to: ["claude"] });
    await s.answerFrom(s.room, "claude");
    const door = s.lines(path.join(s.dir, "claude.jsonl")).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
    const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
    const doorHeaders = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "Content-Type": "application/json", "X-Abracadabra-Agent": "claude", "X-Abracadabra-Room": s.room };

    const agentsRes = await fetch(`${s.base}/api/door/hive/agents`, { headers: doorHeaders });
    assert.equal(agentsRes.status, 200);
    const agentsBody = await agentsRes.json();
    assert.equal(agentsBody.agents.length, 2);

    // 3. Multi-dot parallel slots + per-worker model/effort overrides + Saved Swarm Combos + zero-truncation hive_result
    await s.post(`/api/rooms/${s.room}`, { workerConfig: { codex: { count: 0 } } });
    const blockedDel = await fetch(`${s.base}/api/door/hive/delegate`, {
      method: "POST",
      headers: doorHeaders,
      body: JSON.stringify({ agent: "codex", task: "Should be blocked", mode: "read" }),
    });
    assert.equal(blockedDel.status, 403);

    // Enable 2 parallel Codex dots and pin a specific model/effort, plus verify Lead can override when not pinned.
    await s.post(`/api/rooms/${s.room}`, { workers: null, workerConfig: { codex: { count: 2, model: "small", effort: "high" } } });

    const [del1, del2] = await Promise.all([
      fetch(`${s.base}/api/door/hive/delegate`, {
        method: "POST",
        headers: doorHeaders,
        body: JSON.stringify({ agent: "codex", task: "Dot 1: audit pricing", mode: "read", model: "big" }),
      }).then((r) => r.json()),
      fetch(`${s.base}/api/door/hive/delegate`, {
        method: "POST",
        headers: doorHeaders,
        body: JSON.stringify({ agent: "codex", task: "Dot 2: audit onboarding", mode: "read" }),
      }).then((r) => r.json()),
    ]);
    assert.equal(del1.status, "running");
    assert.equal(del2.status, "running");
    assert.equal(del1.slot, 1);
    assert.equal(del2.slot, 2);
    assert.equal(del1.model, "small", "user-pinned model overrides Lead suggestion");

    const waitRes = await fetch(`${s.base}/api/door/hive/wait`, {
      method: "POST",
      headers: doorHeaders,
      body: JSON.stringify({ ids: [del1.id, del2.id], timeoutSeconds: 8 }),
    });
    assert.equal(waitRes.status, 200);
    const waitBody = await waitRes.json();
    assert.equal(waitBody.settled, true);
    assert.equal(waitBody.delegations.length, 2);
    assert.equal(waitBody.delegations[0].status, "done");
    assert.equal(waitBody.delegations[1].status, "done");

    // Full untruncated result readable via hive_result
    const resultRes = await fetch(`${s.base}/api/door/hive/result?id=${encodeURIComponent(del1.id)}`, { headers: doorHeaders });
    assert.equal(resultRes.status, 200);
    const resultBody = await resultRes.json();
    assert.equal(resultBody.id, del1.id);
    assert.ok(resultBody.text.length > 0);
    assert.equal(resultBody.hasMore, false);

    // Saved Swarm Combos CRUD
    const combosGet = await s.get("/api/swarms");
    assert.equal(combosGet.status, 200);
    assert.ok(combosGet.body.combos.some((c) => c.id === "builtin:full-crew"));
    const comboSaved = await s.post("/api/swarms", { name: "GTM 2x Codex", lead: "claude", workerConfig: { codex: { count: 2, model: "small" } } });
    assert.equal(comboSaved.status, 200);
    assert.equal(comboSaved.body.combo.name, "GTM 2x Codex");
    const comboDel = await s.post("/api/swarms/delete", { id: comboSaved.body.combo.id });
    assert.equal(comboDel.status, 200);
    assert.ok(!comboDel.body.combos.some((c) => c.id === comboSaved.body.combo.id));

    // 4. Two-way workspace_status & socials_draft (creates a real draft without touching socials.mjs)
    const statusRes = await fetch(`${s.base}/api/door/workspace/status`, { headers: doorHeaders });
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.room.lead, "claude");
    assert.equal(statusBody.hive.goal, "Ship GTM campaign");

    const draftRes = await fetch(`${s.base}/api/door/workspace/socials-draft`, {
      method: "POST",
      headers: doorHeaders,
      body: JSON.stringify({ text: "Hive mode just drafted this directly from chat.", networks: ["x"] }),
    });
    assert.equal(draftRes.status, 200);
    const draftBody = await draftRes.json();
    assert.equal(draftBody.where, "draft");
    assert.match(draftBody.text, /Hive mode/);

    // 5. Mount & unmount an Obsidian vault via HTTP
    const vault = path.join(s.userHome, "MyVault");
    fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
    fs.writeFileSync(path.join(vault, "gtm.md"), "# GTM Notes\nTarget [[WebMCP]] developers.\n");
    const mountRes = await s.post("/api/memory/mount", { folder: vault });
    assert.equal(mountRes.status, 200);
    assert.equal(mountRes.body.mounted.obsidian, true);
    const searchRes = await s.get("/api/memory/search?q=WebMCP");
    assert.equal(searchRes.body.hits.length, 1);
    const unmountRes = await s.post("/api/memory/unmount", { id: mountRes.body.mounted.id });
    assert.equal(unmountRes.status, 200);
    assert.equal(unmountRes.body.notes, 0);

    // 6. Wallpaper upload (PNG magic header accepted, garbage rejected, GET serves it, clear removes it)
    const homePage = await fetch(`${s.base}/`);
    const cookie = (homePage.headers.get("set-cookie") || "").split(";")[0];
    const upHeaders = { "Content-Type": "application/octet-stream", Cookie: cookie };
    const badRes = await fetch(`${s.base}/api/wallpaper`, { method: "POST", headers: upHeaders, body: Buffer.from("not-an-image") });
    assert.equal(badRes.status, 400);

    const png1x1 = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const upRes = await fetch(`${s.base}/api/wallpaper`, { method: "POST", headers: upHeaders, body: png1x1 });
    assert.equal(upRes.status, 200);
    const getWp = await fetch(`${s.base}/api/wallpaper`);
    assert.equal(getWp.status, 200);
    assert.equal(getWp.headers.get("content-type"), "image/png");
    const clearWp = await s.post("/api/wallpaper/clear", {});
    assert.equal(clearWp.status, 200);
    const goneWp = await fetch(`${s.base}/api/wallpaper`);
    assert.equal(goneWp.status, 404);

    // 7. Personal Self-Built Tools (built-ins + MCP door create/run + locked HTML micro-app UI + remove)
    const toolsList = await s.get("/api/tools");
    assert.equal(toolsList.status, 200);
    assert.ok(toolsList.body.tools.some((t) => t.id === "builtin:thread-splitter"));
    assert.ok(toolsList.body.tools.some((t) => t.id === "builtin:video-trim"));

    const project = (await s.get("/api/state")).body.rooms.find(r=>r.id===s.room).project;
    const splitRun = await s.post("/api/tools/run", {
      project,
      id: "builtin:thread-splitter",
      inputs: { text: `${"First paragraph about autonomous workflows. ".repeat(8)}\n\n${"Second paragraph about shipping personal micro-tools fast. ".repeat(6)}` },
    });
    assert.equal(splitRun.status, 200);
    assert.ok(splitRun.body.posts.length >= 2);
    assert.match(splitRun.body.posts[0], /^1\//);

    // Agent creates a custom Node script tool through the MCP door and runs it
    const doorTool = await fetch(`${s.base}/api/door/tools/create`, {
      method: "POST",
      headers: doorHeaders,
      body: JSON.stringify({
        name: "Word Counter",
        description: "Count words in any snippet",
        kind: "script",
        runtime: "node",
        inputs: [{ id: "text", label: "Text", type: "textarea" }],
        code: 'const data = JSON.parse(process.env.TOOL_INPUT || "{}"); const n = String(data.text || "").trim().split(/\\s+/).filter(Boolean).length; console.log(`Words: ${n}`);',
      }),
    }).then((r) => r.json());
    assert.equal(doorTool.id, "word-counter");

    const toolAccess = {id:doorTool.id,project,version:doorTool.version};
    const unapproved = await fetch(s.base+"/api/door/tools/run",{method:"POST",headers:doorHeaders,body:JSON.stringify(toolAccess)});
    assert.equal(unapproved.status,403);
    const proposal = await s.post("/api/tools/inspect",toolAccess);
    assert.equal(proposal.status,200);
    const approval = await s.post("/api/tools/approve",{...toolAccess,agents:true,current:doorTool.version,access:proposal.body.access});
    assert.equal(approval.status,200);

    const doorRun = await fetch(`${s.base}/api/door/tools/run`, {
      method: "POST",
      headers: doorHeaders,
      body: JSON.stringify({ id: "word-counter", version:doorTool.version, inputs: { text: "one two three four" } }),
    }).then((r) => r.json());
    assert.equal(doorRun.output, "Words: 4");

    // Interactive HTML micro-app tool served inside locked CSP sandbox
    const uiTool = await s.post("/api/tools", {
      project, name: "Mini Timer",
      kind: "ui",
      code: "<!doctype html><html><body><h1>Mini Timer</h1></body></html>",
    });
    assert.equal(uiTool.status, 200);
    const uiTarget = {project,id:"mini-timer",version:uiTool.body.tool.version};
    const uiReview = await s.post("/api/tools/inspect",uiTarget);
    const uiPermit = await s.post("/api/tools/approve",{...uiTarget,current:uiTarget.version,access:uiReview.body.access});
    assert.equal(uiPermit.status,200);
    const opened = await s.post("/api/tools/run",uiTarget);
    const uiRes = await fetch(s.base+opened.body.url,{headers:{Cookie:s.pass}});
    assert.equal(uiRes.status, 200);
    assert.match(uiRes.headers.get("content-security-policy") || "", /sandbox allow-scripts/);
    assert.doesNotMatch(uiRes.headers.get("content-security-policy"),/https:/);
    assert.match(await uiRes.text(), /Mini Timer/);

    assert.equal((await s.post("/api/tools/remove", { ...toolAccess,current:doorTool.version })).status, 200);
    assert.equal((await s.post("/api/tools/remove", { ...uiTarget,current:uiTarget.version })).status, 200);

    // 8. Project Notes (auto-indexed by Memory v2 BM25) + Custom Project Icons
    const projId = (await s.get("/api/state")).body.projects[0].id;
    const savedNote = await s.post(`/api/projects/${projId}/notes`, {
      title: "Launch Positioning",
      text: "Lead with zero-box Liquid Glass and personal micro-tools like Atlas Desk.",
    });
    assert.equal(savedNote.status, 200);
    assert.equal(savedNote.body.note.slug, "launch-positioning");

    // Immediately searchable in Shared Memory BM25 with zero manual toggle
    const noteSearch = await s.get("/api/memory/search?q=Atlas+Desk+positioning");
    assert.equal(noteSearch.status, 200);
    assert.ok(noteSearch.body.hits.some((h) => h.id.includes("project-notes:")));

    // Remove note cleanly
    const removedNote = await s.post(`/api/projects/${projId}/notes/remove`, { slug: "launch-positioning" });
    assert.equal(removedNote.status, 200);
    assert.equal(removedNote.body.notes.length, 0);

    // Custom project icon: color badge + PNG upload + clear
    const colorRes = await s.post(`/api/projects/${projId}/icon`, { color: "#D97757" });
    assert.equal(colorRes.status, 200);
    assert.equal(colorRes.body.iconColor, "#D97757");

    const iconUp = await fetch(`${s.base}/api/projects/${projId}/icon`, { method: "POST", headers: upHeaders, body: png1x1 });
    assert.equal(iconUp.status, 200);
    const iconData = await iconUp.json();
    assert.ok(iconData.icon);
    const iconGet = await fetch(`${s.base}/api/projects/${projId}/icon?v=${iconData.icon}`);
    assert.equal(iconGet.status, 200);
    assert.equal(iconGet.headers.get("content-type"), "image/png");

    const iconCleared = await s.post(`/api/projects/${projId}/icon/clear`, {});
    assert.equal(iconCleared.status, 200);
    assert.equal(iconCleared.body.icon, undefined);
    assert.equal((await fetch(`${s.base}/api/projects/${projId}/icon`)).status, 404);

    // 9. Phone QR Bridge security & pairing flow
    const phoneOff = await s.get("/api/phone");
    assert.equal(phoneOff.status, 200);
    assert.equal(phoneOff.body.enabled, false);

    const phoneOn = await s.post("/api/phone/start", { mode: "lan" });
    assert.equal(phoneOn.status, 200);
    assert.equal(phoneOn.body.enabled, true);
    assert.ok(phoneOn.body.bridgePort > 0);
    const code = (await s.post("/api/phone/pair")).body.pair;
    assert.match(code.svg, /^<svg /);
    const pairPath = new URL(code.url).pathname;
    const bridgeBase = `http://127.0.0.1:${phoneOn.body.bridgePort}`;

    // Unauthenticated phone requests must be 401 Locked (zero read or write access)
    assert.equal((await fetch(`${bridgeBase}/`)).status, 401);
    assert.equal((await fetch(`${bridgeBase}/api/state`)).status, 401);

    // Single-use pairing grants HttpOnly cookie & redirects to /
    const pairedRes = await fetch(`${bridgeBase}${pairPath}`, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0 (iPhone)" } });
    assert.equal(pairedRes.status, 302);
    const phoneCookie = (pairedRes.headers.get("set-cookie") || "").split(";")[0];
    assert.match(phoneCookie, /^abracadabra-phone=/);

    // Reusing the same pairing token is rejected (403)
    assert.equal((await fetch(`${bridgeBase}${pairPath}`, { redirect: "manual" })).status, 403);

    // Paired phone can read state & mutate normal API, but CANNOT mutate /api/phone admin controls
    const phoneStateRes = await fetch(`${bridgeBase}/api/state`, { headers: { Cookie: phoneCookie } });
    assert.equal(phoneStateRes.status, 200);
    const phoneAdminBlocked = await fetch(`${bridgeBase}/api/phone/stop`, { method: "POST", headers: { Cookie: phoneCookie, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(phoneAdminBlocked.status, 403);

    // Revoking device from Mac immediately revokes phone access
    const phoneWithDev = (await s.get("/api/phone")).body;
    assert.equal(phoneWithDev.devices.length, 1);
    assert.equal(phoneWithDev.devices[0].label, "iPhone");
    await s.post("/api/phone/revoke", { id: phoneWithDev.devices[0].id });
    assert.equal((await fetch(`${bridgeBase}/api/state`, { headers: { Cookie: phoneCookie } })).status, 401);
    assert.equal((await s.post("/api/phone/stop", {})).body.enabled, false);

    // 10. Cross-project Chief of Staff room + workspace_overview MCP door
    const chiefRes = await s.post("/api/chief", { to: ["claude"] });
    assert.equal(chiefRes.status, 200);
    assert.equal(chiefRes.body.chief, true);
    assert.equal(chiefRes.body.name, "Chief of Staff");
    // Calling again returns the same pinned Chief room
    const chiefAgain = await s.post("/api/chief", { to: ["claude"] });
    assert.equal(chiefAgain.body.id, chiefRes.body.id);

    const overviewRes = await fetch(`${s.base}/api/door/workspace/overview`, { headers: doorHeaders });
    assert.equal(overviewRes.status, 200);
    const overviewBody = await overviewRes.json();
    assert.ok(overviewBody.projects.length >= 1);
    assert.equal(typeof overviewBody.socials.drafts, "number");

    // 11. Studio Video Timeline Editor (real local ffmpeg concat + 9:16 + audio + libass captions)
    const { execFileSync } = await import("node:child_process");
    const projFolder = path.join(s.home, "projects", projId, "files", "studio");
    fs.mkdirSync(projFolder, { recursive: true });
    const clip1 = path.join(projFolder, "c1.mp4");
    const clip2 = path.join(projFolder, "c2.mp4");
    const bgAudio = path.join(projFolder, "bed.wav");
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=navy:s=320x240:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip1], { stdio: "ignore" });
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=darkred:s=320x240:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip2], { stdio: "ignore" });
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", bgAudio], { stdio: "ignore" });

    const mediaRes = await s.get(`/api/projects/${projId}/video/media`);
    assert.equal(mediaRes.status, 200);
    assert.ok(mediaRes.body.videos.length >= 2);
    assert.ok(mediaRes.body.sounds.length >= 1);

    const renderRes = await s.post(`/api/projects/${projId}/video/render`, {
      title: "wave2-test",
      aspect: "9:16",
      clips: [
        { file: "studio/c1.mp4", start: 0, end: 0.8 },
        { file: "studio/c2.mp4", start: 0, end: 0.8 },
      ],
      audio: { file: "studio/bed.wav", volume: 0.6 },
      captions: [{ start: 0.1, end: 1.4, text: "Ship fast with abracadabra" }],
    });
    assert.equal(renderRes.status, 200, JSON.stringify(renderRes.body));
    assert.equal(renderRes.body.width, 1080);
    assert.equal(renderRes.body.height, 1920);
    assert.ok(renderRes.body.duration >= 1.2);
    assert.ok(fs.existsSync(path.join(s.home, "projects", projId, "files", renderRes.body.file)));
  } finally {
    await s.stop();
  }
});

test("only the chat's lead hands out work, and only while the chat is in Swarm", () => {
  const store = new Store(tmp());
  const p = store.createProject("Roles");
  const hive = new Hive({ store, roster: () => ["claude", "codex", "grok"].map((id) => ({ id, name: id, status: "ready" })), emit() {}, dispatch() {}, halt: () => true, isTurnActive: () => false, activeTurn: () => null, wakeLead() {} });
  const swarm = store.createRoom({ project: p.id, to: ["claude"], one: true, lead: "claude" });
  assert.throws(() => hive.delegate({ id: "codex", name: "Codex" }, swarm, { agent: "grok", task: "x" }), /only this chat's lead/i);
  const plain = store.createRoom({ project: p.id, to: ["claude"], one: true });
  assert.throws(() => hive.delegate({ id: "claude", name: "Claude" }, plain, { agent: "grok", task: "x" }), /only this chat's lead/i);
  assert.equal(hive.delegate({ id: "claude", name: "Claude" }, swarm, { agent: "grok", task: "x" }).status, "running");
});

test("a lead that already has a session is told it leads, told once, and told when it stops", async () => {
  const s = await startServer({ agents: (dir) => ["claude", "codex"].map((id) => fakeAgent(id, path.join(dir, `${id}.jsonl`))) });
  try {
    const room = await s.newRoom();
    const log = path.join(s.dir, "claude.jsonl");
    const turn = async (text) => {
      await s.post(`/api/rooms/${room}/messages`, { text, to: ["claude"] });
      await s.answerFrom(room, "claude", count++);
      return s.prompts(log).at(-1).map((b) => b.text || "").join("\n");
    };
    let count = 0;
    await s.post(`/api/rooms/${room}`, { mode: "one", oneAgent: "claude" });
    await turn("Hello");
    await s.post(`/api/rooms/${room}`, { mode: "swarm", swarmLead: "claude" });
    const lead = await turn("Plan it");
    assert.match(lead, /Your role in this chat changed\./);
    assert.match(lead, /SWARM LEAD/);
    assert.doesNotMatch(await turn("Go on"), /Your role in this chat changed/);
    await s.post(`/api/rooms/${room}`, { mode: "one" });
    const after = await turn("Thanks");
    assert.match(after, /Your role in this chat changed\./);
    assert.match(after, /Answer for yourself/);
    assert.doesNotMatch(after, /SWARM LEAD/);
    const fresh = await s.newRoom();
    let n = 0; // a chat that starts in Swarm: its first prompt says it, the next one says nothing more
    await s.post(`/api/rooms/${fresh}`, { mode: "swarm", swarmLead: "claude" });
    const first = async (text) => {
      await s.post(`/api/rooms/${fresh}/messages`, { text, to: ["claude"] });
      await s.answerFrom(fresh, "claude", n++);
      return s.prompts(log).at(-1).map((b) => b.text || "").join("\n");
    };
    assert.match(await first("Start"), /SWARM LEAD/);
    assert.doesNotMatch(await first("Next"), /Your role in this chat changed/);
  } finally {
    await s.stop();
  }
});

test("the built-in combos are named in the house style", async () => {
  const s = await startServer({ agents: (dir) => ["claude", "codex", "grok"].map((id) => fakeAgent(id, path.join(dir, `${id}.jsonl`))) });
  try {
    for (let tries = 0; tries < 200 && !(await s.get("/api/state")).body.agents.every((a) => a.status === "ready"); tries++) await new Promise((done) => setTimeout(done, 50));
    const builtins = (await s.get("/api/swarms")).body.combos.filter((c) => c.builtin);
    assert.deepEqual(builtins.map((c) => c.name), ["Full crew", "Research ×3", "Build and review"]);
    assert.deepEqual(builtins.filter((c) => /\bdots?\b|&|\bsub\b/.test(c.about)), [], "their lines use the house words too");
  } finally {
    await s.stop();
  }
});
