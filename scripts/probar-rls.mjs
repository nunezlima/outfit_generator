#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// Prueba las migraciones, las políticas RLS y las reversiones en un Postgres
// DESECHABLE.
//
// Uso (necesita Docker):
//
//   npm run test:rls
//
// 1. Levanta un contenedor postgres:17 sin red (no publica puertos y no
//    puede conectarse a nada, tampoco a tu proyecto de Supabase).
// 2. Carga supabase/rls-tests/supabase-stub.sql (roles, auth.uid(),
//    storage y permisos por defecto de Supabase) y _helpers.sql (utilidades
//    de prueba en el esquema rls_test).
// 3. Aplica TODAS las migraciones de supabase/migrations, en orden y cada
//    una en su transacción, igual que `supabase db push`. Si existe
//    rls-tests/antes-de/<migración>.sql, lo ejecuta justo antes: son datos
//    "de antes" para comprobar que esa migración no pierde ni cambia nada.
// 4. Ejecuta cada supabase/rls-tests/*.test.sql (p. ej. rls.test.sql: un
//    usuario intenta leer y modificar los datos de otro).
// 5. Reversión: las migraciones más recientes que tienen script en
//    supabase/rollback/<migración>.down.sql se revierten (de la más nueva a
//    la más vieja) y luego se vuelven a aplicar dos veces, con las pruebas
//    de rls-tests/reversion/<migración>.revertida.sql y .reaplicada.sql.
//    Si el script pide confirmación (una línea comentada
//    "-- select set_config('guardarropa.…', 'confirmado', true);"), antes se
//    comprueba que sin ella se niega a borrar los datos de las pruebas.
// 6. _resumen.sql cuenta todas las comprobaciones y falla si alguna falló.
// 7. Borra el contenedor, pase lo que pase.
//
// Si creas una tabla nueva y olvidas RLS o sus políticas, esta prueba falla.
// ═══════════════════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Imagen fijada por digest: la prueba no cambia si alguien publica otra "17".
const IMAGE = process.env.RLS_PG_IMAGE || 'postgres:17@sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');
const ROLLBACK = join(ROOT, 'supabase', 'rollback');
const TESTS = join(ROOT, 'supabase', 'rls-tests');
const name = `guardarropa-rls-${randomUUID().slice(0, 8)}`;

function docker(args, input) {
  return spawnSync('docker', args, { input, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exitCode = 1;
}

// En LF, como en el repositorio: con core.autocrlf (Windows) la copia local
// tiene CRLF, y el texto de las funciones no coincidiría con el de producción.
const read = (...parts) => readFileSync(join(...parts), 'utf8').replace(/\r\n/g, '\n');

/** Ejecuta SQL dentro del contenedor. Devuelve si terminó bien y su salida. */
function psql(sql, { singleTransaction = false } = {}) {
  const args = ['exec', '-i', name, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
  if (singleTransaction) args.push('--single-transaction');
  const r = docker(args, sql);
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    .split(/\r?\n/)
    .map((l) => l.replace(/^psql:[^:]+:\d+: /, '').replace(/^NOTICE:\s{0,2}/, ''))
    .filter((l) => l.trim() !== '');
  return { ok: r.status === 0, out };
}

/** Ejecuta SQL; si falla, muestra su salida y detiene la prueba. */
function runSql(label, sql, { singleTransaction = false, show = false } = {}) {
  const r = psql(sql, { singleTransaction });
  if (!r.ok) {
    console.error(r.out.join('\n'));
    throw new Error(`Falló ${label}`);
  }
  if (show) {
    console.log(`\n── ${label}`);
    if (r.out.length > 0) console.log(r.out.join('\n'));
  } else console.log(`✔ ${label}`);
}

const check = docker(['version', '--format', '{{.Server.Version}}']);
if (check.status !== 0) {
  fail('Docker no está disponible. Abre Docker Desktop (o instala Docker) y vuelve a intentar.');
  process.exit();
}

try {
  const started = docker(['run', '-d', '--rm', '--name', name, '--network', 'none', '-e', `POSTGRES_PASSWORD=${randomUUID()}`, IMAGE]);
  if (started.status !== 0) throw new Error(`No se pudo iniciar Postgres: ${started.stderr.trim()}`);

  // El servidor definitivo es el único que escucha por TCP (el de inicialización no).
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    ready = docker(['exec', name, 'pg_isready', '-q', '-h', '127.0.0.1', '-U', 'postgres']).status === 0;
    if (!ready) await new Promise((r) => setTimeout(r, 500));
  }
  if (!ready) throw new Error('Postgres no arrancó en 60 s');

  runSql('Imitación de Supabase', read(TESTS, 'supabase-stub.sql'));
  runSql('Utilidades de prueba', read(TESTS, '_helpers.sql'));

  const migrations = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const file of migrations) {
    if (existsSync(join(TESTS, 'antes-de', file))) {
      runSql(`Datos previos a ${file}`, read(TESTS, 'antes-de', file), { show: true });
    }
    runSql(`Migración ${file}`, read(MIGRATIONS, file), { singleTransaction: true });
  }
  // Para comprobar que volver a aplicar una migración revertida deja lo mismo.
  runSql('Fotografía del esquema', "select rls_test.fotografiar('todas las migraciones', '{}');");

  for (const file of readdirSync(TESTS).filter((f) => f.endsWith('.test.sql')).sort()) {
    runSql(`Pruebas: ${file}`, read(TESTS, file), { show: true });
  }

  // ─── Reversión ───────────────────────────────────────────────────────────
  const downOf = (file) => join(ROLLBACK, file.replace(/\.sql$/, '.down.sql'));
  const reversible = [];
  for (const file of [...migrations].reverse()) {
    if (!existsSync(downOf(file))) break;
    reversible.push(file);
  }
  if (reversible.length > 0) console.log('\n── Reversión');
  for (const file of reversible) {
    const down = read(downOf(file));
    const confirmLine = down.match(/^-- (select set_config\('guardarropa\.[\w.]+', 'confirmado', true\);)$/m);
    if (confirmLine) {
      const refused = psql(down, { singleTransaction: true });
      const reason = refused.out.find((l) => /^ERROR:.*set_config/.test(l));
      if (refused.ok || !reason) {
        console.error(refused.out.join('\n'));
        fail(`Sin confirmación, la reversión de ${file} debía negarse: las pruebas dejaron datos que se perderían`);
      } else console.log(`✔ Sin confirmación, la reversión de ${file} se niega y no cambia nada`);
    }
    const confirmed = confirmLine ? down.replace(confirmLine[0], confirmLine[1]) : down;
    runSql(`Reversión de ${file}`, confirmed, { singleTransaction: true });
    // Ya revertida, correrla otra vez (sin confirmar) no hace nada ni falla.
    runSql(`Reversión de ${file}, otra vez`, down, { singleTransaction: true });
    const after = join(TESTS, 'reversion', file.replace(/\.sql$/, '.revertida.sql'));
    if (existsSync(after)) runSql(`Pruebas: ${file} revertida`, read(after), { show: true });
  }
  if (reversible.length > 0) console.log('');
  for (const file of [...reversible].reverse()) {
    runSql(`Migración ${file}, de nuevo`, read(MIGRATIONS, file), { singleTransaction: true });
    runSql(`Migración ${file}, otra vez (idempotente)`, read(MIGRATIONS, file), { singleTransaction: true });
    const after = join(TESTS, 'reversion', file.replace(/\.sql$/, '.reaplicada.sql'));
    if (existsSync(after)) runSql(`Pruebas: ${file} aplicada de nuevo`, read(after), { show: true });
  }

  runSql('Resumen', read(TESTS, '_resumen.sql'), { show: true });
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  docker(['rm', '-f', name]);
}
