import test from "node:test";
import assert from "node:assert/strict";
import {githubProviders} from "../integrations/github.mjs";

const [github]=githubProviders;
const repo="example/test";
const metadata={full_name:"Example/test",stargazers_count:1503,forks_count:44};
const token="github_pat_fixture";
const read=(values,request)=>github.read({repo,...values},{request,from:"2026-11-03",to:"2026-11-30"});
const issue=(number,stamp)=>({number,created_at:stamp,title:"private issue",user:{login:"identity"}});

test("Public GitHub report is read-only, complete for 28 days, and excludes today and old updates",async()=>{
  const got=await read({},async(url,{headers,method})=>{
    assert.equal(headers.Authorization,undefined);
    assert.equal(method,"GET");
    assert.equal(new URL(url).hostname,"api.github.com");
    if(url.endsWith(repo)) return metadata;
    const query=new URL(url).searchParams;
    assert.equal(query.get("sort"),"created");
    assert.equal(query.get("direction"),"desc");
    assert.equal(query.get("state"),"all");
    assert.equal(query.get("since"),"2026-11-02T23:59:59Z");
    return [issue(4,"2026-12-01T00:00:00Z"),{...issue(3,"2026-11-30T21:10:00Z"),pull_request:{}},
      issue(2,"2026-11-03T00:00:00Z"),issue(1,"2026-10-02T00:00:00Z")];
  });
  assert.equal(got.days.length,28);
  assert.deepEqual(got.days.at(-1),{date:"2026-11-30",issues:0,pullRequests:1});
  assert.deepEqual(got.days[0],{date:"2026-11-03",issues:1,pullRequests:0});
  assert.equal(got.details[0].detail,"1,503");
  assert.equal(got.details[1].detail,"44");
  assert.doesNotMatch(JSON.stringify(got),/private issue|identity/);
});

test("Scoped GitHub token stays in the header and full pages are followed",async()=>{
  let calls=0;
  const got=await read({token},async(url,{headers})=>{
    assert.equal(headers.Authorization,"Bearer "+token);
    assert.ok(!url.includes(token));
    if(!calls++)return metadata;
    if(calls===2)return Array.from({length:100},(_,i)=>issue(102-i,"2026-11-30T00:00:00Z"));
    assert.equal(new URL(url).searchParams.get("page"),"2");
    return [issue(2,"2026-11-20T00:00:00Z")];
  });
  assert.equal(calls,3);
  assert.equal(got.days.reduce((sum,d)=>sum+d.issues,0),101);
  assert.ok(!JSON.stringify(got).includes(token));
});

test("GitHub rejects untrusted targets, unstable pagination and provider errors",async()=>{
  const safe=e=>e.safe && !e.message.includes(token);
  let calls=0;
  for(const repo of ["example/..","user/repo?x","user/repo/issue","https://example.com"])await assert.rejects(read({repo},async()=>{calls++;}),safe);
  assert.equal(calls,0);
  await assert.rejects(read({token},async()=>{throw Object.assign(new Error(token),{status:403});}),safe);
  await assert.rejects(read({},async url=>url.endsWith(repo)?metadata:Array.from({length:100},(_,i)=>issue(i+1,"2026-11-30T01:00:00Z"))),safe);
});
