// Exercise the desktop Studio in WebKit using a temporary home and local stand-ins.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeKie } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s, kie, project;
before(async () => {
  needsTheTool();
  kie = await fakeKie();
  s = await startServer({
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40 } },
    env: { KIE_API_KEY: "stand-in-key" },
    agents: dir => [fakeAgent("maker", path.join(dir, "maker.jsonl"))],
  });
  project = (await s.post("/api/projects", { name: "Harbour" })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "make page: Launch plan", to: ["maker"] });
  await s.answerFrom(room, "maker");
  await s.post("/api/projects", { name: "Orchard" });
  const { body: job } = await s.post("/api/studio-jobs", {
    project: project.id, kind: "picture", prompt: "A red kite over the pier", model: "nano-banana", shape: "4:5",
  });
  for (let i = 0; i < 300; i++) {
    const item = (await s.get("/api/studio")).body.jobs.find(j => j.id === job.id);
    if (item?.state === "done") return;
    if (item?.state === "failed") throw new Error("The local picture fixture failed");
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error("The local picture fixture timed out");
});
after(async () => {
  await s?.stop();
  kie?.stop();
});

async function gallery(flow) {
  async function run(check) {
    const q = selector => document.querySelector(selector);
    const all = selector => [...document.querySelectorAll(selector)];
    const until = async (label, ready) => {
      window.step = label;
      while (!ready()) await new Promise(resolve => setTimeout(resolve, 35));
    };
    const type = (selector, value) => {
      const input = q(selector);
      input.focus();
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    try {
      await until("open the requested project", () =>
        q("#studio:not([hidden]) #studio-project")?.textContent.trim() === "Harbour" &&
        q("#wall .tile.is-page") && q("#wall .tile.is-picture") && q("#make-input"));
      window.result = await check({ q, all, until, type });
      window.step = "done";
    } catch (err) { window.step += " / " + String(err); }
  }
  const page = await watchPage(s.base + "/?tab=studio&project=" + project.id, {
    dir: s.dir, open: 5200, first: "void (" + run + ")(" + flow + ")",
    read: "({step:window.step,result:window.result})",
  });
  assert.equal(page.step, "done");
  return page.result;
}

test("Studio opens the requested gallery, searches names and prompts, and clears with Escape", async () => {
  const result = await gallery(async ({ q, all, until, type }) => {
    const visible = () => all("#wall .tile").filter(tile => tile.getClientRects().length);
    const only = kind => visible().length === 1 && visible()[0].classList.contains("is-" + kind);
    const before = visible().length;
    type("#studio-search", "Launch plan");
    await until("match the page name", () => only("page"));
    // The generated filename is hyphenated. Spaces require a prompt match.
    type("#studio-search", "kite over the pier");
    await until("match the picture prompt", () => only("picture"));
    q("#studio-search").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await until("restore the entire wall", () => visible().length === 2);
    return { before, search: q("#studio-search").value, after: visible().length };
  });
  assert.deepEqual(result, { before: 2, search: "", after: 2 });
});

test("Using a reference keeps the prompt and picture in their project without ordering or uploading", async () => {
  const tasks = kie.tasks.size, uploads = kie.uploads.length;
  const result = await gallery(async ({ q, all, until, type }) => {
    const draft = () => ({ text: q("#make-input").value, images: all("#make-from img").length });
    const switchTo = async name => {
      all("#tree .studio-pick").find(btn => btn.querySelector(".chat-title").textContent.trim() === name).click();
      await until("switch to " + name, () => q("#studio-project").textContent.trim() === name);
    };
    type("#make-input", "Move the kite to the left");
    await until("reference action", () => q("#wall .tile.is-picture .studio-reference"));
    q("#wall .tile.is-picture .studio-reference").click();
    await until("attach the reference", () => q("#make-from:not([hidden]) img")?.naturalWidth > 0);
    const before = draft();
    await switchTo("Orchard");
    await until("empty second project", () => q("#wall .wall-empty"));
    const other = draft();
    await switchTo("Harbour");
    await until("restore project reference", () => q("#make-from:not([hidden]) img")?.naturalWidth > 0);
    return { before, other, after: draft() };
  });
  assert.deepEqual(result.before, { text: "Move the kite to the left", images: 1 });
  assert.deepEqual(result.other, { text: "", images: 0 });
  assert.deepEqual(result.after, result.before);
  assert.equal(kie.tasks.size, tasks);
  assert.equal(kie.uploads.length, uploads);
});

test("Templates is an explicit detour and Gallery restores the unsent prompt", async () => {
  const result = await gallery(async ({ q, all, until, type }) => {
    type("#make-input", "Try a wider crop");
    q("#studio-templates").click();
    const galleryButton = () => all(".sb-tools button").find(btn => btn.textContent.trim() === "Gallery");
    await until("open templates", () => q(".sb-head") && galleryButton());
    const view = () => new URL(location.href).searchParams.get("view");
    const templates = view();
    galleryButton().click();
    await until("return to the gallery", () => q("#studio:not([hidden]) #wall .tile.is-picture"));
    return { templates, returned: view() !== "directions", project: q("#studio-project").textContent.trim(), text: q("#make-input").value };
  });
  assert.deepEqual(result, { templates: "directions", returned: true, project: "Harbour", text: "Try a wider crop" });
});

test("Continue in chat passes an actual project reference and leaves generation unsent",async()=>{
  const tasks=kie.tasks.size, uploads=kie.uploads.length;
  const result=await gallery(async({q,until,type})=>{
    type("#make-input","Cut this to a 6 second product reveal");
    q("#wall .tile.is-picture .studio-reference").click();
    await until("ready to attach",()=>q("#make-from img")?.naturalWidth>0);
    q("#make-hand").click();
    await until("an unsent chat with media",()=>q("#input")?.value && q(".chip-pic img")?.naturalWidth>0);
    return q("#input").value;
  });
  assert.equal(result,"Cut this to a 6 second product reveal");
  assert.equal(kie.tasks.size,tasks);
  assert.equal(kie.uploads.length,uploads);
});

test("Regular gallery names sit below previews and arrow keys follow visible items without opening them", async () => {
  const result = await gallery(async ({ q, all }) => {
    const files = all("#wall .tile-open");
    const key = (target, key, options={}) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles:true, ...options }));
    const captions = files.map(open => {
      const card = open.closest(".tile");
      const name = card.querySelector(".studio-file");
      const preview = card.querySelector("img,.tile-page");
      return name.offsetHeight > 0 && open.getAttribute("aria-label").includes(name.textContent.trim()) &&
        name.getBoundingClientRect().top >= preview.getBoundingClientRect().bottom - 1;
    });
    files[0].focus();
    key(files[0], "ArrowRight");
    const next = document.activeElement === files[1];
    key(files[1], "ArrowLeft", {metaKey:true});
    const ignored = document.activeElement === files[1];
    key(files[1], "ArrowLeft");
    const back = document.activeElement === files[0];
    q("#wall .wall-row").style.maxWidth = "12rem";
    key(files[0], "ArrowDown");
    const down = document.activeElement === files[1];
    key(files[1], "ArrowUp");
    const up = document.activeElement === files[0];
    q("#studio-density").click();
    const compact = all("#wall .studio-file").every(n => !n.offsetHeight);
    return { captions, next, ignored, back, down, up, compact, preview:q("#viewer").open };
  });
  assert.deepEqual(result, {captions:[true,true], next:true, ignored:true, back:true, down:true, up:true, compact:true, preview:false});
});
