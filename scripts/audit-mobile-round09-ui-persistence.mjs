import fs from 'node:fs';import assert from 'node:assert/strict';import ts from 'typescript';import {context,directory} from './audit-mobile-round09-context.mjs';
const c=await context(),m=c.manifest,id='dfe35dbe-1710-45dc-ab97-84bacc8bb942';
const seed=JSON.parse(fs.readFileSync(`${directory}/spanish-seed.json`,'utf8'));
const conversation=c.unwrap(await c.db.from('conversations').select('*').eq('user_id',m.userId).eq('id',id).single());assert.ok(conversation.ended_at);
const messages=c.unwrap(await c.db.from('messages').select('*').eq('user_id',m.userId).eq('conversation_id',id).order('created_at'));
const corrections=c.unwrap(await c.db.from('corrections').select('*').eq('user_id',m.userId).eq('conversation_id',id));
const words=c.unwrap(await c.db.from('words').select('*').eq('user_id',m.userId).eq('language_profile_id',seed.profileId));
const ledger=c.unwrap(await c.db.from('word_usage_summaries').select('*').eq('user_id',m.userId).eq('conversation_id',id));
const moduleUrl=source=>'data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64');
const vocabulary=moduleUrl(fs.readFileSync('packages/contracts/src/vocabulary.ts','utf8'));
const {buildChatVocabularyPlan}=await import(moduleUrl(fs.readFileSync('packages/contracts/src/chat-vocabulary-plan.ts','utf8').replace("'./vocabulary'",JSON.stringify(vocabulary))));
const plan=buildChatVocabularyPlan({messages:messages.map(r=>({id:r.id,fields:r})),corrections:corrections.map(r=>({fields:r})),language:'es',knownSpellings:words.map(w=>w.lemma),inventoryVersion:'round09'});
let firstDateMatches=true;
const checks={completed:true,twoUserMessages:messages.filter(r=>r.role==='user').length===2,noUnknownSpellings:plan.unknown.length===0,ledgerPerSpelling:ledger.length===plan.known.length};
for(const group of plan.known){
 const word=words.find(w=>w.lemma.toLowerCase()===group.normalized);assert.ok(word);
 const row=ledger.find(r=>r.word_id===word.id);assert.ok(row);
 assert.equal(row.observed_count,group.observedCount);assert.equal(row.correct_use_count,group.eligibleCount);assert.equal(row.correction_count,group.incorrectCount);
 assert.deepEqual(row.sense_uses,{});
 const times=group.occurrences.map(o=>Date.parse(messages.find(m=>m.id===o.messageId).created_at));
 firstDateMatches &&= Date.parse(row.first_used_at)===Math.min(...times);assert.equal(Date.parse(row.last_used_at),Math.max(...times));
}
Object.assign(checks,{observedAndEligibleCountsMatchCorrections:true,lastDatesMatchPersistedMessages:true,firstDatesMatchPersistedMessages:firstDateMatches,noSenseCredit:true});
c.write('ui-chat-persistence',{conversationId:id,messages,corrections,plan,ledger,checks,caveat:'One conditional gender correction was wrongly accepted by AI; consistent accounting does not prove pedagogical correctness. New recordings fixed and verified separately in postdeploy-smoke; this original synthetic history intentionally remains unchanged, including first-date defect.'});
console.log(JSON.stringify({checks}));
