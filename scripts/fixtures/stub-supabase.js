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
    if (table === 'profiles') {
      if (filters.id && S.profiles && S.profiles[filters.id]) return { data: S.profiles[filters.id], error: null };
      if (op === 'update' && S.profile) Object.assign(S.profile, arg);
      return { data: S.profile, error: null };
    }
    if (table === 'client_intakes') {
      if (op === 'upsert') S.intake = { ...(S.intake || {}), ...arg, updated_at: new Date().toISOString() };
      return { data: S.intake ?? null, error: null };
    }
    return { data: (S.tables || {})[table] ?? [], count: 0, error: null };
  };
  const builder = (table) => {
    let op = 'select', arg;
    const filters = {};
    const b = new Proxy({}, { get(_t, prop) {
      if (prop === 'then') return (res, rej) => Promise.resolve(result(table, op, arg, filters)).then(res, rej);
      return (...args) => {
        if (['update', 'insert', 'upsert', 'delete'].includes(prop)) { op = prop; arg = args[0]; S.calls.push([table + '.' + prop, args[0]]); }
        if (prop === 'eq') filters[args[0]] = args[1];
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
      updateUser: async (attrs) => {
        S.calls.push(['updateUser', attrs]);
        if (S.updateError) return { data: { user: null }, error: S.updateError };
        session.user = { ...session.user, user_metadata: { ...session.user.user_metadata, ...(attrs.data || {}) } };
        setTimeout(() => emit('USER_UPDATED'), 0);
        return { data: { user: session.user }, error: null };
      },
      signOut: async () => { session = null; emit('SIGNED_OUT'); return { error: null }; },
      resetPasswordForEmail: async (email, options) => { S.calls.push(['resetPasswordForEmail', email, options]); return { data: {}, error: null }; },
      signInWithPassword: async (args) => { S.calls.push(['signIn', args.email]); session = { access_token: 'pw', user: S.user }; setTimeout(() => emit('SIGNED_IN'), 0); return { data: { user: S.user, session }, error: null }; },
    },
    from: builder,
    rpc: async (fn, args) => { S.calls.push(['rpc.' + fn, args]); return (S.rpc || {})[fn] || { data: [], error: null }; },
    functions: { invoke: async (name, { body }) => { S.calls.push(['invoke', name, body]); const r = (S.functions || {})[body.action || 'token']; return r || { data: {}, error: null }; } },
    storage: { from: () => ({}) },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: () => {},
  };
}
