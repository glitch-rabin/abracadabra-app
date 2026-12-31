import {randomUUID} from "node:crypto";

// An agent is never given the list of running apps or any assignment controls.
// Every action, even in a hands-free project, needs its own desktop approval.
// `allowed()`: is Mac control switched on right now? It is looked at again after every wait, your answer's too, and
// `request.switchedOff()` takes back the questions that wait.
export function createAppDoor({control,store,turns,asks,emit,allowed=()=>true,timeout=60000}){
  const pending=new Set();
  const waiting=new Set(); // the answers of the questions that wait for you
  request.switchedOff=()=>{for(const answer of [...waiting])answer(null)};
  return request;
  async function request(member,room,command,{query,handle}={}){
    const project=store.projects.get(room.project);
    const key=member.id+":"+room.id;
    const turn=turns.get(key);
    const active=()=>allowed() && project && turn && !turn.own && !turn.delegation && !turn.cancelled &&
      store.projects.get(room.project)===project && turns.get(key)===turn && member.def?.permissions!=="never";
    if(!active())return {message:"App control needs an active chat in this project."};
    const state=await control.list(project);
    if(!active())return {message:"App control needs an active chat in this project."};
    const target=state.apps.find(a=>a.id===state.selected);
    if(!target || state.problem || !state.session || !state.actions.length)
      return {message:"No app available. Ask the user to assign a running app in Connections → This Mac."};
    if(command==="status")return {app:target.name,actions:state.actions.map(a=>a.id)};
    const finding=command==="find", invoking=command==="invoke";
    if((finding || invoking) && !state.authorized)
      return {message:"Allow Accessibility for the Mac helper in Connections → This Mac first."};
    if(finding && (typeof query!=="string" || !query.trim() || query.length>80 || /\p{C}/u.test(query)))
      return {message:"Give a short command name to find in the assigned app."};
    const item=invoking && control.preview(project,state.session,handle,turn);
    if(invoking && !item)return {message:"Find the command again in this turn. Previous results are no longer available."};
    const action=finding ? {label:"Share matching control names with this agent for “"+query.trim()+"”"}
      : invoking ? {label:(item.kind==="shortcut"?"Send shortcut":"Press "+item.kind)+" · "+item.label}
      : state.actions.find(a=>a.id===command);
    if(!action || !active())return {message:"This action is unavailable for the assigned app."};
    if(pending.has(project.id))return {message:"Another request is waiting for approval."};
    pending.add(project.id);
    try{
      const id=randomUUID();
      const view={id,desktopOnly:true,agent:member.id,room:room.id,turn:turn.id,title:"Control "+target.name,
        detail:action.label+" · "+target.name+" ("+target.id+")"+
          (item && item.kind==="shortcut"?" · Uses the focused editor. Custom shortcuts may have different effects.":""),
        options:[{id:"deny",name:"Decline",kind:"reject_once"},{id:"allow",name:"Allow once",kind:"allow_once"}]};
      const allowed=await new Promise(resolve=>{
        const answer=option=>{
          if(!asks.delete(id))return;
          waiting.delete(answer);
          clearTimeout(timer);
          turn.asks.delete(id);
          turn.alive?.();
          emit("ask-done",{id});
          resolve(option==="allow");
        };
        const timer=setTimeout(()=>answer(null),timeout);
        turn.asks.add(id);
        waiting.add(answer);
        asks.set(id,{view,answer,desktopOnly:true});
        emit("ask",view);
      });
      if(!allowed || !active())return {message:"Action declined, expired or cancelled."};
      const scope={id:target.id,session:state.session};
      if(finding){
        const snapshot=await control.act(project,{action:"inspect",...scope},turn,active);
        if(!active())return {message:"This chat is no longer active."};
        const words=query.trim().toLowerCase().split(/\s+/);
        const matches=snapshot.commands.filter(row=>words.every(w=>row.label.toLowerCase().includes(w)));
        return {app:target.name,matches:matches.slice(0,10),limited:snapshot.truncated || matches.length>10};
      }
      const request=invoking ? {action:"invoke",handle} : {action:"perform",command};
      await control.act(project,{...request,...scope},turn,active);
      return {app:target.name,action:command,ok:true};
    }finally{pending.delete(project.id)}
  }
}
