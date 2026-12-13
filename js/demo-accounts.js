// Demo accounts of the localStorage prototype (index.html). Loaded ONLY in the
// local demo mode (localhost / 127.0.0.1 with ?demo=1): the production homepage
// never imports this file and never renders these logins. The real sign-in is
// Supabase Auth (account.html). Prototype data only, not real credentials.
export const DEMO_ACCOUNTS = {
  club: { login: 'club', pass: 'club123', role: 'club', name: 'GEE GYM' },
  trainer: { login: 'trainer', pass: 'trainer123', role: 'trainer', name: 'тренер Данил' },
  client: { login: 'client', pass: 'client123', role: 'client', name: 'Клиент Алексей' },
};
