import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptPendingInvitations, loadPendingInvitations, pendingInvitationsGate,
} from '../supabase/functions/_shared/pending-invitations.js';
import { createFakeSupabase } from './fake-supabase.js';

const NOW = new Date('2026-12-15T12:00:00Z');
const rows = [
  { id: 'i1', invited_by: 't1', token_hash: 'a'.repeat(64), expires_at: '2026-12-20T12:00:00Z' },
  { id: 'i2', invited_by: 't2', token_hash: 'b'.repeat(64), expires_at: '2026-12-14T12:00:00Z' },
];
const trainers = [{ id: 't1', full_name: 'Данил' }, { id: 't2', full_name: '' }];

/** @param {Record<string, any>} results */
const service = (results) => createFakeSupabase({ results });

test('pendingInvitationsGate requires a session, a confirmed e-mail and a client account', async () => {
  const client = service({ 'from:profiles': { data: { account_role: 'client' }, error: null } });
  assert.equal((await pendingInvitationsGate(client, null))?.status, 401);
  assert.equal((await pendingInvitationsGate(client, { id: 'u', email: 'c@example.com', email_confirmed_at: null }))?.status, 403);
  assert.equal(await pendingInvitationsGate(client, { id: 'u', email: 'c@example.com', email_confirmed_at: '2026-12-15T10:00:00Z' }), null);

  const trainer = service({ 'from:profiles': { data: { account_role: 'trainer' }, error: null } });
  const denied = await pendingInvitationsGate(trainer, { id: 'u', email: 't@example.com', email_confirmed_at: '2026-12-15T10:00:00Z' });
  assert.equal(denied?.status, 403);
  assert.match(denied?.error || '', /аккаунт клиента/);
});

test('loadPendingInvitations selects by verified e-mail and splits off expired rows', async () => {
  const client = service({
    'from:client_invitations': { data: rows, error: null },
    'from:profiles': { data: trainers, error: null },
  });
  const result = await loadPendingInvitations(client, 'Client@Example.com', NOW);
  assert.deepEqual(result.invitations, [{ id: 'i1', trainer_name: 'Данил', expires_at: '2026-12-20T12:00:00Z' }]);
  assert.equal(result.expired, 1);
  const query = client.calls.find((c) => c.table === 'client_invitations').chain;
  assert.deepEqual(query.slice(1, 3), [['eq', 'email', 'client@example.com'], ['eq', 'status', 'pending']]);
  assert.doesNotMatch(JSON.stringify(result.invitations), /token_hash|aaaa/);
});

test('acceptPendingInvitations runs accept_client_invitation for every pending row and tallies results', async () => {
  const client = service({
    'from:client_invitations': { data: rows, error: null },
    'from:profiles': { data: trainers, error: null },
    'rpc:accept_client_invitation': [
      { data: { status: 'accepted', trainer_client_id: 'tc1' }, error: null },
      { data: { status: 'expired' }, error: null },
    ],
  });
  const result = await acceptPendingInvitations(client, { id: 'u1', email: 'Client@Example.com' }, NOW);
  assert.deepEqual(result, {
    accepted: [{ invitation_id: 'i1', trainer_name: 'Данил', trainer_client_id: 'tc1' }],
    expired: 1,
    failed: 0,
  });
  const rpcCalls = client.calls.filter((c) => c.type === 'rpc');
  assert.deepEqual(rpcCalls.map((c) => c.args), [
    { p_token_hash: 'a'.repeat(64), p_client_id: 'u1', p_client_email: 'client@example.com' },
    { p_token_hash: 'b'.repeat(64), p_client_id: 'u1', p_client_email: 'client@example.com' },
  ]);
});

test('acceptPendingInvitations counts RPC errors and invalid results as failures', async () => {
  const client = service({
    'from:client_invitations': { data: rows, error: null },
    'from:profiles': { data: trainers, error: null },
    'rpc:accept_client_invitation': [
      { data: null, error: { message: 'boom' } },
      { data: { status: 'invalid' }, error: null },
    ],
  });
  const result = await acceptPendingInvitations(client, { id: 'u1', email: 'c@example.com' }, NOW);
  assert.deepEqual(result, { accepted: [], expired: 0, failed: 2 });
});
