import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fakeAgent, png, startServer } from "../../server/tests/helpers.mjs";
import { canPreview } from "../../server/thumbnails.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

test("Chat, Canvas and Studio display previews but opening an image loads the full original", async t => {
  needsTheTool();
  assert.ok(canPreview, "Build the Mac preview helper with zsh mac/build-thumbnail.sh");
  const s = await startServer({agents: dir => [fakeAgent("maker",path.join(dir,"maker.log"))]});
  t.after(() => s.stop());
  const {body:project} = await s.post("/api/projects",{name:"Previews"});
  const {body:room} = await s.post("/api/rooms",{project:project.id});
  await s.post("/api/rooms/"+room.id+"/messages",{text:"make picture: Frame",to:["maker"]});
  await s.answerFrom(room.id,"maker");
  const file = path.join(s.home,"projects",project.id,"files","artifacts","Frame.png");
  assert.ok(fs.existsSync(file));
  fs.writeFileSync(file,png(1800,1200));

  async function flow() {
    const q = selector => document.querySelector(selector);
    async function image(sel) {
      window.step = sel;
      while (!q(sel)?.naturalWidth) await new Promise(done => setTimeout(done,25));
      const img = q(sel);
      return [img.naturalWidth,new URL(img.src).searchParams.has("thumbnail")];
    }
    try {
      const result = [await image(".take .made-card.is-picture img")];
      if (!q(".canvas-card")) q("#stage-toggle").click();
      result.push(await image(".canvas-card.is-picture img"));
      q(".canvas-card.is-picture").click();
      result.push(await image("#viewer[open] > img"));
      q("#viewer").close();
      [...document.querySelectorAll("#side-tabs .nav-label")].find(el=>el.textContent.trim()==="Studio").closest("button").click();
      result.push(await image("#wall .tile.is-picture img"));
      q("#wall .tile.is-picture .tile-open").click();
      result.push(await image("#viewer[open] > img"));
      window.result = result;
      window.step = "done";
    } catch (error) { window.step += ": " + String(error); }
  }
  const seen = await watchPage(s.base+"/#"+room.id, {
    first:"void ("+flow+")()", open:3600, dir:s.dir, read:"({step:window.step,result:window.result})"
  });
  assert.equal(seen.step,"done");
  assert.deepEqual(seen.result,[[480,true],[480,true],[1800,false],[480,true],[1800,false]]);
});
