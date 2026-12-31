// Browser sign-in for a single project. The page gets a disposable handle and
// a list of choices. OAuth codes and tokens stay in the local service.
const products = {
  "search-console": ["Connect a property, then choose your reporting period in Growth.", "Search Console API", "Search Console property"],
  analytics: ["Connect a property, then choose your reporting period in Growth.", "Google Analytics Admin and Data APIs", "GA4 property"],
  drive: ["Choose one folder to list its ten most recently modified items. Only file metadata is requested.", "Google Drive API"],
  sheets: ["Choose a spreadsheet to list up to ten tabs. Cell values stay in Sheets.", "Google Sheets API"],
  slides: ["Choose a presentation to see slide and element counts. Notes and text stay in Slides.", "Google Slides API"],
};

export function googleConnect({tool, project, el, logo, small, alert, modal, detail, button, footer,
  primary, api, path, save, manual, back, configured}) {
  const [intro, service, picker] = products[tool.id];
  const input = tool.fields[0];
  let mark;
  const page = (...content) => {
    mark=logo(tool);
    detail(mark,tool.name,project.name+" · Read only",...content);
  };
  const call = (action,values) => api(path,{id:tool.id,action,values});
  const link = (label,href) => el("a",{class:"ct-link ct-docs",href,target:"_blank",rel:"noopener noreferrer",text:label+" ↗"});
  let timer, expiry, deadline, session, saving = false, stopped = false;
  // Details share one dialog. A late result must never replace a newer setup.
  const active = () => modal.open && modal.isConnected && mark?.isConnected!==false && !stopped;
  function cancelSession() {
    clearTimeout(timer);
    clearTimeout(expiry);
    deadline = null;
    if(session)void call("oauth-cancel",{session}).catch(()=>{});
    session=null;
  }
  function stop() {
    stopped=true;
    modal.removeEventListener("close",closed);
    cancelSession();
  }
  function closed(){ if(!active())stop(); }
  modal.addEventListener("close",closed);
  const leave = () => button("Cancel","ct-btn",()=>{stop();back();});
  const error = alert();
  function failed(e){
    error.hidden=false;
    error.textContent=e.message || "Couldn’t complete Google sign-in. Try again.";
  }
  function expire(ticket) {
    // A save already in progress still needs its definitive server response.
    if(ticket!==session || saving)return;
    if(!active())return stop();
    cancelSession();
    home();
    failed(new Error("Google sign-in expired. Sign in again to finish connecting."));
  }
  const serviceKey = () => button("Use a service account","ct-link",()=>{stop();manual();});
  const changeAccount = () => button("Switch account","ct-link",()=>start());
  function retry(ticket, reason) {
    failed(reason);
    page(error,footer(changeAccount(),leave(),primary("Try again",()=>{
      if(!active() || session!==ticket)return;
      error.hidden=true;
      page(el("p",{class:"ct-note",role:"status",text:"Checking property access…"}),footer(leave()));
      void check(ticket);
    })));
  }
  function connect(choices) {
    const control = picker ? el("select",{class:"ct-select",name:input.id,"aria-label":picker,required:true},
      el("option",{value:"",text:"Choose a property…"})) :
      el("input",{class:"ct-input",type:"text",placeholder:input.placeholder,name:input.id,autocomplete:"off",
        spellcheck:false,required:true,"aria-label":input.label});
    if(picker && !choices.length) {
      page(small("No accessible properties found. Check access in "+tool.name+" or choose another Google account."),
        footer(serviceKey(),leave(),changeAccount()));
      return;
    }
    const selected=tool.values?.[input.id];
    const unavailable=picker && selected && !choices.some(row=>row.value===selected);
    const submit=el("button",{type:"submit",class:"ct-btn ct-primary",text:"Connect"});
    let search, count;
    if(picker) {
      const prompt=control.options[0];
      // Agency accounts can have thousands of properties. Reuse the native
      // options and the search index as people type.
      const options=choices.map(({label,value})=>({
        value, words:(label+" "+value).toLowerCase(), node:el("option",{value,text:label}),
      }));
      const filter = query => {
        const was=control.value;
        const matches=query ? options.filter(row=>row.words.includes(query)) : options;
        control.replaceChildren(prompt,...matches.map(row=>row.node));
        // Never silently replace the current property with a search match.
        control.value=matches.some(row=>row.value===was) ? was : "";
        control.disabled=submit.disabled=!matches.length;
        prompt.textContent=matches.length ? "Choose a property…" : "No matching properties";
        if(count)count.textContent=matches.length+" of "+choices.length+" properties";
        error.hidden=true;
      };
      if(choices.length>8) {
        const placeholder=tool.id==="analytics" ? "Find by account, property or ID" : "Find by domain or URL";
        search=el("input",{class:"ct-input",type:"search",placeholder,"aria-label":placeholder,autocomplete:"off",spellcheck:false});
        count=el("p",{class:"ct-note",role:"status"});
        search.oninput=()=>filter(search.value.trim().toLowerCase());
        search.onkeydown=event=>{
          if(event.key==="Enter"){event.preventDefault();control.focus();}
        };
      }
      filter("");
    }
    if(selected && !unavailable)control.value=selected;
    else if(picker && !tool.connected && !selected && choices.length===1)control.value=choices[0].value;
    control.oninput=control.onchange=()=>{error.hidden=true;};
    const form=el("form",{class:"ct-form",method:"post",autocomplete:"off",novalidate:true},
      unavailable && el("p",{class:"ct-warning",text:"The current property isn’t available to this account. Choose its replacement or switch accounts."}),
      search,el("label",{class:"ct-field"},picker||input.label,control,count),small(intro),error,
      footer(changeAccount(),leave(),submit));
    form.onsubmit=async event=>{
      event.preventDefault();
      if(saving || !session || !active())return;
      if(deadline!=null && Date.now()>=deadline)return expire(session);
      const value=control.value.trim();
      if(!value) {
        failed(new Error(picker ? "Choose a property to connect." : "Paste a link or ID to connect."));
        control.focus();
        return;
      }
      saving=true;
      try {
        await save(tool,"oauth-connect",error,{session,[input.id]:value,...(picker ? {deferReport:true} : {})});
      } finally {
        saving=false;
        // A successful save consumes the grant and replaces this form.
        if(!form.isConnected){session=null;stop();}
        else if(deadline!=null && Date.now()>=deadline)expire(session);
      }
    };
    page(form);
    (search || control).focus();
  }
  async function check(ticket){
    if(ticket!==session)return;
    if(!active())return stop();
    try {
      const result=await call("oauth-check",{session:ticket});
      if(ticket!==session)return;
      if(!active())return stop();
      if(result?.state==="ready" && Array.isArray(result.choices))return connect(result.choices);
      if(result?.state!=="waiting")throw new Error("Couldn’t check Google sign-in. Sign in again.");
      timer=setTimeout(()=>check(ticket),1200);
    } catch(e) {
      if(ticket!==session)return;
      if(!active())return stop();
      // Discovery errors leave the same grant valid until its original
      // deadline. Never replay the final connection write.
      if(picker && (!e.status || [403,429,503].includes(e.status)))return retry(ticket,e);
      cancelSession();
      home();
      failed(e);
    }
  }
  async function start(client) {
    cancelSession();
    error.hidden=true;
    const status=el("p",{class:"ct-note",role:"status",text:"Opening your browser…"});
    page(status,footer(leave()));
    try {
      const result=await call("oauth-start",client?{client}:{});
      if(typeof result?.session!=="string" || !result.session)throw new Error("Google sign-in didn’t start. Try again.");
      session=result.session;
      if(!active())return stop();
      configured();
      if(Number.isFinite(result.expiresInMs)){
        deadline=Date.now()+result.expiresInMs;
        expiry=setTimeout(()=>expire(result.session),result.expiresInMs);
      }
      status.textContent="Finish signing in to Google in your browser. This window will update automatically.";
      page(status,small("This sign-in expires in five minutes. If the browser didn’t open, restart sign-in."),
        footer(leave(),button("Restart sign-in","ct-btn",()=>start())));
      timer=setTimeout(()=>check(result.session),700);
    } catch(e) {
      if(!active())return stop();
      // The Mac may have saved the client even if the browser did not open.
      // Recheck only its availability so retry never needs a second import.
      if(client && !tool.oauth.configured){
        try{
          const list=await api(path);
          if(list.providers.some(p=>p.id===tool.id && p.oauth?.configured))configured();
        }catch{}
      }
      if(!active())return stop();
      home();
      failed(e);
    }
  }
  function setup(){
    error.hidden=true;
    const file=el("input",{type:"file",accept:".json,application/json",hidden:true,"aria-label":"Desktop client JSON"});
    file.onchange=async()=>{
      const item=file.files[0];
      file.value="";
      if(!item)return;
      if(item.size>16384)return failed(new Error("Choose the Desktop app client JSON file."));
      try {
        const source=await item.text();
        if(!active() || !file.isConnected)return;
        if(!source.trim())return failed(new Error("That file is empty. Choose the Desktop app client JSON from Google Cloud."));
        // A service-account credential is a different setup path. Keep it out
        // of OAuth requests, together with any unrelated fields in this file.
        let parsed;
        try { parsed=JSON.parse(source); } catch { /* explain the expected file below */ }
        if(parsed?.type==="service_account"){
          failed(new Error("This file is a service account key. Open the service account form to use it."));
          error.append(" ",serviceKey());
          return;
        }
        if(typeof parsed?.installed?.client_id!=="string" || !parsed.installed.client_id.trim())
          return failed(new Error("Choose a Desktop app client JSON file from Google Cloud."));
        const {client_id,client_secret}=parsed.installed;
        if(client_secret!==undefined && typeof client_secret!=="string")
          return failed(new Error("Choose a Desktop app client JSON file from Google Cloud."));
        await start(JSON.stringify({installed:{client_id,client_secret}}));
      }catch{failed(new Error("Couldn’t open the file. Choose the downloaded JSON again."))}
    };
    page(el("div",{class:"ct-spec"},
      el("strong",{text:tool.oauth.configured?"Change Google setup on this Mac":"Set up Google once on this Mac"}),
      small("Have a Desktop app client JSON file? Choose it below. Otherwise, use the same Google Cloud project for both steps."),
      small("1. Enable the "+service+"."),
      link("Open API library","https://console.cloud.google.com/apis/library"),
      small("2. Configure the consent screen, create a Desktop app OAuth client and download its JSON file. If your app is in testing, add your Google account as a test user."),
      link("Open Google Cloud","https://console.cloud.google.com/auth/clients"),
      small("The client is saved for all projects on this Mac. Each connection requires your approval.")),
      file,error,footer(button("Back","ct-btn",home),primary("Choose JSON and sign in",()=>file.click())));
  }
  function home(){
    error.hidden=true;
    const ready=tool.oauth.configured;
    const label=ready?"Sign in with Google":"Set up Google sign-in";
    page(small(intro),!ready && small("This Mac has no Google OAuth client. Set one up in Google Cloud once, or use a service account below."),
      button(label,"ct-btn ct-google",ready?()=>start():setup,
      el("img",{src:"/icons/tools/google.png",alt:"",width:18,height:18}),label),
      ready && !tool.oauth.managed && button("Change Google client","ct-link",setup),
      error,footer(serviceKey(),leave()));
  }
  home();
}
