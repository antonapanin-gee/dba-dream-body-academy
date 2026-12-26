// DBA feature flags (classic script: loaded in <head> of index.html and account.html, before
// any other script). A hidden feature keeps its code and data — flip one value to bring it back.
window.DBA_FEATURES = Object.freeze({
  // DBA-M07 правка 4 (owner-approved 2026-12-18): the food (KBJU) catalogue is hidden — the
  // «Продукты (КБЖУ)» block on the catalogue page and «КБЖУ» in the menu. Trainer nutrition
  // plans and the client's daily summary are NOT affected. true = show the catalogue again.
  foodCatalogue: false,
  // Раунд 2, правка 6 (owner-approved 2026-12-19): «Фото профиля» on account.html — upload
  // (gallery / camera), square crop, replace, delete. false = hide the upload; photos already
  // saved keep showing next to the names.
  avatarUpload: true,
  // Раунд 2, правка 7 (owner-approved 2026-12-19): «Мои фотографии» — progress photos (client
  // menu item, upload, feed, «до / после», reminder; the trainer's «Фотографии» tile and feed).
  // false = hide the section everywhere; the photos stay stored and private.
  progressPhotos: true,
  // Раунд 3, этап 1 (security review 2026-12-20): trainer verification in the UI — the
  // «Аккаунт тренера на проверке» card instead of «Пригласить клиента» and the admin page
  // «Проверка тренеров». The server checks (send-invite, directory) do NOT depend on this flag.
  trainerVerification: true,
  // Раунд 3, этап 1: the invitation form for a visitor without an account asks only for the
  // e-mail and name (password only for an existing account); the account is created after the
  // confirmation e-mail. false = the old form (password required). The server rule for new (v2)
  // invitations is the same either way.
  inviteHardening: true,
  // Раунд 3, этап 2 — DBA-M16 «Оплаты и пакеты»: the «Пакет» block on the trainee card (create,
  // payment mark, ± session, close), the badge «Пакет заканчивается / закончился / не оплачен»
  // in «Мои подопечные», «Мой пакет» on the client's own card. false = hide it all; the
  // packages stay stored and completed workouts still use sessions.
  payments: true,
  // Раунд 3, этап 2 — DBA-M17 «Напоминания»: the trainer's «Напоминания клиентам» card, the
  // workout start time, reminder toasts for the client. false = hide the UI; reminders already
  // turned on keep being queued and e-mailed (turn them off in the card first).
  reminders: true,
  // Раунд 3, этап 3 — DBA-M18 «Отчёт о прогрессе»: «Отчёт о прогрессе» in the trainer's client card
  // and in the client's «Мои тренировки» (period, sections, A4 sheet, print / save as PDF; every
  // export goes to the journal the client sees). false = hide it; the journal stays.
  progressReports: true,
  // Раунд 3, этап 3 — DBA-M19 «Клубный режим»: v1.12.0 — «Проверка клубов» for the platform admin
  // (#/admin/clubs); later versions — the club screen, packages, consents, dashboard. false = hide
  // the club UI; the server gates (verified club, active membership) do not depend on the flag.
  clubMode: true,
  // Раунд 4, этап 1 (пункт 8): «RPE» — how hard a set was (choice per set on the exercise screen)
  // and the whole workout (optional scale in the post-workout questionnaire); shown in
  // «Выполненные», the opened workout and the client's answers. false = hide the inputs; values
  // already saved stay stored (the trainer's list keeps showing them).
  rpeInput: true,
  // Раунд 4, этап 1 (пункт 1): «Было 8 × 37,5 кг» under every set of the exercise screen and
  // plan → fact with ↑ / ↓ / = per done set (exercise screen and the opened workout). false = the
  // v1.15.0 view (plan hint per set, one «Факт: …» line per exercise).
  setCompare: true,
  // Раунд 4, этап 1 (пункт 5): «Мои подопечные» sorted by the last activity (most recent first),
  // «Активность: вчера / 3 дн. назад» under every client and «Неактивен N дн.» after 7 days without
  // activity (INACTIVE_DAYS in js/supabase/trainee-activity.js). false = the v1.15.0 list (newest
  // link first, no activity lines).
  traineeActivity: true,
  traineeSearch: true,
  // Раунд 4, этап 2 (пункт 2, DBA-M20): «Ждут разбора (N)» in the trainer's menu, the queue screen
  // #/review (finished assigned workouts of active clients, oldest first) and «Разобрано» there and
  // in the opened workout. false = no menu item, no screen, no button (the server functions stay).
  reviewQueue: true,
  reviewQueuePaging: true,
  reviewWorkspace: true,
  // Раунд 4, этап 2 (пункт 6, дополнение M18): «Ссылка на отчёт» on the client's own report
  // (#/client/report) — a snapshot opened without signing in at report.html#t=…, 7 / 14 / 30 days,
  // no photos, the list of links with «Отозвать». false = no block (existing links keep working
  // until they expire or are revoked; report.html does not read this flag).
  reportLinks: true,
  // Раунд 4, этап 2 (пункт 4, DBA-M21 v1.20.0): check-ins — «Чек-ины» in the trainer's client card
  // (constructor of questions, daily / weekdays schedule, own templates, answers) and «Чек-ин на
  // сегодня» on the client's card with the form #/checkin/<schedule>. false = no blocks, no route
  // (the server functions and the stored answers stay).
  checkins: true,
  // Раунд 4, этап 2 (пункт 3, v1.22.0): «Видео-пример» — a link per exercise in the workout
  // constructor and on own catalogue exercises; «▶ Как выполнять» on the client's exercise screen
  // (YouTube via youtube-nocookie, Vimeo, Rutube, Google Drive play in place; other https links open
  // in a new tab). false = no field, no button (stored links stay).
  exerciseDemoVideo: true,
  // Раунд 4, этап 2 (пункт 7, DBA-M11 часть 1, v1.24.0): «Календарь» in the trainer's menu — the week
  // #/calendar?week=YYYY-Www[&client=…] with every assigned workout of the active clients (time,
  // client, title, status), filter by client, the week's totals, «＋» to assign on a day and
  // «Перенести» in the opened workout. false = no menu item, no screen, no «Перенести» (the server
  // function stays).
  trainerCalendar: true,
  // DBA-M11. Панель администратора платформы. Право управления проверяет сервер.
  rolloutControls: true,
  // Кнопки записи у тренеров и клиентов включаются отдельно.
  selfBooking: true,
  // M11 + M12. Требует самозаписи и обеих серверных миграций.
  bookingWaitlist: false,
  // Раунд 5 (DBA-M16, v1.25.0): «Мои тренировки» и «Мои пакеты» тренера хранятся в базе (были в
  // localStorage прототипа): число занятий и срок у пакета, «Перенести из этого браузера» для
  // тренировок с упражнениями из каталога. false = прототип в браузере, как в v1.24.0 (данные в базе
  // остаются).
  packageTemplates: true,
  // Раунд 5 (DBA-M16, v1.26.0): «＋ Новый пакет» в карточке клиента предлагает пакеты из «Мои пакеты» —
  // форма с полями и планом тренировок (каждые N дней, даты по строкам), assign_package; плашка
  // «Пакет: … · осталось N занятий» у тренера в карточке и у клиента на «Мои тренировки». Нужен
  // packageTemplates. false = «＋ Новый пакет» открывает пустую форму, как в v1.9.0.
  packageAssign: true,
  // Раунд 5, DBA-M16 v1.27.0: «＋ Назначить клиенту» в карточке пакета (#/packages/<id>/assign) — выбор
  // нескольких активных клиентов (у кого уже есть активный пакет — недоступен, «Завершите текущий пакет»),
  // условия и план, assign_package для всех сразу; «Клиенты пакета» со «Снять назначение» и
  // подтверждением «Будет отменено N будущих тренировок, выполненные останутся». Нужен packageAssign.
  // false = карточка пакета как в v1.25.0.
  packageAssignMany: true,
  // DBA-M15. Общая навигация и оформление. false возвращает прежний интерфейс.
  designV2: true,
  seaPreview: true, // M15 · только по ссылке ?ui=sea в этой вкладке
  siteDesignV154: true, // M15 · оформление Fito. false возвращает интерфейс v1.53.0.
  assignmentRecovery: true, // DBA-M06 · восстановление формы и проверка перед повтором
  replyRecovery: true, // DBA-M10 · черновики и повтор в текущей вкладке
  reviewReplies: true,
  reviewUndo: true,
  multiWeekPrograms: true,
  // DBA-M05. Версии состава и подтверждение по серверному предпросмотру.
  workoutVersions: true,
  clubTeamV21: true,
  clientCardV21: true,
  exerciseHistoryV21: true,
  compactSets: true,
  homeV21: true,
  trainerToday: true,
});
