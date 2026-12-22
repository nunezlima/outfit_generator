-- ═══════════════════════════════════════════════════════════════════════════
-- Utilidades de las pruebas de base de datos (ver scripts/probar-rls.mjs).
-- Se cargan una sola vez, después de supabase-stub.sql y ANTES de las
-- migraciones, en el esquema rls_test (ninguna migración lo toca).
--
-- Cada comprobación guarda su resultado en rls_test.results e imprime "ok" o
-- "FALLA". _resumen.sql las cuenta al final y termina con error si alguna
-- falló, así un archivo de pruebas no se detiene en la primera falla.
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
\set QUIET on

create schema rls_test;
grant usage on schema rls_test to anon, authenticated;
create table rls_test.results (id serial primary key, ok boolean not null, name text not null, detail text);
grant select, insert on rls_test.results to anon, authenticated;
grant usage on sequence rls_test.results_id_seq to anon, authenticated;

-- ─── Comprobaciones ────────────────────────────────────────────────────────
create function rls_test.check(ok boolean, name text, detail text default null) returns void
language plpgsql as $$
begin
  insert into rls_test.results (ok, name, detail) values (coalesce(ok, false), name, detail);
  if coalesce(ok, false) then
    raise notice 'ok    %', name;
  else
    raise notice 'FALLA % (%)', name, coalesce(detail, 's/d');
  end if;
end $$;

-- La sentencia debe fallar con ese SQLSTATE (42501 = sin permiso / RLS,
-- 23503 = clave foránea, 23514 = restricción CHECK).
create function rls_test.throws(sql text, expected text, name text) returns void
language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    perform rls_test.check(sqlstate = expected, name, sqlstate || ': ' || sqlerrm);
    return;
  end;
  perform rls_test.check(false, name, 'no dio error');
end $$;

-- La sentencia (insert/update/delete) debe afectar exactamente n filas.
create function rls_test.affects(sql text, expected bigint, name text) returns void
language plpgsql as $$
declare n bigint;
begin
  execute sql;
  get diagnostics n = row_count;
  perform rls_test.check(n = expected, name, format('afectó %s fila(s), se esperaban %s', n, expected));
exception when others then
  perform rls_test.check(false, name, sqlstate || ': ' || sqlerrm);
end $$;

-- La consulta debe devolver exactamente n filas.
create function rls_test.counts(sql text, expected bigint, name text) returns void
language plpgsql as $$
declare n bigint;
begin
  execute format('select count(*) from (%s) q', sql) into n;
  perform rls_test.check(n = expected, name, format('devolvió %s fila(s), se esperaban %s', n, expected));
exception when others then
  perform rls_test.check(false, name, sqlstate || ': ' || sqlerrm);
end $$;

-- Las dos consultas deben devolver las mismas filas (también las repetidas).
-- El detalle muestra hasta 3 diferencias: "-" solo en la primera consulta,
-- "+" solo en la segunda.
create function rls_test.same(sql_a text, sql_b text, name text) returns void
language plpgsql as $$
declare
  n bigint;
  diff text;
begin
  execute format($f$
    select count(*), string_agg(left(d::text, 400), ' ; ') filter (where d.rn <= 3)
    from (
      select row_number() over () as rn, x.*
      from (
        (select '-' as lado, a.* from (%1$s) a except all select '-', b.* from (%2$s) b)
        union all
        (select '+', b.* from (%2$s) b except all select '+', a.* from (%1$s) a)
      ) x
    ) d$f$, sql_a, sql_b)
  into n, diff;
  perform rls_test.check(n = 0, name, format('%s diferencia(s): %s', n, diff));
exception when others then
  perform rls_test.check(false, name, sqlstate || ': ' || sqlerrm);
end $$;

-- ─── Fotografías: cómo estaba todo antes de una migración ─────────────────
-- Huella del esquema public y de las políticas de storage: tablas, columnas,
-- restricciones, índices, triggers, políticas, funciones y permisos.
create function rls_test.esquema() returns table (tipo text, nombre text, definicion text)
language sql stable as $$
  select 'tabla', c.relname::text, concat_ws(' ', c.relkind, c.relrowsecurity, c.relforcerowsecurity)
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S')
  union all
  select 'columna', c.table_name || '.' || c.column_name,
         concat_ws(' | ', c.data_type, c.udt_name, c.is_nullable, c.column_default)
  from information_schema.columns c
  where c.table_schema = 'public'
  union all
  select 'restricción', r.conrelid::regclass::text || '.' || r.conname, pg_get_constraintdef(r.oid)
  from pg_constraint r
  where r.connamespace = 'public'::regnamespace
  union all
  select 'índice', i.indexrelid::regclass::text, pg_get_indexdef(i.indexrelid)
  from pg_index i
  join pg_class c on c.oid = i.indrelid
  where c.relnamespace = 'public'::regnamespace
  union all
  select 'trigger', t.tgrelid::regclass::text || '.' || t.tgname, pg_get_triggerdef(t.oid)
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
  union all
  select 'política', p.schemaname || '.' || p.tablename || '.' || p.policyname,
         concat_ws(' | ', p.permissive, p.cmd, p.roles::text, p.qual, p.with_check)
  from pg_policies p
  where p.schemaname in ('public', 'storage')
  union all
  select 'función', p.oid::regprocedure::text, pg_get_functiondef(p.oid) || ' | ' || coalesce(p.proacl::text, '')
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
  union all
  select 'permiso', g.table_name || '.' || g.grantee || '.' || g.privilege_type, g.is_grantable
  from information_schema.role_table_grants g
  where g.table_schema = 'public'
$$;

-- Tablas de public con dueño (user_id), es decir, las que guardan datos.
create function rls_test.tablas() returns setof text
language sql stable as $$
  select c.relname::text
  from pg_class c
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  order by 1
$$;

-- Todas las filas de un usuario y sus fotos, sin updated_at (lo cambia el
-- servidor) ni las columnas de armario (las agrega la migración 6).
create function rls_test.datos(uid uuid) returns table (tabla text, fila jsonb)
language plpgsql stable as $$
declare
  t text;
begin
  for t in select * from rls_test.tablas() loop
    return query execute format(
      'select %L::text, to_jsonb(x) - %L - %L - %L from public.%I x where x.user_id = $1',
      t, 'updated_at', 'closet_id', 'default_closet_id', t)
      using uid;
  end loop;
  return query
    select 'storage.objects'::text, to_jsonb(o) - 'updated_at'
    from storage.objects o
    where o.name like uid::text || '/%';
end $$;

create table rls_test.foto_esquema (migracion text not null, tipo text, nombre text, definicion text);
create table rls_test.foto_tablas (migracion text not null, tabla text);
create table rls_test.foto_datos (migracion text not null, usuario uuid, tabla text, fila jsonb);
create table rls_test.foto_marcas (migracion text not null, usuario uuid, tabla text, ultimo timestamptz);

-- Guarda el esquema y los datos de esos usuarios. La llama el archivo
-- antes-de/<migración>.sql, justo antes de aplicar esa migración.
create function rls_test.fotografiar(_migracion text, _usuarios uuid[]) returns void
language plpgsql as $$
declare
  t text;
  u uuid;
begin
  insert into rls_test.foto_esquema select _migracion, e.* from rls_test.esquema() e;
  insert into rls_test.foto_tablas select _migracion, x from rls_test.tablas() x;
  foreach u in array _usuarios loop
    insert into rls_test.foto_datos select _migracion, u, d.tabla, d.fila from rls_test.datos(u) d;
    for t in select * from rls_test.tablas() loop
      execute format(
        'insert into rls_test.foto_marcas select $1, $2, %L, max(updated_at) from public.%I where user_id = $2', t, t)
        using _migracion, u;
    end loop;
  end loop;
end $$;

-- Los datos del usuario son los mismos que en la fotografía: mismas filas,
-- mismos id y valores (salvo updated_at y las columnas de armario).
create function rls_test.datos_intactos(_migracion text, _usuario uuid, name text) returns void
language plpgsql as $$
begin
  perform rls_test.same(
    format('select tabla, fila from rls_test.foto_datos where migracion = %L and usuario = %L', _migracion, _usuario),
    format($f$select tabla, fila from rls_test.datos(%L)
              where tabla = 'storage.objects'
                 or tabla in (select tabla from rls_test.foto_tablas where migracion = %L)$f$, _usuario, _migracion),
    name);
end $$;

-- El esquema es el de la fotografía, salvo los objetos indicados como
-- 'tipo:nombre' (p. ej. 'columna:garments.closet_id').
create function rls_test.esquema_igual(_migracion text, _excepto text[], name text) returns void
language plpgsql as $$
begin
  perform rls_test.same(
    format('select tipo, nombre, definicion from rls_test.foto_esquema where migracion = %L', _migracion),
    format('select tipo, nombre, definicion from rls_test.esquema() where not (tipo || %L || nombre = any (%L::text[]))',
      ':', _excepto),
    name);
end $$;

grant execute on all functions in schema rls_test to anon, authenticated;
