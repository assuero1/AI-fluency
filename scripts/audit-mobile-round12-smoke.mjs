import fs from 'node:fs';import assert from 'node:assert/strict';import {context,directory} from './audit-mobile-round12-context.mjs';
const c=await context(),test=JSON.parse(fs.readFileSync(`${directory}/emulator-case.json`,'utf8'));
const r=await c.api(`/api/mobile/chat?conversationId=${test.conversationId}`);assert.equal(r.status,200);assert.equal(r.data.context.conversation.fields.user_id,c.manifest.userId);
c.write('deployed-smoke',{status:r.status,conversationId:test.conversationId,vocabularyPolicy:r.data.vocabularyPolicy,requests:c.requests,expectedBackend:'dpl_AMu4GPWQMsoKHBfBE4Kh54v9iE4K'});console.log(JSON.stringify({status:r.status,policy:r.data.vocabularyPolicy}));
