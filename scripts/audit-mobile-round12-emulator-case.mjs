import fs from 'node:fs';import assert from 'node:assert/strict';import {context,directory} from './audit-mobile-round12-context.mjs';
const c=await context(),{manifest:m,admin,unwrap,record,write}=c;
if(fs.existsSync(`${directory}/emulator-case.json`))throw Error('Already prepared');
const seed=JSON.parse(fs.readFileSync(`${directory}/spanish-seed.json`,'utf8'));
const start=await c.api('/api/conversations/start','POST',{mode:'free_conversation',interactionMode:'conversation',targetUserMessageCount:2,vocabularyModel:'surface-v1',vocabularyPolicy:'word-count-new-only-v1'});assert.equal(start.status,201);
const id=start.data.conversation.id;record([{table:'conversations',id}]);
const texts=['Mi corazon esta contento. gato gato perro.','Mañana comeré.'];
for(let i=0;i<texts.length;i++){
 const rows=unwrap(await admin.from('messages').insert([
 {user_id:m.userId,conversation_id:id,role:'user',channel:'practice',text:texts[i],created_at:new Date(Date.now()-4000+i*2000).toISOString()},
 {user_id:m.userId,conversation_id:id,role:'assistant',channel:'practice',text:i?'¡Hasta mañana!':'Entiendo. ¿Qué harás mañana?',created_at:new Date(Date.now()-3000+i*2000).toISOString()},
 ]).select('id'));record(rows.map(row=>({table:'messages',id:row.id})));
}
write('emulator-case',{conversationId:id,profileId:seed.profileId,syntheticTexts:texts,preparedVia:'real start endpoint + explicit synthetic transcript for UI finish validation',deepLink:`talkito://chat?conversationId=${id}`});
console.log(JSON.stringify({conversationId:id,prepared:true}));
