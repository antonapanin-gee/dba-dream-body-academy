import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../index.html');
const source = html.slice(html.indexOf('const assignmentDrafts='), html.indexOf('function backToAssignFlow('));

function screen(enabled = true) {
  const templates = [{id:'first',title:'Первая'}, {id:'second',title:'Вторая'}];
  const inputs = {assignTpl:{value:'second'},assignDate:{value:'2027-01-09'}};
  const clients = ['A','B'].map(id=>({client:{id,full_name:'Клиент '+id},status:'active'}));
  const ctx = {
    user:{id:'trainer'},trainerData:{status:'ready',clients},assignUi:{},calUi:{},traineeProgress:{},
    routeFromHash:()=>({type:'trainee-assign',id:ctx.assignUi.id}),
    render:()=>{},toast:()=>{},navigate:path=>ctx.path=path,path:'',
    uiFlag:key=>enabled && key==='assignmentRecovery',esc:String,$:id=>inputs[id],
    window:{dbaAssignTemplate:async args=>{ctx.sent.push(JSON.stringify(args))},
      dbaHasAssignment:async ()=>false},
    sent:/** @type {string[]} */ ([]),
  };
  const api=vm.runInNewContext(source+'\n({traineeAssignView,submitAssignWorkout,rememberAssignment,resetAssignmentRecovery})',ctx);
  function open(id='A',day='') {
    ctx.assignUi={id,status:'ready',templates};
    return api.traineeAssignView(id,day);
  }
  open();
  return {ctx,open,api,inputs,submit:()=>api.submitAssignWorkout('A'),view:()=>api.traineeAssignView('A')};
}

test('M06: recipient, template and date survive redraw and retry after failed write', async ()=>{
  const {ctx,api,view,submit}=screen();
  api.rememberAssignment();
  assert.match(view(),/value="second" selected/);
  const send=ctx.window.dbaAssignTemplate;
  ctx.window.dbaAssignTemplate=async ()=>{throw Error('offline')};
  await submit();
  assert.match(view(),/Клиент A/);
  assert.match(view(),/value="second" selected/);
  assert.match(view(),/2027-01-09/);
  assert.match(view(),/role="alert"/);
  ctx.window.dbaAssignTemplate=send;
  let checks=0;
  ctx.window.dbaHasAssignment=async ()=>{checks++;return false};
  await submit();
  assert.equal(checks,1);
  assert.deepEqual(ctx.sent.map(row=>JSON.parse(row)),[{clientId:'A',templateId:'second',scheduledOn:'2027-01-09'}]);
  assert.equal(ctx.path,'/trainees/A');
});

test('M06: double submit, lost reply and failed verification do not send twice',async ()=>{
  const {ctx,submit,view}=screen();
  let writes=0;
  ctx.window.dbaAssignTemplate=async ()=>{writes++;throw Error('timeout')};
  const pending=submit();
  assert.match(view(),/disabled/);
  await Promise.all([pending,submit()]);
  ctx.window.dbaHasAssignment=async ()=>{throw Error('offline')};
  await submit();
  assert.match(view(),/Не удалось проверить/);
  ctx.window.dbaHasAssignment=async ()=>true;
  await submit();
  assert.match(view(),/уже есть/);
  assert.equal(writes,1);
  assert.equal(ctx.path,'');
});

test('M06: isolate clients and calendar dates, clear drafts on session change',async ()=>{
  const {api,open}=screen();
  api.rememberAssignment();
  assert.doesNotMatch(open('B'),/second" selected|Клиент A/);
  assert.match(open('A'),/second" selected/);
  assert.match(open('A','2027-02-02'),/value="2027-02-02"/);
  api.rememberAssignment();
  api.resetAssignmentRecovery();
  assert.doesNotMatch(open('A','2027-02-02'),/second" selected/);
  assert.match(html,/function logout\(\).*resetAssignmentRecovery/);
  assert.match(html,/function dbaSetSessionUser\(p\)\{\s+if[^\n]+resetAssignmentRecovery/);
});

test('M06: pending reply cannot navigate a different client or session',async ()=>{
  for(const reset of [false,true]){
    const {ctx,open,submit,api}=screen();
    const pending=submit();
    if(reset)api.resetAssignmentRecovery();
    open(reset?'A':'B');
    await pending;
    assert.equal(ctx.path,'');
    assert.equal(ctx.assignUi.id,reset?'A':'B');
  }
});

test('M06: disabled flag keeps previous screen and assignment',async ()=>{
  const {ctx,view,submit}=screen(false);
  assert.doesNotMatch(view(),/data-assign-recipient|rememberAssignment/);
  await submit();
  assert.equal(ctx.sent.length,1);
  assert.equal(ctx.path,'/trainees/A');
});

test('M06: retry checks matching independent sessions and refuses unreadable response',async ()=>{
  const bridge=read('../js/home-supabase.js');
  const calls=[];
  const query={select:()=>query,eq:(key,value)=>{calls.push([key,value]);return query},
    is:(key,value)=>{calls.push([key,value]);return query},neq:(key,value)=>{calls.push([key,value]);return query},
    limit:()=>({data:/** @type {Array<{id:string}> | null} */ ([{id:'session'}])})};
  const target={};
  vm.runInNewContext(bridge.slice(bridge.indexOf('win().dbaHasAssignment ='),bridge.indexOf('win().dbaAssignTemplate =')),
    {win:()=>target,dba:{supabase:{from:()=>query}}});
  const check=target.dbaHasAssignment;
  const args={trainerId:'T',clientId:'A',templateId:'X',scheduledOn:'2027-02-02'};
  assert.equal(await check(args),true);
  assert.deepEqual(calls,[['trainer_id','T'],['client_id','A'],['template_id','X'],['scheduled_on','2027-02-02'],['plan_id',null],['status','cancelled']]);
  query.limit=()=>({data:null});
  await assert.rejects(check(args));
});

test('M06: leaving during verification prevents the deferred retry',async ()=>{
  const {ctx,submit,open}=screen();
  const send=ctx.window.dbaAssignTemplate;
  ctx.window.dbaAssignTemplate=async ()=>{throw Error('timeout')};
  await submit();
  ctx.window.dbaAssignTemplate=send;
  const retry=submit();
  open('B');
  await retry;
  assert.equal(ctx.sent.length,0);
  assert.equal(ctx.path,'');
});

test('M06: removed template cannot silently become the first template',async ()=>{
  const {ctx,api,submit,view}=screen();
  api.rememberAssignment();
  ctx.assignUi.templates.pop();
  assert.match(view(),/Выберите доступную тренировку/);
  await submit();
  assert.equal(ctx.sent.length,0);
});
