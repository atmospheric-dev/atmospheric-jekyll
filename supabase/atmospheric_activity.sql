-- =====================================================================
-- Atmospheric: статистика профиля и список рецензий пользователя
-- =====================================================================
-- Назначение:
--   * profile_stats(p_user uuid)          — публичная статистика профиля
--   * user_reviews_list(p_user uuid)       — список опубликованных рецензий
--
-- Новых таблиц нет. Колонки и RLS существующих таблиц не меняются —
-- только две функции SECURITY DEFINER с search_path=public, чтобы
-- гость мог посмотреть статистику и рецензии чужого профиля, не открывая
-- напрямую ratings / marks / user_reviews.
--
-- Используемые существующие объекты (по клиентскому коду):
--   profiles(id, visitor_id, streak, streak_date)
--   ratings(album, visitor, value, created_at)
--   marks  — отметки альбомов по visitor (см. RPC my_diary/album_marks_get);
--            здесь читаем через my_diary, чтобы не зависеть от имени таблицы.
--   user_reviews(user_id, album, status, created_at)
--
-- Запускать вручную в SQL-редакторе Supabase после проверки.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Статистика профиля
-- ---------------------------------------------------------------------
-- Возвращает jsonb:
--   {
--     "streak": int, "streak_date": date,
--     "ratings": [ { "album": text, "value": int, "created_at": ts }, ... ],
--     "diary":   [ { "album": text, "mark": text, "logged_at": ts }, ... ]
--   }
-- Функция переиспользует уже существующую RPC my_diary(p_visitor, p_limit),
-- поэтому имя/структура таблицы отметок не фиксируется здесь.

create or replace function public.profile_stats(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_visitor text;
  v_streak  int;
  v_date    date;
  v_ratings jsonb := '[]'::jsonb;
  v_diary   jsonb := '[]'::jsonb;
begin
  select visitor_id, streak, streak_date
    into v_visitor, v_streak, v_date
  from public.profiles
  where id = p_user;

  if v_visitor is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'album', album,
             'value', value,
             'created_at', created_at
           ) order by created_at desc), '[]'::jsonb)
      into v_ratings
    from public.ratings
    where visitor = v_visitor;

    begin
      select coalesce(jsonb_agg(jsonb_build_object(
               'album', d.album,
               'mark',  d.mark,
               'logged_at', d.logged_at
             )), '[]'::jsonb)
        into v_diary
      from public.my_diary(v_visitor, 2000) as d;
    exception when others then
      v_diary := '[]'::jsonb;
    end;
  end if;

  return jsonb_build_object(
    'streak', coalesce(v_streak, 0),
    'streak_date', v_date,
    'ratings', v_ratings,
    'diary', v_diary
  );
end;
$$;

grant execute on function public.profile_stats(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Список опубликованных рецензий пользователя
-- ---------------------------------------------------------------------
-- Возвращает строки: album (slug), created_at.
-- Только статусы approved / published — как в бейджах профиля.

create or replace function public.user_reviews_list(p_user uuid)
returns table(album text, created_at timestamptz)
language sql
security definer
set search_path = public
stable
as $$
  select r.album, r.created_at
  from public.user_reviews r
  where r.user_id = p_user
    and r.status in ('approved', 'published')
  order by r.created_at desc;
$$;

grant execute on function public.user_reviews_list(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Откат (если понадобится):
--   drop function if exists public.profile_stats(uuid);
--   drop function if exists public.user_reviews_list(uuid);
-- ---------------------------------------------------------------------
