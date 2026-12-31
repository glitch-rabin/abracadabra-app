// Keep timings only, in the window that initiated the request. No message
// contents, account data or telemetry. Date.now() on the server is a separate clock.
export function chatLatency({now=()=>performance.now(),frame=cb=>requestAnimationFrame(cb),visible}) {
  const events=new Map();
  function record(round) {
    if(!events.has(round)) {
      if(events.size>=64) events.delete(events.keys().next().value);
      events.set(round,{});
    }
    return events.get(round);
  }
  function submit(round,started) {
    if(round) record(round).start=started;
  }
  function observe(round,room,type,hasNode) {
    if(!round || !visible(room))return;
    const row=record(round);
    if(row[type]!=null)return;
    // An instant answer can replace the streaming tile before this frame.
    // Keep the newest check for each room, including the final answer.
    const pending=type+"Queued";
    if(row[pending]) {row[pending]=hasNode;return;}
    row[pending]=hasNode;
    // First visible frame opportunity. A renderer callback is not a display timestamp.
    frame(()=>{
      const present=row[pending];
      delete row[pending];
      if(!visible(room) || !present())return;
      row[type]??=now();
    });
  }
  function read(round) {
    const row=events.get(round);
    if(row?.start==null)return null;
    const ms=t=>t==null?null:Math.round(Math.max(0,t-row.start));
    return {progress:ms(row.progress),answer:ms(row.answer),finish:ms(row.finish)};
  }
  return {submit,observe,read};
}
