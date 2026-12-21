-- ═══════════════════════════════════════════════════════════════════════════
-- Datos "de antes" de la migración 20261220000001_armarios_y_viajes.
-- scripts/probar-rls.mjs lo ejecuta justo ANTES de aplicarla, cuando la base
-- tiene las migraciones 1 a 5, igual que producción. Así se prueba que la
-- migración conserva todo lo que ya tenía alguien que usaba la app.
--
-- L: usa la app desde antes. Catálogo, prendas en todos los estados (una
--    archivada, una en el cesto y una borrada), una excepción, outfits (uno
--    con la prenda borrada), perfume, evento con ocasión, historial, eventos
--    de prendas, preferencias y una foto.
-- M: se registró pero nunca abrió la app: no tiene ningún dato.
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null
set client_min_messages = notice;

\set L '00000000-0000-4000-8000-00000000000c'
\set M '00000000-0000-4000-8000-00000000000d'

insert into auth.users (id, email) values (:'L', 'l@example.test'), (:'M', 'm@example.test');

set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'L', 'role', 'authenticated')::text, false);
select public.seed_default_catalog();

insert into public.garments
  (id, name, type_id, style_ids, color, warmth, climate, wash_after_uses, uses_since_wash, status, notes, photo_path)
select v.id::uuid, v.name, t.id, array(select s.id from public.styles s where s.name = any (v.styles) order by s.sort_order),
       v.color, v.warmth, v.climate, v.wash, v.uses, v.status, v.notes,
       case when v.photo then :'L' || '/garments/' || v.id || '-1.webp' end
from (values
  ('0000000c-0000-4000-8000-000000000001', 'Camiseta blanca', 'Camiseta', array['Casual'],                 'Blanco', 'light',  'hot',  1,  0, 'available', 'Algodón',        true),
  ('0000000c-0000-4000-8000-000000000002', 'Jeans oscuros',   'Jeans',    array['Casual', 'Smart casual'], 'Azul',   'medium', 'all',  4,  4, 'laundry',   null,             true),
  ('0000000c-0000-4000-8000-000000000003', 'Tenis blancos',   'Tenis',    array['Casual', 'Deportivo'],    'Blanco', 'medium', 'all',  0,  0, 'available', null,             false),
  ('0000000c-0000-4000-8000-000000000004', 'Chamarra vieja',  'Chamarra', array['Casual'],                 'Negro',  'warm',   'cold', 10, 2, 'archived',  'Ya no me queda', false),
  ('0000000c-0000-4000-8000-000000000005', 'Camisa borrada',  'Camisa',   array['Formal'],                 'Azul',   'light',  'all',  2,  0, 'available', null,             false)
) as v(id, name, type_name, styles, color, warmth, climate, wash, uses, status, notes, photo)
join public.garment_types t on t.name = v.type_name;
update public.garments set deleted_at = now() where id = '0000000c-0000-4000-8000-000000000005';

insert into public.garment_rules (garment_a, garment_b, allowed)
values ('0000000c-0000-4000-8000-000000000001', '0000000c-0000-4000-8000-000000000004', false);

insert into public.outfits (id, name, tags, garment_ids, favorite, photo_paths, notes) values
  ('0000000c-0000-4000-8000-000000000010', 'Sábado', '{casual,"fin de semana"}',
   '{0000000c-0000-4000-8000-000000000001,0000000c-0000-4000-8000-000000000002,0000000c-0000-4000-8000-000000000003}',
   true, array[:'L' || '/outfits/0000000c-0000-4000-8000-000000000010/foto.webp'], 'Mi favorito'),
  ('0000000c-0000-4000-8000-000000000011', 'Con la camisa borrada', '{}',
   '{0000000c-0000-4000-8000-000000000005,0000000c-0000-4000-8000-000000000002}', false, '{}', null);

insert into public.perfumes (id, name, notes) values ('0000000c-0000-4000-8000-000000000020', 'Perfume de L', 'Cítrico');
insert into public.outfit_events (id, name, sort_order) values ('0000000c-0000-4000-8000-000000000030', 'Pulcro', 10);
insert into public.occasions (id, event_id, name, style_ids, perfumes_mild, sort_order)
select '0000000c-0000-4000-8000-000000000031', '0000000c-0000-4000-8000-000000000030', 'Oficina',
       array(select id from public.styles where name = 'Smart casual'), '{0000000c-0000-4000-8000-000000000020}', 10;

insert into public.wear_log (id, worn_on, garment_ids, outfit_id, perfume_id) values
  ('0000000c-0000-4000-8000-000000000040', current_date - 1,
   '{0000000c-0000-4000-8000-000000000001,0000000c-0000-4000-8000-000000000002,0000000c-0000-4000-8000-000000000003}',
   '0000000c-0000-4000-8000-000000000010', '0000000c-0000-4000-8000-000000000020');
insert into public.garment_events (kind, garment_ids) values
  ('shown', '{0000000c-0000-4000-8000-000000000001,0000000c-0000-4000-8000-000000000002}'),
  ('reject_strong', '{0000000c-0000-4000-8000-000000000003}');

update public.user_settings set prefs = '{"theme": "dark", "weekStart": 1}';

insert into storage.objects (bucket_id, name, owner)
values ('wardrobe', :'L' || '/garments/0000000c-0000-4000-8000-000000000001-1.webp', :'L');

reset role;

select rls_test.counts(format('select 1 from public.garments where user_id = %L', :'L'), 5,
  'Antes de la migración 6: L tiene 5 prendas (una archivada, una en el cesto y una borrada)');
select rls_test.counts(format('select 1 from public.user_settings where user_id = %L', :'M'), 0,
  'Antes de la migración 6: M no tiene ningún dato');

select rls_test.fotografiar('20261220000001_armarios_y_viajes', array[:'L']::uuid[]);
