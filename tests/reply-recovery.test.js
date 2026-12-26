import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendTextMessage, sendVoiceMessage } from '../js/supabase/voice-chat.js';

const actor = '00000000-0000-4000-8000-000000000001';
const conversationId = '00000000-0000-4000-8000-000000000002';
const id = '00000000-0000-4000-8000-000000000003';
const review = {kind:'checkin', id:'event'};
function fake() {
  const files = new Set(), rows = new Map();
  const sb = {
    auth:{getUser:async()=>({data:{user:{id:actor}}})},
    storage:{from:()=>({
      upload:async path=>{
        if(files.has(path))return {error:{statusCode:'409',error:'Duplicate'}};
        files.add(path);
        return {error:null};
      },
      remove:async paths=>paths.forEach(path=>files.delete(path)),
    })},
    from:()=>({
      insert:row=>({select:()=>({single:async()=>{
        if(rows.has(row.id))return {error:{code:'23505'}};
        rows.set(row.id,{...row,sender_id:actor});
        return {error:{code:'',message:'подтверждение потеряно'}};
      }})}),
      select(){return this},eq(){return this},
      maybeSingle:async()=>({data:rows.get(id)??null,error:null}),
    }),
  };
  return {sb,files,rows};
}
for(const voice of [false,true]){
  test('M10: потерян ответ сервера, повтор с тем же ID — '+(voice?'голос':'текст'),async()=>{
    const {sb,files,rows}=fake();
    const recovery={id,actor,retry:false};
    const send=()=>voice?sendVoiceMessage(sb,{conversationId,review,recovery,blob:{size:20,type:'audio/mp4'},durationMs:1000})
      :sendTextMessage(sb,{conversationId,review,recovery,body:'Ответ'});
    await assert.rejects(send);
    recovery.retry=true;
    assert.equal((await send()).id,id);
    assert.equal(rows.size,1);
    assert.equal(rows.get(id).review_checkin_id,review.id);
    assert.equal(files.size,voice?1:0);
    if(voice)assert.ok(files.has(rows.get(id).voice_storage_path));
    rows.get(id).conversation_id='another';
    await assert.rejects(send);
  });
}
test('M10: потеря подтверждения загрузки не создаёт второй аудиофайл', async()=>{
  const {sb,files,rows}=fake();
  const args={conversationId,review,recovery:{id,actor,retry:true},blob:{size:20,type:'audio/mp4'},durationMs:1000};
  files.add(conversationId+'/'+actor+'/'+id+'.m4a');
  await assert.rejects(sendVoiceMessage(sb,args));
  assert.equal(files.size,1);
  assert.equal(rows.size,1);
  assert.equal((await sendVoiceMessage(sb,args)).id,id);
});
test('M10: после смены пользователя нет отправки',async()=>{
  const {sb,files,rows}=fake();
  const args={conversationId,recovery:{id,actor:'other',retry:true}};
  await assert.rejects(sendTextMessage(sb,{...args,body:'Ответ'}));
  await assert.rejects(sendVoiceMessage(sb,{...args,blob:{size:20,type:'audio/mp4'},durationMs:1000}));
  assert.equal(rows.size+files.size,0);
});
