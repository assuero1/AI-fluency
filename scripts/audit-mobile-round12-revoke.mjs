import {context} from './audit-mobile-round12-context.mjs';
const c=await context();
const result=await c.db.auth.signOut({scope:'global'});
if(result.error)throw Error('Could not revoke synthetic sessions');
c.write('session-revocation',{runId:c.manifest.runId,globalSignOut:true,scope:'Only the exclusively allocated synthetic identity'});
console.log(JSON.stringify({syntheticSessionsRevoked:true}));
