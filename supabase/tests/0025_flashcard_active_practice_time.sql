-- Append inside the transactional 0013 security fixture, before finish().
reset role;
select ok(not has_table_privilege('authenticated','public.flashcard_practice_time','insert'), 'checkpoints cannot be forged through direct inserts');
select ok(not has_function_privilege('anon','public.checkpoint_flashcard_practice_time(uuid,text,bigint)','execute'), 'anonymous cannot checkpoint');
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
set local role authenticated;
select lives_ok($$select public.checkpoint_flashcard_practice_time('20000000-0000-4000-b000-000000000003','mount-one',0)$$, 'zero checkpoint registers measurement');
select lives_ok($$select public.checkpoint_flashcard_practice_time('20000000-0000-4000-b000-000000000003','mount-one',60000)$$, 'foreground checkpoint saves');
select lives_ok($$select public.checkpoint_flashcard_practice_time('20000000-0000-4000-b000-000000000003','mount-one',60000)$$, 'duplicate checkpoint accepted');
select lives_ok($$select public.checkpoint_flashcard_practice_time('20000000-0000-4000-b000-000000000003','mount-one',50000)$$, 'out of order checkpoint accepted');
select lives_ok($$select public.checkpoint_flashcard_practice_time('20000000-0000-4000-b000-000000000003','mount-two',120000)$$, 'reopened screen saves separate foreground segment');
select throws_ok($$select public.checkpoint_flashcard_practice_time('20000000-0000-4000-b000-000000000003','invalid',-1)$$, '22023', 'Invalid checkpoint', 'invalid duration rejected');
reset role;
select is(public.flashcard_practice_duration('20000000-0000-4000-b000-000000000003',now()+interval '124 minutes'),180, 'only three active minutes counted despite 124 minute pause');
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000002',true);
set local role authenticated;
select throws_ok($$select public.checkpoint_flashcard_practice_time('20000000-0000-4000-b000-000000000003','attacker',70000)$$, '42501', 'Session not accessible', 'another user cannot write session time');
reset role;
update public.practice_sessions set status='completed' where id='20000000-0000-4000-b000-000000000003';
select set_config('request.jwt.claim.sub','00000000-0000-4000-b000-000000000001',true);
set local role authenticated;
select lives_ok($$select public.checkpoint_flashcard_practice_time('20000000-0000-4000-b000-000000000003','mount-two',500000)$$, 'late checkpoint does not break completed session');
reset role;
select is(public.flashcard_practice_duration('20000000-0000-4000-b000-000000000003',now()),180, 'late checkpoint cannot change committed duration');
update public.practice_sessions set started_at=now()-interval '126 minutes' where id='20000000-0000-4000-b000-000000000001';
with ranked as (
  select id,row_number() over(order by created_at,id) as n, count(*) over() as total
  from public.flashcard_attempts where practice_session_id='20000000-0000-4000-b000-000000000001'
)
update public.flashcard_attempts a set response_time_ms=2000,
  created_at=case when r.n=r.total then now()-interval '5 seconds' else now()-interval '126 minutes'+r.n*interval '5 seconds' end
from ranked r where a.id=r.id;
select ok(public.flashcard_practice_duration('20000000-0000-4000-b000-000000000001',now()) between 1 and 120, 'legacy resumed session excludes long idle gap');
