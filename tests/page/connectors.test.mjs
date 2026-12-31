// Connect once, on the page: the Agents panel has a third part, Connectors. It lists the connectors your agent
// programs already have, says for each who would get it, and has one switch per connector that can be shared.
// Nothing is on until you switch it on, and the page never shows a key.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents and stand-in settings files: your real ones play no part.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
const SECRETS = ["secret-weather-key", "secret-header-value", "secret-in-the-address"];

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      fakeAgent("claude", path.join(dir, "claude.jsonl"), { online: true }),
      fakeAgent("codex", path.join(dir, "codex.jsonl"), { online: true }),
      fakeAgent("grok", path.join(dir, "grok.jsonl")),
    ],
    prepare: ({ userHome }) => {
      fs.writeFileSync(
        path.join(userHome, ".claude.json"),
        JSON.stringify({
          mcpServers: {
            weather: { command: "node", args: ["weather.js"], env: { WEATHER_KEY: "secret-weather-key" } },
            "notes-online": { type: "http", url: "https://notes.example/mcp?token=secret-in-the-address", headers: { Authorization: "Bearer secret-header-value" } },
            "signs-in": { type: "http", url: "https://sign.example/mcp" },
          },
        }),
      );
      fs.mkdirSync(path.join(userHome, ".codex"), { recursive: true });
      fs.writeFileSync(path.join(userHome, ".codex/config.toml"), ["[mcp_servers.weather]", 'command = "node"', 'args = ["weather.js"]', "", "[mcp_servers.repl]", 'command = "node_repl"', "", "[mcp_servers.repl.env]", 'CODEX_HOME = "/Users/you/.codex"'].join("\n"));
    },
  });
});

after(async () => {
  await s?.stop();
});

/** Things done in the page one after the other, each a moment after the one before. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const page = async (read, { flow = "", wait } = {}) => watchPage(`${s.base}/`, { first: flow, open: wait ?? (flow ? 2200 : 800), read, dir: s.dir });
const openAgents = 'document.querySelector(".buddies-head").click()';
const openConnections = 'document.querySelector("#settings-sheet[open] #settings-connections").click()';
const openSharing = 'document.querySelector("#settings-sheet[open] #settings-content .ct-device").click()';
const toThePart = [openAgents, openConnections, openSharing, "await wait(600)"];
const sharing = "#settings-sheet[open] #settings-content .ct-detail[open]";
const ROWS = `[...document.querySelectorAll("${sharing} .connector")].map((row) => ({
  name: row.querySelector(".connector-name b").textContent.trim(),
  kind: row.querySelector(".connector-name small")?.textContent.trim() || "",
  from: row.querySelector(".connector-from")?.textContent.trim() || "",
  says: row.querySelector(".connector-says")?.textContent.replace(/\\s+/g, " ").trim() || "",
  on: row.querySelector("[role=switch]") ? row.querySelector("[role=switch]").getAttribute("aria-checked") : "no switch",
}))`;
const flip = (name) => `[...document.querySelectorAll("${sharing} .connector")].find((row) => row.querySelector(".connector-name b").textContent.trim() === ${JSON.stringify(name)}).querySelector("[role=switch]").click()`;

test("from Agents, Connections opens the sharing sheet for connectors on this Mac", async () => {
  const seen = await page(`({
    sections: [...document.querySelectorAll("#settings-sheet[open] :is(#settings-agents, #settings-connections)")]
      .filter(tab => tab.getClientRects().length).map(tab => [tab.textContent.trim(), tab.getAttribute("aria-current")]),
    title: document.querySelector("${sharing} #ct-title")?.textContent.trim(),
    showing: !!document.querySelector("${sharing} .connect-total")?.getClientRects().length
  })`, { flow: steps(...toThePart) });
  assert.deepEqual(seen, { sections: [["Agents", "false"], ["Connections", "true"]], title: "Connectors on this Mac", showing: true });
});

test("it lists every connector your programs have: what can be shared first, each with its kind and where it was found", async () => {
  const seen = await page(`({ rows: ${ROWS}, total: document.querySelector("${sharing} .connect-total")?.textContent.trim() || "" })`, { flow: steps(...toThePart) });
  assert.deepEqual(
    seen.rows.map((row) => [row.name, row.kind, row.from]),
    [
      ["weather", "Runs on this Mac", "Found in Claude Code and Codex"],
      ["notes-online", "Online · notes.example", "Found in Claude Code"],
      ["signs-in", "Online · sign.example", "Found in Claude Code"],
      ["repl", "Runs on this Mac", "Found in Codex"],
    ],
  );
  assert.equal(seen.total, "4 connectors found in your programs. 2 can be shared. Nothing is shared until you switch it on.");
});

test("before you switch one on, its row says who would get it, who has it already and who cannot take it", async () => {
  // Start every agent once: an agent says what it can take when its program starts.
  for (const agent of ["claude", "codex", "grok"]) {
    const room = await s.newRoom();
    await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: [agent] });
    await s.answerFrom(room, agent);
  }
  const rows = Object.fromEntries((await page(ROWS, { flow: steps(...toThePart) })).map((row) => [row.name, row]));
  assert.deepEqual([rows.weather.on, rows.weather.says], ["false", "Would go to Grok. Claude and Codex have it already."]);
  assert.deepEqual([rows["notes-online"].on, rows["notes-online"].says], ["false", "Would go to Codex. Claude has it already. Grok cannot take a connector that is online."]);
});

test("what cannot be shared has no switch and says why", async () => {
  const rows = Object.fromEntries((await page(ROWS, { flow: steps(...toThePart) })).map((row) => [row.name, row]));
  assert.equal(rows["signs-in"].on, "no switch");
  assert.match(rows["signs-in"].says, /signs in by itself/);
  assert.equal(rows.repl.on, "no switch");
  assert.match(rows.repl.says, /part of Codex itself/);
});

test("a click on the switch turns a connector on: it says so, it is kept, and it says from when it applies", async () => {
  try {
    const seen = await page(`({ rows: ${ROWS}, note: document.querySelector("${sharing} .connect-note")?.textContent.trim() || "" })`, { flow: steps(...toThePart, flip("weather"), "await wait(600)"), wait: 3200 });
    const row = seen.rows.find((item) => item.name === "weather");
    assert.deepEqual([row.on, row.says], ["true", "Goes to Grok. Claude and Codex have it already."]);
    assert.equal(seen.note, "It applies to chats you start from now on.");
    assert.deepEqual((await s.get("/api/connectors")).body.connectors.filter((item) => item.on).map((item) => item.name), ["weather"]);
    // Still on when the panel is opened again.
    const again = await page(ROWS, { flow: steps(...toThePart) });
    assert.equal(again.find((item) => item.name === "weather").on, "true");
  } finally {
    await s.post("/api/connectors", { name: "weather", on: false });
  }
});

test("the page never shows a key, an address with a key in it, or what a connector is started with", async () => {
  const text = await page("document.body.innerText + document.body.innerHTML", { flow: steps(...toThePart) });
  for (const secret of SECRETS) assert.ok(!text.includes(secret), `"${secret}" must not be on the page`);
  assert.ok(!text.includes("weather.js"));
});

test("with no connectors in any program, the part says so", async () => {
  const bare = await startServer({ agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"))] });
  try {
    const seen = await watchPage(`${bare.base}/`, { first: steps(...toThePart), open: 2200, dir: bare.dir, read: `({ rows: document.querySelectorAll("${sharing} .connector").length, says: document.querySelector("${sharing} .connect-total")?.textContent.trim() || "" })` });
    assert.deepEqual(seen, { rows: 0, says: "No connectors were found in your programs." });
  } finally {
    await bare.stop();
  }
});
