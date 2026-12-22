-- ═══════════════════════════════════════════════════════════════════════════
-- Después de volver a aplicar (dos veces) la migración 6 sobre la base
-- revertida (scripts/probar-rls.mjs): las columnas que dejó la reversión,
-- con valores que ya no apuntan a nada, no estorban.
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null
set client_min_messages = notice;

\set L '00000000-0000-4000-8000-00000000000c'
\set MIG '20261220000001_armarios_y_viajes'

select rls_test.esquema_igual('todas las migraciones', '{}',
  'Volver a aplicarla deja el mismo esquema que la primera vez');
select rls_test.counts($q$
  select u.id from auth.users u
  where (select count(*) from public.closets c where c.user_id = u.id and c.deleted_at is null) <> 1
$q$, 0, 'Aplicarla dos veces deja exactamente un armario por usuario');
select rls_test.counts($q$
  select 1 from public.garments g
  where not exists (select 1 from public.closets c
                    where c.id = g.closet_id and c.user_id = g.user_id and c.deleted_at is null)
$q$, 0, 'Todas las prendas quedan en un armario, también las creadas o reenviadas después de revertir');
select rls_test.counts($q$
  select 1 from public.user_settings s
  where not exists (select 1 from public.closets c
                    where c.id = s.default_closet_id and c.user_id = s.user_id and c.deleted_at is null)
$q$, 0, 'Todos los usuarios tienen un armario predeterminado válido');
select rls_test.datos_intactos(:'MIG', :'L', 'L conserva todos sus datos después de revertir y volver a aplicar');
