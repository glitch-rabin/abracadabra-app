import {randomUUID} from "node:crypto";
import {privateStore} from "./integrations/service.mjs";

const fail = (message,status=400) => {throw Object.assign(new Error(message),{status,safe:true});};
const localDay = d => [d.getFullYear(),d.getMonth()+1,d.getDate()].join("-");
const clock = d => d.getHours()*60+d.getMinutes();
const slot = row => Number(row.time.slice(0,2))*60+Number(row.time.slice(3));

// No agent turns, external actions or posting are available to the timer. Its
// only sink is a new unaddressed draft. Local wall time follows this Mac.
// `allowed()`: are the parts it works with (Tools runs the script, Socials keeps the draft) switched on? While one
// is off no schedule is made, none runs, and no draft is saved. A slot that comes round meanwhile is passed over and
// written down as skipped: switching the part on again never makes up for it.
export function draftSchedules({home,store,tools,saveDraft,allowed=()=>true,now=()=>new Date(),disk=privateStore(home)}) {
  const active=new Set();
  const key = project => "draft-schedules:v1:"+project.id;
  const read = project => disk.get(key(project))?.rows || [];
  const running = new Set();
  function write(project,rows) {
    disk.set(key(project),{rows});
    if (rows.some(r=>r.enabled)) active.add(project.id);
    else active.delete(project.id);
  }
  function view(row){
    if(!row)return null;
    const {id,day,time,enabled,status,at,draft,version,rev}=row;
    return {id,day,time,enabled,status,at,draft,version,rev};
  }
  function checked(project,id,version) {
    const tool=tools.list(project).find(t=>t.id===id && !t.builtin && t.approved && t.kind==="script" && t.version===version);
    if(!tool?.approvalId)fail("Review the current script in this project first.",409);
    const {ready,access,current}=tools.inspect(id,project,version);
    if(!ready || !access || current!==version)fail("Review the current connections first.",409);
    return {tool,access};
  }
  function edit(project,body) {
    const rows=read(project);
    const {id,version,action,rev}=body;
    if(typeof id!=="string" || !id)fail("Choose a tool.");
    const before=rows.find(r=>r.id===id);
    if(action==="read"){
      if(!before)return {schedule:null};
      let available=false;
      if(before.version===version) {
        try {
          const {tool,access}=checked(project,id,version);
          available=tool.approvalId===before.approvalId && access===before.access;
        } catch (error) { if(error.status!==409)throw error; }
      }
      return {schedule:{...view(before),needsReview:!available,...(available?{inputs:before.inputs}:{})}};
    }
    if((rev??null)!==(before?.rev??null))fail("This schedule changed. Reopen it to review.",409);
    const other=rows.filter(r=>r.id!==id);
    if(action==="remove" && before) {
      write(project,other);
      return {schedule:null};
    }
    if(action==="pause" && before) {
      const row={...before,rev:randomUUID(),enabled:false,status:"paused"};
      write(project,[...other,row]);
      return {schedule:view(row)};
    }
    if(action!=="save")fail("Unknown schedule action.");
    if(!allowed())fail("Switch on Tools and Socials in Settings, under Parts, first.",409);
    const {day,time,inputs}=body;
    if(!Number.isInteger(day)||day<0||day>6||typeof time!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))fail("Choose a weekday and local time.");
    if(other.length>=20)fail("Remove another schedule first.");
    const {tool,access}=checked(project,id,version);
    if(body.approvalId!==tool.approvalId)fail("Approval changed. Reopen the tool to review.",409);
    if(!inputs||typeof inputs!=="object"||Array.isArray(inputs)||JSON.stringify(inputs).length>8000||
      Object.entries(inputs).some(([k,v])=>!tool.inputs.some(f=>f.id===k)||!["string","number","boolean"].includes(typeof v)))
      fail("Use only this version's named inputs, up to 8,000 characters.");
    const row={id,version,access,approvalId:tool.approvalId,inputs,day,time,enabled:true,status:"ready",rev:randomUUID(),createdAt:+now(),
      last:before?.last,at:before?.at,draft:before?.draft};
    write(project,[...other,row]);
    return {schedule:view(row)};
  }

  // Claim the weekly slot on disk before executing. A crash can require review,
  // but a restart cannot run the slot a second time.
  async function due(project,row,date) {
    const minute=clock(date)-slot(row);
    if(!row.enabled || date.getDay()!==row.day || minute<0 || minute>10 ||
        row.last===localDay(date) || new Date(date).setSeconds(0,0)-minute*60000+60000<=row.createdAt)return;
    const runId=project.id+"|"+row.id;
    if(running.has(runId))return;
    const rows=read(project);
    const target=rows.find(r=>r.id===row.id && r.rev===row.rev);
    if(!target)return;
    const claim=randomUUID();
    const started = allowed(); // a new generation after either part was switched off and on
    if(!started){
      Object.assign(target,{last:localDay(date),rev:claim,at:date.toISOString(),status:"skipped",draft:""});
      write(project,rows);
      return;
    }
    Object.assign(target,{last:localDay(date),rev:claim,at:date.toISOString(),status:"running",draft:""});
    write(project,rows);
    const fresh=()=>store.projects.get(project.id)===project && read(project).find(r=>r.rev===claim && r.enabled);
    function finish(status,draft="") {
      const rows=read(project),saved=rows.find(r=>r.rev===claim);
      if(!saved)return;
      Object.assign(saved,{status,draft,rev:randomUUID(),enabled:status==="saved"||status==="empty"});
      write(project,rows);
    }
    running.add(runId);
    try {
      const valid=()=>{
        if(allowed() !== started || !fresh())return false;
        const {access,tool}=checked(project,row.id,row.version);
        return access===row.access && row.approvalId && tool.approvalId===row.approvalId;
      };
      if(!valid())return finish("review");
      const result=await tools.run(row.id,{project,inputs:row.inputs,version:row.version,approvalId:row.approvalId});
      if(!valid())return finish("review");
      const text=String(result?.output??"").trim();
      if(!result?.ok || [...text].length>5000)return finish("review");
      if(!text || result.empty)return finish("empty");
      const draft=await saveDraft({text,project:project.id,to:[],media:[]});
      finish("saved",draft.id);
    } catch { finish("review"); }
    finally { running.delete(runId); }
  }
  function restore(){
    for(const project of store.projects.values()){
      try{
        const rows=read(project);
        if(rows.some(r=>r.status==="running"))write(project,rows.map(r=>r.status==="running"?
          {...r,enabled:false,status:"interrupted",rev:randomUUID()}:r));
        else if(rows.some(r=>r.enabled))active.add(project.id);
      }catch{ /* Leave unreadable state intact and inactive. */ }
    }
  }
  let processing=false;
  async function tick(){
    if(processing || !active.size)return;
    processing=true;
    try {
      for(const projectId of [...active]) {
        const project=store.projects.get(projectId);
        if(!project){active.delete(projectId);continue;}
        try{ for(const row of read(project))await due(project,row,now()); }
        catch {active.delete(projectId);}
      }
    } finally {processing=false;}
  }
  return {edit,restore,tick};
}
