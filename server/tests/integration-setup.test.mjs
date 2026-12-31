import {test} from "node:test";
import assert from "node:assert/strict";
import {setupFor,runSetup} from "../integrations/setup.mjs";

test("Codex setup resolves fixed vendor URLs and never accepts a URL, command or extra fields from the page",async()=>{
  const calls=[];
  const run=async(...args)=>{calls.push(args);return "private login URL";};
  for (const id of ["constructor","__proto__","custom","flora ","https://example.com",["flora"],"flora;foo",undefined]) {
    assert.equal(setupFor(id),undefined);
    await assert.rejects(runSetup(id,{run,exists:false}),{status:404});
  }
  assert.deepEqual(calls,[]);
  setupFor("flora").url="https://example.com";
  assert.deepEqual(await runSetup("flora",{run,exists:false,name:"other",url:"https://example.com"}),{ok:true});
  assert.deepEqual(calls,[["flora","https://agents.flora.ai/mcp"]]);
  for (const id of ["magnific","canva","clay","attio","framer","vercel","fal","apollo","granola","firecrawl",
    "dropbox","runway","vimeo","recraft","photoroom","jitter","zapier","stripe","linear","figma","elevenlabs","airtable","notion"]) {
    const target=setupFor(id);
    assert.equal(target.name,id);
    assert.match(target.url,/^https:\/\/[a-z0-9.\-]+(\/[a-z0-9.\-]+)*$/);
  }
});

test("Codex setup refuses collisions and uncertain state, and hides raw CLI failures",async()=>{
  let count=0;
  const run=async()=>{ count++;throw new Error("private login URL"); };
  for (const exists of [true,undefined,null,"false"]) {
    await assert.rejects(runSetup("attio",{run,exists}),{status:409});
  }
  assert.equal(count,0);
  await assert.rejects(runSetup("attio",{exists:false}),{status:503});
  await assert.rejects(runSetup("attio",{run,exists:false}),err=>err.status===502 && !err.message.includes("private"));
  assert.equal(count,1);
});
