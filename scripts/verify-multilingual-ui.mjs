// Authenticated browser QA uses only isolated synthetic users; no mail is sent.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { chromium, expect } from '@playwright/test';
import { createChunks, stringToBase64URL } from '@supabase/ssr';
import { assertQaEnvironment, readEnv, required } from './qa-env.mjs';
import { startQaServer, stopQaServer, establishedQaProviderOverrides } from './qa-test-runtime.mjs';
const env = readEnv('.env.qa.local');
assertQaEnvironment(env);
const url = required(env, 'SUPABASE_URL').replace(/\/+$/, '');
const admin = {apikey:required(env,'SUPABASE_SERVICE_ROLE_KEY'),Authorization:`Bearer ${required(env,'SUPABASE_SERVICE_ROLE_KEY')}`,'Content-Type':'application/json'};
const runId = `qa-native-${Date.now()}`;
const accounts = [];
fs.mkdirSync('.qa-fixtures',{recursive:true});
const save = () => fs.writeFileSync(`.qa-fixtures/${runId}.json`,JSON.stringify({runId,accounts},null,2),{mode:0o600});
const directory = 'docs/mobile/evidence/2026-10-10-native-language';
fs.mkdirSync(directory,{recursive:true});
const evidence = {runId,kind:'authenticated web UI',startedAt:new Date().toISOString(),cases:[],cleanup:'pending'};
const persist = () => fs.writeFileSync(`${directory}/${runId}-ui.json`,JSON.stringify(evidence,null,2));
async function remote(path,body,headers=admin,method=body===undefined?'GET':'POST') {
 const response=await fetch(`${url}${path}`,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await response.json().catch(()=>null);
 assert(response.ok,`Synthetic browser fixture ${method} ${path.split('?')[0]}: ${response.status}`);
 return data;
}
const choices = [
 {native:'pt-BR',locale:'pt-BR',name:'Português (Brasil)',placeholder:'Seu nome',next:'Continuar',save:'Salvar e continuar',first:'Fazer minha primeira conversa'},
 {native:'es',locale:'es-ES',name:'Español',placeholder:'Tu nombre',next:'Continuar',save:'Guardar y continuar',first:'Tener mi primera conversación'},
 {native:'en',locale:'en-US',name:'English',placeholder:'Your name',next:'Continue',save:'Save and continue',first:'Start my first conversation'},
];
let server,browser;
try {
 server=await startQaServer(3018,'.env.qa.local',{healthPath:'/login',logPath:'/private/tmp/native-ui-server.log',envOverrides:{...establishedQaProviderOverrides(env),NATIVE_LANGUAGE_EXPANSION_ENABLED:'true'}});
 browser=await chromium.launch({headless:true});
 for(const choice of choices.filter(item => !process.argv.includes('--native') || item.native === process.argv[process.argv.indexOf('--native') + 1])) {
  console.log(`UI ${choice.native}: onboarding`);
  const email=`${runId}-${choice.native.toLowerCase()}-ui@qa.local`;
  const password=`${crypto.randomBytes(24).toString('base64url')}!9a`;
  const created=await remote('/auth/v1/admin/users',{email,password,email_confirm:true});
  const owner={authId:created.id};accounts.push(owner);save();
  const session=await remote('/auth/v1/token?grant_type=password',{email,password},{apikey:required(env,'SUPABASE_ANON_KEY'),'Content-Type':'application/json'});
  const [user]=await remote(`/rest/v1/users?auth_user_id=eq.${owner.authId}&select=id`);
  assert(user?.id);owner.userId=user.id;save();
  await remote(`/rest/v1/users?id=eq.${owner.userId}`,{native_language_expansion_enabled:true},admin,'PATCH');
  const context=await browser.newContext({locale:'pt-BR',viewport:{width:360,height:800},serviceWorkers:'block'});
  const authKey=`sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
  await context.addCookies(createChunks(authKey,`base64-${stringToBase64URL(JSON.stringify(session))}`).map(cookie=>({...cookie,url:server.baseUrl,httpOnly:false,sameSite:'Lax'})));
  const page=await context.newPage();
  const navigationRequests=[];page.on('request',request=>{if(new URL(request.url()).pathname==='/perfil'){const h=request.headers();navigationRequests.push({accept:h.accept,rsc:h.rsc,routerState:Boolean(h['next-router-state-tree']),method:request.method()});}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const sample={native:choice.native,assertions:[],surfaces:[]};evidence.cases.push(sample);persist();
  try {
   await page.goto(`${server.baseUrl}/onboarding`);
   await page.getByRole('button',{name:choice.name,exact:true}).click();
   await page.getByPlaceholder(choice.placeholder,{exact:true}).fill('QA');
   await page.getByRole('button',{name:choice.next,exact:true}).click();
   await page.getByRole('button',{name:choice.next,exact:true}).click();
   await page.getByRole('button',{name:choice.save,exact:true}).click();
   await expect(page.getByRole('button',{name:choice.first,exact:true})).toBeVisible({timeout:20000});
   // The celebration must survive changing account locale, and first chat uses the committed version.
   await page.waitForTimeout(800);
   await expect(page.getByRole('button',{name:choice.first,exact:true})).toBeVisible();
   sample.assertions.push('native preview and post-save celebration');persist();
   await page.getByRole('button',{name:choice.first,exact:true}).click();
   await expect(page).toHaveURL(/\/chat\?conversationId=/,{timeout:30000});
   await expect(page.locator('html')).toHaveAttribute('lang',choice.locale);
   sample.assertions.push('first conversation with committed context');persist();
   for(const path of ['/','/perfil','/palavras','/palavras/novas','/palavras/treino','/calendario','/progresso','/perfil/conquistas','/privacidade']) {
    await page.goto(`${server.baseUrl}${path}`);
    await expect(page.locator('html')).toHaveAttribute('lang',choice.locale);
    await expect(page.locator('main')).toHaveCount(1, {timeout:15000});
    await expect(page.locator('main')).toBeVisible();
    const layout=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,headings:[...document.querySelectorAll('h1,h2')].map(node=>node.textContent),navigation:[...document.querySelectorAll('nav a')].map(node=>node.textContent),overflowingElements:[...document.querySelectorAll('main *')].filter(node=>node.getBoundingClientRect().right>document.documentElement.clientWidth+1).map(node=>({tag:node.tagName,className:node.className,text:node.textContent?.slice(0,180),right:node.getBoundingClientRect().right})).slice(0,20)}));
    sample.surfaces.push({path,...layout});persist();
    if(layout.overflow) await page.screenshot({path:`${directory}/${runId}-${choice.native}-overflow.png`});
    assert(!layout.overflow,`${choice.native} ${path} horizontal overflow`);
   }
   sample.assertions.push('authenticated routes and 360px layout');
   await page.goto(`${server.baseUrl}/perfil`);
   for(const next of choices.filter(item=>item.native!==choice.native).concat(choice)) {
    const section=page.locator('section').filter({has:page.getByRole('button',{name:next.name,exact:true})}).first();
    await section.getByRole('button',{name:next.name,exact:true}).click();
    await section.locator('button.green-button').click();
    await expect(page.locator('html')).toHaveAttribute('lang',next.locale,{timeout:15000});
   }
   sample.assertions.push('profile preference changes update whole UI');
   assert.deepEqual(errors,[],'No browser runtime errors');
   sample.status='passed';persist();console.log(`UI ${choice.native}: passed`);
  } finally {sample.profileRequests=navigationRequests;persist();await context.close();}
 }
} catch(error) {evidence.error=error.message;process.exitCode=1;}
finally {
 if(browser)await browser.close();
 if(server)await stopQaServer(server.child);
 try {if(accounts.length)execFileSync(process.execPath,['scripts/verify-multilingual-learning.mjs','--recover',runId],{stdio:'pipe'});evidence.cleanup='passed';}
 catch {evidence.cleanup='failed; see durable synthetic manifest';process.exitCode=1;}
 evidence.finishedAt=new Date().toISOString();persist();
 console.log(JSON.stringify({runId,cases:evidence.cases.length,error:evidence.error,cleanup:evidence.cleanup}));
}
