import {test} from "node:test"
import assert from "node:assert/strict"
import {cleanView, report, orderAds} from "../web/ui/growth-report.js"

const a = {adId:"MP-41",direction:"A",spend:480,leads:24,qualified:12}
const b = {adId:"MP-54",direction:"B",spend:480,leads:48,qualified:6}
const work = {crm:true, imported:false, rows:[a,b]}

test("Overview and invalid links land on Performance",()=>{
  for (const view of ["overview","other","",null,undefined]) assert.equal(cleanView(view),"performance")
  for (const view of ["performance","visibility","experiments"]) assert.equal(cleanView(view),view)
})

test("Switching denominators preserves the selected ad and updates the reading, prompt, brief and weighted total",()=>{
  const first=report(work,true,{ad:a.adId})
  const second=report(work,true,{ad:a.adId,leads:true})
  assert.equal(first.selected,second.selected)
  assert.equal(first.rate(first.selected),40)
  assert.equal(first.rate(first.totals),960/18)
  assert.equal(second.rate(second.totals),960/72)
  assert.match(first.reading,/50% less per qualified lead/)
  assert.match(second.reading,/£10 more per lead/)
  for (const text of [first.prompt,first.brief]) assert.match(text,/£40 per qualified lead/)
  for (const text of [second.prompt,second.brief]) assert.match(text,/£20 per lead/)
})

test("No qualification ranking if even one row is missing or CRM is disabled",()=>{
  for (const w of [{...work,crm:false},{...work,rows:[a,{...b,qualified:null}]}]) {
    const model=report(w,true,{})
    assert.equal(model.canQualify,false)
    assert.ok(model.warning)
    assert.equal(model.metric,"leads")
    assert.equal(model.totals.qualified,null)
    assert.doesNotMatch(model.reading,/qualified/)
  }
})

test("CSV compares actual ad IDs in the same direction and keeps names, currency and tied costs honest",()=>{
  const rows=[{...a,adId:"A1",spend:.1,leads:1},{...a,adId:"A2",spend:.2,leads:2}].map(r=>({...r,qualified:0}))
  const model=report({...work,imported:true,rows},true,{ad:"A2",leads:true})
  assert.equal(model.sample,false)
  assert.equal(model.totals.spend,.3)
  assert.equal(model.selected.adId,"A2")
  assert.equal(model.peer.adId,"A1")
  assert.match(model.reading,/Both A2 and A1/)
  assert.doesNotMatch(model.prompt,/Editorial|Meta Ads|UK/)
})

test("Missing selection, empty reports and zero denominators never produce a fabricated winner",()=>{
  const none=report({...work,rows:[]},false,{ad:"gone"})
  assert.equal(none.selected,undefined)
  const model=report({...work,rows:[{...a,qualified:0},b]},true,{ad:"gone"})
  assert.equal(model.selected.adId,a.adId)
  assert.equal(model.rate(model.selected),null)
  assert.match(model.reading,/unavailable/)
  assert.doesNotMatch(model.prompt,/Infinity|NaN|£0 per/)
})

test("Sorting preserves the working report and keeps unknown costs last in either order",()=>{
  const c={...b,adId:"MP-00",qualified:0}
  const rows=[c,b,a]
  const model=report({...work,rows},true,{ad:b.adId})
  assert.deepEqual(orderAds(rows,model,{column:"cost",descending:false}),[a,b,c])
  assert.deepEqual(orderAds(rows,model,{column:"cost",descending:true}),[b,a,c])
  assert.deepEqual(orderAds(rows,model,{column:"volume",descending:false}),[c,b,a])
  assert.deepEqual(orderAds(rows,model,{column:"spend",descending:true}),[c,b,a])
  assert.deepEqual(rows,[c,b,a])
  assert.equal(model.selected,b)
})
