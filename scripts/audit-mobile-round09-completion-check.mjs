import assert from 'node:assert/strict';import {context} from './audit-mobile-round09-context.mjs';
const c=await context(),id='a4f2837d-d831-4344-8eb2-f41140b9e895';
const session=c.unwrap(await c.db.from('practice_sessions').select('*').eq('user_id',c.manifest.userId).eq('id',id).single());
const completion=c.unwrap(await c.admin.from('new_words_completion_effects').select('*').eq('user_id',c.manifest.userId).eq('session_id',id));
c.write('curriculum-completion',{session,completion});
if(session.status!=='completed'){console.log(JSON.stringify({status:session.status,completionRows:completion.length}));process.exit(2);}
assert.equal(completion.length,1);const row=completion[0];const plan=typeof row.effect_plan==='string'?JSON.parse(row.effect_plan):row.effect_plan;
assert.equal(row.state,'effects_completed');assert.equal(plan.feedback.wordCount,0);assert.equal(row.result.words[0].kind,'new_sense');assert.equal(row.result.wordCount,1);
const words=c.unwrap(await c.db.from('words').select('id,lemma').eq('user_id',c.manifest.userId).eq('language_profile_id',c.manifest.profileId));assert.equal(words.length,300);
const checks={durablyCompleted:true,oneMeaningPracticed:true,zeroNewSpellingCredit:true,wordInventoryUnchanged:true};c.write('curriculum-completion',{session,completion,checks});console.log(JSON.stringify({checks}));
