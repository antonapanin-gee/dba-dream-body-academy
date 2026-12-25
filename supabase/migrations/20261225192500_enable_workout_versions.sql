-- M05: the existing trigger captures only new assignments. No historical backfill.
do $$
begin
  update private.workout_version_settings set enabled = true where singleton;
  if not found then
    raise exception 'Missing workout version settings';
  end if;
end
$$;
