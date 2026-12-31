import {createStudioRouting} from "./studio-routing.mjs";
import {createMac} from "./mac.mjs";
import {createRoutes} from "./routes.mjs";
import {createIntegrations} from "./service.mjs";
import {googleProviders} from "./google.mjs";
import {directProviders} from "./direct.mjs";
import {workspaceProviders} from "./workspace.mjs";
import {githubProviders} from "./github.mjs";
import {creativeProviders} from "./creative.mjs";
import {visibilityProviders} from "./visibility.mjs";
import {extraProviders} from "./extra.mjs";

const providers = [...googleProviders, ...directProviders, ...githubProviders, ...workspaceProviders, ...creativeProviders,...extraProviders,...visibilityProviders];
const day=86400000;

function activity(store,studio,project) {
  // This is local workflow activity only. No filesystem scan and no attribution
  // of conversation counts to marketing outcomes.
  const stamp=new Date();
  const at=ms=>new Date(ms).toISOString().slice(0,10);
  const rows=new Map(Array.from({length:28},(_,i)=>{
    const date=at(+stamp-(27-i)*day);
    return [date,{date,messages:0,outputs:0}];
  }));
  function count(time,key) {
    if (!time || !Number.isFinite(+new Date(time)))return;
    const row=rows.get(at(time));
    if(row)row[key]++;
  }
  for(const room of store.rooms.values()) {
    if(room.archived || room.chief || room.project!==project.id)continue;
    for (const message of room.messages) if (message.kind==="msg" && message.from==="you")count(message.ts,"messages");
  }
  for (const job of studio.jobs.values())if(job.project===project.id && job.state==="done")count(job.doneAt,"outputs");
  const days=[...rows.values()];
  return {id:"activity",name:"Project activity",label:project.name,connected:true,syncedAt:stamp.toISOString(),
    report:{days,from:days[0].date,to:days.at(-1).date,metrics:{messages:"Messages sent",outputs:"Studio jobs completed"},details:[]}};
}

export function createLinks({home,store,studio,studioApps,connectors,members,setup,claude}) {
  const app=createIntegrations({home,providers});
  const routes=createRoutes({home,members,providers,setup,claude,connectors,mac:createMac({roots:studioApps.roots}),folderOf:p=>store.folderOf(p)});
  return {
    routing:createStudioRouting({home,routes,studio}),
    list(project) {
      let macApps=[];
      try{macApps=studioApps.list(project).apps.map(({id,installed,enabled})=>({id,installed,enabled}))}catch{}
      return {providers:app.list(project.id),routes:routes.list(project),macApps};
    },
    // Only catalog identity, display label and state belong in the chat brief.
    // Do not send report contents, configuration or provider errors here.
    sourceLabels(project,withAgents=false) {
      const direct=app.list(project.id).filter(p=>p.connected).map(p=>({
        id:p.id, name:p.name, asset:p.asset, label:p.label || "", attention:Boolean(p.problem),
        reportState:p.reportSpec ? (p.report?.metrics ? "ready" : "pending") : null,
      }));
      return withAgents ? direct.concat(routes.agentLabels(project)) : direct;
    },
    // Personal tools receive individual numeric series after approval.
    toolReports(project) {
      return app.list(project.id).filter(p=>p.connected && !p.problem && p.syncedAt && p.report?.days?.length && p.report?.metrics);
    },
    growth(project) {
      const sources=app.list(project.id).filter(p=>p.connected && p.reportSpec)
        .map(({id,name,asset,connected,label,problem,syncedAt,report,reportSpec,config,bindingId})=>
          ({id,name,asset,connected,label,problem,syncedAt,report,reportSpec,config,bindingId:bindingId ?? "legacy"}));
      const reports=sources.filter(p=>p.report?.metrics);
      const pending=sources.filter(p=>!p.report);
      const visibility=routes.visibility(project)
        .map(({id,name,asset,connected,label,problem})=>({id,name,asset,connected,label,problem}));
      return {reports,pending,visibility,activity:activity(store,studio,project)};
    },
    async act(project,body) {
      if(providers.some(p=>p.id===body?.id))return app.act(project.id,body);
      return routes.act(project,body);
    },
    // Keys for every agent (agent-accounts.mjs): what the agents’ door may list and read.
    agentAccounts(project) { return app.agentAccounts(project.id); },
    agentRead(project,body,allowed) { return app.agentRead(project.id,body,allowed); },
  };
}
