import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptClientInvite, acceptPendingInvitations, getClientInviteLink, listMyClientInvitations, listMyClients,
  listPendingInvitations, sendClientInvite,
} from '../js/supabase/accounts.js';
import { createFakeSupabase } from './fake-supabase.js';

function fakeClient(result) {
  const calls = [];
  return {
    calls,
    functions: {
      async invoke(name, options) {
        calls.push({ name, options });
        return result;
      },
    },
  };
}

test('sendClientInvite invokes the send-invite Edge Function', async () => {
  const result = { data: { invite_url: 'https://dba.geepix.art/?invite=token' }, error: null };
  const client = fakeClient(result);
  assert.deepEqual(await sendClientInvite(client, 'client@example.com'), result.data);
  assert.deepEqual(client.calls, [{
    name: 'send-invite',
    options: { body: { email: 'client@example.com' } },
  }]);
});

test('getClientInviteLink uses send-invite without a resend request', async () => {
  const result = { data: { invite_url: 'https://dba.geepix.art/?invite=token' }, error: null };
  const client = fakeClient(result);
  assert.deepEqual(await getClientInviteLink(client, 'invitation-id'), result.data);
  assert.deepEqual(client.calls, [{
    name: 'send-invite',
    options: { body: { action: 'copy-link', invitation_id: 'invitation-id' } },
  }]);
});

test('listMyClients reads active trainer-client links with client profiles', async () => {
  const client = createFakeSupabase({ results: { 'from:trainer_clients': { data: [], error: null } } });
  assert.deepEqual(await listMyClients(client), []);
  assert.deepEqual(client.calls.find((call) => call.table === 'trainer_clients').chain, [
    ['select', 'id, status, started_at, client:profiles!trainer_clients_client_id_fkey(id, full_name, avatar_url)'],
    ['eq', 'trainer_id', '00000000-0000-0000-0000-0000000000aa'],
    ['eq', 'status', 'active'],
    ['order', 'started_at', { ascending: false }],
  ]);
});

test('listMyClientInvitations selects pending metadata without token fields', async () => {
  const client = createFakeSupabase({ results: { 'from:client_invitations': { data: [], error: null } } });
  assert.deepEqual(await listMyClientInvitations(client), []);
  const query = client.calls.find((call) => call.table === 'client_invitations').chain;
  assert.match(query[0][1], /link_available/);
  assert.doesNotMatch(query[0][1], /token_hash|token_ciphertext|token_iv/);
  assert.deepEqual(query.slice(1, 3), [
    ['eq', 'invited_by', '00000000-0000-0000-0000-0000000000aa'],
    ['eq', 'status', 'pending'],
  ]);
});

test('acceptClientInvite forwards token acceptance details', async () => {
  const client = fakeClient({ data: { status: 'accepted' }, error: null });
  const invitation = { token: 'a'.repeat(64), email: 'client@example.com', password: 'pass1234' };
  assert.deepEqual(await acceptClientInvite(client, invitation), { status: 'accepted' });
  assert.deepEqual(client.calls, [{
    name: 'accept-invite',
    options: { body: invitation },
  }]);
});

test('Edge Function errors are surfaced to the UI', async () => {
  const response = new Response(JSON.stringify({ error: 'This invitation has expired' }), { status: 410 });
  const client = fakeClient({
    data: null,
    error: Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: response }),
  });
  await assert.rejects(
    acceptClientInvite(client, { token: 'a'.repeat(64) }),
    /This invitation has expired/,
  );
});

test('listPendingInvitations / acceptPendingInvitations call accept-invite without a token', async () => {
  const listed = fakeClient({ data: { eligible: true, invitations: [], expired: 0 }, error: null });
  assert.deepEqual(await listPendingInvitations(listed), { eligible: true, invitations: [], expired: 0 });
  assert.deepEqual(listed.calls, [{ name: 'accept-invite', options: { body: { action: 'list-pending' } } }]);

  const accepted = fakeClient({ data: { status: 'accepted', accepted: [{ trainer_name: 'Данил' }], expired: 0, failed: 0 }, error: null });
  assert.equal((await acceptPendingInvitations(accepted)).status, 'accepted');
  assert.deepEqual(accepted.calls, [{ name: 'accept-invite', options: { body: { action: 'accept-pending' } } }]);
});
