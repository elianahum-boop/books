create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
create table private.catalog_owner (
 email text primary key check (email = lower(email))
);
alter table private.catalog_owner enable row level security;
revoke all on private.catalog_owner from public, anon, authenticated;
grant select on private.catalog_owner to authenticated;
create policy own_verified_email on private.catalog_owner for select to authenticated
 using (email = lower((select auth.jwt()->>'email')));
create function public.is_catalog_owner() returns boolean
language sql stable security invoker set search_path = ''
as $$ select exists(select 1 from private.catalog_owner where email = lower((select auth.jwt()->>'email'))); $$;
revoke all on function public.is_catalog_owner() from public, anon;
grant execute on function public.is_catalog_owner() to authenticated;
create table public.books (
 id text primary key,
 title text not null check(length(btrim(title)) between 1 and 500),
 author text not null check(length(btrim(author)) between 1 and 300),
 rating integer check(rating between 1 and 5),
 updated_at timestamptz not null default now()
);
create unique index books_title_author_unique on public.books (lower(btrim(title)), lower(btrim(author)));
alter table public.books enable row level security;
revoke all on public.books from public, anon, authenticated;
grant select, insert, update, delete on public.books to authenticated;
create policy owner_read on public.books for select to authenticated using ((select public.is_catalog_owner()));
create policy owner_insert on public.books for insert to authenticated with check ((select public.is_catalog_owner()));
create policy owner_update on public.books for update to authenticated using ((select public.is_catalog_owner())) with check ((select public.is_catalog_owner()));
create policy owner_delete on public.books for delete to authenticated using ((select public.is_catalog_owner()));
