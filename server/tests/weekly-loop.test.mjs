import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {startServer,png} from "./helpers.mjs";
import {fakeZernio} from "./fake-zernio.mjs";
import {Zernio} from "../socials-zernio.mjs";

async function setup(t, multiple=false) {
  const key=randomUUID();
  const fake=await fakeZernio({key,steps:0});
  t.after(()=>fake.stop());
  if(multiple)fake.control.accounts=[...fake.control.accounts,{...fake.control.accounts.find(a=>a.platform==="linkedin"),_id:"3002",displayName:"Studio account"}];
  const s=await startServer({config:{socials:{base:fake.base}},env:{ZERNIO_API_KEY:key}});
  t.after(()=>s.stop());
  const project=(await s.post("/api/projects",{name:"Review project"})).body.id;
  const other=(await s.post("/api/projects",{name:"Separate client"})).body.id;
  return {s,fake,project,other,api:"/api/projects/"+project};
}

test("reject both, select one, change the draft, publish with fresh approval and carry the observation across restarts",async t=>{
  const {s,fake,project,other,api}=await setup(t);
  for (const i of [1,2]) {
    const res=await fetch(s.base+api+"/made",{method:"POST",headers:{"Content-Type":"application/octet-stream","X-File-Name":i+".png",Cookie:s.pass},body:png(5,5*i)});
    assert.equal(res.status,200);
  }
  const [{id:a,revision:ar},{id:b,revision:br}]=(await s.get(api+"/made")).body.items;
  const candidates=[{id:a,revision:ar},{id:b,revision:br}];
  const pair={candidates,choice:"neither",reason:"Adjust the headline."};
  const reject={pair,requestId:randomUUID()};
  assert.equal((await s.post(api+"/studio-reviews",reject)).status,200);
  assert.equal((await s.post(api+"/studio-reviews",reject)).status,200);
  assert.equal((await s.get("/api/socials")).body.posts.length,0);
  const body={requestId:randomUUID(),network:"linkedin",text:"Example",ids:[a],revisions:[ar],pair:{...pair,choice:"B",reason:"Better contrast."}};
  assert.equal((await s.post(api+"/studio-reviews",body)).status,409);
  body.ids=[b];body.revisions=[br];
  const {post}=(await s.post(api+"/studio-reviews",body)).body;
  assert.equal(post.studioReview.pair.candidates.length,2);
  assert.equal(post.studioReview.pair.candidates[1].id,post.studioReview.assets[0].id);
  const route="/api/socials-posts/"+post.id;
  const edit=await s.post(route,{text:"Revised",to:["1002"],expectedVersion:post.version});
  assert.equal(edit.status,200);
  assert.equal((await s.post(route+"/send",{expectedVersion:post.version})).status,409);
  assert.equal((await s.post(route+"/send",{})).status,409);
  assert.equal((await s.post(route,{text:"Stale",expectedVersion:post.version})).status,409);
  assert.equal(fake.posts.size,0);
  const publish={expectedVersion:edit.body.version};
  const requests=await Promise.all([s.post(route+"/send",publish),s.post(route+"/send",publish)]);
  assert.deepEqual(requests.map(r=>r.status).sort(),[200,409]);
  for(let i=0;i<100;i++){
    if((await s.get("/api/socials")).body.posts[0].targets[0].state==="published")break;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.equal(fake.posts.size,1);
  await s.restart();
  assert.equal((await s.post(route+"/send",publish)).status,409);
  const result={requestId:randomUUID(),post:post.id,account:"1002",metric:"Replies",source:"Post insights, week one",value:"0",note:"Test a shorter hook.",remember:true};
  const record=(project,result)=>s.post("/api/projects/"+project+"/social-results",result);
  assert.equal((await record(other,result)).status,404);
  assert.equal((await record(project,{...result,source:""})).status,400);
  const first=await record(project,result);
  assert.equal(first.status,200,first.body.error);
  assert.ok(first.body.outcomes[0].memoryId);
  const again=await record(project,result);
  assert.equal(again.body.outcomes.length,1);
  assert.equal((await s.post(route+"/remove")).status,200);
  await s.restart();
  const rows=(await s.get(api+"/social-results")).body.items;
  assert.equal(rows.length,2);
  const receipt=rows.find(x=>x.type==="post");
  assert.equal(receipt.caption,"Revised");
  assert.equal(receipt.outcomes[0].value,"0");
  assert.equal(receipt.pair.reason,"Better contrast.");
  assert.equal(receipt.assets[0].revision,post.studioReview.assets[0].sha256);
  assert.equal(receipt.targets[0].state,"published");
  assert.ok(receipt.targets[0].reference);
  assert.equal((await s.get("/api/projects/"+other+"/social-results")).body.items.length,0);
  assert.equal(fake.posts.size,1);
});

test("a project may finish privately and its experiment survives a restart without re-import",async t=>{
  const {s,fake,api,project,other}=await setup(t);
  const inbox="/api/project-inbox/"+project;
  const created=(await s.post(inbox,{action:"create-work",title:"Investigate a drop"})).body.work[0];
  const job=(await s.post(inbox,{action:"open-work",id:created.id})).body.work[0];
  const sourced={text:"A possible update",project,sourceRoom:job.roomId};
  assert.equal((await s.post("/api/socials-posts",{...sourced,project:other})).status,409);
  const draft=await s.post("/api/socials-posts",sourced);
  assert.equal(draft.body.sourceRoom,job.roomId);
  const body={id:job.id,version:job.version,action:"finish-private",reply:"Private conclusion"};
  const done=(await s.post(inbox,body)).body.work[0];
  assert.equal(done.status,"done");
  assert.equal(done.reply,"");
  assert.equal(done.privateNote,body.reply);
  assert.equal((await s.post(inbox,body)).status,409);
  const items=[{id:randomUUID(),brief:"Compare photos",measure:"Responses",created:new Date().toISOString(),outcome:"Complete."}];
  const route=api+"/experiments";
  assert.equal((await s.post(route,{items,revision:0})).status,200);
  assert.equal((await s.post(route,{items:[],revision:0})).status,409);
  await s.restart();
  assert.equal((await s.get(route)).body.items[0].outcome,"Complete.");
  const reopened=(await s.post(inbox,{id:job.id,version:done.version,action:"reopen"})).body.work[0];
  assert.equal(reopened.reply,"");
  assert.equal((await s.get("/api/projects/"+other+"/experiments")).body.items.length,0);
  assert.equal(fake.posts.size,0);
});

test("multiple LinkedIn accounts never select the first implicitly",async t=>{
  const {s,fake}=await setup(t,true);
  const ask=(query="")=>s.get("/api/socials-linkedin"+query).then(r=>r.body);
  assert.equal((await ask()).problem,"choose");
  assert.equal((await ask("?account=missing")).problem,"choose");
  assert.equal((await ask("?account=3002")).account.id,"3002");
  assert.equal((await ask("?account=3002")).choices.length,2);
  const records=fake.calls.filter(c=>c.path.endsWith("/linkedin-aggregate-analytics"));
  assert.equal(records.length,2);
  assert.ok(records.every(r=>r.path.includes("/3002/")));
  fake.control.linkedin.scope=false;
  const error=await ask("?account=1002");
  assert.equal(error.problem,"reconnect");
  assert.equal(error.choices.length,2);
  assert.equal(error.now,null);
});

test("a real zero stays zero, absent and malformed metrics stay missing",async t=>{
  const service=new Zernio({base:"http://127.0.0.1:1"});
  t.mock.method(globalThis,"fetch",async()=>({ok:true,json:async()=>({analytics:{impressions:0,comments:"",saves:false,shares:"12"}})}));
  const actual=await service.linkedinTotals("one",{from:"2026-12-01",to:"2026-12-02"});
  assert.deepEqual(actual,{views:0,reach:null,reactions:null,comments:null,shares:12,saves:null,sends:null,rate:null});
});

test("an unsent project draft never needs the posting service",async t=>{
  const {s,fake,project}=await setup(t);
  const before=fake.calls.length;
  const result=await s.post("/api/socials-posts",{project,text:"Private working copy",to:[],media:[]});
  assert.equal(result.status,200);
  assert.deepEqual(result.body.targets,[]);
  assert.equal(result.body.project,project);
  assert.equal(fake.calls.length,before);
});
