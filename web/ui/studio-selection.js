import { thumbnail as thumbnailURL } from "./thumbnail.js";
import { NETWORKS, mediaKindOf, lettersOf, problemsOf } from "../socials-rules.js";

// Selection and unfinished captions stay in this window, separately for each project.
// Only the explicit Save draft action creates a durable copy in Socials.
const eligible = item => Boolean(item?.file && item.kind && mediaKindOf(item.name) === item.kind);
const batch = item => item.message || (item.id.startsWith("studio:") ? item.id.split(":")[1] : "");

export function createStudioSelection({el,icon,studio,project,toolbar,wall,api,src,networkMark,openSocial,isPinned,pin,reference}) {
  const states = new Map();
  const target = () => {
    const id = project()?.id;
    if (!states.has(id)) states.set(id, {id, items:[], text:"", network:"", selecting:false});
    return states.get(id);
  };
  const action = (label, run, glyph, text = label) => el("button", {
    type:"button", title:label, "aria-label":label, onclick:run
  },glyph && icon(glyph,15),text);
  const browse = toolbar.querySelector(".studio-browse");
  const pick = action("Select to compare or draft a post", () => {
    target().selecting = true;
    update();
    wall.querySelector(".studio-choose:not([hidden])")?.focus({preventScroll:true});
  }, "check","Select");
  pick.className = "studio-command";
  pick.id = "studio-select";
  browse.append(pick);
  const info = el("span", {role:"status"});
  const tray = el("div",{class:"studio-tray",role:"group","aria-label":"Selected media in order"});
  const compare = action("Compare selected versions", () => compareVersions(target()),"cols","Compare");
  compare.id = "studio-compare";
  const review = action("Create social draft", () => show(target()),"pass","Create post");
  review.id = "studio-review";
  const cancel = action("Clear selection", () => {
    const s = target();
    states.delete(s.id);
    update();
    pick.focus({preventScroll:true});
  },null,"Cancel");
  const controls = el("div", {class:"studio-select-bar",hidden:true},info,tray,cancel,compare,review);
  toolbar.append(controls);
  const tiles = new WeakMap();
  let modal;

  function toggle(item) {
    const s = target();
    if (s.id !== project()?.id) return;
    const at = s.items.findIndex(i => i.id === item.id);
    if (at >= 0) s.items.splice(at,1);
    else if (!studio.items.some(i => i.id === item.id)) return;
    else if (s.items.length && item.kind !== s.items[0].kind) {
      info.textContent = "Choose videos or pictures separately.";
      return;
    } else if (s.items.length >= 35) {
      info.textContent = "Remove one to add another.";
      return;
    } else s.items.push(item);
    update();
  }

  function paint(tile,s) {
    const item = tiles.get(tile);
    if (!item) return;
    const index = s.items.findIndex(i => i.id === item.id);
    const key = tile.querySelector(".studio-choose");
    const group=tile.querySelector(".studio-batch");
    if (group) {
      const total=siblings(item).length;
      group.hidden=s.selecting || total<2;
      group.querySelector("b").textContent=String(total);
      const hint="Select "+(total>35?"first 35 of ":"")+total+" from this batch";
      group.title=hint;
      group.setAttribute("aria-label",hint);
    }
    key.hidden = !s.selecting;
    key.setAttribute("aria-pressed",String(index >= 0));
    key.firstChild.textContent = index >= 0 ? index + 1 : "";
    tile.querySelector(".tile-open").tabIndex = s.selecting ? -1 : 0;
  }

  function tile(node,item) {
    if (!eligible(item)) return;
    const key = action("Select " + item.name, () => toggle(item),null,el("span"));
    key.className = "studio-choose";
    tiles.set(node,item);
    node.append(key);
    if (batch(item)) {
      const group = action("Select this batch", () => {
        const s = target();
        if (s.selecting) return;
        s.items = siblings(item).slice(0,35);
        s.selecting = true;
        update();
        compare.focus({preventScroll:true});
      },"rows",el("b"));
      group.className = "studio-batch";
      node.append(group);
    }
    paint(node,target());
  }

  const groups = new Map();
  const groupKey = i => JSON.stringify([i.kind,i.room,batch(i)]);
  const siblings = item => groups.get(groupKey(item)) || [];
  const url = (s,item) => src(s.id,item) + (item.revision ? "&v=" + encodeURIComponent(item.revision) : "");
  function thumbnail(s,item,n) {
    return [item.kind==="video" ? icon("film",18) : el("img",{src:thumbnailURL(src(s.id,item),item),alt:"",draggable:"false"}),
      el("b",{text:String(n+1)})];
  }

  function update() {
    const s = target();
    if (modal && modal.projectId !== s.id && !modal.busy) modal.close();
    const active = s.selecting;
    wall.classList.toggle("is-selecting", active);
    controls.hidden = !active;
    pick.hidden = active || !studio.items.some(eligible);
    info.textContent = s.items.length ? s.items.length + " selected" : "Choose pictures or videos";
    review.disabled = !s.items.length;
    compare.hidden = s.items.length < 2;
    review.hidden = s.items.length > 1 && s.items[0].kind==="video";
    groups.clear();
    for (const i of studio.items) if (eligible(i) && batch(i)) {
      const k=groupKey(i);
      if (!groups.has(k)) groups.set(k,[]);
      groups.get(k).push(i);
    }
    const signature=JSON.stringify([s.id,...s.items.map(i=>[i.id,i.revision])]);
    if (tray.dataset.signature !== signature) {
      const previous = tray.contains(document.activeElement) ? [...tray.children].indexOf(document.activeElement) : -1;
      tray.dataset.signature=signature;
      tray.replaceChildren(...s.items.map((item,n)=>action("Remove "+(n+1)+" · "+item.name,()=>toggle(item),null,thumbnail(s,item,n))));
      if(previous>=0)(tray.children[previous] || tray.lastChild || cancel).focus({preventScroll:true});
      else tray.scrollLeft=tray.scrollWidth;
    }
    for (const node of wall.querySelectorAll(".tile")) paint(node,s);
  }

  const canReview = (p,item) => p.id === project()?.id && eligible(item) && studio.items.some(i => i.id === item.id);
  function reviewItem(p,item) {
    if (!canReview(p,item)) return;
    const s = target();
    s.items = [item];
    s.selecting = true;
    update();
    show(s);
  }

  // Comparing is a creative decision. It neither chooses an account nor creates a post.
  function compareVersions(s) {
    if (modal || s.items.length < 2 || project()?.id !== s.id) return;
    const dialog=modal=el("dialog",{class:"studio-proof studio-compare","aria-labelledby":"compare-title"});
    dialog.projectId=s.id;
    const videos=s.items[0].kind==="video";
    const pair=[0,1];
    const reason=el("input",{type:"text",id:"compare-reason",maxlength:600,
      "aria-label":"Decision reason",placeholder:"What makes one stronger, or why reject both?"});
    const feedback=el("small",{role:"status",class:"compare-feedback"});
    const key=()=>JSON.stringify(pair.map(n=>[s.items[n].id,s.items[n].revision]));
    const reasons=s.reasons ||= new Map();
    const requestIds=s.rejections ||= new Map();
    const decision=choice=>({
      choice,reason:reason.value.trim(),
      candidates:pair.map(n=>({id:s.items[n].id,revision:s.items[n].revision}))
    });
    reason.oninput=()=>{reasons.set(key(),reason.value);feedback.textContent=""};
    const neither=action("Choose neither version",async()=>{
      if (dialog.busy || s.id!==project()?.id)return;
      if (!reason.value.trim()) { feedback.textContent="Add a reason to save this decision.";reason.focus();return }
      const payload=decision("neither");
      const signature=JSON.stringify(payload);
      if(!requestIds.has(signature))requestIds.set(signature,crypto.randomUUID());
      dialog.busy=true;
      controlsRow.inert=canvas.inert=true;
      try {
        const result=await api("/api/projects/"+encodeURIComponent(s.id)+"/studio-reviews",
          {requestId:requestIds.get(signature),pair:payload});
        if(result.decision?.id!==requestIds.get(signature))throw Error("Couldn’t confirm this decision.");
        feedback.textContent="Saved in Growth · No draft created.";
      } catch (err) { feedback.textContent=err.message }
      finally {controlsRow.inert=canvas.inert=false;dialog.busy=false}
    },null,"Neither");
    const controlsRow=el("div",{class:"compare-choice"},reason,neither);
    const canvas=el("div",{class:"proof-preview is-pair"});
    const players=()=>[...canvas.querySelectorAll("video")];
    const stop=()=>players().forEach(v=>v.pause());
    let afterClose;
    function finish(action) {
      if (dialog.busy || s.id!==project()?.id || !dialog.open) return;
      afterClose=action;
      dialog.close();
    }
    dialog.addEventListener("close",()=>{
      stop();
      dialog.remove();
      modal=null;
      if(s.id===project()?.id)afterClose?.();
      update();
    });
    const header=el("header",{},el("h2",{id:"compare-title",text:videos?"Compare cuts":"Compare versions"}),
      el("span",{text:project().name+" · "+s.items.length+" selected"}),
      action("Back to selection",()=>dialog.close(),"x",""));
    function renderSide(side) {
      const at=pair[side], item=s.items[at];
      const chooser=el("select",{"aria-label":side?"Right version":"Left version",
        onchange:()=>{pair[side]=Number(chooser.value);draw(side)}},
        s.items.map((i,n)=>el("option",{value:n,selected:n===at,disabled:n===pair[1-side],text:(n+1)+"  ·  "+i.name})));
      const image=videos ? el("video",{controls:true,playsinline:true,preload:"metadata",src:url(s,item),"aria-label":item.name})
        :el("img",{src:url(s,item),alt:item.name,draggable:"false"});
      const toggle=action("Pin "+item.name,()=>{pin(item);paintPin()},"pin","");
      function paintPin(){
        const active=isPinned(item);
        toggle.setAttribute("aria-pressed",String(active));
        toggle.title=active?"Unpin":"Pin in Studio";
        toggle.setAttribute("aria-label",toggle.title+" · "+item.name);
      }
      paintPin();
      const use=action("Use only "+item.name+" in a draft",()=>finish(()=>{
        // Keep the full selection behind the single-asset draft until Save succeeds.
        show({...s,items:[item],pair:decision(side?"B":"A")},s);
      }),"pass",side?"Choose B":"Choose A");
      const ref=action("Use "+item.name+" as reference",()=>finish(()=>reference(item)),"plus","Reference");
      const detail=[item.model || item.roomName,item.shape].filter(Boolean).join(" · ");
      return el("figure",{},el("div",{class:"compare-head"},chooser,toggle),
        image,el("figcaption",{title:item.prompt || item.name,text:detail || item.name}),
        el("div",{class:"compare-actions"},ref,use));
    }
    const time=el("output");
    const seek=el("input",{type:"range",min:0,max:0,step:.01,value:0,disabled:true,
      "aria-label":"Scrub both clips",oninput:()=>{
        stop();
        for (const v of players())v.currentTime=Number(seek.value);
        time.textContent=Number(seek.value).toFixed(2)+" s";
      }});
    const timing=el("label",{class:"compare-seek"},"Scrub both",seek,time);
    function draw(side) {
      stop();
      reason.value=reasons.get(key()) || "";
      feedback.textContent="";
      canvas.replaceChildren(renderSide(0),renderSide(1));
      if(side!==undefined)canvas.children[side].querySelector("select").focus({preventScroll:true});
      if(!videos)return;
      seek.value=0;
      seek.disabled=true;
      time.textContent="0.00 s";
      const pair=players();
      function ready(){
        if (!pair.every(v=>v.isConnected && Number.isFinite(v.duration) && v.duration>0))return;
        seek.max=Math.min(...pair.map(v=>v.duration));
        seek.disabled=false;
      }
      for (const v of pair)v.addEventListener("loadedmetadata",ready,{once:true});
      ready();
    }
    const footer=el("footer",{},action("Back to selection",()=>dialog.close(),"left","Back"),
      videos ? timing : action("Use all selected pictures in order",()=>finish(()=>show(s)),"rows","Draft with all "+s.items.length));
    dialog.append(header,canvas,el("div",{class:"compare-record"},controlsRow,feedback,footer));
    document.body.append(dialog);
    draw();
    dialog.showModal();
  }

  function show(s,shortlist=s) {
    if (modal || !s.items.length || project()?.id !== s.id) return;
    let at = 0, compare = false;
    const dialog = modal = el("dialog", {class:"studio-proof","aria-labelledby":"proof-title"});
    dialog.projectId = s.id;
    const close = action("Back to Studio", () => dialog.close(),"x","");
    const title = el("h2", {id:"proof-title",text:"Social draft"});
    const header = el("header",{},title,el("span",{text:project().name}),close);
    const canvas = el("div",{class:"proof-preview"});
    const strip = el("div",{class:"proof-strip",role:"group","aria-label":"Post order"});
    const name = el("span",{class:"proof-file"});
    const pair = action("Compare pictures", () => {
      compare = !compare;
      if (compare && !at) at = 1;
      draw();
    },"cols","Side by side");
    const move = direction => {
      const next = at + direction;
      if (next < 0 || next >= s.items.length) return;
      [s.items[at],s.items[next]] = [s.items[next],s.items[at]];
      at = next;
      draw();
    };
    const left = action("Move earlier", () => move(-1),"left","");
    const right = action("Move later", () => move(1),"right","");
    const remove = action("Remove from draft", () => {
      s.items.splice(at,1);
      at = Math.min(at,s.items.length - 1);
      draw();
    },"x","Remove");
    const sameBatch = () => {
      const item = s.items[at];
      if (!batch(item) || item.kind !== "picture") return [];
      return studio.items.filter(i => eligible(i) && i.kind === item.kind && batch(i) === batch(item) &&
        i.room === item.room && !s.items.some(selected => selected.id === i.id));
    };
    const addSet = action("Add remaining pictures from this batch", () => {
      s.items.push(...sameBatch().slice(0,35-s.items.length));
      draw();
    },"plus","Add set");
    const tools = el("div",{class:"proof-tools"},name,addSet,pair,left,right,remove);
    const media = el("section",{class:"proof-media"},canvas,strip,tools);
    const networks = el("div",{class:"proof-networks",role:"group","aria-label":"Network"});
    for (const [id,net] of Object.entries(NETWORKS)) {
      const btn = action(net.name, () => {
        s.network = id;
        validate();
      },null,[networkMark(id),net.name]);
      btn.dataset.network = id;
      networks.append(btn);
    }
    const caption = el("textarea",{id:"proof-caption",rows:5,placeholder:"Write a caption…",
      oninput:() => {s.text = caption.value; validate()}});
    caption.value = s.text;
    const why=s.pair && el("input",{id:"proof-reason",type:"text",maxlength:600,
      value:s.pair.reason,placeholder:"Why this version?",oninput:()=>{
        s.pair.reason=why.value.trim();
        s.reasons?.set(JSON.stringify(s.pair.candidates.map(c=>[c.id,c.revision])),why.value);
        validate();
      }});
    const remaining = el("span",{class:"proof-count"});
    const notice = el("p",{class:"proof-note",role:"status"});
    const save = action("Save draft",submit,null,"Save draft");
    save.id = "proof-save";
    const footer = el("footer",{},notice,save);
    const fields = el("fieldset",{},el("div",{text:"Network"}),networks,
      why && el("label",{for:"proof-reason",text:"Why "+s.pair.choice+"?"}),why,
      el("label",{for:"proof-caption",text:"Caption"}),caption,remaining,footer);
    dialog.append(header,media,fields);
    document.body.append(dialog);
    dialog.addEventListener("cancel",e => {if (dialog.busy) e.preventDefault()});
    dialog.addEventListener("close",() => {
      // Returning to a comparison keeps the in-progress copy and destination.
      shortlist.text=s.text;
      shortlist.network=s.network;
      if (s.request) shortlist.request=s.request;
      dialog.querySelectorAll("video").forEach(v => v.pause());
      dialog.remove();
      modal = null;
      update();
    });
    dialog.addEventListener("keydown",e => {
      if (dialog.busy || e.target.closest("textarea,video,input") || e.metaKey || e.altKey || e.ctrlKey) return;
      if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const step = e.key === "ArrowLeft" ? -1 : 1;
      if (e.shiftKey) return move(step);
      at = (at + step + s.items.length) % s.items.length;
      draw();
      strip.children[at]?.focus({preventScroll:true});
    });

    function preview(item) {
      const source = url(s,item);
      return item.kind === "video"
        ? el("video",{src:source,controls:true,preload:"metadata","aria-label":item.name})
        : el("img",{src:source,alt:item.name,draggable:"false"});
    }

    function draw() {
      const item = s.items[at], many = s.items.length > 1;
      title.textContent=many?"Social draft · "+s.items.length+" pictures":"Social draft";
      if (!many) compare = false;
      pair.hidden = left.hidden = right.hidden = remove.hidden = strip.hidden = !many;
      addSet.hidden = Boolean(s.pair) || s.items.length >= 35 || !sameBatch().length;
      pair.setAttribute("aria-pressed", String(compare));
      left.disabled = !at;
      right.disabled = at === s.items.length-1;
      name.textContent = (many ? (at+1) + " / " + s.items.length + "   " : "") + item.name;
      name.title = item.name;
      const indexes = compare ? [0,at || 1] : [at];
      canvas.replaceChildren(...indexes.map(i => el("figure",{},preview(s.items[i]),
        compare && el("figcaption",{text:(i + 1) + "  ·  " + s.items[i].name}))));
      canvas.classList.toggle("is-pair",compare);
      strip.replaceChildren(...(many ? s.items.map((i,n) => {
        const btn = action("View " + (n+1) + " · " + i.name, () => {at=n; draw(); strip.children[n].focus({preventScroll:true})},null,preview(i));
        btn.setAttribute("aria-pressed",String(n === at));
        return btn;
      }) : []));
      strip.children[at]?.scrollIntoView({block:"nearest",inline:"nearest"});
      update();
      validate();
    }

    function validate() {
      const limit = NETWORKS[s.network]?.most;
      const problem = why&&!s.pair.reason ? "Add a reason for this choice." : limit ? problemsOf({text:s.text, media:s.items, to:["destination"], options:{tiktok:{inbox:true}}},
        [{id:"destination",network:s.network}])[0]?.words : "";
      for (const btn of networks.children) btn.setAttribute("aria-pressed",String(s.network === btn.dataset.network));
      remaining.textContent = lettersOf(s.text).toLocaleString() + (limit ? " / " + limit.toLocaleString() : "");
      save.disabled = !limit || Boolean(problem);
      notice.classList.toggle("is-warning",Boolean(problem));
      notice.textContent = problem || (s.items.length>1?"Saves all "+s.items.length+" pictures in this order. ":"Saves one "+s.items[0].kind+". ")+"Choose an account in Socials before publishing.";
    }

    async function submit() {
      if (dialog.busy || save.disabled || project()?.id !== s.id) return;
      const payload = {network:s.network, text:s.text, ...(s.pair ? {pair:s.pair} : {}), ids:s.items.map(i => i.id), revisions:s.items.map(i => i.revision)};
      const signature = JSON.stringify(payload);
      if (s.request?.signature !== signature) s.request = {signature,id:crypto.randomUUID()};
      dialog.busy = true;
      fields.disabled = true;
      close.disabled = true;
      media.inert = true;
      save.textContent = "Saving…";
      try {
        const {post} = await api("/api/projects/" + encodeURIComponent(s.id) + "/studio-reviews",
          {...payload,requestId:s.request.id});
        if (!post?.id || post.project !== s.id || post.studioReview?.requestId !== s.request.id)
          throw new Error("Couldn’t confirm the saved draft. Retry to check its status.");
        states.delete(s.id);
        dialog.close();
        if (project()?.id === s.id) await openSocial(post);
      } catch (err) {
        notice.textContent = err.message;
        notice.classList.add("is-warning");
        save.textContent = "Save draft";
        fields.disabled = false;
        close.disabled = false;
        media.inert = false;
      } finally {dialog.busy = false}
    }
    dialog.showModal();
    draw();
  }
  return {update,tile,canReview,reviewItem};
}
