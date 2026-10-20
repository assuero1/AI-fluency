import assert from 'node:assert/strict';import {context} from './audit-mobile-round10-context.mjs';
const c=await context(),id='558197ed-83a6-439f-82d3-88f2219a065e';
c.unwrap(await c.db.from('conversations').select('id').eq('user_id',c.manifest.userId).eq('id',id).single());
const r=await c.api(`/api/conversations/${id}/vocabulary/candidates`,'POST',{newCandidateIds:['user:corazon','user:esta','user:mañana','user:comeré','user:fruutas','user:manana'],vocabularyModel:'surface-v1',retryUnresolved:true});
c.write('json-mode-live-retest',{response:r,requests:c.requests});assert.equal(r.status,200);
const groups=r.data.groups;for(const wrong of ['corazon','esta','fruutas','manana'])assert.ok(!groups.some(g=>g.displayText===wrong&&g.eligible),wrong+' wrongly eligible');for(const right of ['mañana','comeré'])assert.ok(groups.some(g=>g.displayText===right&&g.eligible),right+' unavailable');
c.write('json-mode-live-retest',{response:r,requests:c.requests,checks:{noJsonError:true,incorrectIneligible:true,validAccentsEligible:true}});console.log(JSON.stringify({status:r.status,groups:groups.map(g=>({word:g.displayText,eligible:g.eligible})),checks:'passed'}));
