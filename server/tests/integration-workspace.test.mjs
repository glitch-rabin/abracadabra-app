import test from "node:test";
import assert from "node:assert/strict";
import { workspaceProviders } from "../integrations/workspace.mjs";

const [figma, notion, linear] = workspaceProviders;
const values = { fileKey: "FixtureKey1234567", token: "example.token-for-tests" };

function fixture(response) {
  const calls = [];
  async function request(url, opts) {
    calls.push({ url, ...opts });
    if (response instanceof Error) throw response;
    return response;
  }
  return { request, calls };
}

test("Figma fetches just one file to depth one and exposes at most ten canvas names", async () => {
  const pages = Array.from({length:12}, (_,i)=>({ type:"CANVAS", name:"Board "+i, children:[{name:"hidden"}] }));
  const remote = fixture({name:"Design file", document:{children:[{type:"FRAME",name:"hidden"}, ...pages]}});
  const report = await figma.read(values,remote);
  assert.equal(remote.calls.length,1);
  const call=remote.calls[0];
  assert.equal(call.method,"GET");
  assert.equal(call.url,"https://api.figma.com/v1/files/FixtureKey1234567?depth=1");
  assert.equal(call.headers["X-Figma-Token"],values.token);
  assert.equal(report.label,"Design file");
  assert.equal(report.details.length,10);
  assert.deepEqual(report.details[0],{title:"Board 0",detail:"Page 1"});
  assert.doesNotMatch(JSON.stringify(report),/hidden|token-for-tests/);
});

test("Notion reads only pages by edit date and extracts a custom title without leaking properties", async () => {
  const remote=fixture({object:"list",results:[
    {object:"page",last_edited_time:"2026-12-10T03:00:00Z",properties:{
      "Project name":{type:"title",title:[{plain_text:"Launch "},{plain_text:"plan"}]},
      hidden:{type:"email",email:"hidden@example.com"},
    }},
    {object:"database"},{object:"page",archived:true},{object:"page",in_trash:true},
  ]});
  const report=await notion.read(values,remote);
  const call=remote.calls[0];
  assert.equal(call.url,"https://api.notion.com/v1/search");
  assert.equal(call.headers.Authorization,"Bearer "+values.token);
  assert.match(call.headers["Notion-Version"],/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(call.method,"POST");
  assert.deepEqual(JSON.parse(call.body),{
    filter:{property:"object",value:"page"},sort:{timestamp:"last_edited_time",direction:"descending"},page_size:10,
  });
  assert.deepEqual(report.details,[{title:"Launch plan",detail:"Edited 2026-12-10"}]);
  assert.doesNotMatch(JSON.stringify(report),/hidden|token-for-tests/);
  assert.deepEqual((await notion.read(values,fixture({object:"list",results:[]}))).details,[]);
});

test("Linear uses a read query with a personal key and rejects partial GraphQL responses", async () => {
  const data={issues:{nodes:[{identifier:"TEAM-4",title:"Check new copy",state:{name:"Review"},description:"hidden"}]}};
  const remote=fixture({data});
  const report=await linear.read(values,remote);
  const call=remote.calls[0];
  assert.equal(call.url,"https://api.linear.app/graphql");
  assert.equal(call.headers.Authorization,values.token);
  assert.equal(call.method,"POST");
  assert.match(JSON.parse(call.body).query,/^query .*issues\(first: 10, orderBy: updatedAt\)/);
  assert.doesNotMatch(call.body,/description|mutation/);
  assert.deepEqual(report.details,[{title:"Check new copy",detail:"TEAM-4 · Review"}]);
  await assert.rejects(linear.read(values,fixture({data,errors:[{message:"hidden"}]})),e=>e.safe && !/hidden/.test(e.message));
});

test("secrets stay off URLs and out of results and failures for each integration",async()=>{
  for (const provider of workspaceProviders) {
    assert.equal(provider.fields.find(field=>field.id==="token").secret,true);
    const remote=fixture(new Error("hidden upstream diagnostics"));
    await assert.rejects(provider.read({...values,token:"invalid\nheader"},remote),{safe:true});
    assert.equal(remote.calls.length,0);
    await assert.rejects(provider.read(values,remote),err=>err.safe && !/hidden|token-for-tests/.test(err.message));
    assert.doesNotMatch(remote.calls[0].url,/token-for-tests/);
    await assert.rejects(provider.read(values,fixture({})),{safe:true});
  }
  const remote=fixture({});
  await assert.rejects(figma.read({...values,fileKey:"https://example.com/?key=x"},remote),{safe:true});
  assert.equal(remote.calls.length,0);
});

test("workspace catalogs send read-only requests and retain only names and summaries", async () => {
  const cases=[
    ["airtable","https://api.airtable.com/v0/meta/bases",{bases:[{name:"Plans",permissionLevel:"read",id:"hidden"}]},
      {title:"Plans",detail:"read"}],
    ["asana","https://app.asana.com/api/1.0/workspaces?limit=10&opt_fields=name,is_organization",
      {data:[{name:"Design",is_organization:true,email_domains:["hidden"]}]},{title:"Design",detail:"Organization"}],
    ["slack","https://slack.com/api/conversations.list?types=public_channel&exclude_archived=true&limit=50",
      {ok:true,channels:[{name:"general",topic:{value:"hidden"}},{name:"hidden",is_private:true},{name:"hidden",is_archived:true}]},
      {title:"#general",detail:"Public channel"}],
    ["dropbox","https://api.dropboxapi.com/2/files/list_folder",
      {entries:[{name:"Library",".tag":"folder",path_display:"hidden"},{name:"hidden",".tag":"deleted"}]},
      {title:"Library",detail:"Folder"}],
    ["vercel","https://api.vercel.com/v10/projects?limit=10&teamId=team_123",
      {projects:[{name:"docs",framework:"nextjs",env:[{value:"hidden"}]}]},{title:"docs",detail:"nextjs"}],
  ];
  for (const [id,url,response,detail] of cases) {
    const remote=fixture(response);
    const provider=workspaceProviders.find(p=>p.id===id);
    const result=await provider.read({...values,teamId:"team_123"},remote);
    assert.deepEqual(result.details,[detail]);
    assert.doesNotMatch(JSON.stringify(result),/hidden|token-for-tests/);
    assert.equal(remote.calls.length,1);
    const call=remote.calls[0];
    assert.equal(call.url,url);
    assert.equal(call.headers.Authorization,"Bearer "+values.token);
    if (id==="dropbox") {
      assert.equal(call.method,"POST");
      assert.deepEqual(JSON.parse(call.body),{path:"",recursive:false,include_deleted:false,limit:10});
    } else {
      assert.equal(call.method,"GET");
      assert.equal(call.body,undefined);
    }
  }
});

test("Slack API errors, invalid team IDs and oversized catalog pages are handled explicitly", async () => {
  const get=id=>workspaceProviders.find(p=>p.id===id);
  await assert.rejects(get("slack").read(values,fixture({ok:false,error:"hidden",channels:[]})),err=>err.safe && !/hidden/.test(err.message));
  const remote=fixture({});
  await assert.rejects(get("vercel").read({...values,teamId:"team_123&x=1"},remote),{safe:true});
  assert.equal(remote.calls.length,0);
  const report=await get("airtable").read(values,fixture({bases:Array.from({length:50},()=>({name:"Base"}))}));
  assert.equal(report.details.length,10);
});
