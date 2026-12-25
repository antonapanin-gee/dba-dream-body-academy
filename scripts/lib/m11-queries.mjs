import { requireOk } from './m11-supervisor.mjs';

export function uuid(value) {
  requireOk(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value));
  return "'"+value+"'::uuid";
}

export function stateQuery(link) {
  const expected = link ? 'array['+uuid(link)+']' : 'array[]::uuid[]';
  return `select s.enabled, s.waitlist_enabled as waitlist, s.revision, r.mode,
    (r.links = ${expected} and cardinality(r.links)=1) as exact
    from private.booking_settings s join private.rollout_revisions r
    on r.feature='selfBooking' and r.revision=s.revision where s.singleton`;
}

export function bookingQuery({session,packageId}, slot) {
  return `select count(*)=1 and bool_and(w.id=${uuid(session)} and w.status='planned'
    and p.sessions_used=0 and b.id is not distinct from ${slot===null?'null':uuid(slot)}) as ok
    from public.workout_sessions w join public.client_packages p on p.id=w.assigned_package_id
    left join public.booking_slots b on b.session_id=w.id where p.id=${uuid(packageId)}`;
}
