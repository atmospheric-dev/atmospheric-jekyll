-- =====================================================================
-- Atmospheric: подборки из конструктора плейлиста
-- =====================================================================
-- Таблица playlists:
--   id, user_id, slug (публичная ссылка /pl.html?slug=...),
--   title, params jsonb (фильтры конструктора), items jsonb (треки),
--   hero (картинка шапки из covers/heroes/), created_at, updated_at.
--
-- Читать могут все (шаринг ссылкой), создавать/менять/удалять — только
-- вошедший автор своих подборок.
--
-- Запускать вручную в SQL-редакторе Supabase (Database → SQL Editor).
-- =====================================================================

create table if not exists public.playlists (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  slug       text not null unique,
  title      text not null default '',
  params     jsonb not null default '{}'::jsonb,
  items      jsonb not null default '[]'::jsonb,
  hero       text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists playlists_user_idx on public.playlists (user_id, created_at desc);
create index if not exists playlists_slug_idx on public.playlists (slug);

alter table public.playlists enable row level security;

drop policy if exists "playlists_read" on public.playlists;
create policy "playlists_read"
  on public.playlists
  for select
  using (true);

drop policy if exists "playlists_insert_own" on public.playlists;
create policy "playlists_insert_own"
  on public.playlists
  for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "playlists_update_own" on public.playlists;
create policy "playlists_update_own"
  on public.playlists
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "playlists_delete_own" on public.playlists;
create policy "playlists_delete_own"
  on public.playlists
  for delete
  to authenticated
  using (user_id = auth.uid());
