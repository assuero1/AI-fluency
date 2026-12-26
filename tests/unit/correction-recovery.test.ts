import { expect, it } from 'vitest';
import { needsCorrectionQuoteRepair } from '@/lib/learning/correction-recovery';
const row=(original:string,corrected='Es más sobre ventas')=>({original,corrected});
it('requests review of a silently normalized quote but never rewrites it',()=>{
 const correction=row('Es más sobre vendas');const before=JSON.stringify(correction);
 expect(needsCorrectionQuoteRepair('Es mais sobre vendas',[correction])).toBe(true);
 expect(JSON.stringify(correction)).toBe(before);
});
it('does not spend another request on valid quotes, empty feedback or unrelated history',()=>{
 expect(needsCorrectionQuoteRepair('Es mais sobre vendas',[row('mais','más')])).toBe(false);
 expect(needsCorrectionQuoteRepair('Es mais sobre vendas',[])).toBe(false);
 expect(needsCorrectionQuoteRepair('Necesito un amigo también',[row('No tengo muy amigos')])).toBe(false);
});
it('does not authorize two changed words or an inserted historical sentence',()=>{
 expect(needsCorrectionQuoteRepair('Es mais sobre vendas',[row('Era más sobre ventas')])).toBe(false);
 expect(needsCorrectionQuoteRepair('Hola',[row('Hola y quiero estudiar')])).toBe(false);
});

it('requests a bounded recheck when sanitization dropped no-op feedback', async()=>{
 const {discardedCorrectionCandidates}=await import('@/lib/learning/correction-recovery');
 expect(discardedCorrectionCandidates('{"corrections":[{"original":"Es","corrected":"Es"}]}',0)).toBe(true);
 expect(discardedCorrectionCandidates('{"corrections":[]}',0)).toBe(false);
 expect(discardedCorrectionCandidates('invalid',0)).toBe(false);
 expect(discardedCorrectionCandidates('{"corrections":[{},{}]}',2)).toBe(false);
});

it('grounds a full-message review without trusting any generated original quote', async()=>{
 const {groundCorrectionReview}=await import('@/lib/learning/correction-recovery');
 const text='Es mais sobre vendas.';
 expect(JSON.parse(groundCorrectionReview(text,JSON.stringify({original:'Es',corrected_text:'Es más sobre ventas.',explanation:'Use as formas espanholas.'}))).corrections[0].original).toBe(text);
 expect(JSON.parse(groundCorrectionReview(text,JSON.stringify({corrected_text:text,explanation:'Sem erro.'}))).corrections).toEqual([]);
 expect(JSON.parse(groundCorrectionReview(text,'{}')).corrections).toEqual([]);
 expect(JSON.parse(groundCorrectionReview(text,'not JSON')).corrections).toEqual([]);
});

it('requests review of an unexplained near-verbatim reformulation, without applying it', async()=>{
 const {needsSilentCorrectionReview}=await import('@/lib/learning/correction-recovery');
 expect(needsSilentCorrectionReview('Es mais sobre vendas.','Ah, entiendo, es más sobre ventas.',[{original:'Es mais',corrected:'Es más'}])).toBe(true);
 expect(needsSilentCorrectionReview('Es mais sobre vendas.','Entiendo, podemos hablar de trabajo.',[])).toBe(false);
 expect(needsSilentCorrectionReview('Es mais sobre vendas.','Es más sobre vendas.',[{original:'Es mais',corrected:'Es más'}])).toBe(false);
 expect(needsSilentCorrectionReview('Necesito vendas para cubrir una herida.','Las vendas son importantes.',[])).toBe(false);
});
