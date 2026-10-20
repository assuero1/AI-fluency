// Offline-only audit. Reads saved evidence, never connects to a service.
import fs from 'node:fs';
import path from 'node:path';
const directory=path.resolve(process.argv[2]??'docs/verification/auditoria-integral/evidencias/rodada02-mobile');
const required=['baseline.json','book-sense-saved.json','final-primary.json'];
const missing=required.filter(name=>!fs.existsSync(path.join(directory,name)));
if(missing.length){console.log(JSON.stringify({status:'pending',missing}));process.exit(0);}
const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'));
const baseline=read('baseline.json'),bookSaved=read('book-sense-saved.json'),final=read('final-primary.json');
const checks=[],limitations=[];
const check=(passed,name,observed)=>checks.push({passed:Boolean(passed),name,...(observed===undefined?{}:{observed})});
const rows=(snapshot,table)=>snapshot.tables?.[table]?.rows??[];
for(const [name,snapshot] of [['book-sense-saved',bookSaved],['final-primary',final]]){
 check(snapshot.runId===baseline.runId&&snapshot.user.id===baseline.user.id,`${name}: same synthetic identity`);
 for(const [table,value]of Object.entries(snapshot.tables??{})){
  const ids=value.rows.map(row=>row.id).filter(Boolean);
  check(new Set(ids).size===ids.length,`${name}: no duplicate IDs in ${table}`);
  check(value.count===value.rows.length,`${name}: ${table} snapshot complete`,{count:value.count,rows:value.rows.length});
 }
 const words=rows(snapshot,'words'),senses=rows(snapshot,'word_senses');
 const book=words.filter(word=>word.lemma==='book');
 check(book.length===1&&book[0]?.total_uses===3,`${name}: one book word with exactly three uses`,book);
 const bookSenses=senses.filter(sense=>sense.word_id===book[0]?.id);
 check(bookSenses.length===2&&bookSenses.filter(sense=>sense.translation==='livro'&&sense.total_uses===2).length===1&&bookSenses.filter(sense=>sense.translation==='reservar'&&sense.total_uses===1).length===1,`${name}: noun two and verb one without duplicate senses`,bookSenses);
 check(!words.some(word=>word.lemma==='goed'),`${name}: incorrect goed never saved`);
 const usage=rows(snapshot,'word_usage_summaries').filter(row=>row.word_id===book[0]?.id);
 check(usage.length===1&&usage[0].correct_use_count===3,`${name}: book usage ledger totals three`);
 const credited=Object.values(usage[0]?.credited_occurrences??{});
 check(credited.length===3&&credited.every(value=>value.correct),`${name}: exactly three correct occurrence identities`);
 check(Object.values(usage[0]?.sense_uses??{}).sort().join(',')==='1,2',`${name}: per-sense ledger reconciles`,usage[0]?.sense_uses);
}
const attempts=rows(final,'flashcard_attempts');
check(new Set(attempts.map(row=>JSON.stringify([row.practice_session_id,row.client_attempt_id]))).size===attempts.length,'attempt client IDs unique within sessions');
const activeAttempts=attempts.filter(row=>!row.undone_at);
check(new Set(activeAttempts.map(row=>JSON.stringify([row.practice_session_id,row.flashcard_id,row.presentation_number]))).size===activeAttempts.length,'live card presentations unique');
const sessions=rows(final,'practice_sessions');
const flashcards=sessions.filter(row=>row.type==='flashcards');
check(flashcards.length===1&&flashcards[0].status==='completed'&&flashcards[0].duration_seconds===527,'three-card flashcard session completed with 527 active seconds',flashcards.map(({id,status,duration_seconds,selected_word_count})=>({id,status,duration_seconds,selected_word_count})));
const flashAttempts=attempts.filter(row=>row.practice_session_id===flashcards[0]?.id);
check(flashAttempts.length===5&&new Set(flashAttempts.map(row=>row.flashcard_id)).size===3,'three flashcards generated five persisted presentations',{attempts:flashAttempts.length,cards:new Set(flashAttempts.map(row=>row.flashcard_id)).size});
const firstNewWords=sessions.find(row=>row.id==='41bcadc7-a97e-4614-8a01-7c16b4ce49d0');
check(firstNewWords?.status==='completed'&&firstNewWords?.duration_seconds===158&&firstNewWords?.correct_count===2,'first new-words session completed: 158 seconds, two correct');
check(attempts.filter(row=>row.practice_session_id===firstNewWords?.id).length===4,'first new-words session persisted four attempts');
const beforeSessionIds=new Set(rows(bookSaved,'practice_sessions').map(row=>row.id));
let postPatchWords=0;
for(const session of sessions.filter(row=>row.type==='new_words'&&row.status==='completed')){
 const focus=JSON.parse(session.focus||'{}');
 const ownAttempts=attempts.filter(row=>row.practice_session_id===session.id&&!row.undone_at);
 check(ownAttempts.length===focus.result?.sentenceCount,`new-words ${session.id}: attempt count matches committed sentence result`,{attempts:ownAttempts.length,sentences:focus.result?.sentenceCount});
 check(ownAttempts.filter(row=>row.was_correct).length===session.correct_count,`new-words ${session.id}: correct count reconciles`);
 if(!beforeSessionIds.has(session.id))postPatchWords+=Number(focus.result?.wordCount??0);
}
const priorFeedback=rows(bookSaved,'daily_feedbacks').reduce((sum,row)=>sum+Number(row.new_words_count??0),0);
const finalFeedback=rows(final,'daily_feedbacks').reduce((sum,row)=>sum+Number(row.new_words_count??0),0);
check(finalFeedback===priorFeedback+postPatchWords,'post-patch new words increment feedback exactly once without historical backfill',{before:priorFeedback,added:postPatchWords,after:finalFeedback});
const events=rows(final,'app_events');
const xp=events.filter(row=>row.event_name==='xp_awarded');
const xpSum=xp.reduce((sum,row)=>sum+Number(row.payload?.amount??0),Number(baseline.user.xp_total??0));
check(Number(final.user.xp_total)===xpSum,'XP counter equals awarded event ledger',{counter:final.user.xp_total,ledger:xpSum});
const xpKeys=xp.map(row=>row.payload?.key).filter(Boolean);
check(new Set(xpKeys).size===xpKeys.length,'XP idempotency keys unique');
const conversations=rows(final,'conversations');
const computed={wordCount:rows(final,'words').length,totalUses:rows(final,'words').reduce((sum,row)=>sum+Number(row.total_uses??0),0),attempts:attempts.length,completedConversations:conversations.filter(row=>row.status==='completed').length,conversationSeconds:conversations.filter(row=>row.status==='completed').reduce((sum,row)=>sum+Number(row.duration_seconds??0),0),completedTrainingSeconds:sessions.filter(row=>row.status==='completed').reduce((sum,row)=>sum+Number(row.duration_seconds??0),0),xp:final.user.xp_total,feedback:rows(final,'daily_feedbacks')};
computed.totalPracticeSeconds=computed.conversationSeconds+computed.completedTrainingSeconds;
if(final.user.current_streak===undefined)limitations.push('Streak counters absent from fixture snapshot selection; no independent streak assertion possible.');
else {
 computed.streak={current:final.user.current_streak,longest:final.user.longest_streak,lastPracticeDay:final.user.last_practice_day};
 check(Number(final.user.current_streak)===1&&Number(final.user.longest_streak)>=1,'same-day practice creates one streak day',computed.streak);
 check(String(final.user.last_practice_day).startsWith('2026-10-15'),'streak practice day matches synthetic Sao Paulo audit day',final.user.last_practice_day);
}
limitations.push('First library new-words completion predates the feedback DATE-key migration; its missing +1 remains historical and intentionally was not backfilled.');
limitations.push('Offline persisted evidence cannot independently prove current UI rendering, playback, logout or API latency.');
const report={status:checks.every(value=>value.passed)?'passed':'failed',runId:baseline.runId,checkedAt:new Date().toISOString(),sources:required,checks,computed,limitations};
fs.writeFileSync(path.join(directory,'independent-final-snapshot-audit.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({status:report.status,checks:checks.length,failed:checks.filter(value=>!value.passed),computed,limitations},null,2));
if(report.status==='failed')process.exitCode=1;
