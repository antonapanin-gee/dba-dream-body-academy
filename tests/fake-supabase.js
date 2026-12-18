// Minimal in-memory stand-in for the supabase-js client used by unit tests.
// Records every call; results are scripted per table / rpc / storage op.

export function createFakeSupabase({ userId = '00000000-0000-0000-0000-0000000000aa', results = {} } = {}) {
  const calls = [];
  /** @param {string} key @param {any} [fallback] */
  const take = (key, fallback = { data: null, error: null }) => {
    const r = results[key];
    if (Array.isArray(r)) return r.length ? r.shift() : fallback;
    return r ?? fallback;
  };

  const builder = (table) => {
    const chain = [];
    const b = new Proxy({}, {
      get(_t, prop) {
        if (prop === 'then') {
          calls.push({ type: 'from', table, chain });
          const res = take(`from:${table}`);
          return (resolve, reject) => Promise.resolve(res).then(resolve, reject);
        }
        return (...args) => { chain.push([prop, ...args]); return b; };
      },
    });
    return b;
  };

  const storageOps = (bucket) => {
    const op = (name) => async (...args) => {
      calls.push({ type: 'storage', bucket, op: name, args });
      return take(`storage:${name}`, { data: {}, error: null });
    };
    return { upload: op('upload'), remove: op('remove'), createSignedUrl: op('createSignedUrl'), download: op('download') };
  };

  return {
    calls,
    auth: {
      getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }),
      signUp: async (args) => { calls.push({ type: 'auth', op: 'signUp', args }); return { data: { user: { id: userId } }, error: null }; },
      signInWithPassword: async (args) => { calls.push({ type: 'auth', op: 'signIn', args }); return take('auth:signIn', { data: {}, error: null }); },
      updateUser: async (attrs, options) => { calls.push({ type: 'auth', op: 'updateUser', args: attrs, options }); return take('auth:updateUser', { data: { user: { id: userId } }, error: null }); },
    },
    from: (table) => builder(table),
    rpc: async (fn, args) => { calls.push({ type: 'rpc', fn, args }); return take(`rpc:${fn}`); },
    storage: { from: storageOps },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: () => {},
  };
}
