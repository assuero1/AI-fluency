import fs from 'node:fs';import assert from 'node:assert/strict';import {context,directory} from './audit-mobile-round12-context.mjs';
const c=await context(),test=JSON.parse(fs.readFileSync(`${directory}/emulator-case.json`,'utf8'));
const words=c.unwrap(await c.db.from('words').select('id,lemma,translation,total_uses,review_due_at').eq('user_id',c.manifest.userId).eq('language_profile_id',test.profileId));
const conversation=c.unwrap(await c.db.from('conversations').select('id,status,ended_at').eq('id',test.conversationId).eq('user_id',c.manifest.userId).single());
const usage=c.unwrap(await c.db.from('word_usage_summaries').select('word_id,observed_count,correct_use_count,first_used_at,last_used_at').eq('conversation_id',test.conversationId).eq('user_id',c.manifest.userId));
const invalid=words.filter(w=>['corazon','esta'].includes(w.lemma));
assert.equal(conversation.status,'completed');assert.deepEqual(invalid,[]);
assert.equal(words.find(w=>w.lemma==='gato').total_uses,8);assert.equal(words.find(w=>w.lemma==='perro').total_uses,7);
assert.equal(usage.find(row=>row.word_id===words.find(w=>w.lemma==='gato').id).correct_use_count,2);
if(process.argv.includes('--saved')){
 for(const word of ['mañana','comeré']){const rows=words.filter(w=>w.lemma===word);assert.equal(rows.length,1,word);assert.equal(rows[0].total_uses,1,word);assert.ok(rows[0].translation);}
}
c.write(process.argv.includes('--saved')?'emulator-saved-check':'emulator-ended-check',{conversation,words,usage,checks:{noIncorrectSaved:true,knownRepeatedUsesCorrect:true,oneRecordPerNewSpelling:process.argv.includes('--saved')}});
console.log(JSON.stringify({status:conversation.status,wordCount:words.length,invalidSaved:invalid.length,saved:process.argv.includes('--saved')}));
