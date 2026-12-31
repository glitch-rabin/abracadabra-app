// Injected stand-ins only. No sockets, real Keychain, provider calls or outbound mail.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInbox} from "../integrations/inbox.mjs";

const one={id:"one"},two={id:"two"},source="agentmail",mailboxId="inbox-123";
const from="hello+work@example.invalid",to="lee@example.invalid",subject="Could you review?";
const reply="I reviewed the draft.\nReady for your edits.";
const original={inbox_id:mailboxId,message_id:"<msg+1@private.invalid>",thread_id:"private-thread",
  timestamp:"2026-12-13T01:00:00Z",subject,from:"Lee <"+to+">",to:[from],labels:["received"],
  reply_to:[to],preview:"Please review."};
const assign={action:"assign",source,mailboxId};
const ok=body=>new Response(JSON.stringify(body));
const receipt=()=>ok({thread_id:original.thread_id,message_id:"private-outbound-id"});

async function setup(t,{incoming=original,approve=true}={}) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"reply-fixture-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const env={AGENTMAIL_API_KEY:"am_test_fixture_0001"};
  const state={now:Date.parse(original.timestamp),message:incoming,calls:[],submit:receipt,since:1};
  const fetcher=async(url,options)=>{
    state.calls.push({url:String(url),options});
    if(options.method==="POST")return state.submit();
    if(url.pathname==="/v0/inboxes")return ok({inboxes:[{inbox_id:mailboxId,email:from},{inbox_id:"other@example.invalid"}]});
    if(url.pathname.endsWith("/messages"))return ok({messages:[incoming]});
    if(state.detail)return state.detail();
    return ok(state.message);
  };
  const create=()=>createInbox({root:home,home,env,fetcher,clock:()=>state.now,on:()=>state.off ? 0 : state.since,
    store:{projects:new Map([[one.id,one],[two.id,two]])},extra:{available:()=>false,pull:()=>assert.fail()}});
  const app=create();
  const act=body=>app.act(one,body);
  const work=()=>app.list(one).work[0];
  await act({action:"discover",source});
  await act(assign);
  const {items}=await act({action:"refresh",source});
  const id=items[0].id;
  await act({action:"accept",id,locator:{externalId:"forged"}});
  if(approve){
    await act({action:"review",id,version:1,reply});
    await act({action:"approve",id,version:2});
  }
  const prepare=()=>({action:"prepare-reply",id,version:work().version});
  const send=token=>({action:"send-reply",id,token,version:work().version,confirm:true});
  const posts=()=>state.calls.filter(call=>call.options.method==="POST");
  return {act,app,env,create,work,id,prepare,send,posts,state,home};
}

test("the preview and approval never send. A separate confirmation records the attempt before a single verified text reply",async t=>{
  const {act,app,create,work,id,prepare,send,posts,state,env}=await setup(t);
  assert.equal(work().canReply,true);
  assert.equal(state.calls.length,2);
  const reviewed=await act(prepare());
  const {token,...preview}=reviewed.deliveryPreview;
  assert.deepEqual(preview,{from,to,subject,reply});
  assert.equal(reviewed.workId,id);
  assert.equal(reviewed.work[0].version,3);
  const url="https://api.agentmail.to/v0/inboxes/"+mailboxId+"/messages/"+encodeURIComponent(original.message_id);
  assert.equal(state.calls[2].url,url);
  for(const field of ["to","reply","locator","cc","bcc","from","subject","reply_all","headers","html","attachments"])
    await assert.rejects(act({...send(token),[field]:"forged"}),{status:400});
  await assert.rejects(act({...send(token),confirm:false}),{status:400});
  await assert.rejects(act(send("wrong")),{status:409});
  await assert.rejects(app.act(two,send(token)),{status:404});
  assert.equal(posts().length,0);
  const entered=Promise.withResolvers(),held=Promise.withResolvers();
  state.submit=()=>{entered.resolve();return held.promise};
  const request=send(token);
  const pending=act(request);
  await entered.promise;
  const other=create();
  assert.equal(other.list(one).work[0].delivery.state,"unknown");
  await assert.rejects(other.act(one,prepare()),{status:409});
  await assert.rejects(act(request),{status:409});
  await assert.rejects(act({...prepare(),action:"revise"}),{status:409});
  await assert.rejects(app.act(two,{...assign,fromProjectId:one.id}),{status:409});
  held.resolve(receipt());
  const sent=await pending;
  assert.equal(sent.workId,id);
  assert.equal(work().status,"done");
  assert.deepEqual(work().delivery,{from,to,state:"accepted",at:new Date(state.now).toISOString()});
  assert.deepEqual(work().history.slice(-2).map(x=>x.action),["send-reply","reply-accepted"]);
  assert.deepEqual(state.calls.map(c=>c.options.method),["GET","GET","GET","GET","POST"]);
  const [post]=posts();
  assert.equal(post.url,url+"/reply");
  assert.equal(post.options.credentials,"omit");
  assert.equal(post.options.redirect,"error");
  assert.ok(post.options.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(post.options.body),{to:[to],text:reply,reply_all:false,track_opens:false});
  const restored=create().list(one);
  assert.deepEqual(restored.work,sent.work);
  for(const secret of [original.message_id,original.thread_id,"private-outbound-id",env.AGENTMAIL_API_KEY,token])
    assert.ok(!JSON.stringify(restored).includes(secret));
  await assert.rejects(act(request),{status:409});
  await app.act(two,{...assign,fromProjectId:one.id});
  const second=(await app.act(two,{action:"refresh",source})).items[0].id;
  await app.act(two,{action:"accept",id:second});
  await app.act(two,{action:"review",id:second,version:1,reply});
  await app.act(two,{action:"approve",id:second,version:2});
  await assert.rejects(app.act(two,{action:"prepare-reply",id:second,version:3}),{status:409});
  assert.equal(posts().length,1);
});

test("a reply does not go out when Team inbox is switched off while the original is read again",async t=>{
  const {act,work,prepare,send,posts,state}=await setup(t);
  const {token}=(await act(prepare())).deliveryPreview;
  state.detail=()=>{state.off=true;return ok(state.message)};
  await assert.rejects(act(send(token)),{status:409,message:/switched off before this went out/});
  assert.equal(posts().length,0);
  assert.equal(work().delivery,undefined,"it does not read as tried");
  // Off and on again in the meantime: that reply was called off too.
  delete state.detail; state.off=false;
  const second=(await act(prepare())).deliveryPreview.token;
  state.detail=()=>{state.since++;return ok(state.message)};
  await assert.rejects(act(send(second)),{status:409,message:/switched off before this went out/});
  assert.equal(posts().length,0);
  // On again: reviewed again, it goes out.
  delete state.detail;
  const next=(await act(prepare())).deliveryPreview.token;
  await act(send(next));
  assert.equal(posts().length,1);
});

test("review is versioned, short-lived, and bound to the original assignment, key and exact message",async t=>{
  const {act,app,create,work,id,prepare,send,posts,state,env}=await setup(t);
  const preview=async()=>(await act(prepare())).deliveryPreview.token;
  const first=await preview();
  await assert.rejects(create().act(one,send(first)),{status:409});
  state.now+=300000;
  await assert.rejects(act(send(first)),{status:409});
  const old=await preview(),fresh=await preview();
  await assert.rejects(act(send(old)),{status:409});
  state.message={...original,text:"A different message"};
  await assert.rejects(act(send(fresh)),{status:409});
  state.message=original;
  const revised=await preview();
  await act({action:"revise",id,version:3});
  await act({action:"review",id,version:4,reply:"Changed"});
  await act({action:"approve",id,version:5});
  await assert.rejects(act(send(revised)),{status:409});
  const key=env.AGENTMAIL_API_KEY;
  const replaced=await preview();
  env.AGENTMAIL_API_KEY="am_test_fixture_replaced";
  await assert.rejects(act(send(replaced)),{status:409});
  env.AGENTMAIL_API_KEY=key;
  const rotated=await preview();
  state.detail=()=>{
    env.AGENTMAIL_API_KEY="am_test_fixture_rotated";
    return ok(original);
  };
  await assert.rejects(act(send(rotated)),{status:409});
  delete state.detail;
  env.AGENTMAIL_API_KEY=key;
  const moved=await preview();
  await app.act(two,{...assign,fromProjectId:one.id});
  await act({...assign,fromProjectId:two.id});
  assert.equal(work().canReply,false);
  await assert.rejects(act(send(moved)),{status:409});
  await assert.rejects(act(prepare()),{status:409});
  assert.equal(posts().length,0);
});

test("missing locators, manual work, unapproved text, ambiguous recipients and outbound messages cannot be sent",async t=>{
  const {act,state,prepare,posts}=await setup(t);
  const unapproved=await setup(t,{approve:false});
  await assert.rejects(unapproved.act(unapproved.prepare()),{status:409});
  const incomplete=await setup(t,{incoming:{...original,thread_id:undefined}});
  await assert.rejects(incomplete.act(incomplete.prepare()),{status:409});
  const id=(await act({action:"create-work",title:"Local",source,locator:original})).workId;
  await act({action:"review",id,version:1,reply});
  await act({action:"approve",id,version:2});
  await assert.rejects(act({action:"prepare-reply",id,version:3}),{status:409});
  for(const change of [
    {message_id:"different"},{inbox_id:"different"},{thread_id:"different"},{labels:["sent"]},{labels:["unauthenticated"]},
    {from:"Other <redirect@example.invalid>"},{from:"lee@example.invalid, second@example.invalid"},
    {from:"Lee\r\nBcc: hidden <"+to+">"},{to:[from,to]},{to:["other@example.invalid"]},
    {reply_to:["other@example.invalid"]},{reply_to:[to,to]},{cc:[to]},{bcc:[to]},
    {headers:{"Reply-To":"redirect@example.invalid"}},{headers:{"Auto-Submitted":"auto-replied"}},
  ]) {
    state.message={...original,...change};
    await assert.rejects(act(prepare()),{status:409,safe:true});
  }
  state.detail=()=>{throw new Error("provider-secret")};
  await assert.rejects(act(prepare()),err=>err.status===502 && !err.message.includes("provider-secret"));
  assert.equal(posts().length+unapproved.posts().length+incomplete.posts().length,0);
});

test("definite rejection needs new confirmation. Ambiguous failures never repeat, even after restart",async t=>{
  for(const ambiguous of [
    ()=>{throw new Error("timeout with secret")},()=>new Response("sensitive",{status:503}),
    ()=>ok({}),()=>ok({message_id:"one",thread_id:"another"}),
  ]) {
    const {act,create,work,prepare,send,posts,state}=await setup(t);
    const token=async()=>(await act(prepare())).deliveryPreview.token;
    state.submit=()=>new Response("sensitive rejection",{status:403});
    const old=await token();
    await act(send(old));
    assert.equal(work().delivery.state,"failed");
    assert.equal(work().status,"approved");
    assert.equal(work().canReply,true);
    await assert.rejects(act(send(old)),{status:409});
    state.submit=ambiguous;
    const sent=await act(send(await token()));
    assert.ok(!/secret|sensitive/.test(JSON.stringify(sent)));
    assert.equal(work().delivery.state,"unknown");
    assert.equal(work().status,"approved");
    assert.equal(work().canReply,false);
    await assert.rejects(create().act(one,prepare()),{status:409});
    assert.equal(posts().length,2);
  }
});

test("a source change or a failure to persist the attempt stops delivery before the provider write",async t=>{
  const {act,prepare,send,posts,state,home}=await setup(t);
  const token=async()=>(await act(prepare())).deliveryPreview.token;
  const old=await token();
  state.message={...original,reply_to:["changed@example.invalid"]};
  await assert.rejects(act(send(old)),{status:409});
  state.message=original;
  const next=await token();
  const dir=path.join(home,"work-items","connections");
  state.detail=()=>{
    fs.chmodSync(dir,0o755);
    return ok(original);
  };
  try {await assert.rejects(act(send(next)),{safe:true})}
  finally {fs.chmodSync(dir,0o700)}
  assert.equal(posts().length,0);
});
