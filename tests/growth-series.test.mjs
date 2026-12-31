import test from 'node:test'
import assert from 'node:assert/strict'
import {streamSource,sliceSeries,daily} from '../web/ui/growth-series.js'
import {domain,fraction} from '../web/ui/growth-plot.js'
import {readDaily} from '../web/ui/growth-daily.js'
import {archiveSummary} from '../server/growth-sources.mjs'

const campaign={crm:true,rows:[
  {direction:'A',adId:'A1',leads:24,qualified:12,spend:480},
  {direction:'B',adId:'B1',leads:48,qualified:6,spend:480}
]}
test('Sample counts, chart bounds and prior window agree with the campaign',()=>{
  const source=streamSource('project',campaign,true)
  const sessions=sliceSeries(source)
  assert.equal(sessions.total,1706)
  assert.equal(sessions.previous,1230)
  assert.ok(domain(sessions)>=Math.max(...sessions.totals))
  assert.equal(fraction(sessions,0),0)
  assert.equal(fraction(sessions,13),1)
  assert.equal(sliceSeries(source,{days:28}).delta,null)
  for (const metric of ['leads','qualified']) {
    const model=sliceSeries(source,{metric})
    assert.deepEqual(model.lines.map(line=>line.total),campaign.rows.map(row=>row[metric]))
    assert.equal(model.delta,null)
    assert.equal(model.dates.length,14)
  }
  assert.equal(sliceSeries(source,{days:7,metric:'leads'}).total,37)
  assert.ok(daily.qualified.every((line,i)=>line.every((n,j)=>n<=daily.leads[i][j])))
  assert.equal(streamSource('project',{...campaign,crm:false},true).metrics.qualified,undefined)
})

test('A paid CSV uses totals, never a simulated trend or a private ID in its export',()=>{
  const s=streamSource('project',{...campaign,imported:true},true)
  const m=sliceSeries(s,{metric:'spend'})
  assert.equal(m.mode,'rank')
  assert.equal(m.value,'£960')
  assert.equal(m.dates.length,0)
  assert.equal(m.delta,null)
  assert.doesNotMatch(JSON.stringify(m),/A1|B1|Margin Press/)
})

test('A local snapshot distinguishes activity, last updates, missing days and partial output',()=>{
  // The snapshot says which zone its days are counted in, so this reads the same on any machine.
  const data={capturedAt:'2026-12-13T18:10:00.000Z',timeZone:'Pacific/Auckland',projects:[
    {label:'Project A',limited:true,days:[{date:'2026-12-14',rooms:3,picture:1,page:2,sound:0,video:4}]}
  ]}
  const s=streamSource('local',campaign,true,{local:data})
  const m=sliceSeries(s)
  assert.equal(m.dates.at(-1),'2026-12-14')
  assert.equal(m.totals.at(-1),7)
  assert.equal(m.total,7)
  assert.equal(m.partial,true)
  assert.equal(m.delta,null)
  assert.equal(sliceSeries(s,{metric:'rooms'}).total,3)
  assert.equal(sliceSeries(s,{metric:'sound'}).total,0)
  assert.equal(streamSource('local',campaign,true,{}),null)
})

test('Archived marketing windows remain distinct from the search crawler series',()=>{
  const rows=Array.from({length:14},(_,i)=>({date:new Date(Date.UTC(2026,9,20+i)).toISOString().slice(0,10),requests:i,bytes:15,ms:50,secret:'private'}))
  const fixture={crawl:rows,pages:rows.slice(0,5).map(()=>({name:'private',impressions:2})),
    glossary:{impressions:20,total:75,clicks:1},ai:{impressions:4,urls:2},analytics:{users:5,views:6,events:8,keyEvents:0,direct:2,social:4},
    index:{indexed:40,excluded:9},web:{impressions:78,clicks:0,position:12.3},token:'private'}
  const archive=archiveSummary(fixture)
  assert.doesNotMatch(JSON.stringify(archive),/private/)
  const s=streamSource('archive',campaign,true,{archive})
  assert.equal(sliceSeries(s).total,91)
  assert.equal(sliceSeries(s,{metric:'pages'}).total,10)
  assert.notEqual(sliceSeries(s).period,sliceSeries(s,{metric:'pages'}).period)
  assert.throws(()=>archiveSummary({...fixture,crawl:rows.slice(1)}))
})

test('Daily report metrics use a common period and sums of observations, with no divide by zero',()=>{
  const csv=readDaily('date,channel,spend,revenue,conversions,sessions\n2026-12-31,Direct,0,60,1,5\n2027-01-01,Direct,20,20,1,15')
  const s=streamSource('daily',campaign,true,{},csv)
  const m=sliceSeries(s)
  assert.equal(m.period,'31 Dec 2026–1 Jan 2027')
  assert.equal(m.value,'£20')
  assert.deepEqual(m.ranges,[2])
  assert.match(s.events(m)[0].title,/4.00×/)
  assert.match(s.events(m)[1].title,/10%/)
  csv.metrics.spend[0][1]=0
  assert.doesNotMatch(JSON.stringify(s.events(sliceSeries(s))),/Infinity|NaN|return on spend/)
})

test('Visibility uses the latest score and changes in points, keeping zero and missing days distinct', async()=>{
  const {accountSeries}=await import('../web/ui/growth-connected.js')
  const days=Array.from({length:28},(_,i)=>({date:'2026-11-'+String(i+1).padStart(2,'0'),visibility:i===13?0:i+1}))
  const report={from:days[0].date,to:days.at(-1).date,days,metrics:{visibility:'Visibility score'}}
  const build=()=>sliceSeries(accountSeries({id:'promptwatch',report,label:'Brand',name:'Promptwatch',syncedAt:report.to}),{days:14})
  assert.equal(build().total,28)
  assert.equal(build().previous,0)
  assert.equal(build().delta,28)
  days.splice(3,1)
  assert.equal(build().delta,null)
  assert.equal(build().total,28)
})
