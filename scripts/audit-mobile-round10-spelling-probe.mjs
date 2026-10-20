import assert from 'node:assert/strict';import fs from 'node:fs';import {context} from './audit-mobile-round10-context.mjs';
const stage=process.argv[2];if(!['before','after'].includes(stage))throw Error('before|after required');const c=await context(),m=c.manifest;const out={stage,requests:c.requests},save=()=>c.write(`spelling-${stage}`,out);
try{
 let p,id;
 if(process.argv.includes('--resume')){
 const previous=JSON.parse(fs.readFileSync(`docs/verification/auditoria-integral/evidencias/rodada10-mobile/spelling-${stage}.json`,'utf8'));assert.equal(previous.runId,m.runId);
 p={id:previous.profileId};id=previous.conversationId;
 c.unwrap(await c.db.from('conversations').select('id').eq('user_id',m.userId).eq('language_profile_id',p.id).eq('id',id).single());
 Object.assign(out,{profileId:p.id,conversationId:id,resumed:true});assert.equal((await c.api('/api/profile','PATCH',{activeLanguageId:p.id})).status,200);
 }else{
 p=c.unwrap(await c.admin.from('language_profiles').insert({user_id:m.userId,language_code:'es',language_name:'Espanhol',level:'Intermediário (B1)',correction_style:'Corrigir sempre',audio_enabled:false}).select('id').single());c.record([{table:'language_profiles',id:p.id}]);out.profileId=p.id;save();assert.equal((await c.api('/api/profile','PATCH',{activeLanguageId:p.id})).status,200);
 const s=await c.api('/api/conversations/start','POST',{mode:'free_conversation',interactionMode:'conversation',targetUserMessageCount:2,vocabularyModel:'surface-v1',vocabularyPolicy:'word-count-new-only-v1'});assert.equal(s.status,201);id=s.data.conversation.id;out.conversationId=id;c.record([{table:'conversations',id}]);assert.equal(s.data.conversation.fields.language_profile_id,p.id);
 const texts=['Manana saldré temprano. Mi corazon late. Tengo fruutas.','Mañana saldré temprano. Mi corazón late. La papa está cocida. Si llueve, voy a casa.'];
 const rows=c.unwrap(await c.admin.from('messages').insert(texts.map(text=>({user_id:m.userId,conversation_id:id,role:'user',text,transcript_text:text,language_detected:'es',channel:'practice',tokens_used:0,created_at:new Date().toISOString()}))).select('id'));c.record(rows.map(r=>({table:'messages',id:r.id})));save();

 }
 const base=`/api/conversations/${id}`;assert.equal((await c.api(base+'/end','POST',{vocabularyModel:'surface-v1'})).status,201);
 const wanted=['manana','corazon','fruutas','mañana','corazón','papa','si'];const r=await c.api(base+'/vocabulary/candidates','POST',{newCandidateIds:wanted.map(w=>'user:'+w),includeNewSenses:true,vocabularyModel:'surface-v1'});out.candidates=r;save();assert.equal(r.status,200);
 const ids=r.data.groups.filter(g=>g.eligible).flatMap(g=>g.candidateIds??[g.id]);if(ids.length){out.save=await c.api(base+'/vocabulary','POST',{candidateIds:ids,vocabularyModel:'surface-v1'});save();assert.equal(out.save.status,200);}
 const forced=await c.api(base+'/vocabulary','POST',{candidateIds:['user:manana','user:corazon','user:fruutas'],vocabularyModel:'surface-v1'});out.directInvalidSave=forced;
 const words=c.unwrap(await c.db.from('words').select('id,lemma,translation,total_uses').eq('user_id',m.userId).eq('language_profile_id',p.id));out.words=words;const bad=words.filter(w=>['manana','corazon','fruutas'].includes(w.lemma));out.invalidSaved=bad;out.complete=true;save();
 console.log(JSON.stringify({stage,invalidSaved:bad.map(w=>w.lemma),saved:words.map(w=>w.lemma),directInvalidSave:forced.status}));if(stage==='after'){assert.equal(bad.length,0,'Incorrect spelling persisted');for(const lemma of ['mañana','corazón','papa','si'])assert.ok(words.some(w=>w.lemma===lemma),'Valid spelling was not saved: '+lemma);assert.ok(forced.status<500,'Invalid selection must not crash server');out.checks={invalidNotSaved:true,validAccentsSaved:true,validUnaccentedHomographsSaved:true,directInvalidIdsCannotBypass:true};save();}
}catch(e){out.failure={message:e.message};save();throw e;}
