import assert from 'node:assert/strict';import {context} from './audit-mobile-round10-context.mjs';
const c=await context(),profile='19670902-ac9e-4577-abac-50a15bcd2ec8';
const words=c.unwrap(await c.db.from('words').select('id,lemma,translation,total_uses').eq('user_id',c.manifest.userId).eq('language_profile_id',profile));
const senses=c.unwrap(await c.db.from('word_senses').select('id,word_id,translation,total_uses').eq('user_id',c.manifest.userId).in('word_id',words.map(w=>w.id)));
const invalid=words.filter(w=>['manana','corazon','fruutas','esta'].includes(w.lemma));c.write('emulator-final-db',{words,senses,invalidSaved:invalid});assert.equal(invalid.length,0);
for(const lemma of ['mañana','comeré']){const matching=words.filter(w=>w.lemma===lemma);assert.equal(matching.length,1,lemma+' missing or duplicated');assert.equal(matching[0].total_uses,1,lemma+' counted incorrect original');assert.ok(senses.some(s=>s.word_id===matching[0].id));}
assert.equal(words.find(w=>w.lemma==='frutas').total_uses,0,'AI replacement cannot be credited as correct original');
c.write('emulator-final-db',{words,senses,invalidSaved:invalid,checks:{noIncorrectSpellingsSaved:true,validAccentedWordsSaved:true,oneRecordPerSpelling:true,onlyCorrectUsesCounted:true,correctedReplacementNotCredited:true}});console.log(JSON.stringify({wordCount:words.length,invalidSaved:[],checks:'passed'}));
