import {test} from 'node:test'
import assert from 'node:assert/strict'
import {safeStorageGetItem, safeStorageSetItem, safeStorageRemoveItem} from '../src/browserStorage.ts'

test('blocked storage does not crash startup, writes or logout',()=>{
 Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new DOMException('Blocked','SecurityError')}})
 try{
  assert.equal(safeStorageGetItem('blocked-key'),null)
  safeStorageSetItem('blocked-key','current-token')
  assert.equal(safeStorageGetItem('blocked-key'),'current-token')
  safeStorageRemoveItem('blocked-key')
  assert.equal(safeStorageGetItem('blocked-key'),null)
 }finally{delete globalThis.localStorage}
})
test('quota failure uses current token instead of older persisted token; failed logout cannot revive it',()=>{
 const persisted=new Map([['quota-key','old-token']]);let failing=true
 globalThis.localStorage={getItem:k=>persisted.get(k)??null,setItem(k,v){if(failing)throw new DOMException('Full','QuotaExceededError');persisted.set(k,v)},removeItem(k){if(failing)throw new Error('Blocked');persisted.delete(k)}}
 try{
  safeStorageSetItem('quota-key','new-token');assert.equal(safeStorageGetItem('quota-key'),'new-token')
  safeStorageRemoveItem('quota-key');assert.equal(safeStorageGetItem('quota-key'),null)
  failing=false;safeStorageSetItem('quota-key','persisted-new');assert.equal(persisted.get('quota-key'),'persisted-new')
  persisted.set('quota-key','other-tab');assert.equal(safeStorageGetItem('quota-key'),'other-tab')
  safeStorageRemoveItem('quota-key');assert.equal(persisted.has('quota-key'),false)
 }finally{delete globalThis.localStorage}
})
