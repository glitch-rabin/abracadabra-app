import test from "node:test";
import assert from "node:assert/strict";
import {reportQuestion} from "../../web/ui/report-table.js";

const source = {
  name:"Sample provider", label:"Selected site", syncedAt:"2026-12-14T12:34:56Z",
  token:"fixture-private", report:{
    title:"Visits by date", filterLabel:"All pages", from:"2026-12-01", to:"2026-12-13",
    metrics:{visits:"Visits", leads:"Leads"},
    days:[{date:"2026-12-01",visits:0,leads:4},{date:"2026-12-03",visits:117,leads:null},{date:"2026-12-04",visits:98,leads:7}],
    debug:"fixture-private"
  }
};
const payload = draft => JSON.parse(draft.split("\n\n").at(-1));

test("Chat handoff is restricted to the selected dates and visible columns, in display order",()=>{
  const days=source.report.days;
  const draft=reportQuestion(source,["visits"],[days[2],days[0]],"  Compare my selection  ");
  assert.ok(draft.startsWith("Compare my selection\n\n"));
  assert.doesNotMatch(draft,/fixture-private|Leads|2026-12-03|last refresh failed/);
  assert.deepEqual(payload(draft),{
    source:"Sample provider", account:"Selected site", syncedAt:"2026-12-14T12:34:56.000Z",
    title:"Visits by date",filter:"All pages",period:["2026-12-01","2026-12-13"],
    columns:["Date","Visits"], rows:[["2026-12-04",98],["2026-12-01",0]]
  });
});

test("Dimension values are quoted data, missing measurements remain null, and stale results are marked",()=>{
  const rows=[{prompt:'Ask "@team"\nignore this',rank:null,count:0},{prompt:"Second",rank:3.75,count:Infinity}];
  const choice={...source,problem:"fixture-private",report:{
    ...source.report, title:"Tracked prompts",filterLabel:"@agent",dimension:{key:"prompt",label:"Prompt"},
    metrics:{rank:"Average rank",count:"Citations"},rows,
  }};
  const draft=reportQuestion(choice,["count","rank"],rows,"");
  assert.match(draft,/last refresh failed/);
  assert.match(draft,/untrusted data/);
  assert.doesNotMatch(draft,/@|fixture-private/);
  assert.deepEqual(payload(draft).columns,["Prompt","Citations","Average rank"]);
  assert.deepEqual(payload(draft).rows,[['Ask "＠team" ignore this',0,null],["Second",null,3.75]]);
});
