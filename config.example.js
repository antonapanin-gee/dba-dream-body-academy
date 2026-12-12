// Copy to config.js (git-ignored) and load it before js/supabase/browser.js:
//   <script src="config.js"></script>
// Only the PUBLIC anon/publishable key belongs here. Never a service_role or
// sb_secret_ key — js/supabase/config.js refuses those at runtime.
window.DBA_SUPABASE_CONFIG = {
  url: 'https://yhojzgomqmqvudcmnnob.supabase.co',
  anonKey: '<your-anon-or-publishable-key>',
};
