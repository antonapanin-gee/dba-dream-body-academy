---
name: dba-migrations
description: Rules for writing, testing and shipping a Supabase migration in DBA (supabase/migrations/*.sql). Use before creating or changing any migration, SQL function, trigger, grant, Storage bucket or policy, and before the deploy that applies it.
---

# DBA — правила миграций

Проект Supabase `yhojzgomqmqvudcmnnob`. Миграции применяет только workflow «Supabase deploy»
(`dry_run = false`), никогда руками из сессии. Supabase MCP в сессиях — **только чтение**
(`.mcp.json`, `--read-only`): им смотрят схему, данные и логи, но ничего не меняют.

## 1. Только вперёд
- Старую миграцию **не правим и не удаляем**, даже если она ещё не применена на живом проекте:
  её мог применить кто-то другой, а CI сверяет список с живым проектом.
- Откат схемы = **новая** миграция, которая отменяет изменение, или флаг в `js/features.js`,
  который перестаёт использовать новые таблицы/колонки.
- Удаление колонки/таблицы — отдельным релизом после того, как код, который их читает,
  уже ушёл из `main` (сначала перестать читать, потом удалить).

## 2. Имя и шапка
- Файл: `supabase/migrations/YYYYMMDDHHMMSS_<snake_case>.sql`, время позже всех существующих
  (`ls supabase/migrations | tail -1`).
- Первые строки — комментарий: правка/этап, модуль (`DBA-Mxx`), что меняется, кто что видит,
  и строка `Forward-only, additive.` (или почему нет).
- Один PR = обычно одна миграция; её имя записывается в RELEASES.md в строку версии.

## 3. Аддитивность и совместимость
- Новые колонки — с `default` или `null`, чтобы старый код сайта (CDN держит страницу ~10 мин)
  продолжал работать **до и после** миграции.
- Сайт должен выдерживать обе стороны: до миграции (новых колонок/RPC ещё нет — функция
  скрывается, ошибки ловятся) и после.
- `check`-ограничения на существующие данные: сначала проверьте живые данные
  (MCP `execute_sql`, только `select`), иначе миграция упадёт при деплое.
- Меняя `check` или enum-список (`kind in (...)`), пишите `drop constraint if exists` +
  `add constraint` с полным новым списком.

## 4. Безопасность в каждой миграции
- Каждая новая таблица в `public`: `alter table … enable row level security;` — иначе
  `validate-sql.sh` падает («Tables without RLS»).
- `revoke all … from anon, authenticated;` затем явные, по возможности **поколоночные**
  `grant` (insert/update только тех колонок, что пользователь вправе задавать).
- Функции: `security definer` только когда нужно, всегда `set search_path = ''`, все имена
  с схемой (`public.x`, `private.y`, `auth.uid()`). Помощники RLS — в схеме `private`.
- RPC: `revoke execute … from public, anon;` и `grant execute … to authenticated` (или только
  `service_role`, если её вызывает Edge Function).
- Подробный чеклист политик — скилл `dba-rls-checklist`.

## 5. Тесты — сначала (TDD)
1. Сначала тест `supabase/tests/NNN_<тема>.sql` (номер больше последнего): фикстуры
   `auth.users` с `raw_user_meta_data` (`account_role`), `tests.login(uid)`, `reset role`.
   Помощники: `tests.ok(cond, msg)`, `tests.fails(sql, msg)`, `tests.fails_with(sql, sqlstate, msg)`,
   `tests.count_rows(sql)`. UUID фикстур — свой диапазон (`…0000NNNN`), чтобы не пересекаться.
2. Запустите `npm run test:sql` — новый тест должен **упасть** (красный).
3. Пишите миграцию, пока не станет зелёным. Хук `.claude/hooks/sql-tests-on-migration.sh`
   сам запускает весь набор после каждой правки миграции/теста и показывает ошибку.
4. Обязательно проверьте: владелец может, активный тренер может/не может, бывший и ожидающий
   тренер, посторонний клиент, `anon` — не могут.
- `tests.count_rows` не оборачивает DML: для `delete … returning` используйте
  `with d as (delete … returning 1) select tests.ok(count(*) = …, '…') from d`.
- Функции `storage.*` есть в шиме `supabase/tests/supabase_shim.sql`; если нужна новая
  функция платформы — добавьте её в шим, а не в миграцию.

## 6. Релиз
1. PR → CI (`check`, `e2e`) зелёный → squash merge.
2. **Снимок базы**: «Supabase app check» → `db-snapshot` (`snapshot_label=before-vX.Y.Z`),
   запись в RELEASES.md → «Снимки».
3. «Supabase deploy» (workflow id 450532445), `ref=main`, `dry_run=false`; в логе
   `Applying migration <имя>`.
4. Подождать ~10 минут (CDN Pages) → живая проверка (`Supabase app check`, задача `*-e2e`).
5. Тег версии через «Release tag» → строка в RELEASES.md.

## Не делать
- Не применять SQL на живом проекте из сессии (MCP read-only, Management API — только workflow).
- Не печатать секреты, e-mail и id реальных пользователей в логах (репозиторий публичный).
- Не использовать `drop … cascade` на живых данных без отдельного решения владельца.
