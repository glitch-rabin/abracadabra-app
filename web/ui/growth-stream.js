import { dayLabel, sliceSeries, streamSource } from './growth-series.js'
import { paintPlot, domain, fraction } from './growth-plot.js'
import { ratio, number } from './growth-report.js'
import { openShare } from './growth-share.js'
import {accountSeries,stamp,syncSource} from './growth-connected.js'
import {reportBuilder} from './report-builder.js'
import {reportTable,reportQuestion,requestDestination} from './report-table.js'

const options = {
  project:'Campaign sample',
  daily:'Daily channels',
  archive:'Your site · Archive',
  local:'This Mac · Snapshot'
}
export const sourceKey = key=>Object.hasOwn(options,key)|| /^(auto|activity|api-[a-z0-9-]+)$/.test(key)?key:'project'
const fmtDay = date=>dayLabel(date).replace(' ','\u00a0')

// An explicit URL keeps its identity even if access was revoked. Local
// app activity is available on purpose, never a fallback marketing report.
export function reportSource({reports=[],pending=[],activity},source,preferred) {
  const key = item=>item===activity?'activity':'api-'+item.id
  const connected = [...reports,...pending,activity].filter(Boolean)
  const find = id=>connected.find(item=>key(item)===id)
  const explicit = source==='activity' || source?.startsWith('api-')
  const choice = explicit ? find(source) : reports.find(item=>key(item)===preferred) || reports[0] || pending[0]
  return {choice,missing:!!explicit && !choice,connected}
}

export function stream(ctx,ui,go,importCSV) {
  const {el:e,icon,work,margin} = ctx
  const div=(cls,...kids)=>e('div',{class:'gf-'+cls},...kids)
  const tag=(text,cn)=>e('span',{class:cn,text})
  const btn=(label,onclick,cls,opts={})=>e('button',{type:'button',class:'gf-'+cls,onclick,...opts},label)
  const heading=(title,side)=>div('subhead',e('h2',{text:title}),side)
  const color=(line)=>e('i',{class:'gf-key',style:'--key:'+line.color,'aria-hidden':'true'})
  function picker(name,items,key,change,cls,decor) {
    const control = e('select',{'aria-label':name,onchange:()=>change(control.value)},
      Object.entries(items).map(([value,text])=>e('option',{value,selected:key===value,text})))
    return e('label',{class:'gf-picker gf-'+cls},decor,tag(items[key]),icon('down',13),control)
  }
  const wrap = e('section',{class:'gf-stream','aria-label':'Marketing stream'})
  const head = div('header')
  const content = div('content')
  const exportButton = btn([icon('share',15),tag('Export')],exportPlot,'export gr-btn',{'aria-label':'Export chart',disabled:true})
  wrap.append(head,content)
  let observer, themeObserver, activeModel
  function dispose() {
    observer?.disconnect()
    themeObserver?.disconnect()
  }
  function exportPlot() {
    if (!activeModel) return
    const model = activeModel
    const file = ui.source==='daily' || (work.imported && sourceKey(ui.source)==='project')
    openShare(ctx,{...model,name:file?ctx.project.name:model.name},(c,rect,dark)=>paintPlot(c,rect,model,dark))
  }
  function setSource(value) {
    if (value==='connect') return ctx.configure('growth-sources')
    if (value==='new') return importCSV('daily')
    if (value==='forget') {
      const dlg=ctx.modal('Clear daily report?',e('p',{text:'Remove the daily CSV from this project in this tab? Your paid placements stay available.'}),
        div('clear',btn('Cancel',()=>dlg.close(),'cancel gr-btn'),btn('Clear report',()=>{
          try {sessionStorage.removeItem('growth-daily:'+ctx.project.id)}
          catch { ctx.notice('Browser storage is unavailable.') }
          delete ui.daily
          dlg.close()
          setSource('project')
        },'remove gr-btn gr-cta')))
      dlg.classList.add('gr-dialog')
      return
    }
    if(ctx.live && value.startsWith('api-')){
      try{localStorage.setItem('growth-source:'+ctx.project.id,value)}catch{}
    }
    ui.source=value
    ui.stream={}
    ctx.growthLocation(true)
    ctx.refresh()
  }
  const update = (values,focus)=>{
    Object.assign(ui.stream,values)
    ctx.growthLocation(false)
    draw(focus)
  }
  function draw(focus) {
    dispose()
    const data=ctx.ui.connections||{}
    const {reports=[],pending=[],activity}=data
    let preferred
    if(ctx.live)try{preferred=localStorage.getItem('growth-source:'+ctx.project.id)}catch{}
    const {choice,missing,connected}=ctx.live?reportSource(data,ui.source,preferred):{}
    if(ctx.live && !choice) {
      exportButton.hidden=true
      const start=div('start',
        e('h1',{text:missing?'This report is unavailable':'What do you want to measure?'}),
        e('p',{text:missing?'The selected source is no longer available in '+ctx.project.name+'. Check its connection or choose another report.':
          'Connect a source to '+ctx.project.name+' to choose the account, period and metrics.'}))
      if(missing){
        start.append(div('start-actions',btn('Review connections',()=>ctx.configure('growth-sources'),'retry gr-btn gr-cta'),
          btn(reports.length || pending.length?'Open available report':'Back to Growth',()=>setSource('auto'),'retry gr-btn')))
      }else{
        const paths=[
          ['analytics','analytics.svg','Website traffic','Google Analytics 4'],
          ['search-console','search-console.png','Organic search','Search Console'],
          ['promptwatch','promptwatch.png','AI visibility','Promptwatch'],
          ['meta-ads','meta.webp','Paid campaigns','Meta Ads'],
        ]
        start.append(div('start-paths',...paths.map(([id,asset,title,name])=>
          btn([e('img',{src:'/icons/tools/'+asset,alt:'',width:26,height:26}),e('strong',{text:title}),tag(name),icon('right',14)],
            ()=>ctx.configure(id),'start-path',{'aria-label':'Connect '+name}))))
        if(activity) start.append(btn(['View local project activity',icon('right',12)],()=>setSource('activity'),'local gr-btn gr-link'))
      }
      head.replaceChildren()
      content.replaceChildren(start)
      return
    }
    const key=choice ? choice===activity?'activity':'api-'+choice.id : sourceKey(ui.source)
    const prefs=ui.stream ??= {}
    const external = ['local','archive'].includes(key)
    wrap.dataset.scope=external?'saved':'project'
    const sources = choice ? Object.fromEntries(connected.map(item=>[item===activity?'activity':'api-'+item.id,item.name])) : {...options,project:work.imported?'Imported report':margin?'Campaign sample':'Project report'}
    if (choice) {
      sources.connect='Connect source…'
    } else {
      if (!ui.daily && key!=='daily') delete sources.daily
      if (ui.daily?.example) sources.daily='Daily sample'
      sources.new='Open daily CSV…'
      if (ui.daily) sources.forget='Clear daily CSV…'
    }
    const sourceSelect=picker('Data source',sources,key,setSource,'source',choice?.asset?e('img',{src:'/icons/tools/'+choice.asset,alt:'',width:18,height:18}):icon(choice || key==='local'?'monitor':key==='archive'?'folder':'cols',15))
    const sync=choice && btn([icon('again',13),choice===activity?'Refresh':choice.problem?'Retry sync':'Sync now'],
      event=>syncSource(ctx,data,choice,event.currentTarget),'sync gr-btn gr-link',{'aria-label':'Refresh '+choice?.name})
    exportButton.disabled=true
    head.replaceChildren(sourceSelect)
    content.replaceChildren()
    activeModel=null
    const editable=choice && choice!==activity && choice.reportSpec
    const tableOnly=!!choice?.report?.dimension
    const tabular=tableOnly || (prefs.display ?? choice?.config?.view)==='table'
    exportButton.hidden=!!(editable && (prefs.editing || !choice.report || tabular))
    if(editable && (prefs.editing || !choice.report)) {
      head.replaceChildren(e('h1',{class:'gf-report-title',text:choice.report?'Edit report':'Build report'}),sourceSelect)
      const built=config=>{
        ui.source=key
        try{localStorage.setItem('growth-source:'+ctx.project.id,key)}catch{}
        ui.stream={display:config.view}
        ctx.growthLocation(false)
        ctx.refresh()
      }
      content.append(reportBuilder(ctx,choice,built,choice.report?()=>update({editing:false}):null))
      return
    }
    const tools=(period='')=>{
      const status=choice.problem ? 'Refresh failed · Saved '+stamp(choice.syncedAt)+' · '+choice.problem : 'Synced '+stamp(choice.syncedAt)
      const line=div('sync-line',tag([choice.label,period,choice.report.filterLabel,status].filter(Boolean).join(' · ')),
        !tableOnly && btn(tabular?'Chart':'Table',()=>update({display:tabular?'chart':'table'}),'toggle gr-btn'),
        btn('Edit report',()=>update({editing:true}),'edit gr-btn gr-link'),sync)
      line.classList.add('rb-tools')
      if(choice.problem)line.dataset.warning='true'
      return line
    }
    if(editable && (tabular || !choice.report.days?.length)) {
      const report=choice.report
      const entries=report.rows || report.days
      head.replaceChildren(div('headline',e('h1',{class:'gf-report-title',text:report.title||choice.name})),sourceSelect)
      content.append(tools(report.from+' – '+report.to))
      if(entries.length)content.append(reportTable({...ctx,ask:ctx.askReport||ctx.ask},choice))
      else content.append(div('empty',e('h2',{text:'No measurements in this period'}),
        tag('Change the dates or filters to explore a different slice.')))
      return
    }
    const source=choice ? accountSeries(choice) : streamSource(key,work,margin,ctx.ui.growthSources,ui.daily)
    if (external && !ctx.ui.growthSources) {
      content.append(div('loading','Loading saved data…'))
      ctx.growthSources().then(data=>{
        if (!wrap.isConnected || key!==ui.source) return
        ctx.ui.growthSources=data
        draw(focus)
      }).catch(()=>{
        if (wrap.isConnected && key===ui.source) content.replaceChildren(div('loading','Couldn’t read the local snapshot.',btn('Retry',()=>draw(),'retry gr-btn')))
      })
      return
    }
    if (!source) {
      if (key==='daily') {
        content.append(div('empty',e('h1',{text:'Daily report unavailable'}),
          e('p',{text:'Daily reports are saved in the tab that opened them.'}),
          btn('Open daily CSV',()=>importCSV('daily'),'retry gr-btn gr-cta')))
        return
      }
      const empty=external ? 'This saved source isn’t available on this Mac.' : 'Import ad spend and lead counts to see the campaign breakdown.'
      content.append(div('empty',e('h1',{text:external?'Snapshot unavailable':'Your first report'}),e('p',{text:empty}),
        external ? btn('Back to project',()=>setSource('project'),'retry gr-btn') :
          btn('Import CSV',importCSV,'retry gr-btn gr-cta',{'aria-label':'Import CSV'})))
      return
    }
    if(choice && !choice.report.days.length) {
      content.append(div('empty',e('h1',{text:'No reported activity'}),tag(choice.problem||'The provider returned no dates for this period.'),sync))
      return
    }
    const m = activeModel = sliceSeries(source,editable?{days:choice.report.days.length,...prefs}:prefs)
    exportButton.disabled=false
    const periods = Object.fromEntries(m.ranges.map(n=>[n,n+(m.partial?' dates':' days')]))
    const date = div('period',tag(m.period),m.ranges.length>1 ?
      picker('Date range',periods,String(m.days),n=>update({days:Number(n)},'Date range'),'range') : null)
    const metric = Object.keys(source.metrics).length>1 ?
      picker('Metric',source.metrics,m.key,v=>update({metric:v},'Metric'),'metric') : tag(m.title)
    const change = m.delta!=null ? tag((m.delta>0?'+':m.delta<0?'−':'')+(m.latest?number(Math.abs(m.delta))+' pts':ratio(Math.abs(m.delta),1)),'gf-change') : null
    if (change) {
      change.dataset.direction = m.key==='spend'?'same':m.delta>0?'up':m.delta<0?'down':'same'
      change.title = m.format(m.previous)+' in the previous '+m.days+' days'
    }
    const score=div('score',e('strong',{text:m.value}),change,
      m.latest && tag('of 100 · '+m.end,'gf-vs'),change && tag(m.latest?'vs '+m.days+' days ago':'vs previous '+m.days+' days','gf-vs'),m.partial && tag(m.latest?'Gaps in data':'Partial count','gf-vs'))
    head.replaceChildren(div('headline',e('h1',{},metric),score),div('filters',sourceSelect,date))
    if(editable)content.append(tools())
    else if (choice) {
      const line=div('sync-line',tag(choice===activity?'On this Mac · '+ctx.project.name:choice.problem||'Synced '+stamp(choice.syncedAt)),
        choice.problem && btn('Review',()=>ctx.configure(choice.id),'retry gr-btn gr-link'),sync)
      if(choice.problem)line.dataset.warning='true'
      content.append(line)
    }
    const canvas=e('canvas',{'aria-hidden':'true'})
    const axis=div('axis'), vertical=div('vertical')
    const guide=div('pointer')
    const tip=div('tip')
    guide.hidden=tip.hidden=true
    const rank=m.mode==='rank'
    const slots=rank?m.lines.length:m.dates.length
    const slider=e('input',{type:'range',min:0,max:slots-1,step:1,value:slots-1,
      'aria-label':'Explore '+m.title.toLowerCase(),oninput:ev=>inspect(+ev.target.value),
      onkeydown:ev=>{if(ev.key==='Escape') hide()},
      onfocus:()=>inspect(+slider.value),onblur:()=>hide()})
    const chart=div('canvas',canvas,guide,tip,slider)
    const graph=div('graph',chart,vertical,axis)
    if (m.mode!=='rank') {
      slider.setAttribute('aria-valuetext',m.end+' · '+m.format(m.totals.at(-1)))
    }
    let emphasis=-1
    function inspect(index) {
      const i=Math.min(slots-1,Math.max(index,0))
      const x=fraction(m,i)*100
      const items=rank?[m.lines[i]]:m.lines
      const caption=rank?m.lines[i].label:fmtDay(m.dates[i])
      const total=rank?m.lines[i].value:m.format(m.totals[i])
      const description=items.map(l=>l.label+' '+m.format(rank?l.total:l.values[i]))
      slider.value=i
      slider.setAttribute('aria-valuetext',[caption,total,...description].join(', '))
      guide.hidden=tip.hidden=false
      guide.style.left=x+'%'
      tip.replaceChildren(div('tip-head',tag(caption),e('b',{text:total})),
        ...(items.length>1?items.map(line=>div('tip-line',color(line),tag(line.label),tag(m.format(line.values[i])))):[]))
      const pos=x*chart.clientWidth/100
      const left=x<52?pos+14:pos-tip.offsetWidth-14
      tip.style.left=Math.max(0,Math.min(left,chart.clientWidth-tip.offsetWidth))+'px'
    }
    function hide() { guide.hidden=tip.hidden=true }
    function locate(event) {
      const box=chart.getBoundingClientRect()
      const u=(event.clientX-box.left)/box.width
      inspect(m.mode==='area'?Math.round(u*(slots-1)):Math.floor(u*slots))
    }
    slider.addEventListener('pointermove',locate)
    slider.addEventListener('pointerdown',locate)
    slider.addEventListener('pointerleave',e=>{if (e.pointerType==='mouse' && !slider.matches(':focus-visible')) hide()})
    slider.addEventListener('change',()=>inspect(+slider.value))
    const max=domain(m)
    const ticks=max%4===0?4:max%2===0?2:1
    for(let i=0;i<=ticks;i++) {
      const value=max*(1-i/ticks)
      const label=tag(m.format(value))
      label.style.top=(i/ticks*100)+'%'
      vertical.append(label)
    }
    function paint(layout=false) {
      const w=chart.clientWidth,h=chart.clientHeight
      if (!w || !h) return
      const scale=Math.min(devicePixelRatio || 1,3)
      canvas.width=Math.round(w*scale); canvas.height=Math.round(h*scale)
      const context=canvas.getContext('2d')
      context.scale(scale,scale)
      const dark=getComputedStyle(wrap).colorScheme.includes('dark')
      paintPlot(context,{x:0,y:0,width:w,height:h},m,dark,emphasis)
      if (layout) {
        axis.replaceChildren()
        const count=rank?slots:Math.min(slots,Math.max(3,Math.min(7,Math.floor(w/93)+1)))
        const used=new Set()
        for(let k=0;k<count;k++) {
          const i=count===1?0:Math.round(k*(slots-1)/(count-1))
          if (used.has(i)) continue
          used.add(i)
          const label=tag(rank?String(i+1).padStart(2,'0'):fmtDay(m.dates[i]))
          label.style.left=fraction(m,i)*100+'%'
          if (!rank && (k===0 || k===count-1)) label.style.transform=k===0?'none':'translateX(-100%)'
          axis.append(label)
        }
      }
    }

    const mix = div('mix')
    const feed = div('feed')
    const info=btn(icon('info',15),()=>{
      const dlg=ctx.modal('About this report',
        div('explain',tag(m.name+' · '+m.source),e('p',{text:m.period}),e('p',{text:m.note}),
          m.previous!=null && !m.partial && e('p',{text:'Previous '+m.days+' days · '+m.format(m.previous)})))
      dlg.classList.add('gr-dialog')
    },'info',{'aria-label':'About this report',title:m.note})
    mix.append(heading(m.group,info))
    let pinned=-1
    const rows=m.lines.map((line,index)=>{
      const spark=makeSpark(e,line)
      const row=btn([color(line),tag(line.label,'gf-label'),spark,
        tag(m.latest?'Latest':ratio(line.total,m.total),'gf-pct'),e('strong',{text:line.value})],
        ()=>{pinned=pinned===index?-1:index;emphasize(pinned)},'line',
        {'aria-pressed':'false',title:'Highlight '+line.label})
      row.addEventListener('pointerenter',ev=>{if (ev.pointerType==='mouse') emphasize(index)})
      row.addEventListener('pointerleave',()=>emphasize(pinned))
      row.addEventListener('keydown',ev=>{if (ev.key==='Escape') {pinned=-1;emphasize(-1)}})
      return row
    })
    function emphasize(index) {
      for (const [i,row] of rows.entries()) {
        row.setAttribute('aria-pressed',String(pinned===i))
        row.classList.toggle('gf-dim',index!==-1 && index!==i)
      }
      if(emphasis===index) return
      emphasis=index
      paint()
    }
    mix.append(...rows)
    if (!rank) {
      const data = e('details',{class:'gf-table'},e('summary',{},icon('right',12),'Daily values'))
      const tr=(type,values)=>e('tr',{},values.map(text=>e(type,{text})))
      data.append(div('scroll',e('table',{'aria-label':m.title},
        e('thead',{},tr('th',['Date',...m.lines.map(l=>l.label),...(m.latest?[]:['Total'])])),
        e('tbody',{},m.dates.map((date,i)=>tr('td',[dayLabel(date),...m.lines.map(l=>m.format(l.values[i])),...(m.latest?[]:[m.format(m.totals[i])])]))))))
      mix.append(data)
    }
    if(choice || m.partial || key==='archive' || key==='local' || !m.total) mix.append(e('p',{class:'gf-note',text:m.note}))
    const list=typeof source.events==='function'?source.events(m):source.events
    const events=list.filter(event=>key!=='local' || m.dates.includes(event.date))
    function eventRow(item) {
      const art = item.icon==='print' ? ctx.art(item.ad==='MP-54'?'B':'A',null) :
        item.icon==='analytics' ? e('img',{src:'/icons/tools/analytics.svg',alt:'',width:17,height:17}) : icon(item.icon,16)
      const open=()=>{
        if (item.view) return go(item.view,item.ad)
        const desc=item.ad
        const dlg=ctx.modal(item.title,div('explain',tag((item.date?fmtDay(item.date)+' · ':'')+item.detail),
          e('p',{text:desc.body}),desc.key && desc.key!==m.key && btn('View '+source.metrics[desc.key].toLowerCase(),()=>{
            dlg.close()
            update({metric:desc.key},'Metric')
            head.scrollIntoView({block:'nearest'})
          },'more gr-btn')))
        dlg.classList.add('gr-dialog')
      }
      return btn([div('emblem',art),div('eventcopy',e('strong',{text:item.title}),tag(item.detail)),
        item.date?tag(fmtDay(item.date),'gf-date'):null,icon('right',14)],open,'event')
    }
    function showFeed(expanded=false) {
      feed.replaceChildren(heading(key==='archive'?'Search & analytics':key==='local'||key==='activity'?'Recent activity':events.length?'Signals':'Investigate',
        events.length>3 && btn(expanded?'Show less':'View all',()=>showFeed(!expanded),'all',{'aria-expanded':String(expanded)})),
        ...events.slice(0,expanded?events.length:3).map(eventRow))
      if(editable) {
        const target=requestDestination(ctx)
        const selected=choice.report.days.slice(-m.days)
        const prompt=reportQuestion(choice,[m.key],selected,'Review this metric for the selected dates. Flag gaps, distinguish evidence from hypotheses and suggest one test to run next.')
        feed.append(div('ask-actions',target,
          btn([icon('chat',14),'Ask about '+m.title.toLowerCase()],()=>ctx.askReport(prompt,target?.value),'ask gr-btn',{'aria-label':'Ask about '+m.title})))
      } else if (!events.length) feed.append(e('p',{class:'gf-note',text:'No recorded activity during this period.'}))
    }
    showFeed()
    content.append(graph,div('bottom',mix,feed))
    observer=new ResizeObserver(()=>paint(true))
    observer.observe(chart)
    themeObserver=new MutationObserver(()=>{if (chart.isConnected) paint(); else dispose()})
    themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
    if (focus) wrap.querySelector('select[aria-label="'+focus+'"]')?.focus({preventScroll:true})
  }
  draw()
  return {wrap,exportButton,dispose}
}

function makeSpark(e,line) {
  if (line.values.length<2) return e('span',{})
  const ns='http://www.w3.org/2000/svg'
  const svg=document.createElementNS(ns,'svg')
  svg.setAttribute('viewBox','0 0 68 22')
  svg.setAttribute('aria-hidden','true')
  svg.classList.add('gf-spark')
  const path=document.createElementNS(ns,'path')
  const max=Math.max(1,...line.values)
  path.setAttribute('d',line.values.map((n,i)=>(i?'L':'M')+(1+66*i/(line.values.length-1))+','+(20-18*n/max)).join(' '))
  path.setAttribute('stroke',line.color)
  path.setAttribute('stroke-linecap','round')
  path.setAttribute('stroke-linejoin','round')
  path.setAttribute('stroke-width','1.5')
  path.setAttribute('fill','none')
  svg.append(path)
  return svg
}
