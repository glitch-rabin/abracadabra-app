import test from "node:test";
import assert from "node:assert/strict";
import { directProviders } from "../integrations/direct.mjs";

const token = "only-a-fake-local-fixture";
const from = "2026-11-29", to = "2026-12-01";
const read = (id, values, request) => directProviders.find(p=>p.id===id).read({token,...values},{from,to,request});
const safe = err=>err.safe===true && !err.message.includes(token);
function checkAuth(url, init) {
  assert.ok(!url.includes(token));
  assert.ok(!init.body?.includes(token));
  assert.equal(init.headers.Authorization,"Bearer "+token);
}

test("PostHog queries the selected cloud and only returns daily counts", async ()=>{
  for (const region of ["US","EU"]) {
    const result=await read("posthog",{region,projectId:"345"},async (url,init)=>{
      checkAuth(url,init);
      assert.equal(url,"https://"+region.toLowerCase()+".posthog.com/api/projects/345/query/");
      const {query}=JSON.parse(init.body);
      assert.equal(query.kind,"HogQLQuery");
      assert.match(query.query,/2026-11-29 00:00:00/);
      assert.match(query.query,/2026-12-02 00:00:00/);
      assert.match(query.query,/countIf\(event = '\$pageview'\)/);
      return {results:[["2026-12-01",9,4],["2026-11-29","3",0]],debug:token};
    });
    assert.deepEqual(result.days.map(d=>d.pageviews),[0,0,4]);
    assert.equal(result.days[0].events,3);
    assert.ok(!JSON.stringify(result).includes(token));
  }
});

test("Plausible uses the Stats API with site-specific time:day buckets",async ()=>{
  const result=await read("plausible",{site:"Blog.example.com"},async (url,init)=>{
    checkAuth(url,init);
    assert.equal(url,"https://plausible.io/api/v2/query");
    assert.deepEqual(JSON.parse(init.body),{
      site_id:"blog.example.com",metrics:["visits","pageviews"],date_range:[from,to],dimensions:["time:day"],
    });
    return {results:[{dimensions:[from],metrics:[42,80]}]};
  });
  assert.deepEqual(result.days[0],{date:from,visits:42,pageviews:80});
  assert.deepEqual(result.days[2],{date:to,visits:0,pageviews:0});
});

test("HubSpot pages by opaque response position, counts created contacts in UTC and keeps no contact records",async ()=>{
  let calls=0;
  const result=await read("hubspot",{},async (url,init)=>{
    checkAuth(url,init);
    assert.equal(url,"https://api.hubapi.com/crm/v3/objects/contacts/search");
    const body=JSON.parse(init.body);
    assert.deepEqual(body.properties,["createdate"]);
    assert.deepEqual(body.filterGroups[0].filters.map(f=>[f.operator,new Date(Number(f.value)).toISOString()]),[
      ["GTE","2026-11-29T00:00:00.000Z"],["LT","2026-12-02T00:00:00.000Z"],
    ]);
    if (!calls++) {
      assert.equal(body.after,undefined);
      return {total:2,results:[{id:"1",properties:{createdate:"2026-11-30T01:10:00+03:00",email:token}}],paging:{next:{after:"1"}}};
    }
    assert.equal(body.after,"1");
    return {total:2,results:[{id:"2",properties:{createdate:"2026-12-01T12:15:00Z"}}]};
  });
  assert.equal(calls,2);
  assert.deepEqual(result.days.map(d=>d.contacts),[1,0,1]);
  assert.ok(!JSON.stringify(result).includes(token));
  for (const total of [1,5001]) await assert.rejects(read("hubspot",{},async ()=>({total,results:[]})),safe);
});

test("Meta requests daily ad account insights and preserves currency and non-rounded spend",async ()=>{
  const result=await read("meta-ads",{accountId:"act_12345678"},async (url,init)=>{
    checkAuth(url,init);
    assert.equal(init.method,"GET");
    const u=new URL(url);
    assert.equal(u.hostname,"graph.facebook.com");
    assert.ok(u.pathname.endsWith("/act_12345678/insights"));
    assert.equal(u.searchParams.get("time_increment"),"1");
    assert.deepEqual(JSON.parse(u.searchParams.get("time_range")),{since:from,until:to});
    return {data:[{account_currency:"EUR",date_start:from,date_stop:from,spend:"18.29",impressions:"100",clicks:"5"}]};
  });
  assert.equal(result.currency,"EUR");
  assert.equal(result.days[0].spend,18.29);
  assert.equal(result.details[0].detail,"5.00%");
  assert.equal(result.details[1].detail,"EUR 3.66");
  const empty=await read("meta-ads",{accountId:"12345678"},async url=>url.includes("/insights")?{data:[]}:{currency:"CHF"});
  assert.equal(empty.currency,"CHF");
  assert.ok(empty.days.every(d=>!d.spend));
});

test("No reads on invalid provider targets, unsafe header values or injected dates",async ()=>{
  let requests=0;
  const request=async()=>{requests++;return {}};
  await assert.rejects(read("posthog",{region:"US.example",projectId:"3"},request),safe);
  await assert.rejects(read("posthog",{region:"US",projectId:"../"},request),safe);
  await assert.rejects(read("meta-ads",{accountId:"act_123?access_token=invalid"},request),safe);
  await assert.rejects(read("plausible",{site:"https://example.com/"},request),safe);
  await assert.rejects(read("hubspot",{token:"test-key\r\nabc"},request),safe);
  await assert.rejects(directProviders.find(p=>p.id==="posthog").read({region:"US",projectId:"123",token},
    {from:from+"' LIMIT 5",to,request}),safe);
  assert.equal(requests,0);
});

test("No partial, duplicate, invalid or credential-bearing errors escape a provider",async ()=>{
  for (const payload of [
    {results:[["2026-12-31",9,4]]}, {results:[[from,2,null]]}, {results:[[from,3,1],[from,1,1]]},
    {results:[],hasMore:true}, {results:[[from,"",0]]}, {error:token},
  ]) await assert.rejects(read("posthog",{region:"US",projectId:"345"},async()=>payload),safe);
  await assert.rejects(read("meta-ads",{accountId:"123"},async()=>({paging:{next:"https://example.com"},data:[]})),safe);
  for (const status of [401,403,429,503]) {
    await assert.rejects(read("plausible",{site:"example.org"},async()=>{throw Object.assign(new Error(token),{status});}),safe);
  }
});
