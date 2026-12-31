import { createStudioSelection } from "./studio-selection.js";

// Controls for the project’s actual output files. No duplicate library or extra data fetch.
export function createStudioWorkspace({el,icon,prefs,save,studio,project,root,wall,render,reference,templates,configure,api,src,networkMark,openSocial}) {
  root.classList.add("is-workspace");
  const byId=id=>root.querySelector("#"+id);
  const button=(id,title,run,glyph,caption)=>el("button",{
    type:"button",id,class:"studio-command",title,"aria-label":title,onclick:run,
  },icon(glyph,15),caption && el("span",{text:caption}));
  const library=byId("studio-library-open");
  library.before(button("studio-templates","Open poster templates and revisions",templates,"board","Templates"));
  library.prepend(icon("folder",15));
  library.after(button("studio-provider-settings","Manage Studio providers",configure,"sliders"));
  const input=el("input",{type:"search",id:"studio-search",placeholder:"Search project",autocomplete:"off",
    "aria-label":"Search project media",oninput:()=>change(),onkeydown:e=>{
      if(e.key==="Escape" && input.value){e.preventDefault();e.stopPropagation();input.value="";change()}
    }});
  const search=el("label",{class:"studio-find"},icon("search",15),input);
  const count=el("span",{class:"studio-total","aria-live":"polite"});
  let onlyPins=false, query=[];
  const pinFilter=button("studio-pins","Show pinned items",()=>{
    onlyPins=!onlyPins;
    pinFilter.setAttribute("aria-pressed",String(onlyPins));
    change();
  },"pin");
  pinFilter.setAttribute("aria-pressed","false");
  const scale=button("studio-density","Compact thumbnails",()=>{
    prefs.compact=!prefs.compact;
    save(); density();
  },"grid");
  function density(){
    root.classList.toggle("is-compact",Boolean(prefs.compact));
    scale.setAttribute("aria-pressed",String(Boolean(prefs.compact)));
    scale.title=prefs.compact?"Use larger thumbnails":"Use compact thumbnails";
  }
  density();
  const filters=byId("studio-filter");
  const toolbar=el("div",{class:"studio-toolbar"},filters,
    el("div",{class:"studio-browse"},count,search,pinFilter,scale));
  wall.before(toolbar);
  const selection=createStudioSelection({el,icon,studio,project,toolbar,wall,api,src,networkMark,openSocial,
    isPinned:item=>pins.has(key(item)),pin:togglePin,reference});
  function change(){
    studio.visibleLimit=120;
    query=input.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    render();
    wall.scrollTop=0;
  }
  function reset(){
    query=[]; input.value=""; onlyPins=false;
    pinFilter.setAttribute("aria-pressed","false");
    wall.scrollTop=0;
  }
  function key(item){return JSON.stringify([project().id,item.id])}
  const pins=new Set(Array.isArray(prefs.pinned)?prefs.pinned:[]);
  const pinUpdates=new WeakMap();
  function togglePin(item){
    const id=key(item);
    if(pins.has(id))pins.delete(id);
    else pins.add(id);
    prefs.pinned=Array.from(pins);
    save();
    for(const tile of wall.querySelectorAll(".tile"))pinUpdates.get(tile)?.();
    if(onlyPins){render();if(!document.querySelector(".studio-proof[open]"))pinFilter.focus({preventScroll:true})}
  }
  function matches(item){
    if(onlyPins && !pins.has(key(item)))return false;
    if(!query.length)return true;
    const text=[item.name,item.prompt,item.model,item.roomName,item.by,item.kind].join(" ").toLocaleLowerCase();
    return query.every(word=>text.includes(word));
  }
  // The wall wraps at the actual aspect ratios. Move through the displayed
  // items, skipping jobs and any items unavailable in the current selection.
  wall.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const vertical = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step && !vertical) return;
    const selector = wall.classList.contains("is-selecting") ? ".studio-choose:not([hidden])" : ".tile-open";
    if (!event.target.matches(selector)) return;
    const visible = [...wall.querySelectorAll(selector)].filter(button => !button.disabled && button.getClientRects().length);
    const index = visible.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    let next = visible[index + step];
    if (vertical) {
      // A wide video can span several pictures. Use the nearest centre in
      // the adjacent row, even when the row ends at a date boundary.
      const current = event.target.getBoundingClientRect();
      const x = current.left + current.width / 2;
      let nearest = Infinity;
      let row;
      next = null;
      for (let i = index + vertical; visible[i]; i += vertical) {
        const rect = visible[i].getBoundingClientRect();
        if (Math.abs(rect.top - current.top) < 1) continue;
        row ??= rect.top;
        if (Math.abs(rect.top - row) >= 1) break;
        const distance = Math.abs(rect.left + rect.width / 2 - x);
        if (distance < nearest) {
          nearest = distance;
          next = visible[i];
        }
      }
    }
    if (!next) return;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  function buttons(tile,item){
    const id=key(item);
    const pin=button(null,"Pin "+item.name,()=>togglePin(item),"pin");
    function paint(){
      pin.setAttribute("aria-pressed",String(pins.has(id)));
      const name=(pins.has(id)?"Unpin ":"Pin ")+item.name;
      pin.title=name;
      pin.setAttribute("aria-label",name);
    }
    pinUpdates.set(tile,paint);
    paint();
    pin.classList.add("studio-pin");
    const actions=el("div",{class:"studio-tile-actions"},pin);
    if(item.kind!=="page" && item.file) {
      const use=button(null,"Use "+item.name+" as a reference",()=>reference(item),"plus");
      use.classList.add("studio-reference");
      use.title="Add as reference";
      actions.append(use);
    }
    tile.append(actions);
    selection.tile(tile,item);
  }
  function update(total){
    selection.update();
    count.textContent=studio.pending && !total?"":total.toLocaleString()+(total===1?" file":" files");
    count.title=input.title="Search project media";
    count.setAttribute("aria-label",total+" matching items");
    pinFilter.title=onlyPins?"Show all items":"Show pinned items";
  }
  function noResults(){
    const text=query.length?"No matching files":onlyPins?"No pinned files":"No files of this type";
    return el("div",{class:"wall-empty"},el("h2",{text}),
      el("button",{type:"button",class:"btn",text:"Show all files",onclick:()=>{
        reset();studio.filter="all";render();input.focus();
      }}));
  }
  return {canReview:selection.canReview,reviewItem:selection.reviewItem,matches,buttons,update,reset,noResults,filtered:()=>query.length>0||onlyPins};
}
