import test from "node:test";
import assert from "node:assert/strict";
import { creativeProviders } from "../integrations/creative.mjs";
import { transport } from "../integrations/service.mjs";

const token = "test-key-for-read-only-fixtures";
const cases = {
  elevenlabs: {
    url: "https://api.elevenlabs.io/v2/voices?page_size=10",
    headers: { "xi-api-key": token },
    data: { voices: Array.from({length: 15}, (_, i)=>({ name:"Voice "+i, category:"generated", voice_id:"hidden" })) },
    first: { title:"Voice 0", detail:"generated" }, length: 10,
  },
  runway: {
    url: "https://api.dev.runwayml.com/v1/organization",
    headers: { Authorization:"Bearer "+token, "X-Runway-Version":"2024-11-06" },
    data: { creditBalance:0, tier:{maxMonthlyCreditSpend:1200,models:"hidden"} },
    first: { title:"Available credits", detail:"0" }, length: 2,
  },
  firecrawl: {
    url: "https://api.firecrawl.dev/v2/team/credit-usage",
    data: { success:true, data:{remainingCredits:503,planCredits:1000,secret:"hidden"} },
    first: { title:"Remaining credits", detail:"503" }, length: 2,
  },
  attio: {
    url: "https://api.attio.com/v2/objects",
    data: { data:[{plural_noun:"Companies",api_slug:"companies",id:{workspace_id:"hidden"}}] },
    first: { title:"Companies", detail:"companies" }, length: 1,
  },
  fal: {
    url: "https://api.fal.ai/v1/models/usage?limit=10&timeframe=day&bound_to_timeframe=false",
    headers: { Authorization:"Key "+token },
    data: { time_series:[{bucket:"2026-12-14T00:00:00Z",results:[{
      endpoint_id:"fal-ai/flux/dev",currency:"USD",cost_total:0.12,auth_method:"hidden",
    }]}] },
    first: { title:"fal-ai/flux/dev", detail:"2026-12-14 · 0.12 USD" }, length: 1,
  },
  vimeo: {
    url: "https://api.vimeo.com/me/videos?per_page=10&fields=name,duration",
    data: { data:[{name:"Spot",duration:32,link:"hidden"}] },
    first: { title:"Spot", detail:"32 seconds" }, length: 1,
  },
};

test("each creative integration reads one approved metadata endpoint and saves only summary fields",async()=>{
  assert.deepEqual(creativeProviders.map(p=>p.id).sort(),Object.keys(cases).sort());
  for (const provider of creativeProviders) {
    const item=cases[provider.id];
    const calls=[];
    const request=transport(async(url,options)=>{
      calls.push({url:String(url),...options});
      return Response.json(item.data);
    });
    const report=await provider.read({token},{request});
    assert.equal(calls.length,1);
    const [call]=calls;
    assert.equal(call.url,item.url);
    assert.equal(call.method,"GET");
    assert.equal(call.body,undefined);
    assert.equal(call.redirect,"error");
    assert.deepEqual(call.headers,item.headers ?? {Authorization:"Bearer "+token});
    assert.equal(provider.fields[0].secret,true);
    assert.equal(report.details.length,item.length);
    assert.deepEqual(report.details[0],item.first);
    assert.doesNotMatch(JSON.stringify(report),/hidden|test-key/);
  }
});

test("bad credentials and malformed provider responses never produce an apparent connection",async()=>{
  for(const provider of creativeProviders) {
    let calls=0;
    const request=async()=>{calls++;throw new Error("hidden upstream diagnostics");};
    await assert.rejects(provider.read({token:"bad\nheaders"},{request}),{safe:true});
    assert.equal(calls,0);
    await assert.rejects(provider.read({token},{request}),e=>e.safe && !/hidden|test-key/.test(e.message));
    await assert.rejects(provider.read({token},{request:async()=>({})}),{safe:true});
    await assert.rejects(provider.read({token},{request:async()=>({error:"hidden"})}),e=>e.safe && !/hidden|test-key/.test(e.message));
  }
});
