-- ═══════════════════════════════════════════════════════════════════════════
-- Guardarropa · Migración 6: armarios múltiples y viajes
--
-- · closets: armarios físicos. Cada prenda vive en uno solo
--   (garments.closet_id) y el predeterminado del usuario se guarda en
--   user_settings.default_closet_id.
-- · trips: viajes. Su maleta (suitcase_garment_ids) es una lista de
--   referencias a prendas de cualquier armario: no las mueve ni las copia.
-- · trip_outfits: outfits planeados para un día del viaje (day_number). Los
--   días no son una tabla: salen de trips.days y trips.start_date.
--
-- Compatible con la versión anterior de la app: closet_id admite NULL y un
-- trigger lo completa, también cuando un cliente viejo reenvía una prenda sin
-- conocer la columna. Las prendas actuales pasan a un "Armario principal" sin
-- cambiar sus id, fotos ni relaciones.
--
-- Idempotente: se puede volver a correr sin que falle, también después de la
-- reversión manual (supabase/rollback/20261220000001_armarios_y_viajes.down.sql).
-- Diseño completo: docs/ARMARIOS_Y_VIAJES.md
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── Armarios ──────────────────────────────────────────────────────────────
create table if not exists public.closets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  location    text check (location is null or char_length(location) <= 80),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  unique (user_id, id)
);

-- Una ubicación por prenda. Admite NULL a propósito (ver el trigger
-- garments_closet): un NOT NULL haría fallar a la versión anterior de la app.
alter table public.garments add column if not exists closet_id uuid;
alter table public.user_settings add column if not exists default_closet_id uuid;

-- Solo hace algo si se aplicó la reversión y ahora se vuelve a aplicar esta
-- migración: la reversión conserva estas dos columnas pero borra los
-- armarios, así que sus valores ya no apuntan a nada.
update public.garments g
set closet_id = null
where g.closet_id is not null
  and not exists (select 1 from public.closets c where c.user_id = g.user_id and c.id = g.closet_id);

update public.user_settings s
set default_closet_id = null
where s.default_closet_id is not null
  and not exists (select 1 from public.closets c where c.user_id = s.user_id and c.id = s.default_closet_id);

-- ─── Viajes ────────────────────────────────────────────────────────────────
create table if not exists public.trips (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name                  text not null check (char_length(btrim(name)) between 1 and 80),
  days                  smallint not null default 1 check (days between 1 and 365),
  start_date            date,
  end_date              date,
  notes                 text check (notes is null or char_length(notes) <= 1000),
  -- La maleta: referencias a prendas de cualquier armario.
  suitcase_garment_ids  uuid[] not null default '{}',
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  deleted_at            timestamptz,
  unique (user_id, id),
  -- Con las dos fechas, el regreso no es antes de la salida y cuadra con los días.
  constraint trips_dates_check check (
    start_date is null or end_date is null
    or (end_date >= start_date and end_date - start_date + 1 = days)
  )
);

create table if not exists public.trip_outfits (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  trip_id           uuid not null,
  day_number        smallint not null check (day_number between 1 and 365),
  -- Nombre o descripción opcional ("Cena", "Excursión"…): NULL si no hay.
  name              text check (name is null or char_length(btrim(name)) between 1 and 80),
  garment_ids       uuid[] not null default '{}',
  -- Outfit guardado del que salió, si salió de uno (solo informativo).
  source_outfit_id  uuid,
  sort_order        integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  unique (user_id, id),
  foreign key (user_id, trip_id) references public.trips (user_id, id) on delete cascade,
  foreign key (user_id, source_outfit_id) references public.outfits (user_id, id) on delete set null (source_outfit_id)
);

create index if not exists trip_outfits_trip_idx on public.trip_outfits (user_id, trip_id);

-- ─── Triggers, índice de sincronización y RLS (igual que la migración 5) ──
do $$
declare
  t text;
begin
  foreach t in array array['closets', 'trips', 'trip_outfits']
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format(
      'create trigger %I before insert or update on public.%I
         for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t);

    execute format(
      'create index if not exists %I on public.%I (user_id, updated_at)',
      t || '_sync_idx', t);

    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using ((select auth.uid()) = user_id)',
      t || '_select_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert_own', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check ((select auth.uid()) = user_id)',
      t || '_insert_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using ((select auth.uid()) = user_id)
         with check ((select auth.uid()) = user_id)',
      t || '_update_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_own', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated
         using ((select auth.uid()) = user_id)',
      t || '_delete_own', t);

    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end;
$$;

-- ─── Inventario actual → "Armario principal" ───────────────────────────────
-- Un armario para cada usuario que todavía no tenga uno.
insert into public.closets (user_id, name, sort_order)
select u.id, 'Armario principal', 10
from auth.users u
where not exists (
  select 1 from public.closets c where c.user_id = u.id and c.deleted_at is null
);

-- Todas sus prendas (también las borradas) pasan a su primer armario. El UPDATE
-- dispara set_updated_at, así cada dispositivo vuelve a descargar sus prendas
-- con el armario ya puesto. Los id, fotos y relaciones no cambian.
update public.garments g
set closet_id = (
  select c.id from public.closets c
  where c.user_id = g.user_id and c.deleted_at is null
  order by c.sort_order, c.created_at, c.id
  limit 1
)
where g.closet_id is null;

-- Ese armario queda como predeterminado.
update public.user_settings s
set default_closet_id = (
  select c.id from public.closets c
  where c.user_id = s.user_id and c.deleted_at is null
  order by c.sort_order, c.created_at, c.id
  limit 1
)
where s.default_closet_id is null
  and exists (select 1 from public.closets c where c.user_id = s.user_id and c.deleted_at is null);

-- Claves foráneas compuestas: una prenda o un ajuste nunca apuntan al armario
-- de otro usuario. Van después de asignar los armarios.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'garments_closet_fk') then
    alter table public.garments
      add constraint garments_closet_fk
      foreign key (user_id, closet_id) references public.closets (user_id, id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'user_settings_default_closet_fk') then
    alter table public.user_settings
      add constraint user_settings_default_closet_fk
      foreign key (user_id, default_closet_id) references public.closets (user_id, id)
      on delete set null (default_closet_id);
  end if;
end;
$$;

create index if not exists garments_closet_idx on public.garments (user_id, closet_id);

-- ─── Cada prenda en un armario que existe ──────────────────────────────────
-- Elige, en este orden:
--   1. el armario que llega, si existe, es del usuario y no está borrado;
--   2. si no, el que ya tenía la prenda (si sigue vivo);
--   3. si tampoco, el predeterminado del usuario o, si no hay, el primero.
-- Así nunca falla por la clave foránea y cubre estos casos:
--   · la versión anterior de la app, un importador o un lote donde PostgREST
--     rellena con NULL la columna que esa fila no traía: la prenda conserva
--     su armario. En INSERT … ON CONFLICT DO UPDATE, EXCLUDED hereda lo que
--     pone este trigger; por eso en INSERT se busca la fila existente;
--   · un armario borrado en otro dispositivo, o que no llegó a subirse: la
--     prenda se queda donde estaba;
--   · el armario de otro usuario: no se ve (RLS) y la prenda va al suyo.
create or replace function public.garments_closet()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  current_closet uuid;
begin
  if tg_op = 'UPDATE' then
    current_closet := old.closet_id;
  else
    select g.closet_id into current_closet
    from public.garments g
    where g.id = new.id and g.user_id = new.user_id;
  end if;

  if new.closet_id is not null and not exists (
    select 1 from public.closets c
    where c.user_id = new.user_id and c.id = new.closet_id and c.deleted_at is null
  ) then
    new.closet_id := null;
  end if;

  if new.closet_id is null and current_closet is not null and exists (
    select 1 from public.closets c
    where c.user_id = new.user_id and c.id = current_closet and c.deleted_at is null
  ) then
    new.closet_id := current_closet;
  end if;

  if new.closet_id is null then
    select c.id into new.closet_id
    from public.closets c
    left join public.user_settings s on s.user_id = c.user_id
    where c.user_id = new.user_id and c.deleted_at is null
    order by (c.id = s.default_closet_id) desc nulls last, c.sort_order, c.created_at, c.id
    limit 1;
  end if;

  return new;
end;
$$;

drop trigger if exists garments_closet on public.garments;
create trigger garments_closet before insert or update on public.garments
  for each row execute function public.garments_closet();

-- ─── No eliminar un armario que todavía tiene prendas ──────────────────────
-- La app mueve antes sus prendas (también las archivadas); esto protege de
-- dispositivos desfasados. "Reemplazar todo" (respaldo) no se bloquea: borra
-- las prendas antes que los armarios y la cola de envío conserva ese orden.
create or replace function public.closets_guard_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.deleted_at is null and new.deleted_at is not null and exists (
    select 1 from public.garments g
    where g.user_id = new.user_id and g.closet_id = new.id and g.deleted_at is null
  ) then
    raise exception 'El armario "%" todavía tiene prendas: muévelas a otro armario antes de eliminarlo.', new.name
      using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists closets_guard_delete on public.closets;
create trigger closets_guard_delete before update on public.closets
  for each row execute function public.closets_guard_delete();

-- Funciones de trigger: nadie las llama directamente.
revoke execute on function public.garments_closet() from public, anon, authenticated;
revoke execute on function public.closets_guard_delete() from public, anon, authenticated;

-- ─── Catálogo inicial: los usuarios nuevos también reciben su armario ──────
-- Igual que la migración 3, más el armario y su marca de predeterminado.
create or replace function public.seed_default_catalog()
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Se requiere una sesión iniciada';
  end if;

  -- Candado por usuario (se libera solo al terminar la transacción).
  perform pg_advisory_xact_lock(hashtextextended('seed_default_catalog:' || uid::text, 0));

  if exists (select 1 from public.positions where user_id = uid) then
    return false; -- ya se sembró antes (aunque luego se hayan borrado)
  end if;

  insert into public.user_settings (user_id) values (uid)
  on conflict (user_id) do nothing;

  -- ── Armario ─────────────────────────────────────────────────────────────
  insert into public.closets (user_id, name, sort_order)
  select uid, 'Armario principal', 10
  where not exists (select 1 from public.closets c where c.user_id = uid and c.deleted_at is null);

  update public.user_settings s
  set default_closet_id = (
    select c.id from public.closets c
    where c.user_id = uid and c.deleted_at is null
    order by c.sort_order, c.created_at, c.id
    limit 1
  )
  where s.user_id = uid and s.default_closet_id is null;

  -- ── Posiciones ──────────────────────────────────────────────────────────
  insert into public.positions (user_id, name, role, max_items, sort_order) values
    (uid, 'Parte superior', 'top',       1, 10),
    (uid, 'Capa exterior',  'outer',     1, 20),
    (uid, 'Parte inferior', 'bottom',    1, 30),
    (uid, 'Pieza completa', 'full_body', 1, 40),
    (uid, 'Calzado',        'footwear',  1, 50),
    (uid, 'Accesorios',     'accessory', 3, 60);

  -- ── Tipos (nombre, rol de su posición, usos antes de lavar, abrigo) ─────
  insert into public.garment_types
    (user_id, name, position_id, default_wash_uses, default_warmth, sort_order)
  select uid, t.name, p.id, t.wash, t.warmth, t.ord
  from (values
    ('Camiseta',           'top',        1, 'light',  10),
    ('Camisa',             'top',        2, 'light',  20),
    ('Polo',               'top',        2, 'light',  30),
    ('Blusa',              'top',        2, 'light',  40),
    ('Top',                'top',        1, 'light',  50),
    ('Suéter',             'top',        4, 'medium', 60),
    ('Sudadera',           'top',        3, 'medium', 70),
    ('Hoodie',             'top',        3, 'medium', 80),
    ('Chamarra',           'outer',     10, 'medium', 10),
    ('Saco / Blazer',      'outer',      8, 'medium', 20),
    ('Abrigo',             'outer',     15, 'warm',   30),
    ('Chaleco',            'outer',      6, 'medium', 40),
    ('Jeans',              'bottom',     4, 'medium', 10),
    ('Pantalón de vestir', 'bottom',     3, 'medium', 20),
    ('Pantalón casual',    'bottom',     3, 'medium', 30),
    ('Shorts',             'bottom',     2, 'light',  40),
    ('Falda',              'bottom',     3, 'light',  50),
    ('Pants deportivos',   'bottom',     2, 'medium', 60),
    ('Vestido',            'full_body',  2, 'light',  10),
    ('Overol',             'full_body',  3, 'medium', 20),
    ('Traje de baño',      'full_body',  1, 'light',  30),
    ('Zapatos de vestir',  'footwear',   0, 'medium', 10),
    ('Mocasines',          'footwear',   0, 'medium', 20),
    ('Tenis',              'footwear',   0, 'medium', 30),
    ('Botas',              'footwear',   0, 'warm',   40),
    ('Sandalias',          'footwear',   0, 'light',  50),
    ('Chanclas',           'footwear',   0, 'light',  60),
    ('Reloj',              'accessory',  0, 'medium', 10),
    ('Anillo',             'accessory',  0, 'medium', 20),
    ('Cadena',             'accessory',  0, 'medium', 30),
    ('Pulsera',            'accessory',  0, 'medium', 40),
    ('Cinturón',           'accessory',  0, 'medium', 50),
    ('Lentes',             'accessory',  0, 'medium', 60),
    ('Gorra',              'accessory',  5, 'medium', 70),
    ('Bufanda',            'accessory',  5, 'warm',   80)
  ) as t(name, role, wash, warmth, ord)
  join public.positions p
    on p.user_id = uid and p.role = t.role and p.deleted_at is null;

  -- ── Estilos ─────────────────────────────────────────────────────────────
  insert into public.styles (user_id, name, sort_order) values
    (uid, 'Formal',       10),
    (uid, 'Smart casual', 20),
    (uid, 'Casual',       30),
    (uid, 'Deportivo',    40),
    (uid, 'Playa',        50);

  -- ── Nivel 1: matriz de estilos (cada estilo combina siempre consigo) ────
  insert into public.style_compat (user_id, style_a, style_b, compatible)
  select uid, least(a.id, b.id), greatest(a.id, b.id), r.ok
  from (values
    ('Formal',       'Smart casual', true),
    ('Formal',       'Casual',       false),
    ('Formal',       'Deportivo',    false),
    ('Formal',       'Playa',        false),
    ('Smart casual', 'Casual',       true),
    ('Smart casual', 'Deportivo',    false),
    ('Smart casual', 'Playa',        false),
    ('Casual',       'Deportivo',    true),
    ('Casual',       'Playa',        true),
    ('Deportivo',    'Playa',        true)
  ) as r(na, nb, ok)
  join public.styles a on a.user_id = uid and a.name = r.na
  join public.styles b on b.user_id = uid and b.name = r.nb;

  -- ── Nivel 2: reglas de tipos (ganan sobre la matriz de estilos) ─────────
  insert into public.type_rules (user_id, type_a, type_b, allowed)
  select uid, least(a.id, b.id), greatest(a.id, b.id), r.ok
  from (values
    -- prohibidas
    ('Pantalón de vestir', 'Chanclas',          false),
    ('Pantalón de vestir', 'Hoodie',            false),
    ('Pantalón de vestir', 'Sudadera',          false),
    ('Pants deportivos',   'Zapatos de vestir', false),
    ('Pants deportivos',   'Saco / Blazer',     false),
    ('Traje de baño',      'Zapatos de vestir', false),
    ('Traje de baño',      'Botas',             false),
    ('Traje de baño',      'Abrigo',            false),
    ('Traje de baño',      'Bufanda',           false),
    ('Abrigo',             'Shorts',            false),
    ('Abrigo',             'Chanclas',          false),
    ('Saco / Blazer',      'Chanclas',          false),
    -- permitidas aunque sus estilos no coincidan
    ('Jeans',              'Saco / Blazer',     true),
    ('Camiseta',           'Saco / Blazer',     true)
  ) as r(na, nb, ok)
  join public.garment_types a on a.user_id = uid and a.name = r.na
  join public.garment_types b on b.user_id = uid and b.name = r.nb;

  -- ── Presets de ejemplo ──────────────────────────────────────────────────
  insert into public.presets (user_id, name, sort_order, config)
  select uid, 'Verano', 10, jsonb_build_object(
    'weather', 'hot',
    'targetStyleId', null,
    'excludedGarmentIds', '[]'::jsonb,
    'excludedStyleIds', '[]'::jsonb,
    'excludedTypeIds', coalesce((
      select jsonb_agg(gt.id)
      from public.garment_types gt
      where gt.user_id = uid
        and gt.name in ('Abrigo', 'Chamarra', 'Suéter', 'Bufanda', 'Botas')
    ), '[]'::jsonb)
  );

  insert into public.presets (user_id, name, sort_order, config)
  select uid, 'Oficina', 20, jsonb_build_object(
    'weather', null,
    'targetStyleId', s.id,
    'excludedGarmentIds', '[]'::jsonb,
    'excludedStyleIds', '[]'::jsonb,
    'excludedTypeIds', '[]'::jsonb
  )
  from public.styles s
  where s.user_id = uid and s.name = 'Smart casual';

  return true;
end;
$$;

revoke execute on function public.seed_default_catalog() from public, anon;
grant execute on function public.seed_default_catalog() to authenticated;
