// Weekly drafts reuse a reviewed project script. Editing the time after a
// restart must preserve the saved values, including deliberate empty values.
const weekdays=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const status={
  ready:"Scheduled", paused:"Paused", running:"Running", saved:"Draft saved in Socials",
  review:"Paused. Check the inputs and account access before resuming.",
  empty:"No output last time", interrupted:"Interrupted. Check Socials before resuming.",
  skipped:"Skipped last time: Tools or Socials was off",
};

function invalidInputs(fields,inputs) {
  if (JSON.stringify(inputs).length>8000) return "Shorten the inputs to fit the 8,000-character limit.";
  for (const field of fields) {
    const value=String(inputs[field.id]??"");
    if (field.type==="select" && !field.options?.includes(value)) return "Choose an option for "+field.label+".";
    if (field.type==="number" && value!=="" && !Number.isFinite(Number(value))) return "Enter a number for "+field.label+".";
  }
  return "";
}

export async function editSchedule({el,api,flash,current,project,tool,inputs,inspect,signal}) {
  const live=()=>!signal.aborted && current();
  if(!live()) return;
  const path="/api/draft-schedules/"+encodeURIComponent(project.id);
  const request=(action,values)=>api(path,{id:tool.id,version:tool.version,action,...values});
  let saved;
  try { saved=(await request("read")).schedule; }
  catch(e){if(live())flash(e.message);return;}
  if(!live())return;
  const permitted=tool.approved && tool.approvalId && tool.kind==="script";
  if (!saved && !permitted) {
    if (tool.kind==="script") return inspect();
    flash("Only reviewed scripts can make weekly drafts.");
    return;
  }
  const sheet=el("dialog",{class:"review-sheet draft-schedule","aria-label":"Weekly draft"});
  const day=el("select",{"aria-label":"Weekday"},weekdays.map((name,i)=>el("option",{value:String(i),text:name})));
  day.value=String(saved?.day??1);
  const time=el("input",{type:"time",step:60,required:true,"aria-label":"Local time",value:saved?.time||"09:00"});
  const message=el("p",{role:"status","aria-live":"polite"});
  const footer=el("footer");
  const fields=tool.inputs;
  const validPrior=saved && !saved.needsReview && saved.version===tool.version && saved.inputs && permitted;
  // The stored object can omit fields with defaults. Preserve it exactly when
  // the user changes only the day or time.
  let data=validPrior?saved.inputs:inputs;
  let rebind=Boolean(saved && !validPrior);
  let busy=false, stale=false, removing=false;
  const details=el("details",{open:rebind});
  function button(text,action,onclick) {
    return el("button",{type:"button",class:"btn",text,"data-schedule-action":action,onclick});
  }
  const save=button(!saved?"Schedule draft":saved.enabled?"Save schedule":"Resume schedule","save",()=>apply("save"));
  const cancel=button("Cancel","close",()=>sheet.close());
  function problem() {
    if(!permitted) return "Review the current script before scheduling it.";
    if(rebind) return "The version or access changed. Confirm the current inputs to replace the old schedule.";
    if(!/^[0-6]$/.test(day.value) || !time.validity.valid || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time.value))
      return "Choose a weekday and time.";
    return invalidInputs(fields,data);
  }
  function validate() {
    if (busy || stale || removing) return;
    const reason=problem();
    save.disabled=Boolean(reason);
    message.textContent=reason;
  }
  function describe() {
    const prior=validPrior && data===saved.inputs;
    details.replaceChildren(
      el("summary",{text:prior?"Saved inputs":"Current inputs"}),
      ...fields.map(field=>el("p",{text:field.label+" · "+(String(data[field.id]??field.default??"") || "Empty")})),
      el("p",{text:"Saved on this Mac. Keep credentials out of inputs."}),
    );
    if(validPrior && fields.some(f=>(saved.inputs[f.id]??f.default)!==(inputs[f.id]??f.default))) {
      details.append(button(prior?"Use current inputs":"Use saved inputs","switch-inputs",()=>{
        data=prior?inputs:saved.inputs;
        describe();
        validate();
      }));
    }
  }
  function actions(){
    if(removing) {
      message.textContent="Remove the schedule? Drafts already saved in Socials will stay.";
      footer.replaceChildren(button("Go back","back",()=>{removing=false;actions();}),
        button("Remove schedule","confirm-remove",()=>apply("remove")));
      return;
    }
    footer.replaceChildren();
    if(saved)footer.append(button("Remove","remove",()=>{removing=true;actions();}));
    if(saved?.enabled)footer.append(button("Pause","pause",()=>apply("pause")));
    footer.append(cancel);
    if(permitted) {
      if(rebind)footer.append(button("Use current version","replace",()=>{rebind=false;actions();}));
      else footer.append(save);
    } else if(tool.kind==="script") {
      footer.append(button("Review version","inspect",()=>{sheet.close();void inspect();}));
    }
    validate();
  }
  async function apply(action){
    if (busy || stale || !sheet.open) return;
    if (!live()) return sheet.close();
    if (action==="save" && problem()) return validate();
    busy=true;
    const values=action==="save"?{day:Number(day.value),time:time.value,inputs:data,approvalId:tool.approvalId}:{};
    const controls=sheet.querySelectorAll("button,input,select");
    controls.forEach(b=>b.disabled=true);
    try {
      await request(action,{rev:saved?.rev??null,...values});
      sheet.close();
      if(live())flash(action==="save"?"Weekly draft scheduled.":action==="pause"?"Schedule paused.":"Schedule removed.");
    } catch(e) {
      if(!live() || !sheet.open) return;
      busy=false;
      if(e.status===409 || !e.status) {
        stale=true;
        footer.replaceChildren(cancel);
        cancel.disabled=false;
        message.textContent=e.status===409?e.message:"Couldn’t confirm the change. Reopen the schedule to check.";
      } else {
        controls.forEach(b=>b.disabled=false);
        validate();message.textContent=e.message;
      }
    }
  }
  sheet.append(el("h2",{text:"Weekly draft"}),
    el("p",{text:project.name+" · "+tool.name+" · "+tool.version.slice(0,8)}));
  if(saved)sheet.append(el("p",{"data-schedule-status":saved.status,text:
    (saved.needsReview?"Review required":status[saved.status]||"Paused")+
    (saved.at?" · "+new Date(saved.at).toLocaleDateString():"")}));
  if(permitted) {
    sheet.append(el("div",{class:"draft-time"},day,time),
      el("p",{text:"Creates a private text draft in Socials. Nothing is published."}),
      el("p",{text:"Uses Mac time while Abracadabra runs. Skips a run after 10 minutes."}));
    if(tool.scopes?.length)sheet.append(el("p",{text:"Reads saved daily data from "+tool.scopes.map(s=>s.provider+" · "+s.label).join(", ")}));
    if(fields.length) {describe();sheet.append(details);}
  }
  sheet.append(message,footer);
  actions();
  sheet.addEventListener("input",validate);
  sheet.addEventListener("change",validate);
  sheet.addEventListener("cancel",event=>{if(busy)event.preventDefault();});
  const close=()=>sheet.close();
  signal.addEventListener("abort",close,{once:true});
  await new Promise(resolve=>{
    sheet.addEventListener("close",()=>{
      signal.removeEventListener("abort",close);
      sheet.remove();resolve();
    },{once:true});
    document.body.append(sheet);
    sheet.showModal();
  });
}
