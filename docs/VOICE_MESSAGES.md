# Voice messages — API contract (DBA-M10)

Voice is a first-class message kind. Everything below runs with the user's own
session (anon/publishable key + JWT); Row Level Security and Storage policies
enforce access. No privileged key is used in the browser.

## Storage

| Item | Value |
|---|---|
| Bucket | `voice-messages` (**private**, created in migration `20261211090200`) |
| Object path | `<conversation_id>/<sender_user_id>/<uuid>.<ext>` |
| Max size | 20 MB (bucket limit + DB check) |
| Formats | `audio/webm`, `audio/ogg`, `audio/mp4`, `audio/x-m4a`, `audio/mpeg`, `audio/aac`, `audio/wav` |
| Upload | allowed if folder 1 is a conversation you participate in **and** folder 2 is your user id |
| Read | any participant of the conversation (via signed URL or download) |
| Delete | the sender (own folder) |

Upload with the **base** content type (strip `;codecs=…`): `js/supabase/voice-utils.js#normalizeAudioMime`.

## Message row (`public.messages`)

| Column | Type | Notes |
|---|---|---|
| `kind` | `'voice'` | also `'text'`, `'system'` (backend only) |
| `voice_storage_path` | text, unique | must start with `<conversation_id>/<sender_id>/` and the object must already exist |
| `voice_duration_ms` | int 1..600000 | required |
| `voice_mime_type` | text | required, see formats |
| `voice_size_bytes` | int 1..20971520 | required |
| `voice_waveform` | smallint[] ≤ 256 | optional peaks 0..100 for the UI |
| `body` | text | optional caption |
| `transcript_status` | `none` / `pending` / `completed` / `failed` | client may set `none` or `pending` only |
| `transcript`, `transcript_language` | text | written by backend (service role) only |
| `deleted_at` | timestamptz | soft delete via `delete_message()` |

## Flows (supabase-js v2)

### Send
```js
import { VoiceRecorder } from './js/supabase/voice-recorder.js';
import { sendVoiceMessage } from './js/supabase/voice-chat.js';

const rec = new VoiceRecorder();
await rec.start();
// ...
const { blob, durationMs, mimeType, waveform } = await rec.stop();
const msg = await sendVoiceMessage(supabase, { conversationId, blob, durationMs, mimeType, waveform, requestTranscript: true });
```
Under the hood: `storage.from('voice-messages').upload(path, blob, { contentType, upsert: false })`
then `from('messages').insert({...}).select().single()`. If the insert fails, the uploaded
object is removed.

### List
```js
const page = await listMessages(supabase, conversationId, { limit: 50 });          // newest first
const older = await listMessages(supabase, conversationId, { before: page.at(-1).created_at });
const unsubscribe = subscribeToConversation(supabase, conversationId, (m) => render(m)); // Realtime INSERTs
```

### Play
```js
const url = await getVoicePlaybackUrl(supabase, message, 300); // signed URL valid 5 min
new Audio(url).play();
```

### Read state
```js
await markConversationRead(supabase, conversationId);   // RPC mark_conversation_read
const counts = await getUnreadCounts(supabase);         // [{ conversation_id, unread_count, unread_voice_count, last_message_at }]
```
Other participants' `conversation_participants.last_read_at` tells the sender whether a
message was read ("read receipts").

### Delete
`deleteMessage(supabase, message)` → RPC `delete_message` (soft delete, clears caption and
transcript) and removes the audio object.

## Equivalent REST calls (PostgREST / Storage API)

```
POST   /storage/v1/object/voice-messages/<conversation_id>/<uid>/<uuid>.webm   (Content-Type: audio/webm)
POST   /rest/v1/messages                                                          (Prefer: return=representation)
GET    /rest/v1/messages?conversation_id=eq.<id>&order=created_at.desc&limit=50
POST   /storage/v1/object/sign/voice-messages/<path>   {"expiresIn":300}
POST   /rest/v1/rpc/mark_conversation_read  {"p_conversation_id":"<id>"}
POST   /rest/v1/rpc/get_unread_counts       {}
POST   /rest/v1/rpc/start_direct_conversation {"p_other_user_id":"<uid>"}
```
All requests carry `apikey: <anon/publishable key>` and `Authorization: Bearer <user JWT>`.

## Transcription worker (backend, not deployed yet)

1. Select `messages` where `transcript_status = 'pending'` (index `messages_transcript_pending_idx`).
2. Download the object with the **service role** (server-side secret store only).
3. Update `transcript`, `transcript_language`, `transcript_status = 'completed' | 'failed'`.

Clients cannot write transcripts (column grants + trigger).
