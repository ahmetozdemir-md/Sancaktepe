import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LOCATION_WEEKDAYS, LOCATION_WEEKDAY_FEATURE_MAX_LENGTH, sanitizeWeekdayFeatures, getLocationWeekdayFeature, withLocationWeekdayFeature, withLocationWeekdayFeatures } from '../src/locationWeekdayFeatures.ts'
import { scopedSchedulePayload, mergeSavedScheduleView } from '../src/access/scopedSchedulePayload.ts'

const location = {id:'room1',name:'Ameliyathane 1',site:'Sancaktepe',kind:'normal',tone:'sand',order:2,orderHistory:[{from:'2026-12-01',value:2}],activeFrom:'2026-01-01',weekdayFeatures:{'1':'Acil odası','2':'KVC odası'}}

test('five ordered Turkish weekdays and strict persisted map retain only normalized plain text',()=>{
  assert.deepEqual(LOCATION_WEEKDAYS.map(day=>day.value),['1','2','3','4','5'])
  assert.deepEqual(LOCATION_WEEKDAYS.map(day=>day.label),['Pazartesi','Salı','Çarşamba','Perşembe','Cuma'])
  const inherited = Object.assign(Object.create({'5':'inherited'}),{'1':'  Acil\n odası  ','2':42,'3':'   ','4':'<b>KVC</b>','0':'Pazar','6':'Cumartesi','Monday':'other'})
  assert.deepEqual(sanitizeWeekdayFeatures(inherited),{'1':'Acil odası','4':'<b>KVC</b>'})
  for (const value of [undefined,null,[],['one'],true,42,'text']) assert.deepEqual(sanitizeWeekdayFeatures(value),{})
  assert.equal(sanitizeWeekdayFeatures({'1':'x'.repeat(120)})['1'].length,LOCATION_WEEKDAY_FEATURE_MAX_LENGTH)
})

test('features recur weekly, select exact ISO weekday and never leak onto weekends',()=>{
  assert.equal(getLocationWeekdayFeature(location,'2026-12-07'),'Acil odası')
  assert.equal(getLocationWeekdayFeature(location,'2026-12-14'),'Acil odası')
  assert.equal(getLocationWeekdayFeature(location,'2026-12-08'),'KVC odası')
  assert.equal(getLocationWeekdayFeature(location,'2026-12-09'),'')
  assert.equal(getLocationWeekdayFeature(location,'2026-12-12'),'')
  assert.equal(getLocationWeekdayFeature(location,'2026-12-13'),'')
  assert.equal(getLocationWeekdayFeature({},'2026-12-07'),'')
})

test('invalid calendar dates and timestamp inputs produce no misleading weekday label',()=>{
  for (const date of ['2026-02-30','2026-13-01','2026-00-01','2026-12-00','2026-12-32','2026-12-07T00:00:00Z','2026-12-7','', 'invalid']) {
    assert.equal(getLocationWeekdayFeature(location,date),'',date)
  }
  assert.equal(getLocationWeekdayFeature({weekdayFeatures:{'4':'Perşembe odası'}},'2024-02-29'),'Perşembe odası')
})

test('weekday selection is stable across device timezones and daylight-saving boundaries',()=>{
  const previousTZ=process.env.TZ
  try {
    for(const timezone of ['Europe/Istanbul','America/Los_Angeles','Pacific/Kiritimati','Pacific/Honolulu']) {
      process.env.TZ=timezone
      assert.equal(getLocationWeekdayFeature(location,'2026-12-07'),'Acil odası',timezone)
      assert.equal(getLocationWeekdayFeature(location,'2026-03-09'),'Acil odası',timezone)
    }
  } finally { if(previousTZ===undefined)delete process.env.TZ;else process.env.TZ=previousTZ }
})

test('saving and clearing one weekday is immutable and preserves unrelated room metadata',()=>{
  const original=JSON.stringify(location)
  const updated=withLocationWeekdayFeature(location,'3','   Endoskopi\n\t odası  ')
  assert.deepEqual(updated.weekdayFeatures,{'1':'Acil odası','2':'KVC odası','3':'Endoskopi odası'})
  assert.deepEqual({...updated,weekdayFeatures:undefined},{...location,weekdayFeatures:undefined})
  const cleared=withLocationWeekdayFeature(updated,'1',' \n ')
  assert.deepEqual(cleared.weekdayFeatures,{'2':'KVC odası','3':'Endoskopi odası'})
  const empty=withLocationWeekdayFeature(withLocationWeekdayFeature(cleared,'2',''),'3','')
  assert.equal(Object.hasOwn(empty,'weekdayFeatures'),false)
  assert.equal(JSON.stringify(location),original)
  assert.deepEqual(JSON.parse(JSON.stringify(updated)),updated)
})

test('saving rejects invalid weekdays and overlong text instead of silently changing data',()=>{
  for(const day of ['0','6','7','Monday','01','', '__proto__'])assert.throws(()=>withLocationWeekdayFeature(location,day,'KVC'))
  assert.throws(()=>withLocationWeekdayFeature(location,'1','x'.repeat(81)))
  assert.equal(withLocationWeekdayFeature(location,'1','x'.repeat(80)).weekdayFeatures['1'].length,80)
})

test('scoped scheduling saves retain full-authority room metadata and server merges preserve it',()=>{
  const committed={plannerState:{locations:[location],manualAssignments:{old:[]},dutyRoster:{old:[]}},userBindings:{a:'A'}}
  const changedLocation=withLocationWeekdayFeature(location,'5','Üroloji')
  const proposed={plannerState:{locations:[changedLocation],manualAssignments:{new:[]},dutyRoster:{new:[]}},userBindings:{}}
  for(const permissions of [{full:false,daily:true,duty:false},{full:false,daily:false,duty:true}]) {
    assert.deepEqual(scopedSchedulePayload(committed,proposed,permissions).plannerState.locations,[location])
  }
  assert.deepEqual(scopedSchedulePayload(committed,proposed,{full:true,daily:false,duty:false}).plannerState.locations,[changedLocation])
  const saved={...committed,plannerState:{...committed.plannerState,locations:[changedLocation]}}
  assert.deepEqual(mergeSavedScheduleView(committed,saved,committed).plannerState.locations,[changedLocation])
})

test('one batch assigns the same feature to selected days while preserving unselected values',()=>{
  const original=JSON.stringify(location)
  const updated=withLocationWeekdayFeatures(location,['1','3','5','1'],'  Ortak odası  ')
  assert.deepEqual(updated.weekdayFeatures,{'1':'Ortak odası','2':'KVC odası','3':'Ortak odası','5':'Ortak odası'})
  assert.deepEqual({...updated,weekdayFeatures:undefined},{...location,weekdayFeatures:undefined})
  assert.equal(JSON.stringify(location),original)
})

test('empty batch text clears only selected days and invalid selections never partially mutate a room',()=>{
  assert.deepEqual(withLocationWeekdayFeatures(location,['1','5'],'').weekdayFeatures,{'2':'KVC odası'})
  assert.equal(Object.hasOwn(withLocationWeekdayFeatures(location,['1','2'],''),'weekdayFeatures'),false)
  const original=JSON.stringify(location)
  for(const days of [[],['1','6'],['2','invalid']])assert.throws(()=>withLocationWeekdayFeatures(location,days,'KVC'))
  assert.throws(()=>withLocationWeekdayFeatures(location,['1','2'],'x'.repeat(81)))
  assert.equal(JSON.stringify(location),original)
})
