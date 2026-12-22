-- ═══════════════════════════════════════════════════════════════════════════
-- Después de correr supabase/rollback/20261220000001_armarios_y_viajes.down.sql
-- sobre la base con los datos de todas las pruebas (scripts/probar-rls.mjs):
-- todo vuelve a ser como antes de la migración 6 y la app anterior funciona.
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null
set client_min_messages = notice;

\set L '00000000-0000-4000-8000-00000000000c'
\set R '00000000-0000-4000-8000-000000000011'
\set MIG '20261220000001_armarios_y_viajes'

select rls_test.esquema_igual(:'MIG', array['columna:garments.closet_id', 'columna:user_settings.default_closet_id'],
  'Revertir deja el esquema igual que antes de la migración 6, salvo las dos columnas que se conservan');
select rls_test.counts($q$
  select 1 from information_schema.columns
  where table_schema = 'public' and is_nullable = 'YES' and data_type = 'uuid'
    and (table_name, column_name) in (('garments', 'closet_id'), ('user_settings', 'default_closet_id'))
$q$, 2, 'Se conservan garments.closet_id y user_settings.default_closet_id, sin restricciones');
select rls_test.counts($q$
  select 1 from pg_class
  where relnamespace = 'public'::regnamespace and relname in ('closets', 'trips', 'trip_outfits')
$q$, 0, 'Las tablas closets, trips y trip_outfits ya no existen');
select rls_test.datos_intactos(:'MIG', :'L',
  'Revertir no cambia nada de L: prendas, fotos, outfits, historial, perfumes ni preferencias');

-- ─── La versión anterior de la app sigue funcionando ──────────────────────
insert into auth.users (id, email) values (:'R', 'r@example.test');
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'R', 'role', 'authenticated')::text, false) \g /dev/null
select rls_test.check(public.seed_default_catalog(), 'Un usuario nuevo siembra su catálogo con la función anterior');
select rls_test.affects($q$
  insert into public.garments (id, name, type_id)
  select '00000011-0000-4000-8000-000000000001', 'Creada después de revertir', id
  from public.garment_types where name = 'Jeans'
$q$, 1, 'Se pueden crear prendas sin armario, como antes');

select set_config('request.jwt.claims', json_build_object('sub', :'L', 'role', 'authenticated')::text, false) \g /dev/null
select rls_test.affects($q$
  insert into public.garments (id, name, type_id, closet_id)
  select id, name, type_id, '0000000c-0000-4000-8000-00000000dead'
  from public.garments where id = '0000000c-0000-4000-8000-000000000001'
  on conflict (id) do update set closet_id = excluded.closet_id
$q$, 1, 'Un dispositivo que todavía envía closet_id (de un armario que ya no existe) no recibe error');
select rls_test.affects($q$update public.user_settings set prefs = prefs || '{"theme": "dark"}'$q$, 1,
  'Se pueden guardar las preferencias');
reset role;
