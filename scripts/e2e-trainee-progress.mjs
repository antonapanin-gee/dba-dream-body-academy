// End-to-end trainee-card test against the hosted Supabase project
// (step C of the client-card plan, the owner's scenario):
//
//   trainer + client (temporary users) -> link accepted -> client saves a
//   PARTIALLY filled questionnaire (no weight) -> trainer creates a workout
//   and assigns it FROM the card flow -> client completes it with weights
//   -> the trainer's progress payload shows: the session under «Выполненные»,
//   week tonnage > 0, a working-weight point, streak = 1, the week strip
//   updated. A second client with no workouts returns empty sections, not
//   an error.
//
// Uses the app's own modules with the PUBLIC key for everything a browser
// does; the admin key only creates the pre-confirmed test users and deletes
// them afterwards. Test addresses are dba-e2e-test+...@example.com.
//
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (CI only, masked).
// Prints only pass/fail lines. Exit code 1 on failure.
import { randomBytes } from 'node:crypto';
import { createDbaClient } from '../js/supabase/client.js';
import { createClient } from '@supabase/supabase-js';
import { signIn, signOut } from '../js/supabase/auth.js';
import { requestTrainerClient, respondTrainerClient } from '../js/supabase/accounts.js';
import { saveMyIntake } from '../js/supabase/intake.js';
import { createWorkoutTemplate, listExercises, listSessions } from '../js/supabase/workouts.js';
import { assignTemplate } from '../js/supabase/trainee-assign.js';
import { logSet, completeSession } from '../js/supabase/workouts.js';
import { getTraineeProgress } from '../js/supabase/trainee-progress.js';
import { verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
if (!url || !anonKey || !adminKey) {
  console.error('SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_ADMIN_KEY are required');
  process.exit(2);
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const runId = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const password = `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
const createdUserIds = [];

async function createUser(email, role, name) {
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: role, full_name: name } }),
  });
  const body = await res.json();
  if (!body?.id) throw new Error(`cannot create ${email}: ${JSON.stringify(body).slice(0, 200)}`);
  createdUserIds.push(body.id);
  return body.id;
}

async function deleteUser(id) {
  await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders }).catch(() => {});
}

const sb = () => createDbaClient({ createClient });

try {
  const trainerId = await createUser(`dba-e2e-test+card-trainer-${runId}@example.com`, 'trainer', 'E2E Тренер Карточки');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  const clientId = await createUser(`dba-e2e-test+card-client-${runId}@example.com`, 'client', 'E2E Клиент Карточки');
  const emptyId = await createUser(`dba-e2e-test+card-empty-${runId}@example.com`, 'client', 'E2E Клиент Пустой');
  check('temporary users created', true);

  // Trainer -> link requests.
  let client = sb();
  await signIn(client, { email: `dba-e2e-test+card-trainer-${runId}@example.com`, password });
  const link1 = await requestTrainerClient(client, { trainerId, clientId });
  const link2 = await requestTrainerClient(client, { trainerId, clientId: emptyId });
  await signOut(client);

  // Client accepts; saves a PARTIAL questionnaire (goal only, no weight).
  client = sb();
  await signIn(client, { email: `dba-e2e-test+card-client-${runId}@example.com`, password });
  await respondTrainerClient(client, link1.id, true);
  await saveMyIntake(client, { goal_code: 'weight_loss', workouts_per_week: 3 });
  await signOut(client);

  // Empty client accepts too.
  client = sb();
  await signIn(client, { email: `dba-e2e-test+card-empty-${runId}@example.com`, password });
  await respondTrainerClient(client, link2.id, true);
  await signOut(client);

  // Trainer: template from a catalogue exercise + assignment from the card flow.
  client = sb();
  await signIn(client, { email: `dba-e2e-test+card-trainer-${runId}@example.com`, password });
  const [exercise] = await listExercises(client, '', { limit: 1 });
  check('catalogue exercise available', !!exercise?.id);
  const template = await createWorkoutTemplate(client, {
    title: `E2E тренировка ${runId}`,
    exercises: [{ exercise_id: exercise.id, target_sets: 2, target_reps: 10, target_weight_kg: 50 }],
  });
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const sessionId = await assignTemplate(client, { templateId: template.id, clientId, scheduledOn: today });
  check('workout assigned from the card flow', !!sessionId);

  let progress = await getTraineeProgress(client, clientId);
  check('before completion: session is upcoming', progress.upcoming.some((s) => s.id === sessionId));
  check('before completion: nothing recent, streak 0', progress.recent.length === 0 && progress.streak_weeks === 0);
  check('partial questionnaire: no weight points, no error', progress.weight.length === 0);
  await signOut(client);

  // Client completes the workout with weights: 10x50 and 8x60.
  client = sb();
  await signIn(client, { email: `dba-e2e-test+card-client-${runId}@example.com`, password });
  const [session] = await listSessions(client, clientId);
  const sets = session.session_exercises.flatMap((se) => se.session_sets);
  await logSet(client, { ...sets[0], reps: 10, weight_kg: 50, is_completed: true });
  await logSet(client, { ...sets[1], reps: 8, weight_kg: 60, is_completed: true });
  await completeSession(client, sessionId, { perceivedEffort: 7 });
  await signOut(client);

  // Trainer: the card payload now shows the result.
  client = sb();
  await signIn(client, { email: `dba-e2e-test+card-trainer-${runId}@example.com`, password });
  progress = await getTraineeProgress(client, clientId);
  const done = progress.recent.find((s) => s.id === sessionId);
  check('completed session listed as recent with RPE', !!done && done.perceived_effort === 7);
  const tonnage = progress.weeks.reduce((sum, w) => sum + Number(w.tonnage_kg || 0), 0);
  check('week tonnage = 10x50 + 8x60 = 980', tonnage === 980, `got ${tonnage}`);
  const points = progress.working_weights.exercises.flatMap((e) => e.points);
  check('working weight point at 60 kg', points.some((p) => Number(p.max_weight_kg) === 60));
  check('streak is 1', progress.streak_weeks === 1, `got ${progress.streak_weeks}`);
  const completedInStrip = progress.weeks.reduce((sum, w) => sum + Number(w.completed || 0), 0);
  check('week strip counts the completion', completedInStrip === 1);

  // The empty client: sections exist and are empty — the card shows plaques.
  const empty = await getTraineeProgress(client, emptyId);
  check('empty client: no sessions, no weight, streak 0',
    empty.upcoming.length === 0 && empty.recent.length === 0 && empty.weight.length === 0 && empty.streak_weeks === 0);
  await signOut(client);
} catch (err) {
  check(`e2e run completed without exceptions (${err?.message || err})`, false);
} finally {
  for (const id of createdUserIds) await deleteUser(id);
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll trainee-progress e2e checks passed');
process.exit(failed ? 1 : 0);
