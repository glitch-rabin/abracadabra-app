// Results stay on this machine. One version per project prevents two open windows
// from silently overwriting each other's notes during an edit or one-time import.
import {privateStore} from "./service.mjs";

const fail=(status,message)=>Object.assign(new Error(message),{status,safe:true});
const text=(v,max)=>typeof v==="string" && v.length<=max;

export function createExperiments(home) {
  const {get,set}=privateStore(home);
  const slot=project=>"growth-experiments:v1:"+project.id;
  const read=project=>get(slot(project)) || {revision:0,items:[]};
  function save(project,{revision,items}) {
    if(read(project).revision!==revision)
      throw fail(409,"Another window changed this project. Copy your edits and reopen Experiments.");
    if(!Array.isArray(items) || new Set(items.map(t=>t?.id)).size!==items.length)
      throw fail(400,"Invalid experiments.");
    const rows=items.map(t=>{
      if(!text(t?.id,100)||!t.id||!text(t.brief,1200)||!text(t.measure,300)||!text(t.created,50)||
          (t.outcome!=null&&!text(t.outcome,1000)))throw fail(400,"Check the experiment fields.");
      const b=t.baseline;
      if(b && (!Number.isFinite(b.value) || !Array.isArray(b.period) || b.period.length!==2 ||
        !b.period.every(d=>text(d,40)) || !text(b.metric,140) ||
        !["source","account","title","syncedAt","dimension","item","currency","filters"].every(k=>b[k]==null||text(b[k],5000))))
          throw fail(400,"This experiment needs a valid baseline.");
      return {id:t.id,brief:t.brief,measure:t.measure,created:t.created,baseline:b || null,...(t.outcome?{outcome:t.outcome}:{})};
    });
    const data={revision:revision+1,items:rows};
    if(Buffer.byteLength(JSON.stringify(data))>950000)throw fail(413,"This project's experiment history is full.");
    set(slot(project),data);
    return data;
  }
  return {read,save};
}
