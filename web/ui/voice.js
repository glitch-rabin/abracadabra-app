// One active dictation destination per window. Native events carry the whole
// transcript and a unique session id. Browser results are cumulative too.
let activeVoice;
const bridge = () => window.webkit?.messageHandlers?.dictation;
// Older Mac bundles lack microphone usage descriptions. Do not open
// WebKit audio even when it advertises browser speech recognition.
const keyboardOnly = () => document.documentElement.dataset.shell==="mac" && !bridge();
const recognizer = () => window.SpeechRecognition || window.webkitSpeechRecognition;
const permissionName = key => key==="microphone"?"Microphone":key==="speech"?"Speech Recognition":"";

export function createVoice({button,input,icon,status,scope=()=>true,flash,onWords}) {
  let session, issue, destroyed=false;
  const listeners=new AbortController();
  const listen=(node,type,handler,capture=false)=>node?.addEventListener(type,handler,{capture,signal:listeners.signal});
  const clear=()=>{
    issue=null;
    if(status){
      status.hidden=true;
      status.replaceChildren();
    }
  };
  if(status){
    status.classList.add("voice-note");
    status.setAttribute("role","status");
    status.setAttribute("aria-live","polite");
    clear();
  }

  function tell(text,error=false) {
    if(!status){if(error)flash?.(text);return}
    status.classList.toggle("is-error",error);
    status.textContent=text;
    status.hidden=false;
  }
  function action(label,fn) {
    const control=document.createElement("button");
    control.type="button";
    control.className="link-btn";
    control.textContent=label;
    control.addEventListener("click",fn);
    status.append(control);
  }
  function problem(s,reason,permission) {
    const title=s.native && permissionName(permission);
    const remedy="Allow Abracadabra in System Settings → Privacy & Security → "+title+".";
    tell(title ? remedy : reason,true);
    if(!status)return;
    const notice=issue={destination:s.destination};
    if(title)action("Open Settings",async()=>{
      if(notice!==issue || scope()!==s.destination)return;
      try {
        const result=await s.native.postMessage({action:"settings",id:s.id,permission});
        if(!result?.ok)throw new Error();
      }catch{
        if(notice===issue)status.firstChild.textContent="Couldn’t open Settings. "+remedy;
      }
    });
    action("Dismiss",clear);
  }
  function draw(){
    if(!button)return;
    const live=!!session;
    const label=live ? session.phase==="listening"?"Stop listening":"Cancel dictation" : "Dictate";
    const title=keyboardOnly()?"How to dictate with your Mac keyboard":label+" (⌥⇧D)"+(live?"":bridge()?" · On this Mac":" · Your browser may process audio online");
    if(button.title===title && button.firstChild)return;
    button.classList.toggle("is-on",live);
    button.setAttribute("aria-pressed",String(live));
    button.setAttribute("aria-keyshortcuts","Alt+Shift+D");
    button.setAttribute("aria-label",label);
    button.title=title;
    if(live){
      if(button.querySelector(".voice-bars"))return;
      const bars=document.createElement("span");
      bars.className="voice-bars";
      bars.setAttribute("aria-hidden","true");
      for(let i=0;i<4;i++)bars.append(document.createElement("i"));
      button.replaceChildren(bars);
    }else button.replaceChildren(icon("mic",15));
  }
  function finish(s) {
    if(session!==s)return;
    clearTimeout(s.timer);
    session=null;
    if(activeVoice===cancel)activeVoice=null;
    clear();
    draw();
  }
  function cancel(){
    const s=session;
    if(!s)return clear();
    finish(s); // Invalidate first. Some recognizers call onend synchronously.
    if(s.native){
      try {Promise.resolve(s.native.postMessage({action:"cancel",id:s.id})).catch(()=>{})}catch{}
    }else{
      try {if(s.web.abort)s.web.abort();else s.web.stop()}catch{}
    }
  }
  function current(s){
    if(session!==s)return false;
    if(scope()!==s.destination || !input.isConnected || input.value!==s.value || input.disabled || input.readOnly){
      cancel();
      return false;
    }
    return true;
  }
  function fail(s,reason,permission){
    if(!current(s))return;
    finish(s);
    problem(s,reason || "Dictation couldn’t start. Try again.",permission);
  }
  function listenNow(s){
    if(!current(s) || s.phase!=="starting")return;
    s.phase="listening";
    draw();
    tell((s.native?"Listening on this Mac":"Listening in your browser")+" · Stop to review · Esc to cancel");
    if(s.native)s.timer=setTimeout(()=>stop(),60000);
  }

  // Only replace the range we own. A new edit, caret move, route change or
  // programmatic draft replacement wins over any late partial or final result.
  function words(s,text){
    if(!current(s) || typeof text!=="string" || !text.trim())return;
    if(input.selectionStart!==s.caret || input.selectionEnd!==s.end)return cancel();
    const spoken=text.trim();
    const before=s.value[s.start-1], after=s.value[s.end];
    const left=before && !/[\s([{“‘]/u.test(before) && !/^[.,!?;:…]/u.test(spoken) ? " " : "";
    const right=after && !/[\s.,!?;:)\]}”’…]/u.test(after) ? " " : "";
    const insert=left+spoken+right;
    if(input.maxLength>=0 && s.value.length-(s.end-s.start)+insert.length>input.maxLength){
      cancel();
      return problem(s,"Dictation is too long for this field. Shorten the text and try again.");
    }
    if(!s.wrote || s.value.slice(s.start,s.end)!==insert){
      input.setRangeText(insert,s.start,s.end,"end");
      s.value=input.value;
      s.caret=s.end=input.selectionEnd;
      s.wrote=true;
      input.dispatchEvent(new Event("input",{bubbles:true}));
      onWords?.();
    }
  }
  function ended(s){
    if(!current(s))return;
    if(!s.wrote)return fail(s,"No speech detected. Check the microphone and try again.");
    finish(s);
  }
  function receive({detail}){
    const s=session;
    if(!s?.native || detail?.id!==s.id || !current(s))return;
    if(detail.type==="partial" && s.phase!=="finishing")words(s,detail.text);
    if(detail.type==="final"){words(s,detail.text);ended(s)}
    if(detail.type==="error")fail(s,detail.error,detail.permission);
    if(detail.type==="end")ended(s);
  }
  async function request(s,action){
    try {
      const result=await s.native.postMessage({action,id:s.id,...(action==="start"?{lang:s.lang}:{})});
      if(!current(s))return;
      if(!result?.ok)return fail(s,result?.error,result?.permission);
      if(action==="start")listenNow(s);
    }catch{
      if(!current(s))return;
      cancel();
      problem(s,"Couldn’t reach dictation on this Mac. Try again.");
    }
  }
  function stop({discard=false}={}){
    const s=session;
    if(discard)return cancel();
    if(!s || s.phase==="finishing")return;
    if(s.phase==="starting")return cancel();
    s.phase="finishing";
    clearTimeout(s.timer);
    draw();
    tell("Finishing dictation…");
    s.timer=setTimeout(()=>{
      if(!current(s))return;
      cancel();
      problem(s,"Dictation stopped responding. Check the text and try again.");
    },10000);
    if(s.native)return request(s,"stop");
    try{s.web.stop()}catch{ended(s)}
  }
  function start(){
    if(destroyed || session || input.disabled || input.readOnly || !input.isConnected || input.type==="password")return;
    const destination=scope();
    if(destination==null)return;
    if(keyboardOnly()){
      input.focus();
      clear();
      tell("Press your Mac’s Dictation key to speak here. For the in-app mic, open the updated Mac app.");
      issue={destination};
      if(status)action("Dismiss",clear);
      return;
    }
    const native=bridge();
    const SR=recognizer();
    if(!native && !SR)return refresh();
    activeVoice?.();
    clear();
    input.focus();
    const s=session={id:native?crypto.randomUUID():null,destination,native,phase:"starting",lang:navigator.language || "en-US",
      value:input.value,start:input.selectionStart,caret:input.selectionStart,end:input.selectionEnd};
    activeVoice=cancel;
    draw();
    if(native){
      tell("Starting dictation… Allow microphone and speech recognition on this Mac.");
      return request(s,"start");
    }
    try{
      const web=s.web=new SR();
      web.continuous=true;
      web.interimResults=true;
      web.lang=s.lang;
      web.onresult=event=>{
        let transcript="";
        for(let i=0;i<event.results.length;i++)transcript+=event.results[i][0]?.transcript || "";
        words(s,transcript);
      };
      web.onerror=event=>fail(s,({
        "not-allowed":"Allow microphone access in your browser’s site settings, then try again.",
        "service-not-allowed":"Speech recognition is disabled in this browser.",
        "audio-capture":"Check your microphone and try again.",
        "no-speech":"No speech detected. Try again.",
        "network":"Check your network and try dictation again."
      })[event.error] || "Dictation stopped. Try again.");
      web.onend=()=>ended(s);
      web.start();
      listenNow(s);
    }catch{fail(s,"Your browser couldn’t start dictation. Check microphone access and try again.")}
  }
  function refresh(){
    if(!button || destroyed)return;
    button.hidden=!(bridge() || keyboardOnly() || recognizer());
    if(button.hidden || (issue && issue.destination!==scope()))cancel();
    if(session)current(session);
    draw();
  }
  function toggle(){return !session?start():session.phase==="listening"?stop():cancel()}
  listen(button,"click",toggle);
  listen(window,"abra-dictation",receive);
  listen(window,"keydown",event=>{
    if(event.isComposing)return;
    const escape=event.key==="Escape" && session;
    const shortcut=event.target===input && button && !button.hidden && event.code==="KeyD" && event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey;
    if(!escape && !shortcut)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(!event.repeat){if(escape)cancel();else toggle()}
  },true);
  listen(input,"input",()=>{if(session && input.value!==session.value)cancel()});
  listen(input,"compositionstart",()=>{if(session)cancel()});
  listen(window,"pagehide",cancel);
  listen(window,"blur",()=>{if(session?.phase==="listening")cancel()});
  listen(document,"visibilitychange",()=>{if(document.hidden && session?.phase==="listening")cancel()});
  listen(document,"focusin",event=>{
    if(session && event.target!==input && event.target!==button && event.target.matches("input,textarea,[contenteditable=true]"))cancel();
  });
  refresh();
  return {refresh,start,stop,toggle,on:()=>!!session,destroy(){destroyed=true;cancel();listeners.abort()}};
}
