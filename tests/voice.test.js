import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVoicePath, normalizeAudioMime, validateVoiceRecording, computeWaveform, formatDuration } from '../js/supabase/voice-utils.js';
import { sendVoiceMessage, getVoicePlaybackUrl, listConversations, markConversationRead, deleteMessage } from '../js/supabase/voice-chat.js';
import { createFakeSupabase } from './fake-supabase.js';

const CONV = '11111111-2222-4333-8444-555555555555';
const ME = '00000000-0000-0000-0000-0000000000aa';

test('normalizeAudioMime strips codecs and rejects non-audio', () => {
  assert.equal(normalizeAudioMime('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMime('AUDIO/MP4'), 'audio/mp4');
  assert.throws(() => normalizeAudioMime('video/mp4'), /Unsupported/);
});

test('buildVoicePath follows <conversation>/<sender>/<file>', () => {
  const p = buildVoicePath({ conversationId: CONV, senderId: ME, mimeType: 'audio/ogg;codecs=opus', id: 'abc' });
  assert.equal(p, `${CONV}/${ME}/abc.ogg`);
  assert.throws(() => buildVoicePath({ conversationId: '../x', senderId: ME, mimeType: 'audio/webm' }), /uuid/);
});

test('validateVoiceRecording enforces size and duration', () => {
  assert.deepEqual(validateVoiceRecording({ size: 1000, type: 'audio/webm;codecs=opus' }, { durationMs: 1500.4 }),
    { mimeType: 'audio/webm', durationMs: 1500, sizeBytes: 1000 });
  assert.throws(() => validateVoiceRecording({ size: 0 }, { durationMs: 1, mimeType: 'audio/webm' }), /empty/);
  assert.throws(() => validateVoiceRecording({ size: 21 * 1024 * 1024 }, { durationMs: 1, mimeType: 'audio/webm' }), /20 MB/);
  assert.throws(() => validateVoiceRecording({ size: 10 }, { durationMs: 11 * 60 * 1000, mimeType: 'audio/webm' }), /10 minutes/);
});

test('computeWaveform normalises peaks to 0..100', () => {
  const w = computeWaveform([0, 0.5, -1, 0.25], 4);
  assert.deepEqual(w, [0, 50, 100, 25]);
  assert.equal(computeWaveform([], 8).length, 8);
  assert.equal(formatDuration(65_400), '1:05');
});

test('sendVoiceMessage uploads to private bucket then inserts metadata', async () => {
  const sb = createFakeSupabase({ results: { 'from:messages': { data: { id: 'm1', kind: 'voice' }, error: null } } });
  const msg = await sendVoiceMessage(sb, {
    conversationId: CONV, blob: { size: 4096, type: 'audio/webm;codecs=opus' }, durationMs: 3200,
    waveform: [1.2, 50], requestTranscript: true,
  });
  assert.equal(msg.id, 'm1');
  const upload = sb.calls.find((c) => c.type === 'storage' && c.op === 'upload');
  assert.equal(upload.bucket, 'voice-messages');
  assert.match(upload.args[0], new RegExp(`^${CONV}/${ME}/[0-9a-f-]{36}\\.webm$`));
  assert.equal(upload.args[2].contentType, 'audio/webm');
  assert.equal(upload.args[2].upsert, false);
  const insert = sb.calls.find((c) => c.type === 'from' && c.table === 'messages').chain.find(([op]) => op === 'insert')[1];
  assert.equal(insert.kind, 'voice');
  assert.equal(insert.voice_storage_path, upload.args[0]);
  assert.equal(insert.voice_duration_ms, 3200);
  assert.equal(insert.voice_size_bytes, 4096);
  assert.equal(insert.voice_mime_type, 'audio/webm');
  assert.deepEqual(insert.voice_waveform, [1, 50]);
  assert.equal(insert.transcript_status, 'pending');
});

test('sendVoiceMessage removes the uploaded object if the insert fails', async () => {
  const sb = createFakeSupabase({ results: { 'from:messages': { data: null, error: { message: 'rls' } } } });
  await assert.rejects(sendVoiceMessage(sb, { conversationId: CONV, blob: { size: 10, type: 'audio/mp4' }, durationMs: 900 }), /rls/);
  const ops = sb.calls.filter((c) => c.type === 'storage').map((c) => c.op);
  assert.deepEqual(ops, ['upload', 'remove']);
});

test('sendVoiceMessage stops when the upload fails', async () => {
  const sb = createFakeSupabase({ results: { 'storage:upload': { data: null, error: { message: 'denied' } } } });
  await assert.rejects(sendVoiceMessage(sb, { conversationId: CONV, blob: { size: 10, type: 'audio/mp4' }, durationMs: 900 }), /upload failed/);
  assert.equal(sb.calls.filter((c) => c.type === 'from').length, 0);
});

test('getVoicePlaybackUrl creates a short-lived signed URL', async () => {
  const sb = createFakeSupabase({ results: { 'storage:createSignedUrl': { data: { signedUrl: 'https://signed' }, error: null } } });
  const url = await getVoicePlaybackUrl(sb, { voice_storage_path: `${CONV}/${ME}/a.webm` }, 120);
  assert.equal(url, 'https://signed');
  const call = sb.calls.find((c) => c.op === 'createSignedUrl');
  assert.deepEqual(call.args, [`${CONV}/${ME}/a.webm`, 120]);
  await assert.rejects(getVoicePlaybackUrl(sb, { voice_storage_path: null }), /Not a voice/);
});

test('listConversations merges unread counters', async () => {
  const sb = createFakeSupabase({ results: {
    'from:conversations': { data: [{ id: 'c1' }, { id: 'c2' }], error: null },
    'rpc:get_unread_counts': { data: [{ conversation_id: 'c1', unread_count: '3', unread_voice_count: '2' }], error: null },
  } });
  const list = await listConversations(sb);
  assert.deepEqual(list.map((c) => [c.id, c.unread_count, c.unread_voice_count]), [['c1', 3, 2], ['c2', 0, 0]]);
});

test('markConversationRead and deleteMessage call RPCs', async () => {
  const sb = createFakeSupabase();
  await markConversationRead(sb, CONV);
  await deleteMessage(sb, { id: 'm1', voice_storage_path: `${CONV}/${ME}/a.webm` });
  assert.deepEqual(sb.calls.filter((c) => c.type === 'rpc').map((c) => c.fn), ['mark_conversation_read', 'delete_message']);
  assert.ok(sb.calls.some((c) => c.op === 'remove'));
});
test('M20: one audio upload attaches to one check-in',async()=>{
 const sb=createFakeSupabase({results:{'from:messages':{data:{id:'m1'},error:null}}});
 await sendVoiceMessage(sb,{conversationId:CONV,blob:{size:30,type:'audio/mp4'},durationMs:900,review:{kind:'checkin',id:'result'}});
 assert.equal(sb.calls.filter(c=>c.type==='storage'&&c.op==='upload').length,1);
 const insert=sb.calls.find(c=>c.type==='from'&&c.table==='messages').chain.find(([op])=>op==='insert')[1];
 assert.equal(insert.review_checkin_id,'result');
 assert.equal(insert.review_workout_id,undefined);
});
