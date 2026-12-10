import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSwapRoster } from '../src/access/dutySwapRosterModel.ts'

const request = { requester_id:'a', requester_name:'Eyüp', partner_id:'b', partner_name:'Kıymet', requester_date:'2026-12-12', partner_date:'2026-12-12', requester_site:'Feriha Öz', partner_site:'Sancaktepe', status:'awaiting_partner' }
const a = {accountId:'a', name:'Eyüp', site:'Feriha Öz', rank:2}
const b = {accountId:'b', name:'Kıymet', site:'Sancaktepe', rank:3}
const c = {accountId:'c', name:'Diğer Asistan', site:'Çekmeköy', rank:1}
const roster = [{date:'2026-12-12', assistants:[a,b,c], specialists:[{name:'Uzman',site:'Feriha C123'}]}]
const changes = result => result.days.flatMap(day=>day.groups.flatMap(site=>site.rows.filter(row=>row.replacement)))

test('same-day swap keeps one complete hospital-grouped day and exchanges exactly two slots',()=>{
  const before = JSON.stringify(roster)
  const result = buildSwapRoster(request,roster)
  assert.equal(result.days.length,1)
  assert.equal(result.days[0].assistantCount,3)
  assert.deepEqual(result.days[0].groups.map(group=>group.site),['Sancaktepe','Feriha Öz','Çekmeköy'])
  assert.deepEqual(changes(result).map(row=>[row.current.name,row.replacement.name]),[['Kıymet','Eyüp'],['Eyüp','Kıymet']])
  assert.equal(result.days[0].groups[1].specialists[0].site,'Feriha C123')
  assert.equal(result.days[0].groups[2].rows[0].replacement,null)
  assert.equal(JSON.stringify(roster),before)
})
test('different-day preview changes only the original duty slots, preserving hospitals and other duties',()=>{
  const result = buildSwapRoster({...request,partner_date:'2026-12-15'},[
    {date:'2026-12-12',assistants:[a,c],specialists:[]},
    {date:'2026-12-15',assistants:[b,c],specialists:[]},
  ])
  assert.deepEqual(result.days.map(day=>day.date),['2026-12-12','2026-12-15'])
  assert.deepEqual(changes(result).map(row=>[row.current.name,row.replacement.name,row.replacement.rank]),[['Eyüp','Kıymet',3],['Kıymet','Eyüp',2]])
})
test('identity preserves correct matching after a rename',()=>{
  const result = buildSwapRoster(request,[{...roster[0],assistants:[{...a,name:'Eyüp Yeni'},b,c]}])
  assert.equal(result.previewAvailable,true)
  assert.equal(changes(result)[0].replacement.name,'Eyüp Yeni')
})
test('missing, moved or duplicate duty does not invent any change',()=>{
  for (const assistants of [[b,c],[{...a,site:'Çekmeköy'},b,c],[a,a,b,c],[{...a,accountId:'other'},b,c]]) {
    const result=buildSwapRoster(request,[{...roster[0],assistants}])
    assert.equal(result.mismatch,true)
    assert.equal(changes(result).length,0)
  }
})
test('missing or ambiguous registry identity never infers a replacement from a matching name',()=>{
  assert.equal(buildSwapRoster(request,[{...roster[0],assistants:[{...a,accountId:null},b,c]}]).previewAvailable,false)
  const result=buildSwapRoster(request,[{...roster[0],assistants:[{...a,accountId:null},{...a,accountId:null},b]}])
  assert.equal(result.previewAvailable,false)
})
test('completed, rejected, cancelled and conflicted requests show the current roster without a hypothetical swap',()=>{
  for (const status of ['approved','rejected','cancelled','conflict']) {
    const result=buildSwapRoster({...request,status},roster)
    assert.equal(changes(result).length,0)
    assert.equal(result.mismatch,false)
    assert.equal(result.days[0].assistantCount,3)
  }
})
test('missing response remains unavailable, while a known empty day is explicitly available',()=>{
  const missing=buildSwapRoster(request,[])
  assert.equal(missing.days[0].available,false)
  assert.equal(missing.mismatch,true)
  const empty=buildSwapRoster(request,[{date:request.requester_date,assistants:[],specialists:[]}])
  assert.equal(empty.days[0].available,true)
  assert.equal(empty.days[0].assistantCount,0)
})
test('each hospital uses rank then Turkish name order and retains unknown hospitals',()=>{
  const result=buildSwapRoster({...request,status:'approved'},[{...roster[0],assistants:[
    {...a,rank:null,name:'İsimsiz kıdem'}, {...a,rank:2,name:'Zeynep'}, {...a,rank:1,name:'Şule'}, {...a,rank:1,name:'Çiğdem'}, {...c,site:'Ek Hastane'},
  ]}])
  assert.deepEqual(result.days[0].groups[1].rows.map(row=>row.current.name),['Çiğdem','Şule','Zeynep','İsimsiz kıdem'])
  assert.equal(result.days[0].groups.at(-1).site,'Ek Hastane')
})
