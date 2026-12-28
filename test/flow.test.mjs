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
let mf;
async function start(dir) {
  mf=new Miniflare({host:'127.0.0.1',port:0,enableDevRegistry:false,telemetry:{enabled:false},resourcePersistencePath:dir,
    workers:[{config:{name:'game',compatibilityDate:'2026-12-01',
      manifest:{mainModule:'worker.js',modules:{'worker.js':{type:'esm',contents:bundle.outputFiles[0].text}}},
      env:{GAME:{type:'durable-object',worker:'game',exportName:'GameHub'},ADMIN_NAME:{type:'text',value:'Charles'},
        ADMIN_PASSWORD:{type:'text',value:password},ASSETS:{type:'fetcher',handler:()=>new Response(html,{headers:{'Content-Type':'text/html'}})}},
      exports:{GameHub:{type:'durable-object',storage:'sqlite'}}}}]});
  await mf.ready;return mf;
}
const request=path=>mf.dispatchFetch(url+path);
async function stop(child){if(child)await child.dispose();}
async function client() {
  const response=await mf.dispatchFetch(url+'/ws',{headers:{Upgrade:'websocket'}});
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
    const creds={};
    for(const name of ['TestAlice','TestBob','TestIntrus']) {
      const c=await client();clients.push(c);c.send('request_account',{name,phone:'000000000'});
      await c.next('request_success');const r=await admin.next('admin_update',m=>m.pendingRequests.some(r=>r.name===name));
      admin.send('admin_approve',{id:r.pendingRequests.find(r=>r.name===name).id});
      creds[name]=(await admin.next('admin_password_show',m=>m.name===name)).password;
      await login(c,name,creds[name]);
    }
    const [_,alice,bob,intrus]=clients;
    alice.send('challenge',{targetName:'TestBob'});
    const ch=(await bob.next('challenge_received')).challenge;
    intrus.send('accept_challenge',{id:ch.id});await intrus.next('error');
    bob.send('accept_challenge',{id:ch.id});
    const game=(await alice.next('game_state')).state;
    assert.equal((await bob.next('game_state')).state.id,game.id);
    intrus.send('leave_game',{gameId:game.id});await intrus.next('game_error');
    bob.send('play_turn_choose',{gameId:game.id,number:2});await bob.next('game_error');
    alice.send('play_turn_choose',{gameId:game.id,number:2});
    const question=(await bob.next('game_state',m=>m.state.phase==='answer')).state.currentQuestion;
    alice.send('play_turn_answer',{gameId:game.id,answer:'Faux'});await alice.next('game_error');
    bob.send('play_turn_answer',{gameId:game.id,answer:'Réponse fictive'});
    assert.equal((await alice.next('game_state',m=>m.state.phase==='validate')).state.currentAnswer,'Réponse fictive');
    alice.send('play_turn_validate',{gameId:game.id,action:'details'});
    await bob.next('game_state',m=>m.state.phase==='answer');
    bob.send('play_turn_answer',{gameId:game.id,answer:'Réponse fictive détaillée'});
    await alice.next('game_state',m=>m.state.currentAnswer==='Réponse fictive détaillée');
    alice.send('play_turn_validate',{gameId:game.id,action:'valid'});
    const turn=(await bob.next('game_state',m=>m.state.phase==='choose')).state;
    assert.equal(turn.turn,'Y');assert.deepEqual(turn.usedQuestionIds,[question.id]);
    for(const c of clients)c.close();clients=[];await stop(proc);proc=await start(dir);
    const re=await client();clients.push(re);await login(re,'TestBob',creds.TestBob);
    const resumed=await re.next('user_data');assert.equal(resumed.games[0].id,game.id);assert.equal(resumed.games[0].turn,'Y');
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
