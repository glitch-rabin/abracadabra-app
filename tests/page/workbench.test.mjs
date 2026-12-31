// WebKit + private server fixture. The actual sandbox stays closed to test data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { root, startServer } from "../../server/tests/helpers.mjs";
import { createWorkbench } from "../../server/workbench.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

async function fixture(t) {
  needsTheTool();
  // startServer creates and cleans up a private home under the temporary root.
  const old = process.env.TMPDIR;
  const temporary = fs.mkdtempSync(path.join(root, "build", "webkit-workbench-"));
  process.env.TMPDIR = temporary;
  let app;
  try {
    app = await startServer({ env: { ABRACADABRA_WORKBENCH: "0" } });
  } catch (error) {
    fs.rmSync(temporary, { recursive:true, force:true });
    throw error;
  } finally {
    if (old === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = old;
  }
  t.after(async () => { await app.stop(); fs.rmdirSync(temporary); });
  const { body: project } = await app.post("/api/projects", { name: "Margin Press · WebKit" });
  assert.ok(project.id);
  const store = { projects: new Map([[project.id, project]]) };
  const work = createWorkbench({ home: app.home, store });
  const endpoint = "/api/workbench/" + project.id;
  const unexpected = [];
  // The real server only exposes the workbench on the specific sandbox port
  // and home. Serve its page on a free port and mount the same handler here.
  const server = http.createServer(async (req, res) => {
    const json = (code, value) => res.writeHead(code, { "content-type":"application/json", "cache-control":"no-store" }).end(JSON.stringify(value));
    try {
      const { pathname } = new URL(req.url, app.base);
      if (pathname === endpoint && req.method === "POST") {
        let data = "";
        for await (const chunk of req) data += chunk;
        return json(200, work.act(project.id, JSON.parse(data)));
      }
      if (req.method !== "GET") {
        unexpected.push(req.method + " " + pathname);
        return json(405, {});
      }
      if (pathname === endpoint) return json(200, work.read(project.id));
      if (pathname === "/api/events") {
        res.writeHead(200, { "content-type":"text/event-stream" });
        return res.write("event: hello\ndata: {}\n\n");
      }
      const page = await fetch(app.base + pathname, { redirect: "error" });
      res.writeHead(page.status, { "content-type": page.headers.get("content-type") || "application/octet-stream", "cache-control": "no-store" });
      // The mark of a page with made-up connections (web/app.js). Only a page that is served on purpose carries it.
      if (pathname === "/") return res.end((await page.text()).replace("<head>", '<head><meta name="abracadabra-simulated" content="1">'));
      res.end(Buffer.from(await page.arrayBuffer()));
    } catch (error) {
      if (res.headersSent) return res.destroy();
      json(error.status || 500, { error: error.message });
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  return {
    address: "http://127.0.0.1:" + server.address().port + "/?tab=growth&project=" + project.id,
    dir: app.dir, unexpected, read: () => work.read(project.id),
  };
}

// Run inside the page. Wait for each control to appear after a server round
// trip instead of assuming a fixed duration for each save.
async function exercise(chat = false) {
  const waitFor = (label, find) => new Promise(resolve => {
    window.step = label;
    const observer = new MutationObserver(check);
    function check() {
      const el = find();
      if (!el || el.disabled || !el.getClientRects().length) return;
      observer.disconnect();
      resolve(el);
    }
    observer.observe(document.body, { childList:true, subtree:true, attributes:true });
    check();
  });
  const button = label => waitFor(label, () => [...document.querySelectorAll("#wb-content button,dialog[open] button")].find(el => el.textContent.trim() === label));
  const click = async label => (await button(label)).click();
  const fill = async (selector, value) => {
    const field = await waitFor(selector, () => document.querySelector("#wb-content " + selector));
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (chat === "navigate") {
    await click("Performance");
    await click("Leads");
    document.querySelector(".gr-record").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}));
    await click("Daily trend");
    document.querySelector(".gr-sort[data-column=cost]").click();
    document.querySelector(".gr-enlarge").click();
    const modal = await waitFor("inspect",()=>document.querySelector(".gr-inspect[open]"));
    modal.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown"}));
    modal.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight"}));
    sessionStorage.setItem("preview",modal.querySelector(".gr-proof-detail").innerText);
    modal.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft"}));
    modal.close();
    await click("Visibility");
    await click("Experiments");
    history.back();
    await waitFor("back to visibility",()=>document.querySelector('.gr-page h1')?.textContent==="Search visibility" && document.querySelector(".gr-page"));
    history.back();
    await waitFor("back to performance",()=>document.querySelector(".gr-record"));
    sessionStorage.setItem("returned","yes");
    location.reload();
    return;
  }
  if (chat === "ad") {
    await click("Performance");
    await click("Leads");
    const second = await waitFor("second creative",()=>document.querySelectorAll(".gr-record")[1]);
    second.click();
    await click("Ask in Chats");
    await click("Compare");
    await click("Run preview");
    await click("Choose answer");
    await click("Brief Studio");
    await waitFor("shown direction",()=>document.querySelector(".sb-print[aria-pressed=true]"));
    window.step = "done";
    return;
  }
  if (chat === "settings") {
    await click("Import CSV");
    await click("Try example");
    await click("Import results");
    await button("Restore sample");
    await click("Brief Studio");
    await click("Save revision");
    await button("Approve v1");
    const nav = label => [...document.querySelectorAll("#side-tabs button")].find(b=>b.querySelector(".nav-label")?.textContent===label).click();
    nav("Growth");
    await click("Restore sample");
    const confirm = await waitFor("confirm restore",()=>document.querySelector(".wb-dialog .gr-cta"));
    confirm.click();
    await waitFor("stale warning",()=>document.querySelector(".gr-stale"));
    await click("Visibility");
    await click("Review brief");
    await click("Save brief");
    await click("Recheck sample");
    await waitFor("second sample",()=>document.querySelector(".gr-page")?.textContent.includes("Rechecked") && document.querySelector(".gr-page"));
    nav("Studio");
    await click("Skill");
    await click("Manage skills");
    const input = await waitFor("switch",()=>document.querySelector("#wb-skill-performance"));
    input.click();
    await waitFor("updated skills",()=>!input.isConnected && document.querySelector("#wb-skill-performance:not(:checked)"));
    await click("Set up");
    const linked = await waitFor("LinkedIn",()=>document.querySelector('.ct-row[data-id="linkedin"]'));
    linked.click();
    await click("Connect in preview");
    document.querySelector("#settings-skills").click();
    await button("Manage");
    document.querySelector("#settings-close").click();
    await click("Skill");
    const pick = await waitFor("LinkedIn copy",()=>[...document.querySelectorAll(".wb-dialog .wb-choice")].find(el=>el.textContent.includes("LinkedIn copy")));
    pick.click();
    await waitFor("Studio skill prompt",()=>document.querySelector("#wb-prompt"));
    window.step = "done";
    return;
  }
  if (chat === "assets") {
    await fill(".sb-title","Approval in the assets panel");
    await click("Save revision");
    await click("Approve v1");
    await click("Open Socials");
    await click("Save draft");
    await button("Simulate delivery");
    await click("Back to Studio");
    await click("Assets");
    const asset = await waitFor("asset row",()=>[...document.querySelectorAll(".asset-row")].find(el=>el.textContent.includes("Approval in the assets panel")));
    asset.click();
    await button("Open Socials");
    await fill(".sb-title","Updated headline");
    await click("Save revision");
    await button("Approve v2");
    window.step = "done";
    return;
  }
  if (chat) {
    await click("Accept request");
    await click("Ask in Chats");
    await click("Run preview");
    await waitFor("single answer", () => document.querySelector(".wb-single .wb-answer"));
    await click("Compare");
    await fill('[aria-label="Compare with"]', "hermes");
    await fill("#wb-prompt", "Compare lead quality");
    await click("Run preview");
    await waitFor("compare pair", () => document.querySelector(".wb-compare .wb-answer:nth-child(2)"));
    await click("Swarm");
    await fill('[aria-label="Review"]', "grok");
    await click("Save crew");
    await button("Manage crew");
    await fill("#wb-prompt", "Which lead costs should I check next?");
    await click("Run preview");
    const choose = await waitFor("swarm next step", () => document.querySelector(".wb-chain > .wb-answer button"));
    choose.click();
    await click("Brief Studio");
    await waitFor("brief in Studio", () => document.querySelector(".sb-brief"));
    window.step = "done";
    return;
  }
  await click("Performance");
  await click("Brief Studio");
  await fill(".sb-title", "Ideas between stops");
  await click("Save revision");
  await click("Approve v1");
  await click("Open Socials");
  await fill('[aria-label="Post copy"]', "A pocket notebook for a team on the move.");
  await click("Save draft");
  await click("Simulate delivery");
  await click("Review experiment");
  const summary = await waitFor("Placement form",()=>[...document.querySelectorAll(".gr-entry summary")].find(e=>e.textContent.includes("Add placement results")));
  summary.click();
  for (const [key,value] of Object.entries({placement:"MP-80",days:7,spend:220,leads:13,qualified:8})) {
    await fill('.gr-placement [name="'+key+'"]',value);
  }
  await click("Save results");
  await waitFor("manual results",()=>document.querySelector(".gr-result"));
  await fill('[aria-label="Verdict"]', "Change");
  await fill('[aria-label="Finding"]', "Retest the headline with a longer window.");
  await click("Save finding");
  await button("Update finding");
  sessionStorage.setItem("saved", "yes");
  location.reload();
}

function afterReload() {
  const pane = document.querySelector("#wb-content");
  const failure = { step: window.step, text: (pane || document.body).innerText.slice(0, 700), message:document.querySelector(".wb-notice")?.textContent };
  if (window.step || !sessionStorage.getItem("saved")) return failure;
  if (pane?.querySelector(".gr-nav[aria-current]")?.textContent!=="Experiments") return failure;
  return {
    headline: pane?.querySelector(".gr-detail h2")?.textContent,
    finding: pane?.querySelector('[aria-label="Finding"]')?.value,
    verdict: pane?.querySelector('[aria-label="Verdict"]')?.value,
    receipt: pane?.querySelector(".gr-detail blockquote")?.textContent,
  };
}

test("Growth to Studio to Socials and back preserves the reviewed copy and finding after reload", async t => {
  const s = await fixture(t);
  const seen = await watchPage(s.address, {
    dir: s.dir, open: 5000, first: "void (" + exercise + ")()", read: "(" + afterReload + ")()",
  });
  assert.deepEqual(seen, {
    headline:"Ideas between stops", finding:"Retest the headline with a longer window.", verdict:"Change",
    receipt:"A pocket notebook for a team on the move.",
  });
  const saved = s.read();
  assert.equal(saved.approved, saved.receipt.revision);
  assert.equal(saved.receipts.length, 1);
  assert.equal(saved.receipts[0].finding, seen.finding);
  assert.equal(saved.receipt.result.qualified, 8);
  assert.equal(saved.receipt.result.placement, "MP-80");
  assert.equal(saved.revisions[0].evidence.row.adId, "MP-41");
  assert.deepEqual(saved.log.map(event => event.type), ["brief", "revise", "approve", "draft", "publish", "result", "verdict"]);
  assert.deepEqual(s.unexpected, []);
});

test("narrow WebKit brings an Inbox request through One, Compare and Swarm into Studio", async t => {
  const s = await fixture(t);
  const seen = await watchPage(s.address.replace("tab=growth", "tab=inbox"), {
    dir:s.dir, size:"390x844", open:4500, first:"void (" + exercise + ")(true)",
    read:`({step:window.step, text:document.querySelector("#wb-content")?.innerText.slice(0,500),
      brief:document.querySelector(".sb-brief")?.textContent, message:document.querySelector(".wb-notice")?.textContent})`,
  });
  assert.equal(seen.step, "done", JSON.stringify(seen));
  const saved = s.read();
  assert.equal(saved.request, "accepted");
  assert.deepEqual(saved.turns.map(turn => [turn.mode, ...turn.answers.map(a => a.agent)]), [
    ["one", "codex"], ["compare", "codex", "hermes"], ["swarm", "codex", "grok", "claude"],
  ]);
  assert.deepEqual(saved.crew, ["codex","grok","claude"]);
  assert.equal(saved.turns[2].chosen, 2);
  assert.equal(seen.brief, saved.turns[2].answers[2].text);
  assert.equal(saved.approved, null);
  assert.deepEqual(s.unexpected, []);
});

test("report corrections, visibility, skill toggles and a simulated connection work together", async t => {
  const s = await fixture(t);
  const result = await watchPage(s.address, {
    dir:s.dir, open:3600, first:"void (" + exercise + ")('settings')",
    read:`({step:window.step, prompt:document.querySelector("#wb-prompt")?.value, problem:document.querySelector('.wb-notice')?.textContent, text:document.querySelector('dialog[open]')?.innerText.slice(0,300)})`,
  });
  assert.equal(result.step,"done",JSON.stringify(result));
  assert.match(result.prompt,/LinkedIn copy/);
  const saved = s.read();
  assert.equal(saved.imported,false);
  assert.equal(saved.evidence.stale,true);
  assert.equal(saved.rechecked,true);
  assert.deepEqual(saved.skills,["performance"]);
  assert.deepEqual(s.unexpected,[]);
});

test("Assets opens the saved version and a subsequent revision drops the draft and approval", async t => {
  const s = await fixture(t);
  const result = await watchPage(s.address.replace("tab=growth","tab=studio"), {
    dir:s.dir, open:3200, first:"void (" + exercise + ")('assets')",
    read:`({step:window.step, notice:document.querySelector(".wb-notice")?.textContent, text:document.body.innerText.slice(-380)})`,
  });
  assert.equal(result.step,"done",JSON.stringify(result));
  const saved = s.read();
  assert.equal(saved.revisions.length,2);
  assert.equal(saved.revisions[1].parent,saved.revisions[0].id);
  assert.equal(saved.approved,null);
  assert.equal(saved.draft,null);
  assert.deepEqual(s.unexpected,[]);
});

test("a specific paid placement stays attached across Compare and a Studio brief", async t => {
  const s = await fixture(t);
  const result = await watchPage(s.address, {
    dir:s.dir, open:2900, first:"void (" + exercise + ")('ad')",
    read:`({step:window.step, selection:document.querySelector('.sb-print[aria-pressed=true]')?.innerText, warning:document.querySelector(".wb-notice")?.textContent})`,
  });
  assert.equal(result.step,"done",JSON.stringify(result));
  assert.match(result.selection,/Transit Route/);
  assert.equal(s.read().evidence.row.adId,"MP-54");
  assert.equal(s.read().turns[0].metric,"leads");
  assert.match(s.read().turns[0].answers[0].text,/£10 per lead/);
  assert.equal(s.read().direction,"B");
  assert.deepEqual(s.unexpected,[]);
});

test("keyboard selection, preview, report sorting and the metric survive history and reload", async t => {
  const s = await fixture(t);
  const result = await watchPage(s.address+"&view=overview", {
    dir:s.dir, size:"390x844", open:3600, first:"void (" + exercise + ")('navigate')",
    read:`({returned:sessionStorage.getItem("returned"),preview:sessionStorage.getItem("preview"),
      metric:document.querySelector('.gr-segment [aria-pressed=true]')?.innerText,
      first:document.querySelector('.gr-record strong')?.innerText,
      selected:document.querySelector('.gr-record[aria-pressed=true] strong')?.innerText,
      view:new URLSearchParams(location.search).get('view'), trend:!!document.querySelector('.gr-plot'),
      overflow:document.querySelector('#wb-content').scrollWidth > document.querySelector('#wb-content').clientWidth,
      step:window.step})`,
  });
  assert.equal(result.returned,"yes",JSON.stringify(result));
  assert.match(result.preview,/Editorial/);
  assert.equal(result.metric,"Leads");
  assert.equal(result.first,"Transit Route");
  assert.equal(result.selected,"Transit Route");
  assert.equal(result.view,"performance");
  assert.equal(result.trend,true);
  assert.equal(result.overflow,false);
  assert.deepEqual(s.read().log,[]);
  assert.deepEqual(s.unexpected,[]);
});

test("Stream previews a private square PNG, switches metrics and reads a daily CSV without replacing the paid report",async t=>{
  const s=await fixture(t);
  function preview(){
    const pick=(selector,value)=>{
      const input=document.querySelector(selector);
      input.value=value;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const press=label=>[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()===label).click();
    const score=()=>document.querySelector('.gf-score strong').textContent;
    window.observation={sessions:score()};
    pick('.gf-range select','7');
    pick('.gf-metric select','leads');
    window.observation.week=score();
    const range=document.querySelector('.gf-canvas input');
    range.value=0;
    range.dispatchEvent(new Event('input'));
    window.observation.day=range.getAttribute('aria-valuetext');
    document.querySelector('.gf-export').click();
    const canvas=document.querySelector('.gs-dialog canvas');
    window.observation.width=canvas.width;
    window.observation.private=!document.querySelector('.gs-name input').checked;
    document.querySelector('.gs-sizes input[value=square]').click();
    window.observation.square=canvas.width===1080 && canvas.height===1080;
    window.observation.png=canvas.toDataURL().slice(0,22);
    document.querySelector('.gs-dialog').close();
    pick('.gf-source select','new');
    press('Try example');
    press('Import results');
    pick('.gf-metric select','spend');
    window.observation.spend=score();
    window.observation.signal=document.querySelector('.gf-event strong').textContent;
    sessionStorage.setItem('observation',JSON.stringify(window.observation));
    location.reload();
  }
  const result=await watchPage(s.address,{dir:s.dir, first:'('+preview+')()',open:3100,
    read:`({data:JSON.parse(sessionStorage.getItem("observation")),after:document.querySelector('.gf-score strong')?.textContent,
      file:document.querySelector('.gf-source select')?.value,overflow:document.querySelector('#wb-content').scrollWidth>document.querySelector('#wb-content').clientWidth})`});
  assert.equal(result.data.sessions,"1,706");
  assert.equal(result.data.week,"37");
  assert.match(result.data.day,/8\sDec/);
  assert.equal(result.data.width,1600);
  assert.ok(result.data.private && result.data.square);
  assert.equal(result.data.png,"data:image/png;base64,");
  assert.equal(result.data.spend,"£420");
  assert.match(result.data.signal,/blended return/);
  assert.equal(result.after,result.data.spend);
  assert.equal(result.file,"daily");
  assert.equal(result.overflow,false);
  assert.equal(s.read().imported,false);
  assert.deepEqual(s.read().log,[]);
  assert.deepEqual(s.unexpected,[]);
});
