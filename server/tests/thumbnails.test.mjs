import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { png, startServer } from "./helpers.mjs";
import { canPreview, previewCache } from "../thumbnails.mjs";
import { describe } from "../files.mjs";
import { thumbnail } from "../../web/ui/thumbnail.js";

test("preview URLs invalidate by revision without changing the original URL", () => {
  const url = "/api/projects/a/artifact?path=" + encodeURIComponent("a&b.png");
  assert.equal(thumbnail(url, {revision:"1:2"}), url + "&thumbnail=1%3A2");
  assert.notEqual(thumbnail(url, {revision:"1:3"}), thumbnail(url, {revision:"1:2"}));
  assert.equal(thumbnail("/api/rooms/r/files/f"), "/api/rooms/r/files/f?thumbnail=1");
});

test("one decode per revision, two at once, LRU eviction and retry on failure", async () => {
  const calls = [];
  let active = 0, peak = 0, failures = 0;
  const get = previewCache({limit:6, render:async file => {
    calls.push(file);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (file === "bad" && !failures++) throw new Error("failed");
    return {bytes:Buffer.from("ab")};
  }});
  const read = key => get(key,key,"v1");
  await Promise.all(["a","a","b","c","c"].map(read));
  assert.deepEqual(calls,["a","b","c"]);
  assert.equal(peak,2);
  for (const name of ["a","d","a","b"]) await read(name);
  assert.deepEqual(calls,["a","b","c","d","b"]);
  await assert.rejects(read("bad"),/failed/);
  assert.equal((await read("bad")).bytes.length,2);
});

test("project, room and attachment previews recheck scope, size and revision before serving bytes", {
  skip: !canPreview && "Build the Mac helper with zsh mac/build-thumbnail.sh",
}, async t => {
  const s = await startServer();
  t.after(() => s.stop());
  const project = (await s.post("/api/projects", {name:"Test"})).body;
  const room = (await s.post("/api/rooms", {project:project.id})).body.id;
  const folder = path.join(s.home,"projects",project.id,"files");
  const file = path.join(folder,"Cover & image.png");
  const original = png(1620,1080);
  fs.writeFileSync(file,original);
  const url = s.base + "/api/projects/" + project.id + "/artifact?path=" + encodeURIComponent(file);
  const view = thumbnail(url);
  const read = async address => {
    const res = await fetch(address);
    assert.equal(res.status,200);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(res.headers.get("content-type"),"image/jpeg");
    assert.match(res.headers.get("cache-control"),/private, no-cache/);
    assert.ok(bytes.length <= 65536);
    return {etag:res.headers.get("etag"), bytes};
  };
  const initial = await read(view);
  const {w,h} = describe(initial.bytes);
  assert.deepEqual([w,h],[480,320]);
  const check = {headers:{"If-None-Match":initial.etag}};
  assert.equal((await fetch(view,check)).status,304);
  assert.ok(Buffer.from(await (await fetch(url)).arrayBuffer()).equals(original));
  assert.equal((await fetch(view.replace("/projects/test/","/projects/general/"),check)).status,404);
  assert.equal((await fetch(view,{headers:{Origin:"https://untrusted.invalid"}})).status,403);
  const roomPreview = await read(view.replace("/projects/test/","/rooms/"+room+"/"));
  assert.equal(roomPreview.etag,initial.etag);
  const attached = (await s.upload(room, "Cover.png", original)).body;
  const attachedURL = s.base+"/api/rooms/"+room+"/files/"+attached.id;
  assert.ok((await read(thumbnail(attachedURL))).bytes.equals(initial.bytes));
  assert.ok(Buffer.from(await (await fetch(attachedURL)).arrayBuffer()).equals(original));
  fs.writeFileSync(file,png(720,1080,[127,66,55]));
  const updated = await read(view);
  assert.notEqual(updated.etag,initial.etag);
  assert.equal(describe(updated.bytes).w,320);
  fs.truncateSync(file,20_000_001);
  assert.equal((await fetch(view,check)).status,413);
  fs.renameSync(file,path.join(folder,"over-limit.png"));
  assert.equal((await fetch(view,check)).status,404);
  const outside = path.join(s.dir,"unrelated.png");
  fs.writeFileSync(outside,original);
  fs.symlinkSync(outside,file);
  assert.equal((await fetch(view,check)).status,404);
});
