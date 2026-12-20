---
name: dba-rls-checklist
description: Security checklist for DBA Row Level Security, grants, SECURITY DEFINER functions, Storage policies and Edge Functions. Use when adding or reviewing a table, policy, RPC, bucket or Edge Function, and in the security half of a code review.
---

# DBA — чеклист RLS и доступа

Пройдите каждый пункт для каждой новой/изменённой таблицы, функции, bucket'а и Edge Function.
Ответ «не знаю» = тест в `supabase/tests/`.

## Таблица
- [ ] `enable row level security` (CI проверяет все таблицы `public`).
- [ ] `revoke all … from anon, authenticated`; `anon` не получает ничего без явной причины.
- [ ] `grant select` — да; `insert`/`update` — **поколоночно**, без `id`-подмены владельца,
      без служебных колонок (`created_at`, статусы, счётчики, `*_by` ставятся default/триггером).
- [ ] Колонка-владелец (`client_id`, `owner_id`, `trainer_id`) имеет `default auth.uid()`
      и политика `with check (<owner> = (select auth.uid()))`.
- [ ] Политики раздельно на `select` / `insert` / `update` / `delete`; у `update` есть и
      `using`, и `with check` (иначе можно «переписать» строку на чужого владельца).
- [ ] Роль проверяется: `private.current_account_role() = 'trainer'|'client'` там, где действие
      ролевое. Роль тренера — **подтверждённая** (см. ниже), не только самозаявленная.
- [ ] Связь «тренер ↔ клиент» — только `status = 'active'` (`private.is_trainer_of`,
      `private.is_client_of`). Бывший (`ended`) и ожидающий (`pending`) тренер не видят данных.
- [ ] Переключатели клиента (например `photos_visible_to_trainer`) учтены в **той же**
      функции-помощнике, что используют таблица и Storage — одно правило на всё.
- [ ] Смена состояния (принять, завершить, оплатить, отметить) — через RPC, без `update`-политики
      на колонку статуса.

## Функции
- [ ] `security definer` только если без неё не обойтись; всегда `set search_path = ''`,
      все объекты с схемой.
- [ ] Внутри — проверка вызывающего (`auth.uid()`, роль, связь); не доверять параметрам вида
      `p_user_id` без сверки с `auth.uid()` (кроме функций только для `service_role`).
- [ ] `revoke execute … from public, anon`; `grant execute` — только нужной роли.
- [ ] Функции только для Edge Functions — `grant … to service_role`, у `authenticated` нет.
- [ ] Помощники политик — в `private` (не видна через API), `stable`, без побочных эффектов.
- [ ] Ошибки — `raise exception … using errcode = '42501'` (нет прав) / `'22023'` (плохие данные);
      текст без персональных данных.

## Storage
- [ ] Bucket приватный, если в нём персональные данные (фото тела, документы). Публичный —
      только осознанно (аватары) и с записью «[ASSUMPTION]» в отчёте.
- [ ] `file_size_limit` и `allowed_mime_types` заданы.
- [ ] Путь объекта начинается с `<uid>/`; политики `insert`/`delete` проверяют
      `(storage.foldername(name))[1] = auth.uid()::text`, `select` — тем же помощником, что таблица.
- [ ] Строка в таблице ссылается на объект (`storage_path unique`, проверка префикса);
      удаление строки → удаление объекта (код или триггер), без «сирот».

## Edge Functions
- [ ] `getRequestUser()` → 401 без сессии; `isAllowedOrigin()` → 403 для чужих источников.
- [ ] Роль и связь проверяются на сервере (service client), а не по данным из тела запроса.
- [ ] Секреты — только из `Deno.env`, у каждого назначения **свой** секрет (не выводить ключи
      шифрования из `SUPABASE_SERVICE_ROLE_KEY`). Отсутствие секрета → понятная ошибка, без утечки.
- [ ] Ответы об ошибках без деталей БД; логи через `_shared/failure-log.js` (санитизация).
- [ ] Токены в ссылках: случайные ≥ 32 байт, в БД только хэш; срок жизни; одноразовость;
      привязка к e-mail/аккаунту получателя.

## Тесты (минимум на каждую новую таблицу/RPC)
| Кто | Ожидание |
|---|---|
| владелец данных | читает/пишет своё |
| активный тренер | то, что разрешено правкой, и ничего больше |
| бывший / ожидающий тренер | ничего |
| другой клиент / другой тренер | ничего |
| `anon` | ничего (`tests.fails` или 0 строк) |
| `service_role` | только то, что нужно функции |

После правки: `npm run test:sql` (хук запускает его сам), затем живая проверка e2e с
тестовыми пользователями `dba-e2e-test+…@example.com`, которые скрипт удаляет в конце.
