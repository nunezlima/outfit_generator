-- ═══════════════════════════════════════════════════════════════════════════
-- Pruebas de la migración 6: armarios y viajes (ver docs/ARMARIOS_Y_VIAJES.md).
-- Se ejecuta con scripts/probar-rls.mjs después de TODAS las migraciones.
--
-- L y M ya existían antes de la migración (ver antes-de/): se comprueba que
-- recibieron su armario sin perder ni cambiar nada. N es un usuario nuevo y
-- O, otro usuario que intenta leer o tocar lo de N.
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
\set QUIET on
-- Los resultados de las consultas no interesan: cada comprobación avisa con NOTICE.
\o /dev/null
set client_min_messages = notice;

\set L '00000000-0000-4000-8000-00000000000c'
\set M '00000000-0000-4000-8000-00000000000d'
\set N '00000000-0000-4000-8000-00000000000e'
\set O '00000000-0000-4000-8000-00000000000f'
\set MIG '20261220000001_armarios_y_viajes'

-- ═══ 1. Quien ya usaba la app: su inventario pasa a "Armario principal" ═══
select rls_test.counts(format($q$
  select 1 from public.closets
  where user_id = %L and deleted_at is null and name = 'Armario principal' and sort_order = 10
$q$, :'L'), 1, 'L: la migración le crea un solo armario, "Armario principal"');
select id as l_closet from public.closets where user_id = :'L' limit 1 \gset

select rls_test.counts(format('select 1 from public.garments where user_id = %L', :'L'), 5,
  'L: conserva sus 5 prendas, sin duplicados');
select rls_test.counts(format('select 1 from public.garments where user_id = %L and closet_id is distinct from %L', :'L', :'l_closet'), 0,
  'L: todas sus prendas (también la archivada, la del cesto y la borrada) quedan en ese armario');
select rls_test.datos_intactos(:'MIG', :'L',
  'L: prendas, fotos, outfits, historial, perfumes, eventos, reglas y preferencias quedan igual (mismos id y valores)');
select rls_test.counts(format('select 1 from public.user_settings where user_id = %L and default_closet_id = %L', :'L', :'l_closet'), 1,
  'L: ese armario queda como predeterminado');
select rls_test.counts(format($q$
  select 1 from public.garments g
  where g.user_id = %1$L
    and g.updated_at <= (select ultimo from rls_test.foto_marcas
                         where migracion = %2$L and usuario = %1$L and tabla = 'garments')
$q$, :'L', :'MIG'), 0,
  'L: sus prendas cambian de updated_at, así cada dispositivo las vuelve a descargar con su armario');
select rls_test.counts(format($q$
  select 1 from public.user_settings s
  where s.user_id = %1$L
    and s.updated_at > (select ultimo from rls_test.foto_marcas
                        where migracion = %2$L and usuario = %1$L and tabla = 'user_settings')
$q$, :'L', :'MIG'), 1,
  'L: sus ajustes también, para descargar el armario predeterminado');

-- M se registró pero nunca abrió la app.
select rls_test.counts(format('select 1 from public.closets where user_id = %L and deleted_at is null', :'M'), 1,
  'M (sin datos): también recibe su armario');
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'M', 'role', 'authenticated')::text, false) \g /dev/null
select rls_test.check(public.seed_default_catalog(), 'M: al entrar por primera vez se siembra su catálogo');
select rls_test.counts('select 1 from public.closets', 1, 'M: sin crearle un segundo armario');
select rls_test.counts('select 1 from public.user_settings s join public.closets c on c.id = s.default_closet_id', 1,
  'M: con ese armario como predeterminado');
reset role;

-- ═══ 2. Usuario nuevo ══════════════════════════════════════════════════════
insert into auth.users (id, email) values (:'N', 'n@example.test'), (:'O', 'o@example.test');
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'N', 'role', 'authenticated')::text, false) \g /dev/null

select rls_test.check(public.seed_default_catalog(), 'N: seed_default_catalog() siembra su catálogo');
select rls_test.check(not public.seed_default_catalog(), 'N: seed_default_catalog() sigue siendo idempotente');
select rls_test.counts($q$select 1 from public.closets where name = 'Armario principal' and deleted_at is null$q$, 1,
  'N: el catálogo inicial incluye un armario');
select rls_test.counts('select 1 from public.user_settings s join public.closets c on c.id = s.default_closet_id', 1,
  'N: y queda como predeterminado');
select id as k1 from public.closets limit 1 \gset
select id as jeans from public.garment_types where name = 'Jeans' \gset

-- ═══ 3. Armarios ═══════════════════════════════════════════════════════════
\set K2 '0000000e-0000-4000-8000-0000000000c2'
\set K3 '0000000e-0000-4000-8000-0000000000c3'
\set K4 '0000000e-0000-4000-8000-0000000000c4'
\set K5 '0000000e-0000-4000-8000-0000000000c5'
\set K6 '0000000e-0000-4000-8000-0000000000c6'

insert into public.closets (id, name, location, sort_order) values
  (:'K2', 'Casa de mis papás', 'Puebla', 20),
  (:'K3', 'Bodega', null, 30);
select rls_test.counts('select 1 from public.closets where deleted_at is null', 3,
  'N: puede tener varios armarios, con ubicación opcional');
select rls_test.throws($q$insert into public.closets (name) values ('   ')$q$, '23514', 'Un armario necesita nombre');
select rls_test.throws(format('insert into public.closets (name) values (%L)', repeat('x', 61)), '23514',
  'El nombre de un armario tiene máximo 60 caracteres');
select rls_test.throws(format('insert into public.closets (name, location) values (%L, %L)', 'Oficina', repeat('x', 81)), '23514',
  'La ubicación tiene máximo 80 caracteres');
insert into public.closets (id, name, sort_order, updated_at) values (:'K6', 'Maleta grande', 60, '2000-01-01');
select rls_test.counts(format($q$select 1 from public.closets where id = %L and updated_at > now() - interval '1 minute'$q$, :'K6'), 1,
  'El servidor ignora el updated_at que manda el cliente para un armario');

-- ═══ 4. Cada prenda vive en un armario (trigger garments_closet) ══════════
\set G1 '0000000e-0000-4000-8000-000000000001'
\set G2 '0000000e-0000-4000-8000-000000000002'
\set G3 '0000000e-0000-4000-8000-000000000003'
\set G4 '0000000e-0000-4000-8000-000000000004'
\set G5 '0000000e-0000-4000-8000-000000000005'
\set G6 '0000000e-0000-4000-8000-000000000006'
\set G7 '0000000e-0000-4000-8000-000000000007'
\set G8 '0000000e-0000-4000-8000-000000000008'
\set G9 '0000000e-0000-4000-8000-000000000009'
\set GA '0000000e-0000-4000-8000-00000000000a'
\set GB '0000000e-0000-4000-8000-00000000000b'

insert into public.garments (id, name, type_id) values (:'G1', 'Sin armario', :'jeans');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G1', :'k1'), 1,
  'Una prenda nueva sin armario va al predeterminado (versión anterior de la app, importadores)');

update public.user_settings set default_closet_id = :'K2';
insert into public.garments (id, name, type_id) values (:'G2', 'Con otro predeterminado', :'jeans');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G2', :'K2'), 1,
  'Si cambia el predeterminado, las prendas nuevas sin armario van ahí');
update public.user_settings set default_closet_id = :'k1';

insert into public.garments (id, name, type_id, closet_id) values (:'G3', 'Elegida', :'jeans', :'K3');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G3', :'K3'), 1,
  'Una prenda nueva con armario se queda en ese armario');

update public.garments set closet_id = :'K2' where id = :'G3';
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G3', :'K2'), 1,
  'Mover: cambiar closet_id mueve la prenda');

update public.garments set closet_id = null where id = :'G3';
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G3', :'K2'), 1,
  'Un UPDATE con closet_id NULL no la saca de su armario');

update public.garments set status = 'laundry' where id = :'G3';
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G3', :'K2'), 1,
  'Editar otra cosa (p. ej. mandarla al cesto) no la cambia de armario');

insert into public.garments (id, name, type_id) values (:'G3', 'Reenviada', :'jeans')
on conflict (id) do update set name = excluded.name;
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G3', :'K2'), 1,
  'Un upsert sin closet_id (versión anterior de la app) conserva el armario');

-- Lo que hace PostgREST con un lote donde no todas las filas traen closet_id:
-- manda NULL en las que no lo traen y actualiza con EXCLUDED.
insert into public.garments (id, name, type_id, closet_id) values
  (:'G3', 'Lote mixto (existente)', :'jeans', null),
  (:'G4', 'Lote mixto (nueva)', :'jeans', null)
on conflict (id) do update set name = excluded.name, closet_id = excluded.closet_id;
select rls_test.counts(format('select 1 from public.garments where (id, closet_id) in ((%L, %L), (%L, %L))',
  :'G3', :'K2', :'G4', :'k1'), 2,
  'En un lote con closet_id NULL, la prenda existente conserva su armario y la nueva va al predeterminado');

insert into public.garments (id, name, type_id, closet_id) values (:'G3', 'Movida con upsert', :'jeans', :'K3')
on conflict (id) do update set name = excluded.name, closet_id = excluded.closet_id;
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G3', :'K3'), 1,
  'Un upsert con otro armario sí la mueve');

insert into public.closets (id, name, sort_order) values (:'K4', 'Para eliminar', 40);
select rls_test.affects(format('update public.closets set deleted_at = now() where id = %L', :'K4'), 1,
  'Un armario vacío se puede eliminar');
insert into public.garments (id, name, type_id, closet_id) values (:'G5', 'Al armario eliminado', :'jeans', :'K4');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G5', :'k1'), 1,
  'Una prenda nueva enviada a un armario eliminado va al predeterminado');
update public.garments set closet_id = :'K4' where id = :'G3';
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G3', :'K3'), 1,
  'Mover a un armario eliminado en otro dispositivo deja la prenda donde estaba');
insert into public.garments (id, name, type_id, closet_id)
values (:'G6', 'A un armario que no existe', :'jeans', '0000000e-0000-4000-8000-00000000dead');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G6', :'k1'), 1,
  'Un armario que no existe no da error: la prenda va al predeterminado');
insert into public.garments (id, name, type_id, closet_id) values (:'G7', 'Al armario de L', :'jeans', :'l_closet');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G7', :'k1'), 1,
  'El armario de otro usuario no se puede usar: la prenda queda en uno propio');
update public.garments set deleted_at = now(), closet_id = null where id = :'G6';
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'G6', :'k1'), 1,
  'Una prenda borrada conserva su armario');

update public.user_settings set default_closet_id = null;
insert into public.garments (id, name, type_id) values (:'GA', 'Sin predeterminado', :'jeans');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'GA', :'k1'), 1,
  'Sin predeterminado, una prenda nueva va al primer armario');
update public.user_settings set default_closet_id = :'K4';
insert into public.garments (id, name, type_id) values (:'GB', 'Predeterminado eliminado', :'jeans');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L', :'GB', :'k1'), 1,
  'Si el predeterminado está eliminado, una prenda nueva va al primer armario');
update public.user_settings set default_closet_id = :'k1';

select rls_test.throws(format('update public.user_settings set default_closet_id = %L', :'l_closet'), '23503',
  'El predeterminado no puede ser un armario de otro usuario');
select rls_test.throws($q$update public.user_settings set default_closet_id = '0000000e-0000-4000-8000-00000000dead'$q$, '23503',
  'El predeterminado tiene que ser un armario que exista');

-- ═══ 5. Eliminar un armario ════════════════════════════════════════════════
select rls_test.throws(format('update public.closets set deleted_at = now() where id = %L', :'K3'), '23503',
  'No se puede eliminar un armario que todavía tiene prendas');
insert into public.closets (id, name, sort_order) values (:'K5', 'Solo archivadas y borradas', 50);
insert into public.garments (id, name, type_id, closet_id, status) values (:'G8', 'Archivada', :'jeans', :'K5', 'archived');
insert into public.garments (id, name, type_id, closet_id) values (:'G9', 'Borrada', :'jeans', :'K5');
update public.garments set deleted_at = now() where id = :'G9';
select rls_test.throws(format('update public.closets set deleted_at = now() where id = %L', :'K5'), '23503',
  'Las prendas archivadas también cuentan: hay que moverlas antes');
update public.garments set closet_id = :'K2' where id = :'G8';
select rls_test.affects(format('update public.closets set deleted_at = now() where id = %L', :'K5'), 1,
  'Con sus prendas ya movidas sí se puede eliminar (las prendas borradas no lo impiden)');
select rls_test.throws(format('delete from public.closets where id = %L', :'K2'), '23503',
  'Tampoco se puede borrar de verdad un armario con prendas');
update public.user_settings set default_closet_id = :'K6';
select rls_test.affects(format('delete from public.closets where id = %L', :'K6'), 1,
  'Un armario vacío se puede borrar de verdad');
select rls_test.counts($q$select 1 from public.user_settings where default_closet_id is null and prefs = '{}'$q$, 1,
  'Si se borra de verdad el armario predeterminado, el ajuste queda vacío y la fila se conserva');
update public.user_settings set default_closet_id = :'k1';

-- ═══ 6. Viajes y su maleta ═════════════════════════════════════════════════
\set T1 '0000000e-0000-4000-8000-0000000000a1'
\set T2 '0000000e-0000-4000-8000-0000000000a2'

insert into public.trips (id, name, days, start_date, end_date, notes, suitcase_garment_ids)
values (:'T1', 'Oaxaca', 3, '2027-01-10', '2027-01-12', 'Boda el sábado', array[:'G1', :'G3', :'G8']::uuid[]);
select rls_test.counts(format('select 1 from public.trips where id = %L and cardinality(suitcase_garment_ids) = 3', :'T1'), 1,
  'Un viaje con fechas, notas y maleta con prendas de varios armarios');
select rls_test.affects($q$insert into public.trips (name, days) values ('Sin fechas', 5)$q$, 1,
  'Las fechas de un viaje son opcionales');
select rls_test.affects($q$insert into public.trips (name, days, start_date) values ('Solo la salida', 4, '2027-03-01')$q$, 1,
  'Puede tener solo la fecha de salida');
select rls_test.counts($q$select 1 from public.trips where name = 'Sin fechas' and suitcase_garment_ids = '{}'$q$, 1,
  'La maleta empieza vacía');
select rls_test.throws($q$insert into public.trips (name, days, start_date, end_date) values ('x', 3, '2027-01-12', '2027-01-10')$q$,
  '23514', 'El regreso no puede ser antes de la salida');
select rls_test.throws($q$insert into public.trips (name, days, start_date, end_date) values ('x', 3, '2027-01-10', '2027-01-14')$q$,
  '23514', 'Con las dos fechas, el número de días tiene que cuadrar');
select rls_test.throws($q$insert into public.trips (name, days) values ('x', 0)$q$, '23514', 'Un viaje dura al menos 1 día');
select rls_test.throws($q$insert into public.trips (name, days) values ('x', 366)$q$, '23514', 'Un viaje dura como máximo 365 días');
select rls_test.throws($q$insert into public.trips (name, days) values ('  ', 2)$q$, '23514', 'Un viaje necesita nombre');
select rls_test.throws(format('insert into public.trips (name, days, notes) values (%L, 2, %L)', 'x', repeat('n', 1001)), '23514',
  'Las notas de un viaje tienen máximo 1000 caracteres');
insert into public.trips (id, name, days, suitcase_garment_ids) values (:'T2', 'Fin de semana', 2, array[:'G1']::uuid[]);
select rls_test.counts(format('select 1 from public.trips where %L = any (suitcase_garment_ids)', :'G1'), 2,
  'Una prenda puede estar en varias maletas');
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L and deleted_at is null', :'G1', :'k1'), 1,
  'Estar en una maleta no mueve ni copia la prenda');
insert into public.trips (name, days, updated_at) values ('Reloj', 1, '2000-01-01');
select rls_test.counts($q$select 1 from public.trips where name = 'Reloj' and updated_at > now() - interval '1 minute'$q$, 1,
  'El servidor ignora el updated_at que manda el cliente para un viaje');

-- ═══ 7. Outfits planeados por día ══════════════════════════════════════════
\set D1 '0000000e-0000-4000-8000-0000000000d1'
\set D2 '0000000e-0000-4000-8000-0000000000d2'

insert into public.outfits (id, name, garment_ids) values
  (:'D1', 'Cena', array[:'G1', :'G3']::uuid[]),
  (:'D2', 'Outfit de N', array[:'G1']::uuid[]);
insert into public.trip_outfits (id, trip_id, day_number, name, garment_ids, source_outfit_id, sort_order) values
  ('0000000e-0000-4000-8000-0000000000b1', :'T1', 1, 'Casual para paseo', array[:'G1', :'G3']::uuid[], null, 10),
  ('0000000e-0000-4000-8000-0000000000b2', :'T1', 1, null, array[:'G1']::uuid[], null, 20),
  ('0000000e-0000-4000-8000-0000000000b3', :'T1', 3, 'Regreso', array[:'G3']::uuid[], null, 10),
  ('0000000e-0000-4000-8000-0000000000b4', :'T1', 2, 'Cena', array[:'G1', :'G3']::uuid[], :'D1', 10),
  ('0000000e-0000-4000-8000-0000000000b9', :'T2', 1, 'Excursión', array[:'G1']::uuid[], null, 10);
select rls_test.counts(format('select 1 from public.trip_outfits where trip_id = %L and day_number = 1', :'T1'), 2,
  'Un día puede tener varios outfits, con o sin nombre');
select rls_test.counts(format('select 1 from public.trip_outfits where trip_id = %L and %L = any (garment_ids)', :'T1', :'G1'), 3,
  'Una prenda se puede repetir en varios outfits del viaje');
select rls_test.throws(format('insert into public.trip_outfits (trip_id, day_number) values (%L, 0)', :'T1'), '23514',
  'Los días de un viaje empiezan en 1');
select rls_test.throws(format('insert into public.trip_outfits (trip_id, day_number) values (%L, 366)', :'T1'), '23514',
  'Los días de un viaje llegan hasta 365');
select rls_test.throws(format($q$insert into public.trip_outfits (trip_id, day_number, name) values (%L, 1, ' ')$q$, :'T1'), '23514',
  'El nombre de un outfit planeado no puede quedar en blanco (sin nombre va NULL)');
select rls_test.throws($q$insert into public.trip_outfits (trip_id, day_number) values ('0000000e-0000-4000-8000-00000000dead', 1)$q$,
  '23503', 'Un outfit planeado necesita un viaje que exista');
insert into public.trip_outfits (id, trip_id, day_number, updated_at)
values ('0000000e-0000-4000-8000-0000000000b5', :'T1', 2, '2000-01-01');
select rls_test.counts($q$select 1 from public.trip_outfits where id = '0000000e-0000-4000-8000-0000000000b5' and updated_at > now() - interval '1 minute'$q$, 1,
  'El servidor ignora el updated_at que manda el cliente para un outfit planeado');

-- La app nunca borra filas de verdad (usa deleted_at); esto pasa al borrar la cuenta.
delete from public.outfits where id = :'D1';
select rls_test.counts($q$select 1 from public.trip_outfits where id = '0000000e-0000-4000-8000-0000000000b4' and source_outfit_id is null$q$, 1,
  'Si el outfit de origen se borra de verdad, el del viaje se queda (sin el vínculo)');
select rls_test.affects(format('delete from public.trips where id = %L', :'T2'), 1, 'Un viaje se puede borrar de verdad');
select rls_test.counts($q$select 1 from public.trip_outfits where id = '0000000e-0000-4000-8000-0000000000b9'$q$, 0,
  'Y se llevan sus outfits planeados');

-- ═══ 8. Otro usuario (O) contra lo de N ═══════════════════════════════════
select set_config('request.jwt.claims', json_build_object('sub', :'O', 'role', 'authenticated')::text, false) \g /dev/null
select rls_test.check(public.seed_default_catalog(), 'O: siembra su propio catálogo');
select rls_test.counts(format('select 1 from public.closets where user_id = %L', :'N'), 0, 'O: no ve los armarios de N');
select rls_test.counts(format('select 1 from public.trips where user_id = %L', :'N'), 0, 'O: no ve los viajes de N');
select rls_test.counts(format('select 1 from public.trip_outfits where user_id = %L', :'N'), 0,
  'O: no ve los outfits planeados de N');
select rls_test.affects(format($q$update public.trips set name = 'robado', suitcase_garment_ids = '{}' where id = %L$q$, :'T1'), 0,
  'O: no puede editar un viaje de N ni vaciar su maleta');
select rls_test.affects(format('delete from public.trip_outfits where trip_id = %L', :'T1'), 0,
  'O: no puede borrar los outfits planeados de N');
select rls_test.affects(format('update public.closets set name = %L where user_id = %L', 'robado', :'N'), 0,
  'O: no puede renombrar ni eliminar los armarios de N');
select rls_test.affects(format('update public.garments set closet_id = null, name = %L where user_id = %L', 'robada', :'N'), 0,
  'O: no puede mover las prendas de N');
select rls_test.throws(format('insert into public.trip_outfits (trip_id, day_number) values (%L, 1)', :'T1'), '23503',
  'O: no puede agregar outfits a un viaje de N');
insert into public.trips (id, name, days) values ('0000000f-0000-4000-8000-0000000000a1', 'Viaje de O', 2);
insert into public.trip_outfits (trip_id, day_number) values ('0000000f-0000-4000-8000-0000000000a1', 1);
select rls_test.throws(format($q$insert into public.trip_outfits (trip_id, day_number, source_outfit_id)
  values ('0000000f-0000-4000-8000-0000000000a1', 1, %L)$q$, :'D2'), '23503',
  'O: un outfit de su viaje no puede venir de un outfit de N');
select id as o_jeans from public.garment_types where name = 'Jeans' \gset
insert into public.garments (id, name, type_id, closet_id) values ('0000000f-0000-4000-8000-000000000001', 'Prenda de O', :'o_jeans', :'K2');
select rls_test.counts($q$
  select 1 from public.garments g join public.closets c on c.id = g.closet_id and c.user_id = g.user_id
  where g.id = '0000000f-0000-4000-8000-000000000001'
$q$, 1, 'O: una prenda suya enviada al armario de N termina en un armario propio');
select rls_test.throws(format('update public.user_settings set default_closet_id = %L', :'K2'), '23503',
  'O: su predeterminado no puede ser un armario de N');
select rls_test.throws(format($q$insert into public.closets (id, name) values (%L, 'pisado')
  on conflict (id) do update set name = excluded.name$q$, :'K2'), '42501',
  'O: un upsert con el id de un armario de N no lo sobrescribe');
select rls_test.throws(format($q$insert into public.trips (id, name, days) values (%L, 'pisado', 1)
  on conflict (id) do update set name = excluded.name$q$, :'T1'), '42501',
  'O: un upsert con el id de un viaje de N no lo sobrescribe');
reset role;

select rls_test.counts(format($q$
  select 1 from public.trips where id = %L and name = 'Oaxaca' and cardinality(suitcase_garment_ids) = 3
$q$, :'T1'), 1, 'N: su viaje sigue intacto después de los intentos de O');
select rls_test.counts(format($q$
  select 1 from public.trip_outfits where trip_id = %L and deleted_at is null
$q$, :'T1'), 5, 'N: sus outfits planeados también');
select rls_test.counts(format($q$
  select 1 from public.closets where user_id = %L and deleted_at is null and name <> 'robado'
$q$, :'N'), 3, 'N: y sus armarios');

-- ═══ 9. Borrar una cuenta sigue funcionando ═══════════════════════════════
select rls_test.affects(format('delete from auth.users where id = %L', :'O'), 1,
  'Se puede borrar la cuenta de O con armarios, prendas y viajes');
select rls_test.counts(format($q$
  select 1 from public.closets where user_id = %1$L
  union all select 1 from public.garments where user_id = %1$L
  union all select 1 from public.trips where user_id = %1$L
  union all select 1 from public.trip_outfits where user_id = %1$L
  union all select 1 from public.user_settings where user_id = %1$L
$q$, :'O'), 0, 'Y no queda nada de O');

-- ═══ 10. "Reemplazar todo" con un respaldo ════════════════════════════════
-- La app borra primero las prendas y después los armarios (la cola de envío
-- respeta ese orden), y luego sube los del respaldo.
\set KR '0000000e-0000-4000-8000-0000000000c7'
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'N', 'role', 'authenticated')::text, false) \g /dev/null
update public.garments set deleted_at = now() where deleted_at is null;
select rls_test.affects('update public.closets set deleted_at = now() where deleted_at is null', 3,
  'Reemplazar todo: con las prendas ya borradas, se pueden borrar todos los armarios');
insert into public.closets (id, name, sort_order) values (:'KR', 'Armario del respaldo', 10);
insert into public.garments (id, name, type_id, closet_id, deleted_at) values (:'G1', 'Del respaldo', :'jeans', :'KR', null)
on conflict (id) do update set name = excluded.name, closet_id = excluded.closet_id, deleted_at = excluded.deleted_at;
select rls_test.counts(format('select 1 from public.garments where id = %L and closet_id = %L and deleted_at is null', :'G1', :'KR'), 1,
  'Reemplazar todo: las prendas del respaldo vuelven en su armario');
reset role;

-- ═══ 11. Estructura ════════════════════════════════════════════════════════
select rls_test.check(
  not has_function_privilege('anon', 'public.garments_closet()', 'execute')
  and not has_function_privilege('authenticated', 'public.garments_closet()', 'execute'),
  'Nadie puede llamar directamente a garments_closet()');
select rls_test.check(
  not has_function_privilege('anon', 'public.closets_guard_delete()', 'execute')
  and not has_function_privilege('authenticated', 'public.closets_guard_delete()', 'execute'),
  'Nadie puede llamar directamente a closets_guard_delete()');
select rls_test.counts($q$
  select 1 from public.garments g
  where g.deleted_at is null
    and not exists (select 1 from public.closets c
                    where c.id = g.closet_id and c.user_id = g.user_id and c.deleted_at is null)
$q$, 0, 'Ninguna prenda viva queda sin armario o en uno eliminado');
