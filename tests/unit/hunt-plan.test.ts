import { expect, it } from 'vitest';
import { buildChatVocabularyPlan } from '@talkito/contracts';
it('emits counts only for proposed exact spellings, without discovering other words', () => {
 const result=buildChatVocabularyPlan({language:'es', inventoryVersion:'hunt', selectedOnly:true, knownSpellings:['gato','pájaro'], messages:[{id:'m',fields:{role:'user',text:'Gato gato gatito pajaro pájaro caballo'}}]});
 expect(result.unknown).toEqual([]); expect(result.known.map(g=>[g.normalized,g.observedCount])).toEqual([['gato',2],['pájaro',1]]);
});
it('does not inspect the transcript when the proposed list is empty', () => {
 const input={language:'en', inventoryVersion:'hunt', selectedOnly:true,knownSpellings:[], get messages(): never {throw Error('must skip')} };
 expect(buildChatVocabularyPlan(input).known).toEqual([]);
});
it.each([['zh-CN','我喜欢猫，猫很好。','猫',2],['ja-JP','猫が好きです。猫も好きです。','猫',2],['hi','किताब किताब','किताब',2]])('counts target spellings in %s', (language,text,word,count)=>{
 const result=buildChatVocabularyPlan({language,inventoryVersion:'hunt',selectedOnly:true,knownSpellings:[String(word)],messages:[{id:'m',fields:{role:'user',text:String(text)}}]});
 expect(result.unknown).toEqual([]); expect(result.known[0].eligibleCount).toBe(count);
});
