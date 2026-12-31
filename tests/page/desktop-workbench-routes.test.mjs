import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fakeAgent, root, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage, NO_CLASSIC } from "./window.mjs";

// Each WebKit window is local-only. All profiles, agent logs and project data
// belong to this disposable server, including native Socials autosaves.
const tmp = process.env.TMPDIR;
let s, project;
before(async () => {
  needsTheTool();
  process.env.TMPDIR = path.join(root, "build");
  s = await startServer({ agents: dir => [fakeAgent("codex", path.join(dir, "codex.jsonl"))] });
  project = (await s.post("/api/projects", { name: "Desktop routing fixture" })).body;
  assert.ok(project.id);
});
after(async () => {
  await s?.stop();
  if (tmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = tmp;
});

function page(route, flow, read, open = 2800) {
  async function run(exercise) {
    const wait = async (selector, text) => {
      window.step = text || selector;
      for (;;) {
        const node = [...document.querySelectorAll(selector)].find(el => !el.disabled && el.getClientRects().length &&
          (!text || el.textContent.trim() === text));
        if (node) return node;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
    };
    await exercise(wait);
  }
  return watchPage(s.base + route + "&project=" + encodeURIComponent(project.id), {
    dir:s.dir, open, first:"void (" + run + ")(" + flow + ")", read,
  });
}

test("Classic opens app connections and returns to the same project in the desktop Studio", { skip: NO_CLASSIC }, async () => {
  const result = await page("/classic/index.html?studio=classic&settings=connections", async wait => {
    await wait("#studio-connections-title", "Apps & tools");
    sessionStorage.setItem("route.classic", JSON.stringify({
      path:location.pathname, owner:document.querySelector(".sc-head p").textContent,
      project:(await wait("#studio-project")).textContent, entry:document.querySelector('script[type=module]').src,
    }));
    (await wait("[data-sc-close]")).click();
    (await wait("#return-workbench")).click();
  }, `({step:window.step, path:location.pathname, classic:JSON.parse(sessionStorage.getItem("route.classic")),
     tab:document.querySelector("#side-tabs [aria-selected=true] .nav-label")?.textContent,
     project:new URL(location.href).searchParams.get("project"),
     name:document.querySelector("#studio:not([hidden]) #studio-project")?.textContent,
     composer:!!document.querySelector("#make-input")?.getClientRects().length,
     workbench:!!document.querySelector("#workbench:not([hidden])")})`, 3600);
  assert.equal(result.path, "/", JSON.stringify(result));
  assert.equal(result.classic.path, "/classic/index.html");
  assert.equal(result.classic.entry, s.base + "/classic/app.js");
  assert.equal(result.classic.owner, project.name);
  assert.equal(result.classic.project, project.name);
  assert.equal(result.tab, "Studio");
  assert.equal(result.project, project.id);
  assert.equal(result.name, project.name);
  assert.equal(result.composer, true);
  assert.equal(result.workbench, false);
});

test("Settings opens the desktop Connections catalog and routes a real row to Agents", async () => {
  const result = await page("/?tab=chats", async wait => {
    await wait("#stage #input");
    (await wait("#settings-open")).click();
    (await wait("#settings-connections")).click();
    const agents = await wait('.ct-native[data-id="agents"]');
    await wait('.ct-provider[data-id="analytics"]');
    await wait('.ct-provider[data-id="canva"]');
    window.active = document.querySelector('.ct-provider[data-id="figma"]')?.dataset.id;
    window.previews = document.querySelectorAll(".ct-preview,.ct-mode").length;
    agents.click();
    await wait('#settings-content h2', 'Agents');
    window.step = "agents";
  }, `({step:window.step, active:window.active, previews:window.previews,
      section:document.querySelector("#settings-sheet[open] .settings-nav-item[aria-current=true]")?.dataset.section})`);
  assert.deepEqual(result, {step:"agents", active:"figma", previews:0, section:"agents"});
});

test("Socials opens approved copy as a native draft, with no delivery or publishing", async () => {
  const route = "/api/workbench/" + project.id;
  const read = async () => (await fetch(s.base + route, { headers:{ Cookie:s.pass } })).json();
  let work = await read();
  async function act(type, payload) {
    const saved = await s.post(route, {type, payload, version:work.version});
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    work = saved.body;
  }
  const text = "An approved direction.\n\nKeep this copy in drafts.";
  await act("revise", {direction:"A", headline:"Test the shorter opening", shape:"4:5"});
  await act("approve", {id:work.selected});
  await act("draft", {revision:work.selected, network:"linkedin", text});
  const result = await page("/?tab=socials&view=review", async wait => {
    const open = await wait("#wb-content button", "Open social draft");
    window.simulation = document.querySelector("#wb-content").innerText.includes("Simulate delivery");
    open.click();
    await wait("#post-input");
    window.step = "native";
  }, `({step:window.step, simulation:window.simulation, text:document.querySelector("#post-input")?.value,
     net:document.querySelector(".net-tab[aria-selected=true]")?.dataset.net,
     native:!!document.querySelector(".is-socials #post:not([hidden])")})`, 4200);
  assert.deepEqual(result, {step:"native", simulation:false, text, net:"linkedin", native:true});
  assert.deepEqual(await read(), work, "handoff does not record a simulated delivery");
  const {body:{posts}} = await s.get("/api/socials");
  assert.equal(posts.length, 1, "native autosave keeps one local draft");
  assert.equal(posts[0].where, "draft");
  assert.equal(posts[0].text, text);
  assert.equal(posts[0].for, "linkedin");
  assert.equal(posts[0].project, project.id);
  assert.equal(posts[0].media.length, 1);
  assert.equal(posts[0].media[0].kind, "picture");
  assert.equal((await s.get("/api/projects/" + project.id + "/made")).body.items.length,1);
  assert.deepEqual(posts[0].targets, []);
  assert.deepEqual(s.prompts(path.join(s.dir, "codex.jsonl")), []);
});
