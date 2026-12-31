// Keep the gallery, board and project settings on the same provider.
// The project choice is persisted by the server, never in global preferences.
export function createRouting(api,changed) {
  const cache=new Map(),jobs=new Map();
  const path=project=>"/api/studio-routing/"+encodeURIComponent(project.id);
  function request(project,id) {
    const key=project.id;
    const last=jobs.get(key);
    if(last && id===undefined)return last;
    const task=(async()=>{
      if(last)await last.catch(()=>{});
      const value=await api(path(project),id===undefined?undefined:{action:"select",id});
      if(!Array.isArray(value?.options) || typeof value.selected!=="string" ||
         (id!==undefined && value.selected!==id))throw new Error("Check the Studio provider and try again.");
      return value;
    })();
    jobs.set(key,task);
    task.then(value=>{
      if(jobs.get(key)!==task)return;
      jobs.delete(key);
      cache.set(key,value);
      changed(project,value);
    },()=>{
      if(jobs.get(key)!==task)return;
      jobs.delete(key);
      // A failed save is ambiguous. Keep the last confirmed identity visible,
      // block generation and require a fresh read. Never replay the write.
      cache.set(key,{selected:"",options:[],...cache.get(key),error:true,problem:"Couldn’t verify the Studio provider. Retry before making anything."});
      changed(project,cache.get(key));
    });
    return task;
  }
  return {
    read:project=>request(project),select:(project,id)=>request(project,id),
    get:project=>cache.get(project?.id),busy:project=>jobs.has(project?.id),
    async draft(project,body) {
      try { return await api(path(project),{...body,action:"draft"}); }
      catch(error) {
        // A project binding can disappear or change on another screen.
        // Refresh the choices, but never choose the replacement or send a draft.
        if(error.status===409) await request(project).catch(()=>{});
        throw error;
      }
    },
  };
}

export function selectedProvider(view) {
  if(!view?.selected)return null;
  return view.options.find(o=>o.id===view.selected) || {id:view.selected,name:"Unavailable",ready:false,kind:"unavailable"};
}

// Settings groups additional Kie accounts into one row. Opening that row must
// respect the project's selected account, even when its key needs replacing.
export function nativeStatus(tool,view) {
  if(tool.target!=="studio" || !view || view.error)return null;
  const accounts=view.options.filter(p=>p.kind==="native" && p.tool===tool.id);
  if(!accounts.length)return null;
  const pinned=accounts.find(p=>p.id===view.selected);
  const ready=accounts.filter(p=>p.ready);
  const target=pinned || ready[0] || accounts[0];
  const blocked=!target.ready && (pinned || ["refused","trouble","unknown"].includes(target.state));
  const hint=[target.id!==tool.id && target.name,target.detail,pinned && "Default",
    !pinned && ready.length>1 && ready.length+" accounts"].filter(Boolean).join(" · ");
  return {connected:ready.length>0,problem:blocked?hint:"",hint,destination:target.id};
}

export function providerPicker({el,icon,view,choose,setup,add,openNative,compact=false}) {
  const current=selectedProvider(view);
  const ready=view.options.filter(p=>p.kind==="native" && p.ready);
  const auto=ready.length===0 ? "No account ready" : ready.length===1 ? ready[0].name : ready.length+" accounts ready";
  const option=(value,text)=>el("option",{value,text});
  const select=el("select",{"aria-label":"Default Studio provider"},option("","Auto · "+auto));
  for(const [kind,label] of [["native","Generate in Studio"],["agent","Draft with an agent"],["custom","Draft with a custom connector"]]){
    const items=view.options.filter(p=>p.kind===kind);
    if(!items.length)continue;
    select.append(el("optgroup",{label},items.map(p=>option(p.id,
      p.name+(kind==="custom"?"":" · "+p.detail)))));
  }
  if(current?.kind==="unavailable")select.append(option(current.id,"Unavailable · Choose another"));
  // Selecting the active option in a native menu does not fire change. Give
  // setup its own action so a broken default never requires a detour via Auto.
  if(current && current.kind!=="unavailable" && !current.ready)
    select.append(option("?","Set up "+current.name+"…"));
  if(view.problem && current?.ready)select.append(option("!","Confirm "+current.name+" · "+current.detail));
  select.append(option("+","Add custom provider…"));
  select.value=view.selected;
  select.onchange=async()=>{
    const id=select.value;
    select.value=view.selected;
    if(id==="+")return add();
    const item=id==="?"?current:view.options.find(o=>o.id===id);
    if(item && !item.ready) {
      if(item.kind==="native")return openNative(item.id);
      return setup(item.tool);
    }
    select.disabled=true;
    try{await choose(id==="!" ? view.selected : id)}
    finally{select.disabled=false}
  };
  const description=!current ? "Auto · "+auto :
    view.problem || (current.kind==="native" ? "Generate in Studio with "+current.name :
      "Draft with "+current.name+(current.kind==="agent"?" · "+current.detail:""));
  const text=!current ? (ready.length?"Auto":"Auto · Set up") :
    current.name+(current.ready && current.kind!=="native" ? (view.problem?" · Review":" · Draft") : "");
  select.setAttribute("aria-description",description);
  return el("label",{class:compact?"sb-provider sb-action":"ct-default ct-provider-picker",title:description},
    !compact && ready.length>0 && !current && el("span",{class:"ct-muted",text:"Default"}),
    current?.asset?el("img",{src:"/icons/tools/"+current.asset,alt:"",width:16,height:16}):compact&&icon("spark",14),
    el("span",{class:"ct-choice",text}),icon("down",12),select);
}
