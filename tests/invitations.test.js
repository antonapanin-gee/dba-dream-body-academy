import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptClientInvite, sendClientInvite } from '../js/supabase/accounts.js';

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
