-- Pruebas de la migración con roles reales (anon / authenticated), RLS, permisos y trigger.
-- Ejecutar desde la raíz del proyecto:  psql -v ON_ERROR_STOP=1 -f test/sql/10_accounts.test.sql
\set ON_ERROR_STOP on
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if not coalesce(c, false) then raise exception 'FALLO: %', msg; end if; raise notice 'ok  %', msg; end $$;

\echo '== 1. La migración se ejecuta dos veces sin errores (idempotente)'
\i supabase-migration-v2.sql
\i supabase-migration-v2.sql

\echo '== 2. UUID offline igual al de Minecraft/launcher'
select pg_temp.ok(public.offline_uuid('Iker')  = '905e157e-079b-348a-87fa-f33d937b6d26'::uuid, 'offline_uuid(Iker)');
select pg_temp.ok(public.offline_uuid('Steve') = '5627dd98-e6be-3c21-b8a8-e92344183641'::uuid, 'offline_uuid(Steve)');

\echo '== 3. El trigger crea el perfil al registrarse (sin necesidad de confirmar el correo)'
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000a1', 'a@x.com', '{"username":"Iker"}');
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000a2', 'b@x.com', '{"username":"iker"}');
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000a3', 'c@x.com', '{}');
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000a4', 'd@x.com', '{"username":"x"}');
select pg_temp.ok(exists (select 1 from public.profiles where user_id = '00000000-0000-0000-0000-0000000000a1' and username = 'Iker' and uuid = public.offline_uuid('Iker')), 'perfil creado con usuario y UUID correctos');
select pg_temp.ok(not exists (select 1 from public.profiles where user_id in ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000a4')), 'usuario ocupado / vacío / inválido: el registro no se rompe y no hay perfil');

\echo '== 4. Rol anon: solo lectura pública'
do $$ declare n int; ins boolean := false; upd boolean := false; del boolean := false; cl boolean := false; av1 boolean; av2 boolean; begin
  set local role anon;
  select count(*) into n from public.profiles;
  begin insert into public.profiles (user_id, username, uuid) values (gen_random_uuid(), 'Hack_1', gen_random_uuid()); exception when insufficient_privilege then ins := true; end;
  begin update public.profiles set skin_url = 'x'; exception when insufficient_privilege then upd := true; end;
  begin delete from public.profiles; exception when insufficient_privilege then del := true; end;
  begin perform public.claim_profile('Zed_1'); exception when insufficient_privilege then cl := true; end;
  av1 := public.username_available('Libre_1'); av2 := public.username_available('IKER');
  reset role;
  perform pg_temp.ok(n >= 1, 'anon puede leer perfiles públicos');
  perform pg_temp.ok(ins and upd and del, 'anon no puede insertar, modificar ni borrar');
  perform pg_temp.ok(cl, 'anon no puede ejecutar claim_profile');
  perform pg_temp.ok(av1 and not av2, 'username_available: libre / ocupado sin distinguir mayúsculas');
end $$;

\echo '== 5. Usuario autenticado sin perfil: claim_profile seguro e idempotente'
do $$ declare r public.profiles; r2 public.profiles; taken boolean := false; bad boolean := false; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
  set local role authenticated;
  begin perform public.claim_profile('Iker'); exception when unique_violation then taken := true; end;
  begin perform public.claim_profile('x'); exception when sqlstate '22023' then bad := true; end;
  r := public.claim_profile('Nuevo_2');
  r2 := public.claim_profile('Otro_3');
  reset role;
  perform pg_temp.ok(taken, 'usuario ocupado por otra cuenta -> USERNAME_TAKEN');
  perform pg_temp.ok(bad, 'usuario inválido -> INVALID_USERNAME');
  perform pg_temp.ok(r.username = 'Nuevo_2' and r2.username = 'Nuevo_2' and r.uuid = public.offline_uuid('Nuevo_2'), 'reclamar es idempotente y no duplica');
end $$;
select pg_temp.ok((select count(*) from public.profiles where user_id = '00000000-0000-0000-0000-0000000000a2') = 1, 'un solo perfil por usuario');

\echo '== 6. Usuario autenticado: solo edita su skin, capa y modelo'
do $$ declare u1 constant text := '00000000-0000-0000-0000-0000000000a1'; n int; n2 int; chk boolean := false; den boolean := false; ins boolean := false; del boolean := false; begin
  perform set_config('request.jwt.claim.sub', u1, true);
  set local role authenticated;
  update public.profiles set model = 'slim', skin_url = 'https://x.supabase.co/storage/v1/object/public/skins/' || u1 || '/abc.png' where user_id = u1::uuid;
  get diagnostics n = row_count;
  begin update public.profiles set skin_url = 'https://evil.example/x.png' where user_id = u1::uuid; exception when check_violation then chk := true; end;
  begin update public.profiles set username = 'Hack_1' where user_id = u1::uuid; exception when insufficient_privilege then den := true; end;
  update public.profiles set model = 'slim' where user_id = '00000000-0000-0000-0000-0000000000a2';
  get diagnostics n2 = row_count;
  begin insert into public.profiles (user_id, username, uuid) values (gen_random_uuid(), 'Hack_2', gen_random_uuid()); exception when insufficient_privilege then ins := true; end;
  begin delete from public.profiles where user_id = u1::uuid; exception when insufficient_privilege then del := true; end;
  reset role;
  perform pg_temp.ok(n = 1, 'actualiza su propio perfil');
  perform pg_temp.ok(chk, 'una URL fuera de su carpeta del bucket es rechazada');
  perform pg_temp.ok(den, 'no puede cambiar username ni uuid');
  perform pg_temp.ok(n2 = 0, 'RLS: no puede editar el perfil de otro usuario');
  perform pg_temp.ok(ins and del, 'no puede insertar ni borrar perfiles');
end $$;

\echo '== 7. Reparación de cuentas antiguas y borrado en cascada'
alter table auth.users disable trigger on_auth_user_created;
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000a5', 'e@x.com', '{"username":"Back_5"}');
alter table auth.users enable trigger on_auth_user_created;
\i supabase-migration-v2.sql
select pg_temp.ok(exists (select 1 from public.profiles where user_id = '00000000-0000-0000-0000-0000000000a5' and username = 'Back_5'), 'la migración repara usuarios sin perfil que guardaron su usuario');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.ok(not exists (select 1 from public.profiles where user_id = '00000000-0000-0000-0000-0000000000a1'), 'borrar el usuario elimina su perfil (cascada)');
\echo 'TODAS LAS PRUEBAS SQL PASARON'
