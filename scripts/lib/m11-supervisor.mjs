// Only the owner changes server mode. A timeout is never proof of a stop.
export const closed = s => s.enabled === false && s.waitlist === false && s.mode === 'off';
export function requireOk(value) {
  if (!value) throw new Error('M11: проверка не пройдена');
}

export async function cleanup(list, remove, emails, marker) {
  const owned = async () => (await list()).filter(u =>
    marker && u.marker === marker && emails.includes(u.email));
  // Both users share cascading rows. Delete in sequence and still try the second on failure.
  for (const user of await owned()) {
    try { await remove(user.id); } catch { /* Check actual state even if a response was lost. */ }
  }
  requireOk((await owned()).length === 0);
}

export async function supervise(f) {
  const signal = name => f.signal?.(name);
  let failure = 'prepare-failed';
  const until = async (deadline, check, timeout) => {
    while (f.now() < deadline) {
      const state = await f.read();
      if (check(state)) return;
      await f.sleep(3000);
    }
    failure = timeout;
    throw new Error('M11: время истекло');
  };
  try {
    const initial = await f.read();
    requireOk(closed(initial) && Number.isSafeInteger(initial.revision));
    await f.prepare();
    const active = s => s.mode === 'test' && s.enabled === true && s.waitlist === false &&
      s.exact === true && s.revision === initial.revision + 1;
    f.log('Владелец: выберите только указанную пару в режиме «Тест». Остановите через 3 минуты или раньше по сигналу.');
    signal('ready');
    failure = 'unexpected-mode';
    await until(f.now()+180000, s => {
      if (closed(s) && s.revision === initial.revision) return false;
      requireOk(active(s));
      return true;
    }, 'start-timeout');
    signal('active');
    failure = 'exercise-failed';
    const start = f.now();
    await f.exercise(async () => {
      requireOk(active(await f.read()) && f.now()-start < 120000);
    });
    f.log('Владелец: нажмите «Остановить» сейчас.');
    signal('stop');
    failure = 'unexpected-mode';
    const stopped = s => closed(s) && s.revision === initial.revision + 2;
    await until(start+190000, s => {
      if (active(s)) return false;
      requireOk(stopped(s));
      return true;
    }, 'stop-timeout');
    signal('closed');
    failure = 'verification-failed';
    await f.stopped();
    requireOk(stopped(await f.read()));
  } catch (error) {
    signal(failure);
    f.log('Проверка прервана. Если запись включена, нажмите «Остановить» немедленно и проверьте журнал.');
    throw error;
  } finally {
    await f.remove();
  }
}
