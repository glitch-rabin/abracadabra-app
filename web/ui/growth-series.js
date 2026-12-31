import { money, number, ratio, report } from './growth-report.js'

// The campaign fixture has 28 daily session observations. The lead totals
// come from the same two 14-day series as the paid report.
export const daily = {
  leads:[[1,2,2,0,3,2,2,1,2,2,3,1,1,2],[3,3,4,2,4,3,4,3,5,1,4,3,5,4]],
  qualified:[[0,2,1,0,1,2,0,1,0,2,1,1,0,1],[0,1,0,1,0,0,1,0,1,0,0,1,1,0]]
}
const sessions = [
  [30,27,34,41,38,23,21,30,40,36,39,43,31,27,32,44,37,51,62,36,25,41,54,48,83,58,49,76],
  [22,26,36,25,29,30,25,27,36,32,35,38,21,22,27,30,33,30,45,36,28,32,39,36,42,53,37,41],
  [18,16,15,22,24,13,9,17,21,14,23,18,18,12,15,21,18,26,22,12,13,16,25,19,32,42,21,28],
  [7,10,11,8,10,9,4,8,8,11,9,14,9,8,9,10,18,10,14,9,6,15,17,12,16,24,12,19]
]
export const palette = ['#FFDA60','#FF9054','#DC647E','#9383EB','#63BAAF']
const sum = ns=>ns.reduce((a,b)=>a+b,0)
const fmt = opts=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',...opts})
const dateLabel = fmt({day:'numeric',month:'short'})
export const dayLabel = d=>dateLabel.format(new Date(d))
const dateRange = (a,b)=> (a.slice(0,7)===b.slice(0,7)?Number(a.slice(-2)):dayLabel(a)+(a.slice(0,4)!==b.slice(0,4)?' '+a.slice(0,4):''))+'–'+dayLabel(b)+' '+b.slice(0,4)
const daysEnding = (last,n)=>Array.from({length:n},(_,i)=>
  new Date(Date.parse(last)-(n-1-i)*86400000).toISOString().slice(0,10))
const cartesian = (labels,rows)=>labels.map((label,i)=>({label,values:rows[i],color:palette[i]}))
const fact = (date,icon,title,detail,view,ad)=>({date,icon,title,detail,view,ad})

function sampleReport(work) {
  const paid = report(work,true,{})
  const metrics = {sessions:'Website sessions',leads:'Paid leads'}
  if (paid.quality) metrics.qualified='Qualified leads'
  return {
    source:'Sample',name:'Margin Press',metrics,
    series(key) {
      const traffic = key==='sessions'
      return {
        dates:daysEnding('2026-12-14',traffic?28:14),
        lines:traffic?cartesian(['Paid social','Organic search','Direct','Referral'],sessions):
          cartesian(['Editorial','Transit Route'],daily[key]),
        group:traffic?'Channels':'Creatives', mode:'area',
        note:traffic?'Sample site sessions by channel. Referrals include visits from AI tools.':
          'Daily counts from the two paid creatives in Performance.'
      }
    },
    events:[
      fact('2026-12-14','print',paid.quality?'Editorial costs 50% less per qualified lead':'Transit Route costs 50% less per lead',
        paid.quality?'1–14 Dec · £40 vs £80 at equal spend':'1–14 Dec · £10 vs £20 at equal spend','performance',paid.quality?'MP-41':'MP-54'),
      fact('2026-12-14','analytics','11 AI referrals and 2 quote requests','1–14 Dec · Site analytics','visibility'),
      fact(work.rechecked?'2026-12-14':'2026-12-07','search',work.rechecked?'Both answers now cite Margin Press':'One of two answers cites Margin Press','ChatGPT and Perplexity · Gemini timed out','visibility')
    ]
  }
}

function adReport(work) {
  const model = report(work,false,{})
  const groups = ['A','B','C'].filter(d=>work.rows.some(r=>r.direction===d))
  const metrics = {leads:'Leads',spend:'Ad spend'}
  if (model.quality) metrics.qualified='Qualified leads'
  return {
    name:'Paid placements',source:'Imported CSV',metrics,
    series(key) {
      const values=groups.map(d=>sum(work.rows.filter(r=>r.direction===d).map(r=>r[key])))
      return {period:'Imported totals',mode:'rank',group:'Directions',format:key==='spend'?money:number,
        lines:cartesian(groups.map(d=>'Direction '+d),values.map(v=>[v])),
        note:'Totals by Studio direction. This file has no daily dates.'}
    },
    events:[fact('','doc',number(work.rows.length)+' paid placements',model.warning || 'Spend and leads matched by ad ID','performance'),
      ...groups.map(d=>{
        const first=work.rows.find(x=>x.direction===d)
        const r=report(work,false,{ad:first.adId})
        return fact('','trend','Direction '+d,r.reading,'performance',first.adId)
      })]
  }
}

function archiveReport(data) {
  const {ai,glossary,analytics,web,index,crawl,pages} = data
  return {
    name:'Your site',source:'Archive',
    metrics:{crawl:'Crawl requests',pages:'Selected page impressions'},
    series(key) {
      if (key==='pages') return {mode:'rank',group:'Glossary pages',period:'29 Oct–25 Nov 2026',
        lines:cartesian(pages.map(p=>p.name),pages.map(p=>[p.impressions])),
        note:'Five selected pages. The whole glossary earned '+number(glossary.impressions)+' URL-level impressions.'}
      return {mode:'bars',group:'Crawl volume',dates:crawl.map(row=>row.date),
        lines:cartesian(['Googlebot'],[crawl.map(row=>row.requests)]),
        note:'Search Console crawl requests measure crawler activity, not visitor traffic.'}
    },
    events:[
      fact('2026-11-25','search',number(glossary.impressions)+' glossary impressions, '+glossary.clicks+' click',
        '29 Oct–25 Nov · Google Search Console',null,{key:'pages',body:'Glossary pages received '+ratio(glossary.impressions,glossary.total)+' of '+number(glossary.total)+' URL-level impressions. Review query intent on the five selected pages before testing a new title.'}),
      fact('2026-11-18','analytics',analytics.users+' users and '+analytics.views+' views',
        '12–18 Nov · Google Analytics',null,{body:analytics.events+' events, '+analytics.keyEvents+' key events. Direct accounted for '+analytics.direct+' sessions and organic social for '+analytics.social+'. Earlier testing may have affected this report. Verify tracking before drawing conclusions about conversion.'}),
      fact('2026-11-17','search',web.impressions+' search impressions, '+web.clicks+' clicks',
        '20 Oct–17 Nov · Google Search Console',null,{body:'Average position was '+web.position+'. This web report overlaps the later glossary report. Read the two periods separately.'}),
      fact('2026-11-17','spark',ai.impressions+' AI impressions across '+ai.urls+' URLs',
        '20 Oct–17 Nov · Google AI features',null,{body:'Google generative search only. These impressions do not measure citations in other assistants or referral sessions.'}),
      fact('2026-11-13','doc',index.indexed+' pages indexed',index.excluded+' excluded · Search Console',null,{body:'Index status is a snapshot. It covers a different population from the sitemap and the crawl report.'})
    ]
  }
}

function localReport(snapshot) {
  const projects = snapshot.projects
  const limited = projects.some(p=>p.limited)
  // A snapshot's days are counted in the zone it was made in, and it says which. One that does not say is
  // read in the zone of the Mac that shows it.
  const zone = typeof snapshot.timeZone==='string' ? {timeZone:snapshot.timeZone} : {}
  const last = new Intl.DateTimeFormat('sv-SE',zone).format(new Date(snapshot.capturedAt))
  const dates = daysEnding(last,28)
  const days = projects.map(p=>new Map(p.days.map(d=>[d.date,d])))
  const count = (row,key)=>!row?0:key==='assets'?row.picture+row.video+row.page+row.sound:row[key]
  const label = p=>p.label+(p.limited?'*':'')
  // Where the days were counted: the place the snapshot's zone is named after, when it names one.
  const where = typeof snapshot.timeZone==='string' ? ' in '+snapshot.timeZone.split('/').pop().replace(/_/g,' ') : ''
  const note = 'Captured '+dayLabel(last)+where+'. '+(limited?'* A project reached the 300-item limit. Output counts are partial.':'Counts include Studio and chat artifacts.')
  return {
    name:'This Mac',source:'Local snapshot',
    metrics:{assets:'Creative items',rooms:'Conversations',picture:'Images',video:'Videos',page:'Pages',sound:'Audio files'},
    series(key) {
      const rows=days.map(m=>dates.map(d=>count(m.get(d),key)))
      const names=projects.map(p=>key==='rooms'?p.label:label(p))
      if (rows.length>5) {
        rows.splice(4,rows.length-4,dates.map((_,i)=>sum(rows.slice(4).map(row=>row[i]))))
        names.splice(4,names.length-4,'Other projects')
      }
      return {dates,group:'Projects',mode:'bars',lines:cartesian(names,rows),
        note:key==='rooms'?'Each nonempty conversation is counted once on its last update. Archived and chief chats are excluded.':note,
        partial:limited && key!=='rooms'}
    },
    events:dates.slice().reverse().flatMap(date=>{
      const values=days.map(m=>m.get(date))
      const total = key=>sum(values.map(row=>count(row,key)))
      const assets=total('assets'), rooms=total('rooms')
      if (!assets && !rooms) return []
      const types=['picture','video','page','sound'].map((key,i)=>[total(key),['image','video','page','audio file'][i]])
        .filter(([n])=>n).map(([n,label])=>n+' '+label+(n===1?'':'s'))
      if (rooms) types.push(rooms+' chat'+(rooms===1?'':'s')+' last updated')
      return [fact(date,assets?'image':'chat',assets?number(assets)+' creative item'+(assets===1?'':'s'):'Conversation activity',
        types.join(' · '),null,{body:values.map((row,i)=>row?label(projects[i])+' · '+count(row,'assets')+' creative items · '+row.rooms+' chats':null).filter(Boolean).join('\n')+'\n\n'+note})]
    })
  }
}

function dailyReport(data) {
  const names={sessions:'Website sessions',leads:'Leads',qualified:'Qualified leads',conversions:'Conversions',
    spend:'Ad spend',revenue:'Revenue',impressions:'Impressions',clicks:'Clicks'}
  const metrics=Object.fromEntries(Object.keys(data.metrics).map(key=>[key,names[key]]))
  return {
    source:data.example?'Sample':'Imported CSV',name:'Daily channels',metrics,
    series(key) {
      return {dates:data.dates,group:'Channels',mode:'area',
        format:['revenue','spend'].includes(key)?money:number,
        lines:cartesian(data.channels,data.metrics[key]),note:'Daily totals supplied by channel. Spend and revenue are in GBP.'}
    },
    events(model) {
      const count = metric=>data.metrics[metric] ? sum(data.metrics[metric].map(line=>sum(line.slice(-model.days)))) : null
      const result=[]
      const end=model.dates.at(-1)
      const emit=(title,detail,body,key)=>result.push(fact(end,'trend',title,detail,null,{body,key}))
      const spend=count('spend'), revenue=count('revenue'), conversions=count('conversions')
      if (spend>0 && revenue!=null) {
        emit((revenue/spend).toFixed(2)+'× blended return on spend',money(revenue)+' revenue · '+money(spend)+' spend',
          'All reported revenue divided by total ad spend. This includes unpaid channels. It does not measure incremental revenue.','revenue')
      }
      if (conversions!=null && count('sessions')>0) emit(ratio(conversions,count('sessions'))+' conversion rate',
        number(conversions)+' conversions · '+number(count('sessions'))+' sessions',
        'Total reported conversions divided by all sessions for the selected period. Check for duplicate events before comparing channels.','conversions')
      if (count('qualified')!=null && count('leads')>0) emit(ratio(count('qualified'),count('leads'))+' of leads qualified',
        number(count('qualified'))+' qualified · '+number(count('leads'))+' leads',
        'Check that channels use the same qualification criteria and follow-up period.','qualified')
      if (count('impressions')>0 && count('clicks')!=null) emit(ratio(count('clicks'),count('impressions'))+' click-through rate',
        number(count('clicks'))+' clicks · '+number(count('impressions'))+' impressions',
        'Clicks divided by impressions across all included channels.','clicks')
      const peak=Math.max(...model.totals)
      if (peak) {
        const i=model.totals.indexOf(peak)
        const highest=model.lines.reduce((a,b)=>a.values[i]>=b.values[i]?a:b)
        result.push(fact(model.dates[i],'trend',model.title+' peaked at '+model.format(peak),
          highest.label+' accounted for '+ratio(highest.values[i],peak),null,
          {body:model.lines.map(line=>line.label+' · '+model.format(line.values[i])).join('\n')}))
      }
      return result
    }
  }
}

export function streamSource(key,work,margin,sources,dailyCSV) {
  if (key==='daily') return dailyCSV ? dailyReport(dailyCSV) : null
  if (key==='archive') return sources?.archive && archiveReport(sources.archive)
  if (key==='local') return sources?.local?.projects?.length ? localReport(sources.local) : null
  if (work.imported && work.rows.length) return adReport(work)
  return margin && work.rows.length ? sampleReport(work) : null
}

export function sliceSeries(source,ui={}) {
  const key = Object.hasOwn(source.metrics,ui.metric)?ui.metric:Object.keys(source.metrics)[0]
  const raw = source.series(key)
  const ranges = [7,14,28].filter(n=>n<=raw.dates?.length)
  if (raw.dates && !ranges.includes(raw.dates.length)) ranges.push(raw.dates.length)
  const defaultDays = source.source==='Local snapshot'?28:source.name==='Daily channels'?raw.dates.length:14
  const days = ranges.includes(ui.days)?ui.days:Math.min(defaultDays,raw.dates?.length || 0)
  const dates = raw.dates?.slice(-days) || []
  const period = raw.period || dateRange(dates[0],dates.at(-1))
  const format = raw.format || number
  // Point-in-time measures report the last observation in each window.
  const aggregate=raw.latest ? values=>values.at(-1) : sum
  const lines = raw.lines.map(line=>{
    const values = days ? line.values.slice(-days) : line.values
    const total = aggregate(values)
    return {...line,values,total,value:format(total)}
  })
  const total=sum(lines.map(line=>line.total))
  const totals=dates.map((_,i)=>sum(lines.map(line=>line.values[i])))
  const previous = days && days*2<=raw.dates.length ? sum(raw.lines.map(line=>aggregate(line.values.slice(-days*2,-days)))):null
  const delta = raw.latest ? previous!=null && !raw.partial ? total-previous : null :
    previous>0 && !raw.partial ? (total-previous)/previous : null
  return {...raw,dates,ranges,days,key,period,lines,totals,total,format,previous,delta,
    title:source.metrics[key],value:format(total),source:source.source,name:source.name,
    start:dates.length?dayLabel(dates[0]):'',end:dates.length?dayLabel(dates.at(-1)):''}
}
