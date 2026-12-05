-- Xenium Client: cuentas y skins en la nube (pegar en Supabase > SQL Editor > Run)
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_]{3,16}$'),
  uuid uuid not null unique,
  model text not null default 'classic' check (model in ('classic','slim')),
  skin_url text,
  cape_url text,
  updated_at timestamptz not null default now()
);
create unique index if not exists profiles_username_lower on public.profiles (lower(username));
alter table public.profiles enable row level security;
create policy "perfiles_publicos" on public.profiles for select using (true);
create policy "crear_propio" on public.profiles for insert to authenticated with check (auth.uid() = user_id);
create policy "editar_propio" on public.profiles for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('skins', 'skins', true, 102400, array['image/png']) on conflict (id) do nothing;
create policy "skins_publicas" on storage.objects for select using (bucket_id = 'skins');
create policy "skins_subir_propias" on storage.objects for insert to authenticated with check (bucket_id = 'skins' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "skins_actualizar_propias" on storage.objects for update to authenticated using (bucket_id = 'skins' and (storage.foldername(name))[1] = auth.uid()::text);
