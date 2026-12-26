// Exercise the actual classic-script handlers without a browser, network or microphone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as view from '../js/supabase/chat-view.js';

const page=readFileSync(new URL('../index.html',import.meta.url),'utf8');
function extract(start,end){
  const a=page.indexOf(start), b=page.indexOf(end,a);
  assert.ok(a>=0 && b>a);
  return page.slice(a,b);
}
function composer(enabled=true){
  const thread=id=>({id,messages:[],status:'ready'});
  const review={actor:'trainer',conversationId:'chat',kind:'checkin',id:'event',title:'День'};
  const input={value:''};
  const sent={id:'m',sender_id:'trainer',kind:'text',body:'Привет',created_at:'2026-01-01T00:00:00Z'};
  const blob=new Blob(['audio'],{type:'audio/mp4'});
  let removed=0;
  const box={
    querySelector:q=>q==='[data-chat-empty]'?{remove(){removed++}}:null,
    insertAdjacentHTML(){},
  };
  const env={
    crypto,clearInterval,setInterval,chatThread:thread('chat'),user:{id:'trainer'},reviewReply:review,
    chatAudio:null,chatUnsubscribe:null,chatInbox:null,
    routeFromHash:()=>({type:'chat-thread',id:env.chatThread.id}),
    uiFlag:name=>name!=='replyRecovery'||enabled,document:{querySelector:()=>null},
    toast(){},avatarHtml:()=>'',esc:s=>String(s).replaceAll('<','&lt;'),
    $:id=>id==='chat-text'?input:box, render(){},
    window:{dbaChatView:view,dbaStartVoiceRecording:async()=>{},
      dbaStopVoiceRecording:async()=>({blob,durationMs:1200}),
      dbaSendChatText:async _args=>sent,dbaSendChatVoice:async _args=>sent},
  };
  const ui=runInNewContext(
    extract('function pendingReply(', 'function replyList(')+
    extract('const replyDrafts=new Map()', 'async function toggleVoicePlay(')+
    '({currentChatDraft,resetChatDrafts,chatThreadView,sendChatText,startChatRecording,cancelChatRecording,'+
    'stopAndSendChatVoice,discardPendingChat,deliverDraft,teardownChatThread,onIncomingChatMessage,clearReviewReply})',env);
  return {env,ui,review,thread,input,sent,blob,removed:()=>removed};
}

test('M10: отдельные черновики по событию, чату и автору, очистка при выходе',()=>{
  const {env,ui,review,thread}=composer();
  const draft=ui.currentChatDraft();
  draft.text='<тест>';
  assert.match(ui.chatThreadView('chat'),/&lt;тест>/);
  env.reviewReply={...review,kind:'workout'};
  assert.equal(ui.currentChatDraft().text,'');
  env.reviewReply={...review,id:'other'};
  assert.equal(ui.currentChatDraft().text,'');
  ui.clearReviewReply();
  assert.equal(ui.currentChatDraft().text,'');
  env.chatThread=thread('other');
  assert.equal(ui.currentChatDraft().text,'');
  env.chatThread=thread('chat');
  env.reviewReply=review;
  env.user.id='other';
  assert.equal(ui.currentChatDraft().text,'');
  env.user.id='trainer';
  assert.equal(ui.currentChatDraft(),draft);
  ui.resetChatDrafts();
  env.chatThread=thread('chat');
  env.reviewReply=review;
  assert.equal(ui.currentChatDraft().text,'');
});

test('M10: отказ микрофона и отмена сохраняют введённую фразу',async()=>{
  const {env,ui}=composer();
  const d=ui.currentChatDraft();
  d.text='Продолжить';
  env.window.dbaStartVoiceRecording=async()=>{throw Error()};
  await ui.startChatRecording();
  assert.equal(d.busy,false);
  env.window.dbaStartVoiceRecording=async()=>{};
  await ui.startChatRecording();
  ui.cancelChatRecording();
  assert.match(ui.chatThreadView('chat'),/Продолжить/);
  assert.equal(d.pending,null);
});

test('M10: повтор записи после сбоя, привязка, защита от двух нажатий и заглушка',async()=>{
  const {env,ui,blob,sent,removed}=composer();
  const d=ui.currentChatDraft();
  let calls=0,first='';
  env.window.dbaSendChatVoice=async args=>{
    calls++;
    assert.equal(args.blob,blob);
    assert.equal(args.review.id,'event');
    if(calls===1){first=args.recovery.id;throw Error()}
    assert.equal(args.recovery.id,first);
    return sent;
  };
  await ui.startChatRecording();
  await ui.stopAndSendChatVoice();
  assert.match(ui.chatThreadView('chat'),/Повторить/);
  await Promise.all([ui.deliverDraft(d),ui.deliverDraft(d)]);
  assert.equal(calls,2);
  assert.equal(d.pending,null);
  assert.equal(removed(),1);
  assert.equal(env.reviewReply,null);
  assert.doesNotMatch(ui.chatThreadView('chat'),/Сообщений пока нет/);
});

test('M10: остановка при уходе сохраняет аудио без автоотправки, удаление освобождает запись',async()=>{
  const {ui,env,blob}=composer();
  const d=ui.currentChatDraft();
  await ui.startChatRecording();
  ui.teardownChatThread();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(d.pending.blob,blob);
  assert.equal(env.chatThread.messages.length,0);
  ui.discardPendingChat();
  assert.equal(d.pending,null);
});

test('M10: повтор текста не стирает следующий ввод, realtime не дублирует сообщение',async()=>{
  const {env,ui,input,sent,removed}=composer();
  const d=ui.currentChatDraft();
  input.value=d.text='Привет';
  env.window.dbaSendChatText=async()=>{throw Error()};
  await ui.sendChatText();
  assert.equal(d.pending.body,'Привет');
  env.window.dbaSendChatText=async args=>{
    assert.equal(args.body,'Привет');
    assert.equal(args.recovery.retry,true);
    ui.onIncomingChatMessage('chat',sent);
    d.text='Продолжение';
    return sent;
  };
  await ui.deliverDraft(d);
  assert.equal(d.pending,null);
  assert.equal(ui.currentChatDraft().text,'Продолжение');
  assert.equal(env.chatThread.messages.length,1);
  assert.equal(removed(),1);
});

test('M10: старое подтверждение после выхода не изменяет новый сеанс',async()=>{
  const {env,ui,input,sent,thread}=composer();
  input.value='Привет';
  env.window.dbaSendChatText=async args=>{
    ui.resetChatDrafts();
    env.chatThread=thread('chat');
    assert.equal(args.recovery.active(),false);
    return sent;
  };
  await ui.sendChatText();
  assert.equal(env.chatThread.messages.length,0);
});

test('M10: без флага остаётся прежняя отправка',async()=>{
  const {env,ui,input,sent}=composer(false);
  input.value='Привет';
  env.window.dbaSendChatText=async args=>{
    assert.equal(args.recovery,undefined);
    return sent;
  };
  await ui.sendChatText();
  assert.equal(ui.currentChatDraft(),null);
  assert.equal(input.value,'');
  assert.equal(env.chatThread.messages.length,1);
});

test('M10: позднее разрешение микрофона после ухода останавливает исходный поток',async()=>{
  const {ui,env,thread}=composer();
  let release=()=>{};
  let stopped=0;
  const permission=new Promise(resolve=>{release=()=>resolve(true)});
  const bridge=readFileSync(new URL('../js/home-supabase.js',import.meta.url),'utf8');
  const recorder=bridge.slice(bridge.indexOf('let chatRecorder = null;'),bridge.indexOf('if (win().dbaAuthFlow',bridge.indexOf('let chatRecorder = null;')));
  class Recorder {
    started=false;
    async start(){await permission;this.started=true}
    cancel(){if(this.started)stopped++}
  }
  runInNewContext(recorder,{win:()=>env.window,dba:{chat:{VoiceRecorder:Recorder}}});
  const d=ui.currentChatDraft();
  const waiting=ui.startChatRecording();
  ui.teardownChatThread();
  env.chatThread=thread('next');
  release();
  await waiting;
  assert.equal(stopped,1);
  assert.equal(d.busy,false);
  assert.equal(ui.currentChatDraft().pending,null);
});

test('M10: сохранённая запись остаётся в первом чате, после выхода очищается',async()=>{
  const {ui,env,thread,review,blob}=composer();
  env.window.dbaSendChatVoice=async()=>{throw Error()};
  await ui.startChatRecording();
  await ui.stopAndSendChatVoice();
  env.chatThread=thread('next');
  assert.equal(ui.currentChatDraft().pending,null);
  env.chatThread=thread('chat');
  assert.equal(ui.currentChatDraft().pending.blob,blob);
  ui.resetChatDrafts();
  env.chatThread=thread('chat');
  env.reviewReply=review;
  assert.equal(ui.currentChatDraft().pending,null);
});
