-- ═══════════════════════════════════════════════════════════════════════════
-- Resumen de todas las comprobaciones (último paso de scripts/probar-rls.mjs).
-- Repite las fallas al final y termina con error si hubo alguna.
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;

do $$
declare
  passed int;
  failed int;
  r record;
begin
  select count(*) filter (where ok), count(*) filter (where not ok) into passed, failed from rls_test.results;
  raise notice '';
  raise notice 'Resumen: % ok, % fallas', passed, failed;
  if passed + failed = 0 then
    raise exception 'No se ejecutó ninguna comprobación';
  end if;
  if failed > 0 then
    for r in select name, detail from rls_test.results where not ok order by id loop
      raise notice 'FALLA % (%)', r.name, coalesce(r.detail, 's/d');
    end loop;
    raise exception 'Hay % comprobación(es) que fallaron', failed;
  end if;
end $$;
