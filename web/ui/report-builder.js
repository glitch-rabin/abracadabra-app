// Report controls come from the selected project's source. This form never
// sees a key, raw response, host name, or command to run.
// A failed first query belongs to this exact connection snapshot. Never save
// its filters across a project switch, a reconnect, or a page reload.
const firstAttempts=new WeakMap();
export function reportBuilder(ctx,choice,onBuilt,onCancel,preset) {
  const {el:e,icon}=ctx;
  const {reportSpec:spec,report}=choice;
  const connections=ctx.ui.connections;
  function reviewChangedAccount(err){
    if(err.status!==409 || !/connection changed|connect this account first/i.test(err.message))return false;
    // A different window changed the binding. Reload local account metadata
    // without reusing the old filters or submitting the request again.
    if(form.isConnected && ctx.ui.connections===connections){
      ctx.notice(err.message);
      delete ctx.ui.connections;
      ctx.refresh();
    }
    return true;
  }
  const prior=preset?.config || firstAttempts.get(choice) || choice.config || {};
  const day=86400000;
  const date=ms=>new Date(ms).toISOString().slice(0,10);
  const now=Date.now();
  const option=(id,text,selected)=>e("option",{value:String(id),text,selected:String(id)===String(selected)});
  const picker=(label,nodes)=>e("select",{"aria-label":label},nodes);
  const field=(label,node)=>e("label",{class:"rb-field"},e("span",{text:label}),node);
  const link=(text,onclick)=>e("button",{type:"button",class:"gr-btn gr-link",text,onclick});
  const current=()=>spec.datasets.find(ds=>ds.id===dataset.value);
  const dataset=picker("Dataset",spec.datasets.map(ds=>option(ds.id,ds.title,prior.dataset)));
  const days=prior.from?"custom":prior.days||Math.min(28,spec.maxDays);
  const presets=[7,14,28,30,60,90,spec.maxDays,...(prior.days?[prior.days]:[])];
  const range=picker("Reporting period",[
    ...[...new Set(presets)].filter(n=>n<=spec.maxDays).sort((a,b)=>a-b).map(n=>option(n,"Last "+n+" days",days)),
    option("custom","Custom dates",days)
  ]);
  const from=e("input",{type:"date","aria-label":"From",value:prior.from||date(now-Math.min(28,spec.maxDays)*day),max:date(now-day)});
  const to=e("input",{type:"date","aria-label":"Through",value:prior.to||date(now-day),max:date(now-day)});
  const dates=e("div",{class:"rb-grid"},field("From",from),field("Through",to));
  const limit=picker("Rows",(spec.limits||[]).map(n=>option(n,n,prior.limit||10)));
  const view=picker("Open as",[option("chart","Chart",prior.view),option("table","Table",prior.view)]);
  const right=e("div",{class:"rb-right"});
  const hint=e("p",{class:"rb-hint"});
  const error=e("p",{role:"alert",class:"rb-error",hidden:true});
  const summary=e("summary",{},icon("sliders",14), "Filter by monitor or model");
  const monitor=picker("Monitor",[option("","All monitors"),...(prior.monitor?[option(prior.monitor,"Saved monitor",prior.monitor)]:[])]);
  const model=picker("Model",[option("","All models"),...(prior.model?[option(prior.model,prior.model,prior.model)]:[])]);
  const filterStatus=e("div",{class:"rb-hint","aria-live":"polite"});
  const filters=e("details",{class:"rb-filters",open:!!(prior.model||prior.monitor)},summary,
    e("div",{class:"rb-grid"},field("Monitor",monitor),field("Model",model)),filterStatus);
  let monitors,loading=false;
  function fillModels(keep) {
    const ids=[...new Set(monitors.filter(row=>!monitor.value || row.id===monitor.value).flatMap(row=>row.models))].sort();
    model.replaceChildren(option("","All models"),...ids.map(id=>option(id,id,keep)));
    if(keep && !ids.includes(keep))model.append(option(keep,keep+" · Saved",keep));
  }
  monitor.onchange=()=>{if(monitors)fillModels("");else model.value="";};
  async function loadFilters(){
    if(!filters.open || loading || monitors || controls.disabled || !form.isConnected)return;
    loading=true;
    run.disabled=true;
    filterStatus.textContent="Loading filters…";
    try{
      const response=await ctx.reportOptions(choice.id,choice.bindingId);
      const kept=monitor.value;
      monitors=response.monitors;
      monitor.replaceChildren(option("","All monitors"),...monitors.map(m=>option(m.id,m.label,kept)));
      if(kept && !monitors.some(m=>m.id===kept))monitor.append(option(kept,"Saved monitor",kept));
      fillModels(model.value);
      filterStatus.textContent=monitors.length?"":"No monitors found. You can still run the full report.";
    }catch(err){
      if(!reviewChangedAccount(err))filterStatus.replaceChildren(e("span",{text:err.message}),link("Retry",loadFilters));
    }finally{loading=false;run.disabled=false;}
  }
  filters.ontoggle=loadFilters;
  function layout(){
    const ranked=current().kind==="list";
    dates.hidden=range.value!=="custom";
    right.replaceChildren(ranked?field("Rows",limit):field("Open as",view));
    hint.textContent=dates.hidden ? "Rolling window through yesterday, UTC." : "Fixed dates in UTC · Up to "+spec.maxDays+" days.";
    error.hidden=true;
  }
  range.onchange=dataset.onchange=layout;
  layout();
  const run=e("button",{type:"submit",class:"gr-btn gr-cta",text:report?"Update report":"Build report"});
  // Presets save query settings only. Applying one never refreshes an
  // account or replaces the existing report until the user submits.
  const localKey="growth-presets:v1:"+JSON.stringify([ctx.project.id,choice.id,choice.label]);
  const saved=()=>{
    const rows=JSON.parse(localStorage.getItem(localKey)||"[]");
    if(!Array.isArray(rows) || rows.some(p=>typeof p?.name!=="string" || !p.config))throw new Error();
    return rows;
  };
  const presetName=e("input",{type:"text","aria-label":"Preset name",maxlength:60,
    placeholder:"Name these settings",autocomplete:"off"});
  const status=e("div",{class:"rb-hint",role:"status"});
  const priorPicker=picker("Saved presets",[]);
  const unavailable=()=>{status.textContent="Can’t access local presets. Your report settings still work."};
  const remove=link("Remove",()=>{
    try{
      const items=saved();
      localStorage.setItem(localKey,JSON.stringify(items.filter(x=>x.name!==priorPicker.value)));
      showPresets();
      status.textContent="Removed from this Mac. The current report is unchanged.";
    }catch{unavailable()}
  });
  const store=link("Save preset",()=>{
    const name=presetName.value.trim();
    if(!name){status.textContent="Name the preset first.";presetName.focus();return}
    if(range.value==="custom" && (!from.value || !to.value || from.value>to.value || to.value>to.max ||
       Date.parse(to.value)-Date.parse(from.value)>=spec.maxDays*day)){
      status.textContent="Choose a valid reporting period first.";return
    }
    try{
      const items=saved();
      if(items.some(x=>x.name===name)){status.textContent="That name is in use. Choose another.";return}
      localStorage.setItem(localKey,JSON.stringify([...items,{name,config:readConfig()}]));
      showPresets(name);
      status.textContent="Saved on this Mac. No report was run.";
      presetName.value="";
    }catch{unavailable()}
  });
  presetName.onkeydown=event=>{
    if(event.key==="Enter" && !event.isComposing){event.preventDefault();store.click()}
  };
  function showPresets(selected){
    try{
      const items=saved();
      priorPicker.replaceChildren(option("","Choose a preset"),...items.map(x=>option(x.name,x.name,selected)));
      priorPicker.hidden=!items.length;
      remove.hidden=!priorPicker.value;
    }catch{priorPicker.hidden=remove.hidden=true;unavailable()}
  }
  const presetsPanel=e("details",{class:"rb-filters rb-presets",open:!!preset},
    e("summary",{},icon("right",12),"Saved presets"),
    e("div",{class:"rb-preset-row"},priorPicker,remove,presetName,store),
    status,e("p",{class:"rb-hint",text:"Only settings are saved. Running a preset updates the active report for this account."}));
  priorPicker.onchange=()=>{
    try{
      const picked=saved().find(x=>x.name===priorPicker.value);
      if(picked && !spec.datasets.some(d=>d.id===picked.config.dataset)){
        status.textContent="This dataset is no longer available.";remove.hidden=false;return
      }
      const next=reportBuilder(ctx,choice,onBuilt,onCancel,picked);
      form.replaceWith(next);
      next.querySelector(".rb-presets select").focus();
    }catch{unavailable()}
  };
  showPresets(preset?.name);
  const controls=e("fieldset",{},e("div",{class:"rb-grid"},
      spec.datasets.length>1 && field("Dataset",dataset),field("Period",range),right),dates,hint,
    spec.filters && filters,presetsPanel,error,
    e("div",{class:"rb-actions"},e("span",{text:report?"Updates the saved report for this source.":"Save to "+ctx.project.name}),
      !report && link("Manage connection",()=>ctx.configure(choice.id)),
      onCancel && link("Cancel",onCancel),run));
  const form=e("form",{class:"rb-form","aria-label":"Configure report"},
    e("div",{class:"rb-heading"},choice.asset && e("img",{src:"/icons/tools/"+choice.asset,width:27,height:27,alt:""}),
      e("div",{},e("strong",{text:choice.name}),e("span",{text:choice.label}))),
    controls);
  if(!report && choice.problem && !preset){
    error.hidden=false;
    error.textContent=choice.problem+" Your connection is saved.";
  }
  function readConfig(){
    const ranked=current().kind==="list";
    return {dataset:dataset.value,view:ranked?"table":view.value,
      ...(ranked?{limit:+limit.value}:{}),
      ...(range.value==="custom"?{from:from.value,to:to.value}:{days:+range.value}),
      ...(spec.filters && model.value?{model:model.value}:{}),
      ...(spec.filters && monitor.value?{monitor:monitor.value}:{})};
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    if(controls.disabled || loading || ctx.ui.connections!==connections)return;
    const config=readConfig();
    const page=form.closest(".gr-page");
    error.hidden=true;
    const caption=run.textContent;
    controls.disabled=true;
    run.textContent="Reading…";
    try {
      await ctx.buildReport(choice.id,config,choice.bindingId);
      if(ctx.ui.connections!==connections)return;
      firstAttempts.delete(choice);
      delete ctx.ui.connections;
      if(form.isConnected)onBuilt(config);
      else if(page?.isConnected)ctx.refresh();
    }catch(err){
      if(ctx.ui.connections!==connections || reviewChangedAccount(err))return;
      if(!report){
        firstAttempts.set(choice,config);
        choice.problem=err.message || "The first report could not be read.";
      }
      if(!form.isConnected){
        if(!report && page?.isConnected)ctx.refresh();
        return;
      }
      error.textContent=err.message+(!err.status?"":report?" Your saved report is unchanged.":" Your connection is saved.");
      error.hidden=false;
    }finally{controls.disabled=false;run.textContent=caption;}
  };
  return form;
}
