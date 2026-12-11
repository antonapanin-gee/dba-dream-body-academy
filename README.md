# DBA — тестовое веб-приложение

> Backend (Supabase, project ref `swqysklvvyglrnfpmtsg`) is being added — see **Supabase backend** below, `MODULES.md` and `docs/`.

Отдельное статическое приложение для реального теста юзабилити: роли клуб / тренер / клиент, каталог и поиск клубов, карточка клуба, приглашение тренера с подтверждением, пакеты, назначение и выполнение тренировок, анкета после тренировки, КБЖУ, прогресс.

- Русский интерфейс, светлый компактный дизайн.
- Данные теста сохраняются в localStorage браузера (переживают перезагрузку, но не синхронизируются между устройствами).
- Реальной регистрации и оплаты пока нет — тестовые входы по ролям.
- Тренер, «Мои тренировки» (DBA-M05, 2026-12-09): каждая тренировка в списке открывается нажатием; отдельная плашка-кнопка «Создать тренировку» ведёт на создание. Создание и редактирование — настоящий конструктор тренировки из блоков-упражнений (название, подходы, повторения, вес, отдых/заметка; добавить/убрать/переместить вверх-вниз), а не текстовое поле «название | план». Существующие тренировки открываются разобранными в блоки с заполненными полями.

## Деплой

GitHub Pages: репозиторий `antonapanin-gee/dba-dream-body-academy`, ветка `main`, корень.

Целевой сабдомен: `dba.geepix.art`.

Нужна DNS-запись в Squarespace (домен geepix.art):

- Type: CNAME
- Host/Name: dba
- Value/Target: antonapanin-gee.github.io
- TTL: по умолчанию

После добавления записи: в настройках GitHub Pages репозитория указать custom domain `dba.geepix.art`, дождаться выпуска сертификата и включить Enforce HTTPS. До этого момента приложение доступно по адресу GitHub Pages.

## Supabase backend (DBA-M01…M10 foundation)

Отдельный Supabase-проект **dba-dream-body-academy** (ref `swqysklvvyglrnfpmtsg`). Текущий
интерфейс `index.html` пока работает на localStorage; серверная часть готова к подключению.

- `MODULES.md` — модули DBA-M01…DBA-M14: назначение, сущности, зависимости, статус, критерии приёмки, допущения.
- `supabase/` — `config.toml`, миграции, `seed.sql`, SQL-тесты RLS.
- `js/supabase/` — клиентские ES-модули: auth, клубы/связи тренер-клиент, чат с **голосовыми сообщениями**, КБЖУ, тренировки.
- `docs/SUPABASE.md` — установка, переменные окружения, применение миграций, модель Auth/RLS.
- `docs/VOICE_MESSAGES.md` — контракт API голосовых сообщений (загрузка, список, воспроизведение, прочтение).

### Быстрый старт (разработка)

```bash
npm ci
npm run check
```

`npm run check` = поиск секретов + typecheck + unit-тесты + применение всех миграций и RLS-тестов
на временном локальном PostgreSQL (`scripts/validate-sql.sh`).

Подключение в браузере: скопировать `config.example.js` в `config.js` (не коммитится), вписать
URL и **anon/publishable** ключ, затем `import { dba } from './js/supabase/browser.js'`.
Service-role ключ в клиентском коде запрещён (код отказывается его использовать).

### Переменные окружения (только имена)

`SUPABASE_URL`, `SUPABASE_ANON_KEY` (публичные); `SUPABASE_PROJECT_REF`;
секреты — `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` (GitHub Actions secrets),
`SUPABASE_SERVICE_ROLE_KEY` (только серверные воркеры). См. `.env.example`.

### Применение миграций к проекту swqysklvvyglrnfpmtsg

Рекомендуется workflow **Supabase deploy** (Actions → Run workflow, сначала `dry_run`), после
добавления секретов `SUPABASE_ACCESS_TOKEN` и `SUPABASE_DB_PASSWORD` в
Settings → Secrets and variables → Actions. Альтернативы — `docs/SUPABASE.md`.

### Status / blockers

- Миграции проверены локально (PostgreSQL 16 + shim Supabase auth/storage); на удалённый проект
  **ещё не применены** — в окружении разработки нет `SUPABASE_ACCESS_TOKEN`/`SUPABASE_DB_PASSWORD`,
  а `api.supabase.com` недоступен из сети этого окружения.
- Следующий шаг: подключить экраны `index.html` к `js/supabase/*` (вход, чат с голосовыми, КБЖУ, журнал тренировок).
