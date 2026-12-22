// Test fixture (not shipped): minimal supabase-js stand-in for scripts/e2e-auth-landing.mjs.
// Minimal supabase-js stand-in for driving index.html / account.html in Playwright.
export function createClient() {
  const S = window.__stub;
  S.calls = S.calls || [];
  const listeners = [];
  let session = S.storedSession ? { access_token: 'stored', user: S.user } : null;
  const emit = (e) => listeners.forEach((l) => l(e, session));
  const parse = () => { const raw = location.hash.slice(1); return raw && !raw.startsWith('/') ? new URLSearchParams(raw) : null; };
  const initP = (async () => {
    await new Promise((r) => setTimeout(r, 150));
    const p = parse();
    if (p && p.get('access_token')) {
      if (!S.hashValid) return { error: { code: 'bad_jwt', message: 'invalid JWT' } };
      session = { access_token: 'from-link', user: S.user };
      location.hash = '';
      setTimeout(() => emit(p.get('type') === 'recovery' ? 'PASSWORD_RECOVERY' : 'SIGNED_IN'), 0);
    }
    return { error: null };
  })();
  // S.tables[table]: rows for selects. client_intakes is a single row per client
  // (null = not filled); an upsert stores the row so it reads back like the database.
  // profiles: S.profiles[id] answers .eq('id', id) (e.g. a trainer card); otherwise the
  // signed-in user's S.profile, which an update changes like the database would.
  const result = (table, op, arg, filters) => {
    // S.tableErrors[table]: every select of that table fails (counted in S.tableReads[table]).
    if (op === 'select') { S.tableReads = S.tableReads || {}; S.tableReads[table] = (S.tableReads[table] || 0) + 1; }
    if (op === 'select' && S.tableErrors && S.tableErrors[table]) return { data: null, error: S.tableErrors[table] };
    if (table === 'profiles') {
      // DBA-M19-2: the trainer search of the club screen (.eq('account_role', 'trainer')).
      if (filters.account_role === 'trainer' && S.trainerSearch) return { data: S.trainerSearch, error: null };
      if (filters.id && S.profiles && S.profiles[filters.id]) return { data: S.profiles[filters.id], error: null };
      if (op === 'update' && S.profile) Object.assign(S.profile, arg);
      return { data: S.profile, error: null };
    }
    // DBA-M06 task 3: S.sessions[id] answers the opened workout (.eq('id', id).maybeSingle()).
    // правка 3: «начать» (update status, only from the filtered status) changes the stored session.
    if (table === 'workout_sessions' && S.sessions && filters.id) {
      const sess = S.sessions[filters.id] ?? null;
      if (op === 'update' && sess && (!filters.status || sess.status === filters.status)) Object.assign(sess, arg);
      return { data: sess, error: null };
    }
    // правка 3: a set's fact is saved by its id into the stored session.
    if (table === 'session_sets' && op === 'update' && S.sessions && filters.id) {
      for (const sess of Object.values(S.sessions)) for (const e of sess.session_exercises || []) for (const st of e.session_sets || []) {
        if (st.id === filters.id) { Object.assign(st, arg); return { data: { ...st }, error: null }; }
      }
      return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    }
    // DBA-M09 (правка 2(в)): chat messages are stored, a thread reads its own (newest first).
    if (table === 'messages') {
      S.messages = S.messages || [];
      if (op === 'insert') {
        const row = { id: `msg-${S.messages.length + 1}`, sender_id: S.user?.id, kind: 'text', created_at: new Date().toISOString(), deleted_at: null, workout_session_id: null, ...arg };
        S.messages.push(row);
        return { data: row, error: null };
      }
      return { data: S.messages.filter((m) => !filters.conversation_id || m.conversation_id === filters.conversation_id).slice().reverse(), error: null };
    }
    // раунд 2, правка 7: progress photos (S.photos) like the table: insert / update / delete by id,
    // .eq('id') answers one row, .eq('client_id') the client's rows; the trainer's «seen» mark.
    if (table === 'progress_photos') {
      S.photos = S.photos || [];
      if (op === 'insert') {
        const row = { id: `ph-${(S.photoSeq = (S.photoSeq || 0) + 1)}`, client_id: S.user?.id, created_at: new Date().toISOString(), ...arg };
        S.photos.push(row);
        return { data: row, error: null };
      }
      if (filters.id) {
        const row = S.photos.find((x) => x.id === filters.id) ?? null;
        if (op === 'update' && row) Object.assign(row, arg);
        if (op === 'delete' && row) S.photos = S.photos.filter((x) => x !== row);
        return { data: row, error: null };
      }
      return { data: S.photos.filter((x) => !filters.client_id || x.client_id === filters.client_id), error: null };
    }
    if (table === 'progress_photo_seen') {
      if (op === 'upsert') S.photoSeen = { ...arg };
      return { data: S.photoSeen ?? null, error: null };
    }
    if (table === 'client_intakes') {
      if (op === 'upsert') S.intake = { ...(S.intake || {}), ...arg, updated_at: new Date().toISOString() };
      return { data: S.intake ?? null, error: null };
    }
    // DBA-M05 правка 4: the catalogue filter by big group (eq big_group / is big_group null).
    if (table === 'exercises' && 'big_group' in filters) {
      S.calls.push(['exercises.big_group', filters.big_group]);
      const rows = ((S.tables || {}).exercises || []).filter((e) => (e.big_group ?? null) === filters.big_group);
      return { data: rows, count: rows.length, error: null };
    }
    // v1.22.0: the owner sets the «Видео-пример» link of an own exercise (.update().eq('id').select().single()).
    if (table === 'exercises' && op === 'update' && filters.id) {
      const row = ((S.tables || {}).exercises || []).find((e) => e.id === filters.id && e.owner_id);
      if (row) Object.assign(row, arg);
      return { data: row ? { ...row } : null, error: row ? null : { code: 'PGRST116', message: 'no rows' } };
    }
    // DBA-M21 v1.21.0: the schedule of a check-in reminder (.eq('id', id).maybeSingle()).
    if (table === 'checkin_schedules' && filters.id) {
      return { data: ((S.tables || {}).checkin_schedules || []).find((r) => r.id === filters.id) ?? null, error: null };
    }
    // раунд 5 (v1.27.0): «Снять назначение» counts the future planned workouts of a copy (S.futureCounts[package id]).
    if (table === 'workout_sessions' && op === 'select' && filters.assigned_package_id) return { data: null, count: (S.futureCounts || {})[filters.assigned_package_id] ?? 0, error: null };
    return { data: (S.tables || {})[table] ?? [], count: 0, error: null };
  };
  const builder = (table) => {
    let op = 'select', arg;
    const filters = {};
    const b = new Proxy({}, { get(_t, prop) {
      if (prop === 'then') return (res, rej) => Promise.resolve(result(table, op, arg, filters)).then(res, rej);
      return (...args) => {
        if (['update', 'insert', 'upsert', 'delete'].includes(prop)) { op = prop; arg = args[0]; S.calls.push([table + '.' + prop, args[0]]); }
        if (prop === 'eq' || prop === 'is') filters[args[0]] = args[1];
        return b;
      };
    } });
    return b;
  };
  return {
    auth: {
      initialize: () => initP,
      getSession: async () => { await initP; return { data: { session }, error: null }; },
      getUser: async () => { await initP; return { data: { user: session ? session.user : null }, error: null }; },
      onAuthStateChange(cb) { listeners.push(cb); return { data: { subscription: { unsubscribe() {} } } }; },
      updateUser: async (attrs, options) => {
        S.calls.push(['updateUser', attrs, options]);
        if (S.updateError) return { data: { user: null }, error: S.updateError };
        // DBA-M01 (правка 1): an e-mail change waits for its link (new_email); a password replaces S.password.
        if (attrs.email) session.user = { ...session.user, new_email: attrs.email };
        if (attrs.password && S.password) S.password = attrs.password;
        session.user = { ...session.user, user_metadata: { ...session.user.user_metadata, ...(attrs.data || {}) } };
        setTimeout(() => emit('USER_UPDATED'), 0);
        return { data: { user: session.user }, error: null };
      },
      signOut: async () => { session = null; emit('SIGNED_OUT'); return { error: null }; },
      resetPasswordForEmail: async (email, options) => { S.calls.push(['resetPasswordForEmail', email, options]); return { data: {}, error: null }; },
      signInWithPassword: async (args) => {
        S.calls.push(['signIn', args.email]);
        if (S.password && args.password !== S.password) return { data: { user: null, session: null }, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } };
        session = { access_token: 'pw', user: S.user }; setTimeout(() => emit('SIGNED_IN'), 0); return { data: { user: S.user, session }, error: null };
      },
    },
    from: builder,
    rpc: async (fn, args) => {
      S.calls.push(['rpc.' + fn, args]);
      // update_assigned_session rewrites the SAME stored session, like the database.
      const byId = Object.fromEntries(((S.tables || {}).exercises || []).map((e) => [e.id, e]));
      const snapshot = (sid, list) => list.map((e, i) => ({
        id: `${sid}-se-${i + 1}`, exercise_id: e.exercise_id, name: e.exercise_id ? (byId[e.exercise_id]?.name || e.exercise_id) : e.name, position: i + 1, notes: e.notes, recommendation: e.recommendation ?? null, video_url: e.video_url ?? null,
        session_sets: Array.from({ length: e.sets }, (_, k) => ({ id: `${sid}-se-${i + 1}-${k + 1}`, set_number: k + 1, target_reps: e.reps, target_weight_kg: e.weight_kg, reps: null, weight_kg: null, is_completed: false })),
      }));
      if (fn === 'update_assigned_session' && S.sessions && S.sessions[args.p_session_id]) {
        const sess = S.sessions[args.p_session_id];
        sess.title = args.p_title; sess.scheduled_on = args.p_scheduled_on;
        sess.session_exercises = snapshot('se', args.p_exercises).map((e, i) => ({ ...e, id: `se-${i + 1}` }));
        return { data: { session_id: args.p_session_id, title: args.p_title, exercises: args.p_exercises.length }, error: null };
      }
      // правка 2: the client's own workout, source = client (like create_my_session).
      if (fn === 'create_my_session') {
        S.sessions = S.sessions || {};
        const id = `own-new-${(S.ownSeq = (S.ownSeq || 0) + 1)}`;
        S.sessions[id] = { id, title: args.p_title, scheduled_on: args.p_scheduled_on, status: 'planned', client_id: S.user?.id, trainer_id: null, source: 'client',
          session_exercises: snapshot(id, args.p_exercises) };
        return { data: { session_id: id, title: args.p_title, exercises: args.p_exercises.length }, error: null };
      }
      // правка 3: finish with the questionnaire, like complete_my_session.
      if (fn === 'complete_my_session' && S.sessions && S.sessions[args.p_session_id]) {
        const sess = S.sessions[args.p_session_id];
        const done = (sess.session_exercises || []).flatMap((e) => e.session_sets || []).filter((st) => st.is_completed).length;
        if (!done) return { data: null, error: { code: '22023', message: 'mark at least one set before finishing' } };
        Object.assign(sess, { status: 'completed', energy_level: args.p_energy, fatigue_level: args.p_fatigue, next_load: args.p_next_load, client_notes: args.p_notes,
          perceived_effort: args.p_effort ?? null });
        return { data: { session_id: sess.id, completed_sets: done }, error: null };
      }
      // раунд 4, этап 2 (DBA-M20): «Ждут разбора» from S.reviewQueue; «Разобрано» takes the item out.
      if (fn === 'list_review_queue' && S.reviewQueue) {
        const rows = S.reviewQueue.filter((r) => !args.p_kind || r.kind === args.p_kind);
        return { data: rows.slice(0, args.p_limit || 50).map((r) => ({ ...r, total_count: rows.length })), error: null };
      }
      if (fn === 'mark_reviewed' && S.reviewQueue) {
        const at = new Date().toISOString();
        S.reviewQueue = S.reviewQueue.filter((r) => r.id !== args.p_id);
        if (S.sessions && S.sessions[args.p_id]) S.sessions[args.p_id].reviewed_at = S.sessions[args.p_id].reviewed_at || at;
        return { data: at, error: null };
      }
      // раунд 4, этап 2, пункт 6 (DBA-M18): «Ссылка на отчёт» — a new row in S.tables.report_links, revoke marks it.
      if (fn === 'create_report_link' && S.tables && S.tables.report_links) {
        const id = `rl-new-${(S.linkSeq = (S.linkSeq || 0) + 1)}`;
        const now = new Date();
        const expires_at = new Date(now.getTime() + (args.p_days || 14) * 864e5).toISOString();
        S.tables.report_links.unshift({ id, client_id: args.p_client_id, created_by: S.user?.id || null, period_from: args.p_from, period_to: args.p_to,
          sections: args.p_sections, expires_at, revoked_at: null, view_count: 0, last_viewed_at: null, created_at: now.toISOString() });
        return { data: { id, token: 'T'.repeat(21) + '_-' + 'k'.repeat(20), expires_at, sections: args.p_sections }, error: null };
      }
      if (fn === 'revoke_report_link' && S.tables && S.tables.report_links) {
        const row = S.tables.report_links.find((r) => r.id === args.p_id);
        if (!row) return { data: null, error: { code: '42501', message: 'not allowed' } };
        row.revoked_at = row.revoked_at || new Date().toISOString();
        return { data: row.revoked_at, error: null };
      }
      // раунд 4, этап 2, пункт 4 (DBA-M21): check-ins — S.checkinRows answer list_checkins; submit marks the row done,
      // create adds a schedule to S.tables.checkin_schedules, stop deactivates it, a template goes to S.tables.checkin_templates.
      if (fn === 'list_checkins' && S.checkinRows) return { data: S.checkinRows, error: null };
      if (fn === 'submit_checkin' && S.checkinRows) {
        const row = S.checkinRows.find((r) => r.schedule_id === args.p_schedule_id && r.due_on === args.p_due_on);
        if (!row || row.status !== 'due') return { data: null, error: { code: '22023', message: 'this check-in is not due today' } };
        Object.assign(row, { status: 'done', response_id: 'resp-' + row.schedule_id, submitted_at: new Date().toISOString(), answers: args.p_answers });
        return { data: row.response_id, error: null };
      }
      if (fn === 'create_checkin_schedule' && S.tables && S.tables.checkin_schedules) {
        const id = `sch-new-${(S.schSeq = (S.schSeq || 0) + 1)}`;
        S.tables.checkin_schedules.unshift({ id, client_id: args.p_client_id, trainer_id: S.user?.id, template_id: args.p_template_id, title: args.p_title,
          questions_snapshot: args.p_questions, frequency: args.p_frequency, weekdays: args.p_weekdays, remind_at: args.p_remind_at, starts_on: args.p_starts_on,
          ends_on: null, is_active: true, created_at: new Date().toISOString() });
        return { data: id, error: null };
      }
      if (fn === 'stop_checkin_schedule' && S.tables && S.tables.checkin_schedules) {
        const row = S.tables.checkin_schedules.find((r) => r.id === args.p_id);
        if (row) row.is_active = false;
        return { data: !!row, error: null };
      }
      if (fn === 'save_checkin_template' && S.tables && S.tables.checkin_templates) {
        const id = `tpl-new-${(S.tplSeq = (S.tplSeq || 0) + 1)}`;
        S.tables.checkin_templates.unshift({ id, title: args.p_title, questions: args.p_questions, created_at: new Date().toISOString() });
        return { data: id, error: null };
      }
      // раунд 4, этап 2, пункт 7 (DBA-M11): the trainer's week from S.weekRows (by period); «Перенести» moves the day
      // of the stored session and of its calendar row.
      if (fn === 'list_trainer_week' && S.weekRows) {
        return { data: S.weekRows.filter((r) => r.scheduled_on >= args.p_from && r.scheduled_on <= args.p_to), error: null };
      }
      if (fn === 'reschedule_assigned_session' && S.sessions && S.sessions[args.p_session_id]) {
        S.sessions[args.p_session_id].scheduled_on = args.p_on;
        for (const r of S.weekRows || []) if (r.id === args.p_session_id) r.scheduled_on = args.p_on;
        return { data: args.p_on, error: null };
      }
      // раунд 5 (DBA-M16, v1.25.0): «Мои тренировки» / «Мои пакеты» in S.tables.workout_templates / package_templates.
      if (fn === 'save_workout_template' && S.tables && S.tables.workout_templates) {
        const names = Object.fromEntries(((S.tables.exercises) || []).map((e) => [e.id, e.name]));
        const rows = (args.p_exercises || []).map((e, i) => ({ id: `wte-${i}`, position: i + 1, exercise_id: e.exercise_id, target_sets: e.target_sets, target_reps: e.target_reps ?? null,
          target_weight_kg: e.target_weight_kg ?? null, notes: e.notes ?? null, recommendation: e.recommendation ?? null, video_url: e.video_url ?? null, exercises: { name: names[e.exercise_id] || e.exercise_id } }));
        let w = args.p_id && S.tables.workout_templates.find((x) => x.id === args.p_id);
        if (args.p_id && !w) return { data: null, error: { code: '42501', message: 'not your workout' } };
        if (!w) { w = { id: `wt-new-${(S.tplSeq = (S.tplSeq || 0) + 1)}`, is_draft: false, is_archived: false }; S.tables.workout_templates.unshift(w); }
        Object.assign(w, { title: args.p_title, updated_at: new Date().toISOString(), workout_template_exercises: rows });
        return { data: w.id, error: null };
      }
      if (fn === 'save_package_template' && S.tables && S.tables.package_templates) {
        let p = args.p_id && S.tables.package_templates.find((x) => x.id === args.p_id);
        if (args.p_id && !p) return { data: null, error: { code: '42501', message: 'not your package' } };
        if (!p) { p = { id: `pt-new-${(S.tplSeq = (S.tplSeq || 0) + 1)}`, is_active: true }; S.tables.package_templates.unshift(p); }
        Object.assign(p, { title: args.p_title, sessions_total: args.p_sessions_total ?? args.p_workout_ids.length, valid_days: args.p_valid_days, note: args.p_note,
          package_template_workouts: args.p_workout_ids.map((w, i) => ({ position: i + 1, workout_template_id: w })) });
        return { data: p.id, error: null };
      }
      if (fn === 'set_package_template_active' && S.tables && S.tables.package_templates) {
        const p = S.tables.package_templates.find((x) => x.id === args.p_id);
        if (p) p.is_active = args.p_active;
        return { data: args.p_active, error: null };
      }
      if (fn === 'duplicate_package_template' && S.tables && S.tables.package_templates) {
        const p = S.tables.package_templates.find((x) => x.id === args.p_id);
        const copy = { ...structuredClone(p), id: `pt-new-${(S.tplSeq = (S.tplSeq || 0) + 1)}`, title: `${p.title} (копия)`, is_active: true };
        S.tables.package_templates.unshift(copy);
        return { data: copy.id, error: null };
      }
      // раунд 5 (DBA-M16, v1.26.0): assign_package — a copy per client in S.tables.client_packages.
      if (fn === 'assign_package' && S.tables && S.tables.client_packages) {
        if (S.assignError) return { data: null, error: S.assignError };
        const packages = args.p_client_ids.map((client_id) => {
          const row = { id: `cp-new-${(S.tplSeq = (S.tplSeq || 0) + 1)}`, trainer_id: S.user?.id, client_id, title: args.p_title, sessions_total: args.p_sessions_total, sessions_used: 0,
            starts_on: args.p_starts_on, ends_on: args.p_ends_on, paid_at: args.p_paid ? new Date().toISOString() : null, note: args.p_note, status: 'active', closed_at: null,
            template_id: args.p_template_id, created_at: new Date().toISOString() };
          S.tables.client_packages.unshift(row);
          return { client_id, package_id: row.id };
        });
        return { data: { packages, sessions: (args.p_schedule || []).length * packages.length }, error: null };
      }
      // v1.27.0: unassign_package closes the copy in S.tables.client_packages; list_package_template_clients reads them.
      if (fn === 'unassign_package' && S.tables && S.tables.client_packages) {
        const row = S.tables.client_packages.find((p) => p.id === args.p_client_package_id);
        if (row) Object.assign(row, { status: 'closed', closed_at: new Date().toISOString() });
        return { data: { cancelled: (S.futureCounts || {})[args.p_client_package_id] ?? 0, kept: 1 }, error: null };
      }
      if (fn === 'list_package_template_clients' && S.tables && S.tables.client_packages && !(S.rpc || {})[fn]) {
        const names = Object.fromEntries(((S.tables.trainer_clients) || []).map((l) => [l.client?.id, l.client?.full_name]));
        return { data: S.tables.client_packages.filter((p) => p.status === 'active' && p.template_id === args.p_template_id).map((p) => ({ package_id: p.id, client_id: p.client_id,
          client_name: names[p.client_id] || 'Клиент', client_avatar_url: null, sessions_total: p.sessions_total, sessions_used: p.sessions_used, sessions_left: p.sessions_total - p.sessions_used,
          starts_on: p.starts_on, ends_on: p.ends_on, paid: !!p.paid_at })), error: null };
      }
      return (S.rpc || {})[fn] || { data: [], error: null };
    },
    functions: { invoke: async (name, { body }) => { S.calls.push(['invoke', name, body]); const r = (S.functions || {})[body.action || 'token']; return r || { data: {}, error: null }; } },
    // правка 6: Storage — an upload records the path, type and size (S.storage[bucket][path]);
    // S.storageError makes the next upload fail; remove deletes the paths.
    storage: {
      from: (bucket) => ({
        upload: async (path, blob, opts) => {
          S.calls.push(['storage.upload', { bucket, path, type: blob?.type, size: blob?.size, upsert: opts?.upsert }]);
          if (S.storageError) { const error = S.storageError; S.storageError = null; return { data: null, error }; }
          S.storage = S.storage || {}; (S.storage[bucket] = S.storage[bucket] || {})[path] = { type: blob?.type, size: blob?.size };
          (window.__stubBlobs = window.__stubBlobs || {})[`${bucket}/${path}`] = blob;
          return { data: { path }, error: null };
        },
        getPublicUrl: (path) => ({ data: { publicUrl: `${location.origin}/storage/v1/object/public/${bucket}/${path}` } }),
        // правка 7: private bucket — signed links.
        createSignedUrls: async (paths, expiresIn) => {
          S.calls.push(['storage.sign', { bucket, paths, expiresIn }]);
          return { data: paths.map((path) => ({ path, signedUrl: `${location.origin}/storage/v1/object/sign/${bucket}/${path}?token=t`, error: null })), error: null };
        },
        remove: async (paths) => {
          S.calls.push(['storage.remove', { bucket, paths }]);
          for (const p of paths) if (S.storage?.[bucket]) delete S.storage[bucket][p];
          return { data: [], error: null };
        },
      }),
    },
    // Realtime: each .on(…, cfg, cb) is kept in S.realtime; a test fires a row with
    // window.__stub.realtime.filter((h) => h.table === 'notifications').forEach((h) => h.cb({ new: row })).
    channel: () => ({ on(_e, cfg, cb) { (S.realtime = S.realtime || []).push({ table: cfg?.table, cb }); return this; }, subscribe() { return this; } }),
    removeChannel: () => {},
  };
}
