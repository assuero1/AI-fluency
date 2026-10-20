import fs from 'node:fs';
import assert from 'node:assert/strict';
import { context, directory } from './audit-mobile-round12-context.mjs';
const c = await context(), { manifest:m, admin, unwrap, record, write } = c;
const branch = process.argv[2]; if (!['seed','old','new'].includes(branch)) throw Error('seed|old|new');
const seedPath = `${directory}/spanish-seed.json`;
if (branch === 'seed') {
  assert.ok(!fs.existsSync(seedPath));
  const p = unwrap(await admin.from('language_profiles').insert({user_id:m.userId,language_code:'es',language_name:'Espanhol',level:'Intermediário (B1)',correction_style:'Corrigir sempre',audio_enabled:false,transcript_enabled:true}).select('id').single());record([{table:'language_profiles',id:p.id}]);
  const terms = [['gato','gato'],['perro','cachorro'],['pájaro','pássaro'],['caballo','cavalo'],['vaca','vaca'],['cerdo','porco'],['oveja','ovelha'],['cabra','cabra'],['pato','pato'],['gallina','galinha'],['oso','urso'],['león','leão'],['tigre','tigre'],['lobo','lobo'],['zorro','raposa'],['conejo','coelho']];
  const words=unwrap(await admin.from('words').insert(terms.map(([lemma,translation])=>({user_id:m.userId,language_profile_id:p.id,lemma,display_text:lemma,translation,total_uses:0,review_state:'review',review_due_at:'2026-12-01T10:00:00Z',canonical_key:`${m.userId}:${p.id}:${lemma}`}))).select('id,lemma,translation,total_uses'));record(words.map(w=>({table:'words',id:w.id})));
  const senses=unwrap(await admin.from('word_senses').insert(words.map(w=>({user_id:m.userId,word_id:w.id,translation:w.translation,translation_locale:'pt-BR',source:'manual',is_primary:true,total_uses:0,review_state:'review'}))).select('id,word_id,total_uses'));record(senses.map(s=>({table:'word_senses',id:s.id})));
  unwrap(await admin.from('users').update({active_language_id:p.id}).eq('id',m.userId).eq('auth_user_id',m.authId));
  write('spanish-seed',{profileId:p.id,words,senses});console.log('Seeded synthetic Spanish inventory:16words');
} else {
  const seed=JSON.parse(fs.readFileSync(seedPath,'utf8')), evidence={branch,runId:m.runId,samples:[]};
  for(let i=0;i<3;i++){
    const started=await c.api('/api/conversations/start','POST',{mode:'free_conversation',interactionMode:'conversation',targetUserMessageCount:2,vocabularyModel:'surface-v1',vocabularyPolicy:'word-count-new-only-v1'});
    assert.equal(started.status,201,JSON.stringify(started.data));const id=started.data.conversation.id;
    record([{table:'conversations',id}]);
    const sentence = seed.words.map(w=>w.lemma).join(', ')+'.';
    const msg=unwrap(await admin.from('messages').insert({user_id:m.userId,conversation_id:id,role:'user',text:sentence,channel:'practice',created_at:new Date().toISOString()}).select('id').single());record([{table:'messages',id:msg.id}]);
    const begin=performance.now();const end=await c.api(`/api/conversations/${id}/end`,'POST',{vocabularyModel:'surface-v1',pausedMs:0});
    const durationMs=Math.round(performance.now()-begin);assert.equal(end.status,201,JSON.stringify(end.data));
    const candidates=await c.api(`/api/conversations/${id}/vocabulary/candidates`,'POST',{vocabularyModel:'surface-v1',newCandidateIds:[],includeNewSenses:false});assert.equal(candidates.status,200);assert.deepEqual(candidates.data.groups,[]);
    const replay=await c.api(`/api/conversations/${id}/end`,'POST',{vocabularyModel:'surface-v1'});assert.equal(replay.status,201);
    const usage=unwrap(await c.db.from('word_usage_summaries').select('word_id,correct_use_count,credited_occurrences').eq('conversation_id',id).eq('user_id',m.userId));assert.equal(usage.length,16);assert.ok(usage.every(row=>row.correct_use_count===1));
    const sample={conversationId:id,durationMs,endStatus:end.status,knownWordCount:usage.length,candidateServerTiming:c.requests.at(-2).serverTiming};evidence.samples.push(sample);write(`end-perf-${branch}`,{...evidence,requests:c.requests});console.log(JSON.stringify({branch,pair:i,ms:durationMs,known:usage.length}));
  }
  const words=unwrap(await c.db.from('words').select('id,total_uses,review_due_at').eq('user_id',m.userId).eq('language_profile_id',seed.profileId));
  const senses=unwrap(await c.db.from('word_senses').select('id,total_uses').eq('user_id',m.userId).in('word_id',words.map(w=>w.id)));
  const count=branch==='old'?3:6;assert.ok(words.every(w=>w.total_uses===count));assert.ok(senses.every(s=>s.total_uses===0));assert.ok(words.every(w=>w.review_due_at.startsWith('2026-12-01')));
  write(`end-perf-${branch}`,{...evidence,requests:c.requests,checks:{retriesIdempotent:true,sensesUnchanged:true,schedulesUnchanged:true,totalUses:words.reduce((n,w)=>n+w.total_uses,0)}});
}
