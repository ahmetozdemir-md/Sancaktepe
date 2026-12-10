import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureAssistantRegistry,retainAssistantRanks,updateAssistantProfileInPlanner,assistantDutyEnabled,assistantDailyEnabled,setAssistantDailyExcluded,setAssistantArchived,setAssistantDutyEnabled,assistantIdentityForName,renameAssistantInPlanner,renameAssistantBindings,validateAssistantRegistry} from '../src/assistantIdentity.js';
const people=[{id:'p-active',name:'İpek',from:'2026-10-01',until:null},{id:'p-old',name:'Mezun',from:'2026-10-01',until:'2026-11-01'}];
const seed=()=>ensureAssistantRegistry(['İpek','Mezun','Yeni Rotasyoner'],{},people,'2026-11');
test('initial identities link the exact existing person IDs and retain current duty participation only',()=>{
 const result=seed();assert.equal(result.registry['p-active'].dutyEnabled,true);assert.equal(result.registry['p-old'].dutyEnabled,false);
 assert.equal(result.registry['p-active'].plannerPersonId,'p-active');
 const extra=assistantIdentityForName(result.registry,'Yeni Rotasyoner');assert.ok(extra);assert.equal(extra.dutyEnabled,false);assert.equal(extra.plannerPersonId,undefined);
 assert.equal(Object.keys(result.registry).length,3);assert.equal(validateAssistantRegistry(result.registry).valid,true);
 assert.deepEqual(result.warnings,[]);assert.equal(ensureAssistantRegistry(['İpek','Mezun','Yeni Rotasyoner'],result.registry,people,'2026-11').changed,false);
});
test('names use canonical Unicode, Turkish case and whitespace without accent folding or fuzzy matching',()=>{
 const result=ensureAssistantRegistry(['  İPEK  ','Ipek'],{},people,'2026-11');
 assert.equal(result.registry['p-active'].name,'İPEK');assert.equal(result.registry['p-active'].dutyEnabled,true);
 const different=assistantIdentityForName(result.registry,'Ipek');assert.notEqual(different.id,'p-active');assert.equal(different.dutyEnabled,false);
});
test('master additions are explicitly excluded, user inclusion persists, and removed people retain their identity archived',()=>{
 const first=seed().registry;const enabled=setAssistantDutyEnabled(first,assistantIdentityForName(first,'Yeni Rotasyoner').id,true);
 assert.equal(ensureAssistantRegistry(['İpek','Mezun','Yeni Rotasyoner'],enabled,people,'2026-12').registry[assistantIdentityForName(enabled,'Yeni Rotasyoner').id].dutyEnabled,true);
 const removed=ensureAssistantRegistry(['Mezun'],first,people,'2026-12').registry;
 assert.equal(removed['p-active'].archived,true);assert.equal(removed['p-active'].dutyEnabled,false);
 assert.throws(()=>setAssistantDutyEnabled(removed,'p-active',true),/aktif listesine/);
 const returned=ensureAssistantRegistry(['İpek','Mezun'],removed,people,'2027-01').registry;
 assert.equal(returned['p-active'].archived,true,'explicit archive stays archived even while the historical name is retained');assert.equal(returned['p-active'].dutyEnabled,false);const restored=setAssistantArchived(returned,'p-active',false,'2027-01');assert.equal(restored['p-active'].archived,false);assert.equal(restored['p-active'].dutyEnabled,false,'restoring still needs deliberate duty inclusion');
});
test('ambiguous rich names never bind one assistant to an arbitrary existing person',()=>{
 const result=ensureAssistantRegistry(['İpek'],{},[...people,{...people[0],id:'duplicate'}],'2026-11');
 assert.equal(Object.values(result.registry)[0].plannerPersonId,undefined);assert.equal(Object.values(result.registry)[0].dutyEnabled,false);assert.equal(result.warnings[0].code,'ambiguous-planner-name');
});
function planner(){return {assistants:['İpek','Diğer'],assistantRanks:{İpek:2,Diğer:1},assistantRegistry:{p:{name:'İpek',dutyEnabled:true,plannerPersonId:'p-active'},q:{name:'Diğer',dutyEnabled:false}},locationOwners:{room:['İpek','Diğer']},locationOwnersByMonth:{'2026-11':{room:['İpek']}},postDutyPoolByMonth:{'2026-12':['İpek']},manualAssignments:{'2026-11-02':{room:['İpek','Diğer']}},dutyRoster:{'2026-11-01':[{name:'İpek',site:'Sancaktepe'},{name:'Diğer',site:'Feriha Öz'}]},rotatorRoster:{'2026-11-03':['İpek']},rotatorAssignments:{'2026-11-03':{room:['İpek']}},specialistDutyRoster:{'2026-11-01':[{name:'İpek',site:'Sancaktepe'}]},note:'İpek notu aynen kalır'};}
test('rename keeps shared identity and updates every explicit assistant roster field, preserving notes and specialists',()=>{
 const before=planner();const copy=structuredClone(before);const renamed=renameAssistantInPlanner(before,'p','İpek Deniz');
 assert.deepEqual(before,copy);assert.equal(renamed.assistantRegistry.p.plannerPersonId,'p-active');assert.equal(renamed.assistantRegistry.p.name,'İpek Deniz');assert.deepEqual(renamed.assistantRegistry.p.aliases,['İpek']);
 assert.deepEqual(renamed.assistants,['İpek Deniz','Diğer']);assert.deepEqual(renamed.assistantRanks,{'İpek Deniz':2,Diğer:1});assert.deepEqual(renamed.locationOwners.room,['İpek Deniz','Diğer']);assert.deepEqual(renamed.locationOwnersByMonth['2026-11'].room,['İpek Deniz']);assert.deepEqual(renamed.postDutyPoolByMonth['2026-12'],['İpek Deniz']);assert.deepEqual(renamed.manualAssignments['2026-11-02'].room,['İpek Deniz','Diğer']);assert.equal(renamed.dutyRoster['2026-11-01'][0].name,'İpek Deniz');assert.equal(renamed.rotatorRoster['2026-11-03'][0],'İpek Deniz');assert.equal(renamed.rotatorAssignments['2026-11-03'].room[0],'İpek Deniz');assert.deepEqual(renamed.specialistDutyRoster,before.specialistDutyRoster);assert.equal(renamed.note,before.note);
 assert.equal(assistantIdentityForName(ensureAssistantRegistry(renamed.assistants,renamed.assistantRegistry,people,'2026-11').registry,'İpek Deniz').id,'p');
 assert.deepEqual(renameAssistantBindings({login:'İpek',other:'Diğer'},'İpek','İpek Deniz'),{login:'İpek Deniz',other:'Diğer'});
});
test('rename rejects duplicates and invalid names before mutating data',()=>{
 const original=planner();for(const name of ['Diğer','  DİĞER  ','','   ','123','İpek | x']) assert.throws(()=>renameAssistantInPlanner(original,'p',name));
 assert.equal(original.assistantRegistry.p.name,'İpek');assert.throws(()=>setAssistantDutyEnabled(original.assistantRegistry,'none',true),/bulunamadı/);
});
test('registry validation rejects duplicate links, nonboolean inclusion and archived duty participation',()=>{
 assert.equal(validateAssistantRegistry({a:{name:'İpek',dutyEnabled:true,plannerPersonId:'p'},b:{name:'Işık',dutyEnabled:false,plannerPersonId:'p'}}).valid,false);
 assert.equal(validateAssistantRegistry({a:{name:'İpek',dutyEnabled:'yes'}}).valid,false);
 assert.equal(validateAssistantRegistry({a:{name:'İpek',dutyEnabled:true,archived:true}}).valid,false);
});

test('monthly participation keeps November intact when a person leaves in December and supports later re-inclusion',()=>{
 const before=seed().registry;const december=setAssistantDutyEnabled(before,'p-active',false,'2026-12');
 assert.equal(assistantDutyEnabled(december['p-active'],'2026-10'),null);assert.equal(assistantDutyEnabled(december['p-active'],'2026-11'),true);assert.equal(assistantDutyEnabled(december['p-active'],'2026-12'),false);assert.equal(assistantDutyEnabled(december['p-active'],'2027-01'),false);
 const returned=setAssistantDutyEnabled(december,'p-active',true,'2027-02');assert.equal(assistantDutyEnabled(returned['p-active'],'2027-01'),false);assert.equal(assistantDutyEnabled(returned['p-active'],'2027-02'),true);assert.equal(returned['p-active'].dutyEnabled,true);assert.deepEqual(setAssistantDutyEnabled(returned,'p-active',true,'2027-02'),returned);
 const archived=setAssistantArchived(returned,'p-active',true,'2027-03');assert.equal(archived['p-active'].archived,true);assert.equal(assistantDutyEnabled(archived['p-active'],'2026-11'),true);assert.equal(assistantDutyEnabled(archived['p-active'],'2027-03'),false);
});
test('monthly participation validation rejects duplicate, invalid or unordered effective months',()=>{
 for(const history of [[{from:'bad',enabled:true}],[{from:'2026-11',enabled:true},{from:'2026-11',enabled:false}],[{from:'2026-12',enabled:true},{from:'2026-11',enabled:false}],[{from:'2026-11',enabled:1}]])assert.equal(validateAssistantRegistry({p:{name:'İpek',dutyEnabled:true,dutyHistory:history}}).valid,false);
});
test('an old label reappearing after a rename cannot bind the same planner person twice',()=>{
 const old={p:{name:'Yeni İsim',dutyEnabled:true,plannerPersonId:'p-active',aliases:['İpek'],dutyHistory:[{from:'2026-11',enabled:true}]}};const result=ensureAssistantRegistry(['Yeni İsim','İpek'],old,people,'2026-11');assert.equal(Object.values(result.registry).filter(p=>p.plannerPersonId==='p-active').length,1);assert.ok(result.warnings.some(w=>w.code==='already-linked-planner-person'));assert.equal(validateAssistantRegistry(result.registry).valid,true);
});

test('archiving cancels future automatic re-inclusion while preserving prior monthly history',()=>{
 const before=seed().registry;const planned=setAssistantDutyEnabled(before,'p-active',true,'2027-02');const archived=setAssistantArchived(planned,'p-active',true,'2026-12');assert.equal(assistantDutyEnabled(archived['p-active'],'2026-11'),true);assert.equal(assistantDutyEnabled(archived['p-active'],'2027-02'),false);assert.equal(archived['p-active'].dutyEnabled,false);assert.equal(validateAssistantRegistry(archived).valid,true);const gone=ensureAssistantRegistry(['Mezun'],planned,people,'2026-12').registry;assert.equal(assistantDutyEnabled(gone['p-active'],'2027-02'),false);assert.equal(validateAssistantRegistry(gone).valid,true);
});


test('profile changes name and rank together while preserving identity, duty history and other ranks', () => {
 const before = planner(); before.assistantRegistry.p.dutyHistory = [{from:'2026-11',enabled:true}];
 const original = structuredClone(before);
 const next = updateAssistantProfileInPlanner(before, 'p', '  İpek Deniz  ', 5);
 assert.deepEqual(before, original);
 assert.deepEqual(next.assistantRanks, {'İpek Deniz':5,Diğer:1});
 assert.equal(next.assistantRegistry.p.plannerPersonId, 'p-active');
 assert.deepEqual(next.assistantRegistry.p.dutyHistory, before.assistantRegistry.p.dutyHistory);
 assert.equal(next.dutyRoster['2026-11-01'][0].name, 'İpek Deniz');
 assert.equal(next.assistantRegistry.p.name, 'İpek Deniz');
 assert.deepEqual(next.specialistDutyRoster, before.specialistDutyRoster);
});
test('rank-only editing preserves assignments and explicit seniority gaps through normalization', () => {
 const before = planner(), next = updateAssistantProfileInPlanner(before, 'p', 'İpek', 5);
 assert.deepEqual(next.assistantRanks, {İpek:5,Diğer:1});
 for (const field of ['assistants','locationOwners','locationOwnersByMonth','manualAssignments','dutyRoster','rotatorRoster']) assert.deepEqual(next[field], before[field]);
 assert.deepEqual(retainAssistantRanks(next.assistants, next.assistantRanks), {İpek:5,Diğer:1});
 assert.deepEqual(retainAssistantRanks(['İpek'], next.assistantRanks), {İpek:1});
 assert.deepEqual(retainAssistantRanks(['İpek','Yeni'], {...next.assistantRanks,Yeni:3}), {İpek:3,Yeni:1});
});

test('removing the last first-rank assistant shifts only the leading gap and ignores removed ranks', () => {
 const before = {Mezun:1,İpek:2,Deniz:2,Yeni:4};
 const next = retainAssistantRanks(['İpek','Deniz','Yeni'], before);
 assert.deepEqual(next, {İpek:1,Deniz:1,Yeni:3});
 assert.deepEqual(before, {Mezun:1,İpek:2,Deniz:2,Yeni:4});
 assert.deepEqual(retainAssistantRanks(['İpek','Deniz','Yeni'], next), next);
 assert.deepEqual(retainAssistantRanks([], before), {});
 assert.deepEqual(retainAssistantRanks(['İpek','Eksik'], before), {İpek:2,Eksik:1});
});

test('editing the last top-rank member removes newly empty leading ranks without changing duties', () => {
 const before = planner();
 const next = updateAssistantProfileInPlanner(before, 'q', 'Diğer', 4);
 assert.deepEqual(next.assistantRanks, {İpek:1,Diğer:3});
 assert.deepEqual(next.dutyRoster, before.dutyRoster);
 assert.deepEqual(next.manualAssignments, before.manualAssignments);
 assert.deepEqual(next.assistantRegistry, {...before.assistantRegistry,q:{...before.assistantRegistry.q,aliases:[]}});
});

test('daily exclusion is independent of duty participation and defaults to inclusion for legacy records', () => {
 const before = seed().registry, original = structuredClone(before);
 assert.equal(assistantDailyEnabled(before['p-active']), true);
 assert.equal(assistantDailyEnabled(before['p-old']), true);
 assert.equal(assistantDailyEnabled(undefined), true);
 const next = setAssistantDailyExcluded(before, 'p-active', true);
 assert.deepEqual(before, original);
 assert.equal(assistantDailyEnabled(next['p-active']), false);
 assert.equal(assistantDutyEnabled(next['p-active'], '2026-11'), true);
 assert.deepEqual(next['p-active'].dutyHistory, before['p-active'].dutyHistory);
 assert.equal(validateAssistantRegistry(next).valid, true);
 const restored = setAssistantDailyExcluded(next, 'p-active', false);
 assert.equal(assistantDailyEnabled(restored['p-active']), true);
 const reseeded = ensureAssistantRegistry(['İpek','Mezun','Yeni Rotasyoner'], next, people, '2026-12');
 assert.equal(reseeded.registry['p-active'].dailyExcluded, true);
 const renamed = renameAssistantInPlanner({...planner(),assistantRegistry:{...planner().assistantRegistry,p:{...planner().assistantRegistry.p,dailyExcluded:true}}}, 'p', 'İpek Deniz');
 assert.equal(renamed.assistantRegistry.p.dailyExcluded, true);
});

test('daily eligibility rejects invalid choices and never restores an archived assistant', () => {
 const registry = seed().registry;
 assert.throws(() => setAssistantDailyExcluded(registry,'none',true), /bulunamadı/);
 assert.throws(() => setAssistantDailyExcluded(registry,'p-active','true'), /geçerli değil/);
 const archived = setAssistantArchived(registry,'p-active',true,'2026-12');
 assert.equal(assistantDailyEnabled(archived['p-active']), false);
 assert.throws(() => setAssistantDailyExcluded(archived,'p-active',false), /aktif listesine/);
 for (const dailyExcluded of [null, 0, 'false', []]) {
  assert.equal(validateAssistantRegistry({a:{name:'İpek',dutyEnabled:true,dailyExcluded}}).valid, false);
 }
});
test('invalid profiles and unavailable people never partially change name or rank', () => {
 const before = planner(), original = structuredClone(before);
 for (const rank of [0,-1,1.5,NaN,Infinity,'2']) assert.throws(() => updateAssistantProfileInPlanner(before,'p','Yeni Ad',rank), /kıdem/);
 assert.throws(() => updateAssistantProfileInPlanner(before,'p','Diğer',3), /başka/);
 assert.throws(() => updateAssistantProfileInPlanner(before,'p',' ',3));
 assert.throws(() => updateAssistantProfileInPlanner(before,'missing','İpek',3), /Aktif/);
 assert.throws(() => updateAssistantProfileInPlanner({...before,assistants:['Diğer']},'p','İpek',3), /Aktif/);
 assert.throws(() => updateAssistantProfileInPlanner({...before,assistantRegistry:{...before.assistantRegistry,p:{...before.assistantRegistry.p,archived:true}}},'p','İpek',3), /Aktif/);
 assert.deepEqual(before, original);
});
