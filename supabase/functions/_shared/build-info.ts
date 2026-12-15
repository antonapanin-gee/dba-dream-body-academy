// Build marker returned in the X-DBA-Build response header. The Supabase deploy
// workflow overwrites this file with the deployed commit SHA right before
// `supabase functions deploy`; a local or hand-made deploy reports 'dev'.
export const BUILD = 'dev';
