-- Xenium Client · migración v2 (cuentas y skins)

-- 1) Tabla -----------------------------------------------------------------
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  uuid uuid not null,
  model text not null default 'classic',
  skin_url text,
  cape_url text,
  updated_at timestamptz not null default now()
);
alter table public.profiles add column if not exists model text not null default 'classic';
alter table public.profiles add column if not exists skin_url text;
alter table public.profiles add column if not exists cape_url text;
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

alter table public.profiles drop constraint if exists profiles_username_check;
alter table public.profiles drop constraint if exists profiles_username_format;
alter table public.profiles add constraint profiles_username_format check (username ~ '^[A-Za-z0-9_]{3,16}$');
alter table public.profiles drop constraint if exists profiles_model_check;
alter table public.profiles drop constraint if exists profiles_model_valid;
alter table public.profiles add constraint profiles_model_valid check (model in ('classic', 'slim'));
-- las URLs solo pueden apuntar a la carpeta propia del bucket "skins"
alter table public.profiles drop constraint if exists profiles_skin_url_own;
alter table public.profiles add constraint profiles_skin_url_own check
  (skin_url is null or (char_length(skin_url) < 400 and skin_url like '%/storage/v1/object/public/skins/' || user_id::text || '/%')) not valid;
alter table public.profiles drop constraint if exists profiles_cape_url_own;
alter table public.profiles add constraint profiles_cape_url_own check
  (cape_url is null or (char_length(cape_url) < 400 and cape_url like '%/storage/v1/object/public/skins/' || user_id::text || '/%')) not valid;

-- unicidad sin distinguir mayúsculas y un UUID offline único por usuario
create unique index if not exists profiles_username_lower on public.profiles (lower(username));
create unique index if not exists profiles_uuid_unique on public.profiles (uuid);

-- 2) UUID offline de Minecraft: UUID.nameUUIDFromBytes("OfflinePlayer:" + nombre) -------
create or replace function public.offline_uuid(p_name text) returns uuid
language sql immutable parallel safe set search_path = '' as $$
  select (substr(h, 1, 12) || '3' || substr(h, 14, 3)
          || to_hex((get_byte(decode(substr(h, 17, 2), 'hex'), 0) & 63) | 128)
          || substr(h, 19, 14))::uuid
  from (select md5('OfflinePlayer:' || p_name) as h) t
$$;

-- 3) Perfil automático al registrarse (aunque haya que confirmar el correo) -------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v text := nullif(btrim(new.raw_user_meta_data ->> 'username'), '');
begin
  if v is not null and v ~ '^[A-Za-z0-9_]{3,16}$' then
    begin
      insert into public.profiles (user_id, username, uuid)
      values (new.id, v, public.offline_uuid(v)) on conflict (user_id) do nothing;
    exception
      when unique_violation then null;   -- usuario ocupado: el launcher pedirá otro (claim_profile)
      when others then raise warning 'handle_new_user: %', sqlerrm;
    end;
  end if;
  return new;   -- el registro nunca se bloquea por el perfil
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4) Funciones llamadas por el launcher -----------------------------------------------
create or replace function public.username_available(p_username text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where lower(username) = lower(p_username))
$$;

create or replace function public.claim_profile(p_username text) returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare v public.profiles; uid uuid := auth.uid();
begin
  if uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '28000'; end if;
  select * into v from public.profiles where user_id = uid;
  if found then return v; end if;                       -- idempotente
  if p_username is null or p_username !~ '^[A-Za-z0-9_]{3,16}$' then
    raise exception 'INVALID_USERNAME' using errcode = '22023';
  end if;
  begin
    insert into public.profiles (user_id, username, uuid)
    values (uid, p_username, public.offline_uuid(p_username)) returning * into v;
  exception when unique_violation then
    select * into v from public.profiles where user_id = uid;   -- carrera con el trigger
    if found then return v; end if;
    raise exception 'USERNAME_TAKEN' using errcode = '23505';
  end;
  return v;
end $$;

revoke all on function public.username_available(text) from public, anon, authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
revoke all on function public.claim_profile(text) from public, anon, authenticated;
grant execute on function public.claim_profile(text) to authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- 5) Reparar usuarios que ya existen sin perfil (si guardaron su usuario al registrarse) ---
insert into public.profiles (user_id, username, uuid)
select u.id, n.name, public.offline_uuid(n.name)
from auth.users u
cross join lateral (select nullif(btrim(u.raw_user_meta_data ->> 'username'), '') as name) n
where n.name ~ '^[A-Za-z0-9_]{3,16}$'
  and not exists (select 1 from public.profiles p where p.user_id = u.id)
  and not exists (select 1 from public.profiles p where lower(p.username) = lower(n.name))
on conflict do nothing;

-- 6) RLS (activada) y permisos mínimos --------------------------------------------------
alter table public.profiles enable row level security;
drop policy if exists "perfiles_publicos" on public.profiles;
drop policy if exists "crear_propio" on public.profiles;
drop policy if exists "editar_propio" on public.profiles;
drop policy if exists perfiles_select on public.profiles;
drop policy if exists perfiles_update_own on public.profiles;
create policy perfiles_select on public.profiles for select to anon, authenticated using (true);
create policy perfiles_update_own on public.profiles for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on table public.profiles from anon, authenticated;
grant usage on schema public to anon, authenticated;
grant select on table public.profiles to anon, authenticated;
-- el cliente solo puede cambiar su skin, capa y modelo; nunca username ni uuid; no inserta ni borra
grant update (model, skin_url, cape_url, updated_at) on table public.profiles to authenticated;

-- 7) Almacenamiento de skins ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('skins', 'skins', true, 102400, array['image/png'])
on conflict (id) do update set public = true, file_size_limit = 102400, allowed_mime_types = array['image/png'];
drop policy if exists "skins_publicas" on storage.objects;
drop policy if exists "skins_subir_propias" on storage.objects;
drop policy if exists "skins_actualizar_propias" on storage.objects;
create policy "skins_publicas" on storage.objects for select using (bucket_id = 'skins');
create policy "skins_subir_propias" on storage.objects for insert to authenticated
  with check (bucket_id = 'skins' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "skins_actualizar_propias" on storage.objects for update to authenticated
  using (bucket_id = 'skins' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
