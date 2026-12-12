# DBA — тестовое веб-приложение

> Backend (Supabase, project ref `yhojzgomqmqvudcmnnob`) is being added — see **Supabase backend** below, `MODULES.md` and `docs/`.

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

Отдельный Supabase-проект **dba-dream-body-academy** (ref `yhojzgomqmqvudcmnnob`). Текущий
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

Подключение в браузере: публичная конфигурация `supabase-config.js` (URL проекта
`yhojzgomqmqvudcmnnob` + publishable-ключ, он публичный по замыслу — доступ ограничивает RLS)
подключается перед `js/supabase/browser.js`. Страница `account.html` — регистрация, вход, профиль
и каталоги на реальном Supabase. Главная `index.html` использует ту же конфигурацию и ту же сессию
(`js/home-supabase.js`): вход на одной странице виден на другой; в шапке — имя/e-mail и «Выйти» либо
ссылка «Войти», ниже — карточки каталогов упражнений и продуктов (КБЖУ) из базы; без входа — форма входа
вместо карточек (каталоги по RLS доступны только авторизованным). Service-role/secret ключ в клиентском коде запрещён (код отказывается его использовать).
Проверка: workflow **Supabase app check** (`inspect` — публичный ключ и настройки Auth, `set-auth-urls`,
`e2e` — регистрация/вход тестовым пользователем с последующим удалением; браузерная проверка
`account.html` и главной — общая сессия, карточки, вход/выход; в PR — на локально поднятой ветке,
при запуске с `deployed_url` — на опубликованном сайте).

### Каталог упражнений MoveKit (CC BY 4.0)

Глобальный каталог упражнений дополнен базой [MoveKit](https://huggingface.co/datasets/movekit/exercise-database)
(697 упражнений, ревизия `842c9e8`): импортировано 679, ещё 18 совпадают с упражнениями из `seed.sql` и
пропущены. Названия, мышцы и оборудование переведены на русский (`scripts/movekit/names-ru.txt`,
`taxonomy-ru.json`), английское название хранится в `exercises.name_en`, ссылка на источник — в `source_url`,
ключ — `(source, external_id)`. Импорт — миграция `supabase/migrations/20261212090100_movekit_exercises.sql`,
она генерируется детерминированно и идемпотентна (upsert только строк `source = 'movekit'`; сиды и данные
пользователей не трогает). Пересборка:

```bash
curl -fsSL https://huggingface.co/datasets/movekit/exercise-database/resolve/842c9e8cb8445b68bd8e67eb5ed54f7f1d04bbc7/data/exercises.json -o /tmp/movekit.json
node scripts/movekit/build-migration.mjs /tmp/movekit.json   # проверяет SHA-256 и лицензию
```

Лицензия: структурированные данные — CC BY 4.0, атрибуция обязательна:
*Exercise data by [MoveKit](https://movekit.com), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
Атрибуция показывается на главной под каталогом и записана в описании каждого упражнения. Видео/постеры
MoveKit (previews.movekit.com) и тренерские инструкции под CC BY 4.0 не входят и не импортируются.

### Переменные окружения (только имена)

`SUPABASE_URL`, `SUPABASE_ANON_KEY` (публичные); `SUPABASE_PROJECT_REF`;
секреты — `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` (GitHub Actions secrets),
`SUPABASE_SERVICE_ROLE_KEY` (только серверные воркеры). См. `.env.example`.

### Применение миграций к проекту yhojzgomqmqvudcmnnob

Рекомендуется workflow **Supabase deploy** (Actions → Run workflow, сначала `dry_run`), после
добавления секретов `SUPABASE_ACCESS_TOKEN` и `SUPABASE_DB_PASSWORD` в
Settings → Secrets and variables → Actions. Альтернативы — `docs/SUPABASE.md`.

### Status / blockers

- Миграции проверены локально (PostgreSQL 16 + shim Supabase auth/storage); на удалённый проект
  **ещё не применены** — в окружении разработки нет `SUPABASE_ACCESS_TOKEN`/`SUPABASE_DB_PASSWORD`,
  а `api.supabase.com` недоступен из сети этого окружения.
- Следующий шаг: подключить экраны `index.html` к `js/supabase/*` (вход, чат с голосовыми, КБЖУ, журнал тренировок).
