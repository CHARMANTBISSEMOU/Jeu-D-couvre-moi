import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Miniflare, Response } from 'miniflare';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const root=process.cwd(), url='http://localhost';
const password='StrictlyFictitiousTestOnly!123456';
const bundle=await build({entryPoints:['src/worker.js'],bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
const html=await readFile(join(root,'public/index.html'),'utf8');
const activeQuestions=JSON.parse(await readFile(join(root,'src/couple-questions-real.json'),'utf8'));
const deepQuestions=JSON.parse(await readFile(join(root,'src/couple-questions-deep.json'),'utf8'));
const fullQuestions=[...activeQuestions,...deepQuestions];
const workerSource=await readFile(join(root,'src/worker.js'),'utf8');
const legacyStart=workerSource.indexOf('    if(!this.get("meta","couple_questions_v1"))');
const legacyEnd=workerSource.indexOf('\n  }\n  get(kind,id)',legacyStart);
assert.ok(legacyStart>0&&legacyEnd>legacyStart);
const legacySource=workerSource.slice(0,legacyStart)+
  '    if(!this.get("meta","seeded")){for(const q of seedQuestions)this.put("question",q.id,q);this.put("meta","seeded",true);}' +
  workerSource.slice(legacyEnd);
const legacyBundle=await build({stdin:{contents:legacySource,resolveDir:join(root,'src'),sourcefile:'worker-legacy.js'},bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
let mf;
async function start(dir, contents=bundle.outputFiles[0].text) {
  mf=new Miniflare({host:'127.0.0.1',port:0,enableDevRegistry:false,telemetry:{enabled:false},resourcePersistencePath:dir,
    workers:[{config:{name:'game',compatibilityDate:'2026-12-01',
      manifest:{mainModule:'worker.js',modules:{'worker.js':{type:'esm',contents}}},
      env:{GAME:{type:'durable-object',worker:'game',exportName:'GameHub'},ADMIN_NAME:{type:'text',value:'Charles'},
        ADMIN_PASSWORD:{type:'text',value:password},ASSETS:{type:'fetcher',handler:()=>new Response(html,{headers:{'Content-Type':'text/html'}})}},
      exports:{GameHub:{type:'durable-object',storage:'sqlite'}}}}]});
  await mf.ready;return mf;
}
const request=path=>mf.dispatchFetch(url+path);
async function stop(child){if(child)await child.dispose();}
async function client(cookie) {
  const response=await mf.dispatchFetch(url+'/ws',{headers:{Upgrade:'websocket',...(cookie?{Cookie:cookie}:{})}});
  assert.equal(response.status,101);
  const ws=response.webSocket, queue=[], waiters=[];
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);const i=waiters.findIndex(w=>w.match(m));if(i>=0){const w=waiters.splice(i,1)[0];clearTimeout(w.timer);w.resolve(m);}else queue.push(m);});
  ws.accept();
  return {send(type,data={}){ws.send(JSON.stringify({type,...data}));},next(type,match=()=>true){const pred=m=>m.type===type&&match(m);const i=queue.findIndex(pred);if(i>=0)return Promise.resolve(queue.splice(i,1)[0]);return new Promise((resolve,reject)=>{const w={match:pred,resolve,timer:setTimeout(()=>{const n=waiters.indexOf(w);if(n>=0)waiters.splice(n,1);reject(Error('Timeout waiting '+type+'; '+JSON.stringify(queue.map(x=>x.type))));},6000)};waiters.push(w);});},close(){ws.close();}};
}
async function login(c,name,password) {c.send('login',{name,password});assert.equal((await c.next('login_success')).name,name);}
test('real local Worker: login, private files, multiplayer, unauthorized actions and persistence', {timeout:90000}, async()=>{
  const dir=await mkdtemp(join(tmpdir(),'decouvre-test-'));let proc;let clients=[];
  try {
    proc=await start(dir);
    for(const f of ['/db.json','/server.js','/questions.json','/.dev.vars'])assert.equal((await request(f)).status,404);
    const home=await request('/');assert(home.ok);assert.match(await home.text(),/Découvre-moi/);
    const admin=await client();clients.push(admin);await login(admin,'Charles',password);
    const questionList=(await admin.next('admin_update')).questions;
    assert.equal(questionList.length,380);
    assert.equal(new Set(questionList.map(q=>q.theme)).size,16);
    assert.equal(new Set(questionList.map(q=>q.question)).size,380);
    assert.ok(questionList.every(q=>q.context==='couple_etabli'));
    const creds={};
    for(const name of ['TestAlice','TestBob','TestIntrus']) {
      const c=await client();clients.push(c);c.send('request_account',{name,phone:'000000000'});
      await c.next('request_success');const r=await admin.next('admin_update',m=>m.pendingRequests.some(r=>r.name===name));
      admin.send('admin_approve',{id:r.pendingRequests.find(r=>r.name===name).id});
      creds[name]=(await admin.next('admin_password_show',m=>m.name===name)).password;
      assert.match(creds[name],/^\d{4}$/);
      await login(c,name,creds[name]);
    }
    const [_,alice,bob,intrus]=clients;
    intrus.send('admin_create_user',{name:'NotAuthorized',password:'Fictitious!123'});await intrus.next('error');
    admin.send('admin_create_user',{name:'TestDirect',password:'FictitiousDirect123',isAdmin:true});
    const created=await admin.next('admin_user_created');assert.equal(created.name,'TestDirect');
    const direct=await client();clients.push(direct);direct.send('login',{name:'TestDirect',password:'FictitiousDirect123'});
    const directLogin=await direct.next('login_success');assert.equal(directLogin.isAdmin,false);
    admin.send('admin_create_user',{name:'testdirect',password:'DifferentTest123'});await admin.next('error');
    admin.send('admin_create_user',{name:'Charles',password:'DifferentTest123'});await admin.next('error');
    direct.send('admin_create_user',{name:'Other',password:'Fictitious!123'});await direct.next('error');
    alice.send('challenge',{targetName:'TestBob'});
    const ch=(await bob.next('challenge_received')).challenge;
    intrus.send('accept_challenge',{id:ch.id});await intrus.next('error');
    bob.send('accept_challenge',{id:ch.id});
    const game=(await alice.next('game_state')).state;
    assert.equal((await bob.next('game_state')).state.id,game.id);
    intrus.send('leave_game',{gameId:game.id});await intrus.next('game_error');
    intrus.send('sync_game',{gameId:game.id,requestId:1});assert.equal((await intrus.next('game_sync')).state,null);
    admin.send('sync_game',{gameId:game.id,requestId:1});assert.equal((await admin.next('game_sync')).state,null);
    bob.send('play_turn_choose',{gameId:game.id,number:2});await bob.next('game_error');
    alice.send('play_turn_choose',{gameId:game.id,number:2});
    const question=(await bob.next('game_state',m=>m.state.phase==='answer')).state.currentQuestion;
    bob.send('presence_view',{visible:true,gameId:game.id,typing:false});assert.deepEqual(await alice.next('presence_update',m=>m.online&&!m.typing),{type:'presence_update',gameId:game.id,online:true,typing:false});
    bob.send('presence_view',{visible:true,gameId:game.id,typing:true});assert.deepEqual(await alice.next('presence_update',m=>m.online&&m.typing),{type:'presence_update',gameId:game.id,online:true,typing:true});
    alice.send('sync_game',{gameId:game.id,requestId:10,visible:true,typing:false});assert.deepEqual((await alice.next('game_sync',m=>m.requestId===10)).partnerPresence,{online:true,typing:true});
    bob.send('presence_view',{visible:false,gameId:game.id,typing:true});assert.deepEqual(await alice.next('presence_update',m=>!m.online),{type:'presence_update',gameId:game.id,online:false,typing:false});
    intrus.send('sync_game',{gameId:game.id,requestId:11,visible:true,typing:true});assert.equal((await intrus.next('game_sync',m=>m.requestId===11)).partnerPresence,null);

    alice.send('play_turn_answer',{gameId:game.id,answer:'Faux'});await alice.next('game_error');
    bob.send('play_turn_answer',{gameId:game.id,answer:'Réponse fictive'});
    assert.equal((await alice.next('game_state',m=>m.state.phase==='validate')).state.currentAnswer,'Réponse fictive');
    // A receiver that missed the pushed event can pull the persisted truth on the same socket.
    alice.send('sync_game',{gameId:game.id,requestId:8});const snap=await alice.next('game_sync');
    assert.equal(snap.requestId,8);assert.equal(snap.state.phase,'validate');assert.equal(snap.state.currentAnswer,'Réponse fictive');assert.equal(snap.state.currentQuestion.id,question.id);
    alice.send('play_turn_validate',{gameId:game.id,action:'details'});
    await bob.next('game_state',m=>m.state.phase==='answer');
    bob.send('play_turn_answer',{gameId:game.id,answer:'Réponse fictive détaillée'});
    await alice.next('game_state',m=>m.state.currentAnswer==='Réponse fictive détaillée');
    alice.send('play_turn_validate',{gameId:game.id,action:'valid',score:4,shareRating:true});
    const turn=(await bob.next('game_state',m=>m.state.phase==='choose')).state;
    assert.equal(turn.turn,'Y');assert.deepEqual(turn.usedQuestionIds,[question.id]);assert.equal(turn.receivedRating,4);assert.equal(turn.lastSharedRating,undefined);
    const evaluator=(await alice.next('game_state',m=>m.state.phase==='choose'&&m.state.turn==='Y')).state;
    assert.equal(evaluator.receivedRating,null);assert.equal(evaluator.lastSharedRating,undefined);
    intrus.send('sync_game',{gameId:game.id,requestId:12});assert.equal((await intrus.next('game_sync',m=>m.requestId===12)).state,null);
    assert.equal(question.context,'couple_etabli');
    assert.ok(question.theme);
    for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);
    const re=await client();clients.push(re);await login(re,'TestBob',creds.TestBob);
    const resumed=await re.next('user_data');assert.equal(resumed.games[0].id,game.id);assert.equal(resumed.games[0].turn,'Y');assert.equal(resumed.games[0].receivedRating,4);
    re.send('play_turn_choose',{gameId:game.id,number:3});
    const nextRound=(await re.next('game_state',m=>m.state.phase==='answer')).state;assert.equal(nextRound.receivedRating,null);const second=nextRound.currentQuestion;
    assert.notEqual(second.id,question.id);assert.notEqual(second.theme,question.theme);
    re.send('leave_game',{gameId:game.id});await re.next('game_cancelled');
    re.send('admin_delete_user',{name:'TestAlice'});await re.next('error');
    re.send('admin_change_own_password',{currentPassword:creds.TestBob,newPassword:'FictitiousOnly67890'});await re.next('error');
    const owner=await client();clients.push(owner);await login(owner,'Charles',password);
    const extra=await client();clients.push(extra);await login(extra,'Charles',password);
    owner.send('admin_change_own_password',{currentPassword:'IncorrectTestPassword',newPassword:'FictitiousOnly67890'});await owner.next('error');
    owner.send('admin_change_own_password',{currentPassword:password,newPassword:'tiny'});await owner.next('error');
    owner.send('admin_change_own_password',{currentPassword:password,newPassword:'FictitiousOnly67890'});await owner.next('admin_own_password_changed');
    const old=await client();clients.push(old);old.send('login',{name:'Charles',password});await old.next('login_error');
    const fresh=await client();clients.push(fresh);await login(fresh,'Charles','FictitiousOnly67890');
    assert.ok((await fresh.next('admin_update')).users.find(u=>u.name==='Charles').isAdmin);
    assert.ok((await fresh.next('lobby_update')).players.some(u=>u.name==='TestAlice'));
  } finally {for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('legacy bank migration preserves custom questions, accounts and active game; idempotent', {timeout:90000}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'decouvre-upgrade-'));let proc;let clients=[];
 try {
   proc=await start(dir,legacyBundle.outputFiles[0].text);
   const admin=await client();clients.push(admin);await login(admin,'Charles',password);
   const legacy=(await admin.next('admin_update')).questions;assert.equal(legacy.length,129);
   const edited=legacy.map((q,i)=>i===0?{...q,question:'Question personnalisée fictive du couple ?'}:q);
   admin.send('admin_save_questions',{questions:edited});
   await admin.next('admin_update',m=>m.questions.some(q=>q.question===edited[0].question));
   const p=await client();clients.push(p);p.send('request_account',{name:'TestPartenaire',phone:'000000000'});await p.next('request_success');
   const requests=await admin.next('admin_update',m=>m.pendingRequests.some(x=>x.name==='TestPartenaire'));
   admin.send('admin_approve',{id:requests.pendingRequests.find(x=>x.name==='TestPartenaire').id});
   const pass=(await admin.next('admin_password_show',m=>m.name==='TestPartenaire')).password;
   await login(p,'TestPartenaire',pass);
   admin.send('challenge',{targetName:'TestPartenaire'});let challenge=(await p.next('challenge_received')).challenge;
   p.send('accept_challenge',{id:challenge.id});const game=(await admin.next('game_state')).state;
   admin.send('play_turn_choose',{gameId:game.id,number:1});const oldQuestion=(await admin.next('game_state',m=>m.state.phase==='answer')).state.currentQuestion;
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);
   const updated=await client();clients.push(updated);await login(updated,'Charles',password);
   const bank=(await updated.next('admin_update')).questions;assert.equal(bank.length,381);
   assert.equal(bank.filter(q=>q.id>=30001).length,fullQuestions.length);
   assert.ok(bank.some(q=>q.question===edited[0].question));
   assert.ok(!bank.some(q=>q.question===legacy[1].question));
   const saved=(await updated.next('user_data')).games[0];
   assert.equal(saved.id,game.id);assert.deepEqual(saved.currentQuestion,oldQuestion);
   const p2=await client();clients.push(p2);await login(p2,'TestPartenaire',pass);
   p2.send('play_turn_answer',{gameId:game.id,answer:'Réponse test préservée'});
   await updated.next('game_state',m=>m.state.phase==='validate');
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);
   const final=await client();clients.push(final);await login(final,'Charles',password);
   assert.equal((await final.next('admin_update')).questions.length,381);
 } finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('persistent browser cookie restores account after restart, and logout revokes every tab of that session', {timeout:90000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'decouvre-session-'));let proc;let clients=[];
 const post=(path,body,cookie,origin=url)=>mf.dispatchFetch(url+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body||{})});
 const extract=res=>{const h=res.headers.get('set-cookie');assert.match(h,/__Host-decouvre_session=[0-9a-f]{64}/);assert.match(h,/HttpOnly/);assert.match(h,/Secure/);assert.match(h,/SameSite=Strict/);assert.match(h,/Max-Age=7776000/);return h.split(';')[0]};
 try {
   proc=await start(dir);
   const wrongOrigin=await post('/session/login',{name:'Charles',password},null,'https://example.invalid');assert.equal(wrongOrigin.status,403);
   const invalid=await post('/session/login',{name:'Charles',password:'NotThePassword'});assert.equal(invalid.status,401);
   const session=await post('/session/login',{name:'Charles',password});assert.equal(session.status,200);
   const firstCookie=extract(session);
   const c=await client(firstCookie);clients.push(c);assert.equal((await c.next('login_success')).isAdmin,true);
   c.close();clients=[];
   await stop(proc);proc=await start(dir);
   const refresh=await post('/session/refresh',null,firstCookie);assert.equal(refresh.status,200);assert.equal(extract(refresh),firstCookie);
   const restored=await client(firstCookie);clients.push(restored);assert.equal((await restored.next('login_success')).name,'Charles');
   const tab=await client(firstCookie);clients.push(tab);assert.equal((await tab.next('login_success')).isAdmin,true);
   const second=await post('/session/login',{name:'Charles',password});assert.equal(second.status,200);
   const otherCookie=extract(second);assert.notEqual(otherCookie,firstCookie);
   const other=await client(otherCookie);clients.push(other);await other.next('login_success');
   const rejected=await post('/session/logout',null,firstCookie,'https://example.invalid');assert.equal(rejected.status,403);
   const logout=await post('/session/logout',null,firstCookie);assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
   const stale=await client(firstCookie);clients.push(stale);await stale.next('session_missing');stale.send('admin_delete_user',{name:'Unknown'});await stale.next('error');
   const otherRestored=await client(otherCookie);clients.push(otherRestored);assert.equal((await otherRestored.next('login_success')).isAdmin,true);
   const otherDevice=await post('/session/login',{name:'Charles',password});const deviceCookie=extract(otherDevice);
   otherRestored.send('admin_change_own_password',{currentPassword:password,newPassword:'FictitiousSessionNew!123'});
   await otherRestored.next('admin_own_password_changed');
   const staleDevice=await client(deviceCookie);clients.push(staleDevice);await staleDevice.next('session_missing');
   const sameDevice=await client(otherCookie);clients.push(sameDevice);await sameDevice.next('login_success');
 } finally{for(const c of clients){try{c.close();}catch{}}await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('four-digit player codes: generate, copy control, reset, admin separation and throttling', {timeout:90000}, async()=>{
  const dir=await mkdtemp(join(tmpdir(),'decouvre-pin-'));let proc;let clients=[];
  async function open(){const c=await client();clients.push(c);return c;}
  try{
    proc=await start(dir);
    const admin=await open();await login(admin,'Charles',password);
    admin.send('admin_create_user',{name:'PinPlayer'});
    await admin.next('admin_user_created',m=>m.name==='PinPlayer');
    const initial=(await admin.next('admin_password_show',m=>m.name==='PinPlayer')).password;
    assert.match(initial,/^\d{4}$/);
    const player=await open();await login(player,'PinPlayer',initial);
    player.send('admin_reset_password',{name:'PinPlayer'});await player.next('error');
    admin.send('admin_reset_password',{name:'Charles'});await admin.next('error');
    admin.send('admin_reset_password',{name:'PinPlayer'});
    const next=(await admin.next('admin_password_show',m=>m.name==='PinPlayer')).password;
    assert.match(next,/^\d{4}$/);assert.notEqual(next,initial);
    const fresh=await open();await login(fresh,'PinPlayer',next);
    const guessed=next==='0000'?'0001':'0000';
    // 10 wrong attempts exhaust the same account regardless of connection path.
    for(let i=0;i<10;i++){const c=await open();c.send('login',{name:'PinPlayer',password:guessed});await c.next('login_error');}
    const blocked=await open();blocked.send('login',{name:'PinPlayer',password:next});await blocked.next('login_error');
    admin.send('admin_reset_password',{name:'PinPlayer'});
    const reset=(await admin.next('admin_password_show',m=>m.name==='PinPlayer')).password;
    const unlocked=await open();await login(unlocked,'PinPlayer',reset);
    const page=await (await request('/')).text();
    assert.match(page,/id="btn_copy_player_code"/);
    assert.match(page,/navigator\.clipboard\.writeText\(field\.value\)/);
    assert.match(page,/resetPlayerCode/);
  }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('offline challenge is stored, delivered on login after restart and accepted with challenger offline', {timeout:90000}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'offline-challenge-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   proc=await start(dir);
   const admin=await open();await login(admin,'Charles',password);
   admin.send('admin_create_user',{name:'Absent'});
   await admin.next('admin_user_created',m=>m.name==='Absent');
   const pin=(await admin.next('admin_password_show',m=>m.name==='Absent')).password;
   assert.equal((await admin.next('lobby_update',m=>m.players.some(p=>p.name==='Absent'))).players.find(p=>p.name==='Absent').isOnline,false);
   admin.send('challenge',{targetName:'Absent'});
   const sent=await admin.next('challenge_sent');
   assert.equal(sent.targetName,'Absent');assert.equal(sent.targetOnline,false);
   assert.equal((await admin.next('user_data',m=>m.challenges.length===1)).challenges[0].id,sent.challengeId);
   admin.send('challenge',{targetName:'Absent'});await admin.next('error');
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);
   const player=await open();await login(player,'Absent',pin);
   const pending=(await player.next('user_data')).challenges;
   assert.equal(pending.length,1);assert.equal(pending[0].id,sent.challengeId);
   player.send('accept_challenge',{id:sent.challengeId});
   const game=(await player.next('game_state')).state;
   assert.equal(game.playerX,'Charles');assert.equal(game.playerY,'Absent');
   const later=await open();await login(later,'Charles',password);
   const restored=await later.next('user_data');
   assert.equal(restored.challenges.length,0);assert.equal(restored.games[0].id,game.id);
   const page=await (await request('/')).text();
   assert.match(page,/if \(p.status !== 'in_game'\)/);
   assert.match(page,/retrouvera le défi à sa prochaine connexion/);
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('mirror, dodge, private rating and player feedback persist and enforce participant roles', {timeout:90000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'decouvre-mirror-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   proc=await start(dir);
   const a=await open();await login(a,'Charles',password);
   a.send('admin_create_user',{name:'PlayerB'});await a.next('admin_user_created');const pin=(await a.next('admin_password_show')).password;
   const b=await open();await login(b,'PlayerB',pin);
   a.send('challenge',{targetName:'PlayerB'});const challenge=(await b.next('challenge_received')).challenge;
   b.send('accept_challenge',{id:challenge.id});const game=(await a.next('game_state')).state;await b.next('game_state');
   a.send('play_turn_choose',{gameId:game.id,number:1});const original=(await b.next('game_state',m=>m.state.phase==='answer')).state;await a.next('game_state',m=>m.state.phase==='answer');
   a.send('play_turn_joker',{gameId:game.id,jokerType:'miroir'});await a.next('game_error');
   b.send('play_turn_joker',{gameId:game.id,jokerType:'miroir'});const mirrored=(await a.next('game_state',m=>m.state.turn==='Y')).state;
   assert.equal(mirrored.currentQuestion.id,original.currentQuestion.id);assert.equal(mirrored.jokers.Y.miroir,0);assert.equal(mirrored.phase,'answer');
   a.send('play_turn_answer',{gameId:game.id,answer:'Réponse fictive'});await b.next('game_state',m=>m.state.phase==='validate');
   b.send('play_turn_validate',{gameId:game.id,action:'valid',score:6});await b.next('game_error');
   b.send('play_turn_validate',{gameId:game.id,action:'details',feedbackText:'Un exemple, s’il te plaît.'});
   const detail=(await a.next('game_state',m=>m.state.validationFeedback?.includes('Un exemple'))).state;assert.equal(detail.phase,'answer');
   a.send('play_turn_answer',{gameId:game.id,answer:'Exemple fictif'});await b.next('game_state',m=>m.state.currentAnswer==='Exemple fictif');
   b.send('play_turn_validate',{gameId:game.id,action:'valid',score:2,feedbackText:'Merci pour ta réponse.'});
   const reviewed=(await a.next('game_state',m=>m.state.phase==='choose'&&m.state.lastPlayerComment)).state;
   assert.equal(reviewed.lastPlayerComment.text,'Merci pour ta réponse.');assert.equal(reviewed.score,undefined);assert.equal(reviewed.receivedRating,null);assert.equal(reviewed.evaluations,undefined);assert.equal(reviewed.sageConfigured,false);
   a.send('play_turn_choose',{gameId:game.id,number:2});await b.next('game_state',m=>m.state.phase==='answer'&&m.state.currentQuestion?.id!==original.currentQuestion.id);
   b.send('play_turn_joker',{gameId:game.id,jokerType:'miroir'});await b.next('game_error');
   b.send('play_turn_joker',{gameId:game.id,jokerType:'esquive'});const skipped=(await a.next('game_state',m=>m.state.lastAction?.includes('Esquive'))).state;assert.equal(skipped.currentQuestion,null);assert.equal(skipped.jokers.Y.esquive,0);
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);
   const returned=await open();await login(returned,'PlayerB',pin);const saved=(await returned.next('user_data')).games[0];
   assert.equal(saved.jokers.Y.miroir,0);assert.equal(saved.jokers.Y.esquive,0);assert.equal(saved.lastPlayerComment.text,'Merci pour ta réponse.');assert.equal(saved.evaluations,undefined);
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('Vieux Sage: both updated consents, exact score and roles used privately, personalized commentary delivered', {timeout:90000},async()=>{
 const source=workerSource.replace('sageProvider(){return this.env.AI?', 'sageProvider(){return true?')
    .replace('await this.env.AI.run("@cf/google/gemma-4-26b-a4b-it",{messages,max_tokens:180,chat_template_kwargs:{enable_thinking:false}});', 'await (async (model,input)=>{const data=JSON.parse(input.messages[1].content);if(!data.question||data.personneQuiInterrogeEtEvalue!=="TestSage"||data.personneQuiRepond!=="Charles"||data.noteSur5!==1||data.commentaireEvaluateur!=="Je pensais que la confiance était plus importante."||data.reponse!=="Réponse fictive différente")throw Error("unexpected payload");return {response:"Le besoin de confiance mérite une discussion plus précise. Que pensez-vous de cela ?"};})("test",{messages});');
 const built=await build({stdin:{contents:source,resolveDir:join(root,'src'),sourcefile:'worker-stub-ai.js'},bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const dir=await mkdtemp(join(tmpdir(),'decouvre-sage-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   proc=await start(dir,built.outputFiles[0].text);
   const a=await open();await login(a,'Charles',password);
   a.send('admin_create_user',{name:'TestSage'});await a.next('admin_user_created');const pin=(await a.next('admin_password_show')).password;
   const b=await open();await login(b,'TestSage',pin);
   a.send('challenge',{targetName:'TestSage'});const c=(await b.next('challenge_received')).challenge;b.send('accept_challenge',{id:c.id});
   const g=(await a.next('game_state')).state;await b.next('game_state');assert.equal(g.sageProvider,'Cloudflare');
   a.send('sage_consent',{gameId:g.id,enabled:true});await a.next('game_error');
   a.send('sage_consent',{gameId:g.id,enabled:true,version:2});await a.next('game_error');
   a.send('sage_consent',{gameId:g.id,enabled:true,version:3});await a.next('sage_preferences');await b.next('sage_preferences');
   a.send('play_turn_choose',{gameId:g.id,number:1});await b.next('game_state',m=>m.state.phase==='answer');
   b.send('play_turn_answer',{gameId:g.id,answer:'Exemple fictif'});await a.next('game_state',m=>m.state.phase==='validate');
   a.send('play_turn_validate',{gameId:g.id,action:'valid',score:5});
   const without=(await a.next('game_state',m=>m.state.phase==='choose'&&m.state.turn==='Y')).state;assert.equal(without.sagePending,false);assert.equal(without.lastAIComment,null);
   b.send('sage_consent',{gameId:g.id,enabled:true,version:3});await b.next('sage_preferences',m=>m.consent.X&&m.consent.Y);
   b.send('play_turn_choose',{gameId:g.id,number:1});await a.next('game_state',m=>m.state.phase==='answer'&&m.state.turn==='Y');
   a.send('play_turn_answer',{gameId:g.id,answer:'Réponse fictive différente'});await b.next('game_state',m=>m.state.currentAnswer==='Réponse fictive différente');
   b.send('play_turn_validate',{gameId:g.id,action:'valid',score:1,feedbackText:'Je pensais que la confiance était plus importante.'});
   const view=(await a.next('game_state',m=>m.state.phase==='choose'&&m.state.turn==='X')).state;
   assert.equal(view.score,undefined);assert.equal(view.evaluations,undefined);assert.equal(view.noteSur5,undefined);
   const sage=await a.next('sage_update');assert.match(sage.comment,/TestSage,.*Charles/);assert.match(sage.comment,/fortement déçu/);assert.match(sage.comment,/Conseil concret :/);assert.ok(sage.comment.split(/\s+/).length<=65);assert.doesNotMatch(sage.comment,/\?/);assert.match(sage.comment,/Le besoin de confiance/);assert.equal(sage.pending,false);
   assert.equal((await b.next('sage_update')).comment,sage.comment);
   b.send('sage_consent',{gameId:g.id,enabled:false});assert.equal((await a.next('sage_preferences',m=>!m.consent.Y)).consent.Y,false);
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('browser navigation resumes server-side active game after a fresh page, including admin; lobby stays explicit',async()=>{
 const vm=await import('node:vm');
 const fields=new Map(),views=[],rendered=[];
 const document={getElementById:id=>{if(!fields.has(id))fields.set(id,{style:{},innerText:'',value:''});return fields.get(id);}};
 const context=vm.createContext({document,currentUser:null,isAdmin:false,currentGame:null,awaitingGameSnapshot:false,resumeGameId:null,connectionTimer:null,clearTimeout:()=>{},showView:v=>views.push(v),renderMyData:()=>{},applyGameState:g=>{context.currentGame=g;views.push('game_view');rendered.push(g.id);},sendPresence:()=>{},renderGame:()=>rendered.push(vm.runInContext('currentGame.id',context))});
 vm.runInContext(html.slice(html.indexOf('    function handleMessage(data)'),html.indexOf('    // -- LOGIN / REG --')),context);
 const feed=msg=>vm.runInContext('handleMessage('+JSON.stringify(msg)+')',context);
 feed({type:'login_success',name:'Charles',isAdmin:true});
 assert.equal(views.at(-1),'resume_view');assert.equal(fields.get('btn_go_admin').style.display,'block');
 feed({type:'user_data',games:[{id:'existing-game',phase:'answer'}]});
 assert.equal(views.at(-1),'game_view');assert.equal(rendered.at(-1),'existing-game');
 feed({type:'user_data',games:[{id:'existing-game'}]});
 assert.equal(rendered.length,1);
 feed({type:'login_success',name:'Charles',isAdmin:true});feed({type:'user_data',games:[]});
 assert.equal(views.at(-1),'lobby_view');
 feed({type:'login_success',name:'Player',isAdmin:false});feed({type:'user_data',games:[{id:'player-game'}]});
 assert.equal(views.at(-1),'game_view');assert.equal(rendered.at(-1),'player-game');assert.equal(fields.get('btn_go_admin').style.display,'none');
 assert.match(html,/class="nav-actions"/);assert.doesNotMatch(html,/float: right; margin-top: -/);
});

test('practical question bank migration retains current game and customized questions, replaces 300 defaults once', {timeout:90000},async()=>{
 const startV2=workerSource.indexOf('    if(!this.get("meta","couple_questions_real_v2"))');
 const endV2=workerSource.indexOf('\n  }\n  get(kind,id)',startV2);
 assert.ok(startV2>0&&endV2>startV2);
 const v1Source=workerSource.slice(0,startV2)+'    const edited=this.get("question",10001);if(edited)this.put("question",10001,{...edited,question:"Question personnelle de recette à conserver ?"});' +workerSource.slice(endV2);
 const v1Build=await build({stdin:{contents:v1Source,resolveDir:join(root,'src'),sourcefile:'worker-v1.js'},bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const dir=await mkdtemp(join(tmpdir(),'decouvre-questions-v2-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   proc=await start(dir,v1Build.outputFiles[0].text);
   const a=await open();await login(a,'Charles',password);const old=(await a.next('admin_update')).questions;assert.equal(old.length,300);
   const custom=old.filter(q=>q.question==='Question personnelle de recette à conserver ?');assert.equal(custom.length,1);
   a.send('admin_create_user',{name:'TestV2'});await a.next('admin_user_created');const pin=(await a.next('admin_password_show')).password;
   const b=await open();await login(b,'TestV2',pin);a.send('challenge',{targetName:'TestV2'});const c=(await b.next('challenge_received')).challenge;b.send('accept_challenge',{id:c.id});
   const g=(await a.next('game_state')).state;a.send('play_turn_choose',{gameId:g.id,number:1});const question=(await a.next('game_state',m=>m.state.phase==='answer')).state.currentQuestion;
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);
   const renewed=await open();await login(renewed,'Charles',password);const bank=(await renewed.next('admin_update')).questions;
   assert.equal(bank.length,381);assert.equal(bank.filter(q=>activeQuestions.some(x=>q.id===x.id&&q.question===x.question)).length,300);assert.ok(bank.some(q=>q.question===custom[0].question));assert.ok(!bank.some(q=>q.question===old[1].question));
   const saved=(await renewed.next('user_data')).games[0];assert.deepEqual(saved.currentQuestion,question);
   const b2=await open();await login(b2,'TestV2',pin);b2.send('play_turn_answer',{gameId:g.id,answer:'Fictif'});await renewed.next('game_state',m=>m.state.phase==='validate');renewed.send('play_turn_validate',{gameId:g.id,action:'valid',score:4});
   await b2.next('game_state',m=>m.state.phase==='choose'&&m.state.turn==='Y');
   b2.send('play_turn_choose',{gameId:g.id,number:1});const next=(await renewed.next('game_state',m=>m.state.phase==='answer'&&m.state.turn==='Y')).state.currentQuestion;assert.ok(next.id>=30001||next.question===custom[0].question);
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);const again=await open();await login(again,'Charles',password);assert.equal((await again.next('admin_update')).questions.length,381);
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('night-sky Sage appears above the next question, with live orb and renewed consent',async()=>{
 const vm=await import('node:vm');
 assert.ok(html.indexOf('id="sage_card"')<html.indexOf('id="game_board"'));
 assert.match(html,/sage-orb/);assert.match(html,/role="status" aria-live="polite"/);
 const fields=new Map();const document={getElementById:id=>{if(!fields.has(id))fields.set(id,{dataset:{},open:false});return fields.get(id);}};
 const context=vm.createContext({document,currentUser:'Charles',currentGame:{playerX:'Charles',playerY:'TestSage',sageConfigured:true,sageProvider:'Cloudflare',sageConsent:{X:false,Y:false}}});
 vm.runInContext(html.slice(html.indexOf('    function renderSage()'),html.indexOf('    function toggleSage()')),context);
 vm.runInContext('renderSage()',context);assert.equal(fields.get('sage_privacy').open,false);assert.equal(fields.get('sage_privacy').hidden,false);assert.equal(fields.get('sage_orb').dataset.state,'idle');
 vm.runInContext('currentGame.sageConsent={X:true,Y:false};renderSage()',context);assert.equal(fields.get('sage_privacy').hidden,true);assert.equal(fields.get('sage_status').textContent,'');assert.match(fields.get('sage_consent_button').className,/is-revoke/);
 vm.runInContext('currentGame.sageConsent={X:true,Y:true};currentGame.sagePending=true;renderSage()',context);
 assert.equal(fields.get('sage_orb').dataset.state,'pending');
 vm.runInContext('currentGame.sagePending=false;currentGame.lastAIComment="Charles, je vous écoute.";renderSage()',context);
 assert.equal(fields.get('sage_orb').dataset.state,'ready');assert.match(fields.get('sage_comment').textContent,/Charles/);assert.equal(fields.get('sage_privacy').hidden,true);
 vm.runInContext('currentGame.sageConsent={X:false,Y:true};renderSage()',context);assert.equal(fields.get('sage_privacy').hidden,false);assert.equal(fields.get('sage_privacy').open,false);
});

test('active mobile game automatically reconciles without lost local input and reconnects silent sockets',async()=>{
 const vm=await import('node:vm');
 const fields=new Map(),views=[],rendered=[],sent=[],timeouts=new Map();let nextTimer=0,reconnected=0,closed=0;
 const document={hidden:false,getElementById:id=>{if(!fields.has(id))fields.set(id,{style:{},dataset:{},value:'',textContent:''});return fields.get(id);}};
 const socket={readyState:1,send:x=>sent.push(JSON.parse(x))};
 const initial={id:'g',playerX:'Charles',playerY:'TestBob',turn:'X',phase:'answer',currentQuestion:{id:8,question:'Question fictive ?'}};
 const context=vm.createContext({document,WebSocket:{OPEN:1,CLOSED:3},ws:socket,currentUser:'Charles',currentGame:initial,awaitingGameSnapshot:false,resumeGameId:null,starting:false,signingIn:false,signingOut:false,showView:v=>views.push(v),renderGame:()=>rendered.push('board'),renderSage:()=>rendered.push('sage'),renderSurprise:()=>{},showNotification:()=>{},connectWS:()=>{reconnected++;},closeSocket:()=>{closed++;context.ws=null;},setTimeout:fn=>{const id=++nextTimer;timeouts.set(id,fn);return id;},clearTimeout:id=>timeouts.delete(id)});
 vm.runInContext(html.slice(html.indexOf('    let syncPending='),html.indexOf('    function clearIdentity()')),context);
 vm.runInContext(html.slice(html.indexOf('    function handleMessage(data)'),html.indexOf('    // -- LOGIN / REG --')),context);
 const feed=msg=>vm.runInContext('handleMessage('+JSON.stringify(msg)+')',context);
 vm.runInContext('reconcileGame()',context);assert.equal(sent[0].type,'sync_game');
 feed({type:'game_sync',gameId:'g',requestId:sent[0].requestId,state:initial,partnerPresence:{online:true,typing:false}});assert.equal(fields.get('partner_presence').dataset.state,'online');
 feed({type:'presence_update',gameId:'g',online:true,typing:true});assert.equal(fields.get('partner_presence').dataset.state,'typing');
 assert.deepEqual(rendered,['sage']); // no board replacement while typing
 vm.runInContext('wakeConnection()',context);assert.equal(sent.length,2);
 feed({type:'game_sync',gameId:'g',requestId:sent[1].requestId,state:{...initial,phase:'validate',currentAnswer:'Réponse reçue'}});
 assert.equal(rendered.at(-1),'board');assert.equal(context.currentGame.currentAnswer,'Réponse reçue');
 vm.runInContext('reconcileGame()',context);assert.equal(sent.length,3);
 const timer=[...timeouts.values()][0];timer();assert.equal(closed,1);assert.equal(reconnected,1);assert.equal(context.resumeGameId,'g');
 assert.match(html,/setInterval\(reconcileGame,4000\)/);assert.match(html,/visibilitychange',presenceVisibility/);
});

test('typing indicator transmits only ephemeral state, stops on leaving the visible page',async()=>{
 const vm=await import('node:vm');
 const sent=[],fields=new Map(),timers=new Map();let timer=0;
 const document={hidden:false,getElementById:id=>{if(!fields.has(id))fields.set(id,{dataset:{},textContent:''});return fields.get(id);}};
 const context=vm.createContext({document,currentUser:'Charles',currentGame:{id:'game'},WebSocket:{OPEN:1},ws:{readyState:1,send:s=>sent.push(JSON.parse(s))},setTimeout:fn=>{timers.set(++timer,fn);return timer;},clearTimeout:id=>timers.delete(id),wakeConnection:()=>{}});
 vm.runInContext(html.slice(html.indexOf('    let syncPending='),html.indexOf('    function setSyncStatus')),context);
 vm.runInContext('noteTyping()',context);assert.deepEqual(sent.at(-1),{type:'presence_view',visible:true,gameId:'game',typing:true});
 vm.runInContext('stopTyping()',context);assert.equal(sent.at(-1).typing,false);
 vm.runInContext('noteTyping();document.hidden=true;presenceVisibility()',context);assert.deepEqual(sent.at(-1),{type:'presence_view',visible:false,gameId:'game',typing:false});
 assert.match(html,/partner-presence\[data-state="online"\]/);
});

test('three validated turns unlock a shared hidden surprise; reveal, skip, persistence, and participant access', {timeout:90000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'decouvre-surprise-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   proc=await start(dir);
   const admin=await open();await login(admin,'Charles',password);
   const players=[],pins=[];
   for(const name of ['TestSurpriseA','TestSurpriseB']){
     admin.send('admin_create_user',{name});await admin.next('admin_user_created',m=>m.name===name);const pin=(await admin.next('admin_password_show',m=>m.name===name)).password;
     const c=await open();await login(c,name,pin);players.push(c);pins.push(pin);
   }
   const [a,b]=players;a.send('challenge',{targetName:'TestSurpriseB'});const ch=(await b.next('challenge_received')).challenge;b.send('accept_challenge',{id:ch.id});
   const g=(await a.next('game_state')).state;await b.next('game_state');
   let last;
   for(let i=0;i<3;i++){
     const [q,r]=i%2?[b,a]:[a,b],turn=i%2?'Y':'X',next=i%2?'X':'Y';
     q.send('play_turn_choose',{gameId:g.id,number:i+1});await r.next('game_state',m=>m.state.phase==='answer'&&m.state.turn===turn);
     r.send('play_turn_answer',{gameId:g.id,answer:'Une réponse de recette.'});await q.next('game_state',m=>m.state.phase==='validate'&&m.state.turn===turn);
     q.send('play_turn_validate',{gameId:g.id,action:'valid',score:4});
     last=(await r.next('game_state',m=>m.state.phase==='choose'&&m.state.turn===next)).state;
     if(i<2)assert.equal(last.surprise,null);
   }
   const sealed=last.surprise;assert.ok(sealed.id);assert.equal(sealed.revealed,false);assert.equal(sealed.cardIndex,undefined);assert.equal(sealed.text,undefined);
   admin.send('reveal_surprise',{gameId:g.id,surpriseId:sealed.id});await admin.next('game_error');
   assert.ok(sealed.target>=1&&sealed.target<=5);
   for(let i=0;i<sealed.target;i++){
     a.send('reveal_surprise',{gameId:g.id,surpriseId:sealed.id,tap:i});
     const progress=(await b.next('game_state',m=>m.state.surprise?.taps===i+1)).state;
     assert.equal(progress.surprise.revealed,i===sealed.target-1);
     if(i<sealed.target-1)assert.equal(progress.surprise.text,undefined);
   }
   const revealed=(await a.next('game_state',m=>m.state.surprise?.revealed)).state;
   assert.equal(revealed.turn,last.turn);assert.equal(revealed.phase,'choose');assert.ok(revealed.surprise.title&&revealed.surprise.text);
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);
   const resumed=await open();await login(resumed,'TestSurpriseA',pins[0]);const saved=(await resumed.next('user_data')).games[0];assert.deepEqual(saved.surprise,revealed.surprise);
   resumed.send('dismiss_surprise',{gameId:g.id,surpriseId:sealed.id});const cleared=(await resumed.next('game_state',m=>m.state.surprise===null)).state;assert.equal(cleared.turn,last.turn);assert.equal(cleared.phase,'choose');
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('personalized gift uses three validated exchanges, conceals content until last tap, and requires renewed consent', {timeout:90000},async()=>{
 const source=workerSource.replace('sageProvider(){return this.env.AI?', 'sageProvider(){return true?')
 .replaceAll('await this.env.AI.run(', 'await (async (model,input)=>{const d=JSON.parse(input.messages[1].content);if(d.echanges){if(d.echanges.length!==3||d.echanges.some(x=>x.noteSur5!==undefined||x.round!==undefined)||!d.echanges[0].reponse.includes("mangues")||!d.echanges[1].reponse.includes("danse")||!d.echanges[0].observationSage)throw Error("missing gift context");return {response:"TestCadeau et Charles, vos mangues partagées et votre danse donnent des couleurs à votre histoire. Charles prépare une petite assiette et TestCadeau choisit une chanson pour un rendez-vous joyeux, si vous en avez tous les deux envie."};}return {response:"Charles et TestCadeau, prenez soin des moments simples. Conseil concret : choisissez ensemble une petite activité."};})(');
 const built=await build({stdin:{contents:source,resolveDir:join(root,'src'),sourcefile:'worker-gift-stub.js'},bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const dir=await mkdtemp(join(tmpdir(),'decouvre-gift-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   proc=await start(dir,built.outputFiles[0].text);
   const a=await open();await login(a,'Charles',password);
   a.send('admin_create_user',{name:'TestCadeau'});await a.next('admin_user_created');const pin=(await a.next('admin_password_show')).password;
   const b=await open();await login(b,'TestCadeau',pin);
   a.send('challenge',{targetName:'TestCadeau'});const ch=(await b.next('challenge_received')).challenge;b.send('accept_challenge',{id:ch.id});
   const g=(await a.next('game_state')).state;await b.next('game_state');
   a.send('sage_consent',{gameId:g.id,enabled:true,version:2});await a.next('game_error');
   a.send('sage_consent',{gameId:g.id,enabled:true,version:3});await a.next('sage_preferences');
   b.send('sage_consent',{gameId:g.id,enabled:true,version:3});await b.next('sage_preferences',m=>m.consent.X&&m.consent.Y);
   const answers=['Manger des mangues ensemble','Faire une danse ensemble','Écouter une chanson ensemble'];let last;
   for(let i=0;i<3;i++){
     const [q,r]=i%2?[b,a]:[a,b],turn=i%2?'Y':'X',next=i%2?'X':'Y';
     q.send('play_turn_choose',{gameId:g.id,number:i+1});await r.next('game_state',m=>m.state.phase==='answer'&&m.state.turn===turn);
     r.send('play_turn_answer',{gameId:g.id,answer:answers[i]});await q.next('game_state',m=>m.state.phase==='validate'&&m.state.turn===turn);
     q.send('play_turn_validate',{gameId:g.id,action:'valid',score:4});
     last=(await r.next('game_state',m=>m.state.phase==='choose'&&m.state.turn===next&&m.state.sagePending)).state;
     assert.equal(last.giftRecent,undefined);
     await a.next('sage_update');await b.next('sage_update');
   }
   const sealed=last.surprise;assert.ok(sealed.id);assert.equal(sealed.text,undefined);assert.equal(sealed.content,undefined);
   for(let i=0;i<sealed.target;i++){
     a.send('reveal_surprise',{gameId:g.id,surpriseId:sealed.id,tap:i});
     const progress=(await b.next('game_state',m=>m.state.surprise?.taps===i+1)).state;
     if(i<sealed.target-1)assert.equal(progress.surprise.text,undefined);
   }
   const final=(await a.next('game_state',m=>m.state.surprise?.revealed&&!m.state.surprise.pending)).state;
   assert.equal(final.surprise.personalized,true);
   assert.match(final.surprise.text,/mangues.*danse/);assert.equal(final.turn,last.turn);
   assert.equal(final.giftRecent,undefined);assert.equal(final.surprise.content,undefined);
   b.send('sync_game',{gameId:g.id,requestId:77});const snapshot=(await b.next('game_sync',m=>m.requestId===77)).state;
   assert.deepEqual(snapshot.surprise,final.surprise);assert.equal(snapshot.giftRecent,undefined);
   b.send('sage_consent',{gameId:g.id,enabled:false});await a.next('sage_preferences',m=>!m.consent.Y);
   assert.equal((await a.next('game_state',m=>!m.state.sageConsent.Y)).state.giftRecent,undefined);
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('gift button and opening progress render without revealing content early',async()=>{
 const vm=await import('node:vm');const fields=new Map(),events=[];
 const document={getElementById:id=>{if(!fields.has(id))fields.set(id,{dataset:{}});return fields.get(id);}};
 const context=vm.createContext({document,currentGame:{id:'g',surprise:{id:'s',target:3,taps:0,revealed:false}},send:(type,data)=>events.push({type,...data})});
 vm.runInContext(html.slice(html.indexOf('    function renderSurprise()'),html.indexOf('    function renderSage()')),context);
 vm.runInContext("renderSurprise();surpriseAction('reveal_surprise')",context);
 assert.equal(fields.get('surprise_open').hidden,false);assert.equal(fields.get('surprise_reveal').hidden,true);assert.equal(events[0].tap,0);
 vm.runInContext("currentGame.surprise.taps=1;renderSurprise()",context);assert.equal(fields.get('surprise_open').dataset.taps,'1');
 vm.runInContext("Object.assign(currentGame.surprise,{taps:3,revealed:true,title:'Poème',text:'Un vers pour vous',personalized:true});renderSurprise()",context);
 assert.equal(fields.get('surprise_open').hidden,true);assert.equal(fields.get('surprise_reveal').hidden,false);assert.equal(fields.get('surprise_text').textContent,'Un vers pour vous');
});

test('80 new practical questions migrate without replacing active games; choose finance or intimacy and skip intimacy freely', {timeout:90000},async()=>{
 const startV3=workerSource.indexOf('    if(!this.get("meta","couple_questions_deep_v3"))');
 const endV3=workerSource.indexOf('\n  }\n  get(kind,id)',startV3);
 assert.ok(startV3>0&&endV3>startV3);
 const forced=workerSource.replace('const granted=!g.themeBonusCooldown&&giftRandom(5)===0;', 'const granted=true;');
 const v2Source=forced.slice(0,startV3)+forced.slice(endV3);
 const v2Build=await build({stdin:{contents:v2Source,resolveDir:join(root,'src'),sourcefile:'worker-v2-before-deep.js'},bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const forcedBuild=await build({stdin:{contents:forced,resolveDir:join(root,'src'),sourcefile:'worker-v3-bonus-fixture.js'},bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const dir=await mkdtemp(join(tmpdir(),'decouvre-deep-bank-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   assert.equal(deepQuestions.length,80);assert.equal(deepQuestions.filter(q=>q.theme==='Argent et responsabilités').length,40);
   assert.equal(deepQuestions.filter(q=>q.theme==='Intimité et sexualité').length,40);
   assert.equal(new Set(fullQuestions.map(q=>q.id)).size,380);assert.equal(new Set(fullQuestions.map(q=>q.question)).size,380);
   assert.ok(deepQuestions.some(q=>q.question.includes('50/50')));assert.ok(deepQuestions.some(q=>q.question.includes('60 000 pour moi et 30 000 pour toi')));
   proc=await start(dir,v2Build.outputFiles[0].text);
   const a=await open();await login(a,'Charles',password);assert.equal((await a.next('admin_update')).questions.length,300);
   a.send('admin_create_user',{name:'TestIntimite'});await a.next('admin_user_created');const pin=(await a.next('admin_password_show')).password;
   const b=await open();await login(b,'TestIntimite',pin);
   a.send('challenge',{targetName:'TestIntimite'});const ch=(await b.next('challenge_received')).challenge;b.send('accept_challenge',{id:ch.id});const g=(await a.next('game_state')).state;
   a.send('play_turn_choose',{gameId:g.id,number:1,theme:'Argent et responsabilités'});const original=(await b.next('game_state',m=>m.state.phase==='answer')).state.currentQuestion;
   assert.equal(original.theme,'Argent et responsabilités');
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir,forcedBuild.outputFiles[0].text);
   const ra=await open();await login(ra,'Charles',password);
   const bank=(await ra.next('admin_update')).questions;
   assert.equal(bank.length,380);assert.equal(bank.filter(q=>q.theme==='Argent et responsabilités').length,60);assert.equal(bank.filter(q=>q.theme==='Intimité et sexualité').length,40);
   const saved=(await ra.next('user_data')).games[0];assert.deepEqual(saved.currentQuestion,original);
   const rb=await open();await login(rb,'TestIntimite',pin);
   rb.send('skip_intimate',{gameId:g.id});await rb.next('game_error');
   rb.send('play_turn_answer',{gameId:g.id,answer:'Nous choisissons un budget partagé.'});await ra.next('game_state',m=>m.state.phase==='validate');
   ra.send('play_turn_validate',{gameId:g.id,action:'valid',score:4});await rb.next('game_state',m=>m.state.phase==='choose'&&m.state.turn==='Y');
   rb.send('play_turn_choose',{gameId:g.id,number:1,theme:'Intimité et sexualité'});const q=(await ra.next('game_state',m=>m.state.phase==='answer'&&m.state.turn==='Y')).state;
   assert.equal(q.currentQuestion.theme,'Intimité et sexualité');assert.ok(deepQuestions.some(x=>x.id===q.currentQuestion.id));
   ra.send('skip_intimate',{gameId:g.id});const skipped=(await rb.next('game_state',m=>m.state.lastAction==='Question intime passée, sans pénalité.')).state;
   assert.equal(skipped.turn,'X');assert.equal(skipped.currentQuestion,null);assert.deepEqual(skipped.jokers,q.jokers);assert.equal(skipped.surprise,null);
   ra.send('play_turn_choose',{gameId:g.id,number:2,theme:'Argent et responsabilités'});await ra.next('game_error');
   ra.send('play_turn_choose',{gameId:g.id,number:2});const next=(await rb.next('game_state',m=>m.state.phase==='answer'&&m.state.turn==='X')).state.currentQuestion;
   assert.notEqual(next.id,original.id);
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir,forcedBuild.outputFiles[0].text);const again=await open();await login(again,'Charles',password);assert.equal((await again.next('admin_update')).questions.length,380);
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('theme bonus is one-turn, server-assigned, not consecutive, and persists across reconnect', {timeout:90000},async()=>{
 const forced=workerSource.replace('giftRandom(5)===0','true');
 const built=await build({stdin:{contents:forced,resolveDir:join(root,'src'),sourcefile:'worker-bonus-fixture.js'},bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const dir=await mkdtemp(join(tmpdir(),'decouvre-bonus-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   proc=await start(dir,built.outputFiles[0].text);
   const a=await open();await login(a,'Charles',password);
   a.send('admin_create_user',{name:'TestBonus'});await a.next('admin_user_created');const pin=(await a.next('admin_password_show')).password;
   const b=await open();await login(b,'TestBonus',pin);
   a.send('challenge',{targetName:'TestBonus'});const ch=(await b.next('challenge_received')).challenge;b.send('accept_challenge',{id:ch.id});
   const g=(await a.next('game_state')).state;const bonus=g.themeBonus;assert.equal(bonus.side,'X');assert.ok(bonus.id);
   b.send('play_turn_choose',{gameId:g.id,number:1,theme:'Intimité et sexualité'});await b.next('game_error');
   a.send('sync_game',{gameId:g.id,requestId:23});assert.deepEqual((await a.next('game_sync',m=>m.requestId===23)).state.themeBonus,bonus);
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir,built.outputFiles[0].text);
   const ra=await open();await login(ra,'Charles',password);const saved=(await ra.next('user_data')).games[0];assert.deepEqual(saved.themeBonus,bonus);
   const rb=await open();await login(rb,'TestBonus',pin);
   ra.send('play_turn_choose',{gameId:g.id,number:1,theme:'Argent et responsabilités'});
   const selected=(await rb.next('game_state',m=>m.state.phase==='answer')).state;assert.equal(selected.currentQuestion.theme,'Argent et responsabilités');assert.equal(selected.themeBonus,null);
   rb.send('play_turn_answer',{gameId:g.id,answer:'Un budget commun.'});await ra.next('game_state',m=>m.state.phase==='validate');
   ra.send('play_turn_validate',{gameId:g.id,action:'valid',score:4});const noBonus=(await rb.next('game_state',m=>m.state.phase==='choose'&&m.state.turn==='Y')).state;assert.equal(noBonus.themeBonus,null);
   rb.send('play_turn_choose',{gameId:g.id,number:1,theme:'Argent et responsabilités'});await rb.next('game_error');
   rb.send('sync_game',{gameId:g.id,requestId:24});assert.equal((await rb.next('game_sync',m=>m.requestId===24)).state.themeBonus,null);
   rb.send('play_turn_choose',{gameId:g.id,number:1});await ra.next('game_state',m=>m.state.phase==='answer'&&m.state.turn==='Y');
   ra.send('play_turn_answer',{gameId:g.id,answer:'Réponse fictive.'});await rb.next('game_state',m=>m.state.phase==='validate'&&m.state.turn==='Y');
   rb.send('play_turn_validate',{gameId:g.id,action:'valid',score:4});const next=(await ra.next('game_state',m=>m.state.phase==='choose'&&m.state.turn==='X')).state;assert.equal(next.themeBonus.side,'X');assert.notEqual(next.themeBonus.id,bonus.id);
   ra.send('play_turn_choose',{gameId:g.id,number:2});const random=(await rb.next('game_state',m=>m.state.phase==='answer'&&m.state.turn==='X')).state;assert.equal(random.themeBonus,null);
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('theme selector appears only for the current player awarded the bonus',async()=>{
 const vm=await import('node:vm');const fields=new Map();
 const document={getElementById:id=>{if(!fields.has(id))fields.set(id,{style:{},dataset:{}});return fields.get(id);}};
 const g={id:'g',playerX:'A',playerY:'B',turn:'X',phase:'choose',themeBonus:null};
 const context=vm.createContext({document,currentUser:'A',currentGame:g,escapeHTML:String,renderSage:()=>{},renderSurprise:()=>{}});
 vm.runInContext(html.slice(html.indexOf('    function renderGame()'),html.indexOf('    function playChoose()')),context);
 vm.runInContext('renderGame()',context);assert.doesNotMatch(fields.get('game_board').innerHTML,/id="game_theme"/);
 vm.runInContext("currentGame.themeBonus={side:'X',id:'bonus'};renderGame()",context);assert.match(fields.get('game_board').innerHTML,/Bonus : à vous de choisir le thème/);assert.match(fields.get('game_board').innerHTML,/id="game_theme"/);
 vm.runInContext("currentUser='B';renderGame()",context);assert.doesNotMatch(fields.get('game_board').innerHTML,/id="game_theme"/);
});

test('final relationship rate is rounded, mutually approved, annotated, persisted and private from other users', {timeout:90000},async()=>{
 const simulated=workerSource.replace('sageProvider(){return this.env.AI?', 'sageProvider(){return true?')
 .replaceAll('await this.env.AI.run(', 'await (async (model,input)=>{const d=JSON.parse(input.messages[1].content);if(d.tauxEntente!==undefined){if(d.tauxEntente!==75||d.nombreEchanges!==6||d.echanges.length!==5||d.echanges.some(e=>e.noteSur5!==undefined)||!d.themes||!d.echanges.some(e=>e.reponse.includes("temps ensemble")))throw Error("invalid final context");return {response:"Points d’entente : Charles et TestBilan, vous appréciez le temps ensemble. À travailler : précisez vos attentes lorsque vos disponibilités divergent. Conseil concret : choisissez un moment calme chaque semaine qui convient aux deux."};}if(d.echanges)return {response:"Charles et TestBilan, prenez un moment de complicité ensemble."};return {response:"Charles et TestBilan, votre échange compte. Conseil concret : prenez un moment calme ensemble."};})(');
 const built=await build({stdin:{contents:simulated,resolveDir:join(root,'src'),sourcefile:'worker-final-stub.js'},bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const dir=await mkdtemp(join(tmpdir(),'decouvre-final-'));let proc,clients=[];
 async function open(){const c=await client();clients.push(c);return c;}
 try{
   proc=await start(dir,built.outputFiles[0].text);
   const a=await open();await login(a,'Charles',password);
   const users=[];
   for(const name of ['TestBilan','TestIntrusBilan']){
      a.send('admin_create_user',{name});await a.next('admin_user_created',m=>m.name===name);const pin=(await a.next('admin_password_show',m=>m.name===name)).password;
      const c=await open();await login(c,name,pin);users.push({c,pin});
   }
   const [bData,intrusData]=users,b=bData.c,intrus=intrusData.c;
   a.send('challenge',{targetName:'TestBilan'});const ch=(await b.next('challenge_received')).challenge;b.send('accept_challenge',{id:ch.id});const g=(await a.next('game_state')).state;await b.next('game_state');
   a.send('sage_consent',{gameId:g.id,enabled:true,version:3});await a.next('sage_preferences',m=>m.consent.X);
   b.send('sage_consent',{gameId:g.id,enabled:true,version:3});await b.next('sage_preferences',m=>m.consent.X&&m.consent.Y);
   for(let i=0;i<6;i++){
      const [q,r]=i%2?[b,a]:[a,b],turn=i%2?'Y':'X',next=i%2?'X':'Y';
      q.send('play_turn_choose',{gameId:g.id,number:i+1});await r.next('game_state',m=>m.state.phase==='answer'&&m.state.turn===turn);
      r.send('play_turn_answer',{gameId:g.id,answer:'Nous aimons passer du temps ensemble.'});await q.next('game_state',m=>m.state.phase==='validate'&&m.state.turn===turn);
      q.send('play_turn_validate',{gameId:g.id,action:'valid',score:i%2?3:4+(i===0?1:0)});
      await r.next('game_state',m=>m.state.phase==='choose'&&m.state.turn===next&&m.state.sagePending);
      await a.next('sage_update');await b.next('sage_update');
   }
   a.send('finish_request',{gameId:g.id,share:true,analysis:true});const pending=(await b.next('game_state',m=>m.state.phase==='finish')).state;assert.equal(pending.finishBy,'X');assert.equal(pending.rate,undefined);
   a.send('finish_accept',{gameId:g.id,finishId:pending.finishId,analysis:true});await a.next('game_error');
   intrus.send('finish_accept',{gameId:g.id,finishId:pending.finishId,analysis:true});await intrus.next('game_error');
   b.send('finish_cancel',{gameId:g.id,finishId:pending.finishId});
   b.send('sync_game',{gameId:g.id,requestId:321});const resumed=(await b.next('game_sync',m=>m.requestId===321)).state;assert.equal(resumed.phase,'choose');assert.equal(resumed.finishBy,undefined);
   a.send('finish_request',{gameId:g.id,share:true,analysis:true});const confirmed=(await b.next('game_state',m=>m.state.phase==='finish'&&m.state.finishId!==pending.finishId)).state;
   b.send('finish_accept',{gameId:g.id,finishId:pending.finishId,analysis:true});await b.next('game_error');
   b.send('finish_accept',{gameId:g.id,finishId:confirmed.finishId,analysis:true});
   const result=(await a.next('game_finished')).result;assert.deepEqual((await b.next('game_finished')).result,result);assert.equal(result.rate,75);assert.equal(result.validated,6);assert.equal(result.analysisPending,true);assert.equal(result.evaluations,undefined);assert.equal(result.notes,undefined);
   const updated=(await a.next('game_result_update')).result;assert.equal(updated.personalized,true);assert.match(updated.comment,/temps ensemble/);assert.match(updated.comment,/Conseil concret/);assert.equal(updated.rate,75);assert.equal(updated.analysisPending,false);
   intrus.send('sync_game',{gameId:g.id,requestId:123});assert.equal((await intrus.next('game_sync',m=>m.requestId===123)).result,undefined);
   b.send('sync_game',{gameId:g.id,requestId:123});assert.deepEqual((await b.next('game_sync',m=>m.requestId===123)).result,updated);
   for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir,built.outputFiles[0].text);
   const recovered=await open();await login(recovered,'TestBilan',bData.pin);const data=(await recovered.next('user_data'));assert.equal(data.games.length,0);assert.deepEqual(data.results[0],updated);
   const ra=await open();await login(ra,'Charles',password);
   ra.send('challenge',{targetName:'TestBilan'});const newCh=(await recovered.next('challenge_received')).challenge;recovered.send('accept_challenge',{id:newCh.id});const next=(await ra.next('game_state')).state;
   ra.send('finish_request',{gameId:next.id,share:true,analysis:true});const small=(await ra.next('game_finished',m=>m.gameId===next.id)).result;assert.equal(small.rate,null);assert.equal(small.reason,'insufficient');assert.equal(small.analysisPending,false);
 }finally{for(const c of clients)c.close();await stop(proc);await rm(dir,{recursive:true,force:true});}
});

test('result page displays a shared percentage and Sage commentary, not individual scores',async()=>{
 const vm=await import('node:vm');const fields=new Map(),views=[];
 const document={getElementById:id=>{if(!fields.has(id))fields.set(id,{style:{},setAttribute(k,v){this[k]=v;}});return fields.get(id);}};
 const context=vm.createContext({document,currentGame:{id:'g'},currentResultId:null,stopTyping:()=>{},clearSync:()=>{},sendPresence:()=>{},showView:v=>views.push(v)});
 vm.runInContext(html.slice(html.indexOf('    function showResult(r)'),html.indexOf('    function leaveGame()')),context);
 vm.runInContext("showResult({id:'g',playerX:'A',playerY:'B',rate:75,validated:6,reason:'shared',comment:'Conseil concret : soyez à l’écoute.'})",context);
 assert.equal(fields.get('result_rate').textContent,'75 %');assert.equal(fields.get('result_fill').style.width,'75%');assert.match(fields.get('result_comment').textContent,/Conseil concret/);assert.equal(views.at(-1),'result_view');
 vm.runInContext("showResult({id:'h',playerX:'A',playerY:'B',rate:null,validated:2,reason:'insufficient',comment:'Bilan bref.'})",context);assert.equal(fields.get('result_meter').hidden,true);assert.match(fields.get('result_explanation').textContent,/trois par joueur/);
});

test('next chooser sees voluntarily shared stars immediately before selecting; legacy or private score is hidden', async()=>{
 const vm=await import('node:vm');const fields=new Map();
 const document={getElementById:id=>{if(!fields.has(id))fields.set(id,{style:{},dataset:{}});return fields.get(id);}};
 const context=vm.createContext({document,currentUser:'B',currentGame:{id:'g',playerX:'A',playerY:'B',turn:'Y',phase:'choose',receivedRating:4},escapeHTML:String,renderSage:()=>{},renderSurprise:()=>{}});
 vm.runInContext(html.slice(html.indexOf('    function renderGame()'),html.indexOf('    function playChoose()')),context);
 vm.runInContext('renderGame()',context);
 const board=fields.get('game_board').innerHTML;
 assert.match(board,/Note reçue : 4 étoiles sur 5/);assert.match(board,/★★★★<span class="rating-empty">★/);
 assert.ok(board.indexOf('received-rating')<board.indexOf('id="game_number"'));
 vm.runInContext("currentUser='A';renderGame()",context);assert.doesNotMatch(fields.get('game_board').innerHTML,/received-rating/);
 vm.runInContext("currentUser='B';currentGame.receivedRating=null;renderGame()",context);assert.doesNotMatch(fields.get('game_board').innerHTML,/received-rating/);
 vm.runInContext("currentGame.phase='validate';currentGame.currentQuestion={question:'Fictif'};currentGame.currentAnswer='Fictif';renderGame()",context);
 assert.match(fields.get('game_board').innerHTML,/id="game_share_rating" checked/);
 assert.match(fields.get('game_board').innerHTML,/Afficher mes étoiles à mon partenaire/);
});
