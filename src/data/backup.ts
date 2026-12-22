// ═══════════════════════════════════════════════════════════════════════════
// Respaldo: exportar / importar TODO (datos + fotos) en un archivo .zip.
//
//   guardarropa-respaldo-AAAA-MM-DD.zip
//   ├── data.json        todas las tablas (sin filas borradas)
//   └── photos/...       fotos, con la ruta sin la carpeta del usuario
//
// Al importar se reescribe user_id y la carpeta de las fotos al usuario
// actual, así el respaldo sirve también para mudarte a otro proyecto.
//
// Versión 2: agrega armarios, viajes y outfits de viajes. Los respaldos v1
// (sin armarios) se siguen aceptando: sus prendas van al armario actual.
// ═══════════════════════════════════════════════════════════════════════════

import JSZip from 'jszip';
import { resolveCurrentCloset, sortClosets } from '../domain/closets';
import { orderedPair } from '../domain/compat';
import { SYNC_TABLES, getDB, getUserId, type RowByTable, type TableName } from './db';
import { getPhotoBlob, removePhoto, storeRawPhoto, thumbPathOf } from './photos';
import { saveRows, softDelete } from './repo';
import { scheduleSync, syncNow } from './sync';

const FORMAT = 'guardarropa-backup';
const VERSION = 2;

type Progress = (message: string) => void;

interface BackupData {
  format: typeof FORMAT;
  version: number;
  exportedAt: string;
  tables: Partial<Record<TableName, Record<string, unknown>[]>>;
  photos: string[];
}

/** Quita la carpeta del usuario: "uid/garments/x.webp" → "garments/x.webp". */
const relative = (path: string) => path.split('/').slice(1).join('/');

/**
 * Forma de las rutas que genera la app (ver photos.ts), sin la carpeta del
 * usuario: "garments/<id>-<marca>[_thumb].webp" u
 * "outfits/<outfit>/<id>[_thumb].webp". Un respaldo es un archivo que viene
 * de fuera: cualquier otra ruta se descarta.
 */
const PHOTO_PATH = /^(garments\/[\w-]+|outfits\/[\w-]+\/[\w-]+)\.(webp|jpe?g)$/;

export function isSafePhotoPath(rel: string): boolean {
  return PHOTO_PATH.test(rel);
}

/** Tipo real de la imagen según sus primeros bytes (el nombre del archivo no es confiable). */
export function imageTypeOf(bytes: Uint8Array): 'image/webp' | 'image/jpeg' | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

function allPhotoPaths(tables: BackupData['tables']): string[] {
  const out = new Set<string>();
  for (const g of (tables.garments ?? []) as { photo_path?: string | null }[]) {
    if (g.photo_path) out.add(g.photo_path).add(thumbPathOf(g.photo_path));
  }
  for (const o of (tables.outfits ?? []) as { photo_paths?: string[] }[]) {
    for (const p of o.photo_paths ?? []) out.add(p).add(thumbPathOf(p));
  }
  return [...out];
}

export async function exportBackup(progress: Progress = () => {}): Promise<Blob> {
  progress('Sincronizando…');
  if (navigator.onLine) await syncNow().catch(() => {});
  const db = getDB();
  const tables: BackupData['tables'] = {};
  for (const t of SYNC_TABLES) tables[t] = (await db.table(t).toArray()) as Record<string, unknown>[];

  const zip = new JSZip();
  const paths = allPhotoPaths(tables);
  const included: string[] = [];
  let i = 0;
  for (const p of paths) {
    progress(`Fotos ${++i} de ${paths.length}…`);
    const blob = await getPhotoBlob(p);
    if (blob) {
      zip.file(`photos/${relative(p)}`, blob);
      included.push(relative(p));
    }
  }
  const data: BackupData = { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), tables, photos: included };
  zip.file('data.json', JSON.stringify(data, null, 1));
  progress('Comprimiendo…');
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

type Tables = BackupData['tables'];

/** Tablas cuya clave primaria es un id propio (las de reglas usan el par). */
const ID_TABLES: TableName[] = ['positions', 'garment_types', 'styles', 'closets', 'garments', 'presets', 'outfit_events', 'occasions', 'perfumes', 'outfits', 'trips', 'trip_outfits', 'wear_log', 'garment_events'];

/**
 * Da id NUEVOS a todas las filas y reescribe cada referencia. Se usa al
 * "reemplazar todo": así el respaldo se puede restaurar en cualquier cuenta,
 * incluso en el mismo proyecto donde esos id ya pertenecen a otro usuario
 * (RLS impediría sobrescribirlos, con razón).
 */
export function remapIds(tables: Tables, newId: () => string = () => crypto.randomUUID()): Tables {
  const map = new Map<string, string>();
  for (const t of ID_TABLES) for (const r of tables[t] ?? []) map.set(String(r.id), newId());
  const m = (id: unknown) => (typeof id === 'string' ? (map.get(id) ?? id) : id);
  const ms = (ids: unknown) => (Array.isArray(ids) ? ids.map(m) : ids);
  const pair = (a: unknown, b: unknown) => orderedPair(String(m(a)), String(m(b)));
  const out: Tables = {};
  for (const t of SYNC_TABLES) {
    out[t] = (tables[t] ?? []).map((r) => {
      const row: Record<string, unknown> = { ...r };
      if (ID_TABLES.includes(t)) row.id = m(r.id);
      switch (t) {
        case 'garment_types':
          row.position_id = m(r.position_id);
          break;
        case 'garments':
          row.type_id = m(r.type_id);
          row.style_ids = ms(r.style_ids);
          // Respaldos v1: sin la columna (se asigna al importar).
          if ('closet_id' in r) row.closet_id = r.closet_id ? m(r.closet_id) : null;
          break;
        case 'style_compat':
          [row.style_a, row.style_b] = pair(r.style_a, r.style_b);
          break;
        case 'type_rules':
          [row.type_a, row.type_b] = pair(r.type_a, r.type_b);
          break;
        case 'garment_rules':
          [row.garment_a, row.garment_b] = pair(r.garment_a, r.garment_b);
          break;
        case 'presets': {
          const c: Record<string, unknown> = { ...(r.config as Record<string, unknown> | undefined) };
          for (const k of ['excludedGarmentIds', 'excludedTypeIds', 'excludedStyleIds']) c[k] = ms(c[k] ?? []);
          c.targetStyleId = c.targetStyleId ? m(c.targetStyleId) : null;
          row.config = c;
          break;
        }
        case 'occasions':
          row.event_id = m(r.event_id);
          row.style_ids = ms(r.style_ids);
          row.perfumes_hot = ms(r.perfumes_hot ?? []);
          row.perfumes_mild = ms(r.perfumes_mild ?? []);
          row.perfumes_cold = ms(r.perfumes_cold ?? []);
          break;
        case 'outfits':
        case 'garment_events':
          row.garment_ids = ms(r.garment_ids);
          break;
        case 'wear_log':
          row.garment_ids = ms(r.garment_ids);
          row.outfit_id = r.outfit_id ? m(r.outfit_id) : null;
          row.perfume_id = r.perfume_id ? m(r.perfume_id) : null;
          break;
        case 'trips':
          row.suitcase_garment_ids = ms(r.suitcase_garment_ids ?? []);
          break;
        case 'trip_outfits':
          row.trip_id = m(r.trip_id);
          row.garment_ids = ms(r.garment_ids ?? []);
          // Solo si ese outfit viene en el respaldo. Si se borró, la referencia
          // apuntaría a una fila que no existe en la cuenta de destino y el
          // servidor rechazaría el outfit del viaje (es informativa).
          row.source_outfit_id = typeof r.source_outfit_id === 'string' && map.has(r.source_outfit_id) ? map.get(r.source_outfit_id) : null;
          break;
        case 'user_settings':
          if ('default_closet_id' in r) row.default_closet_id = r.default_closet_id ? m(r.default_closet_id) : null;
          break;
      }
      return row;
    });
  }
  return out;
}

export interface ImportResult {
  rows: number;
  photos: number;
  missingPhotos: number;
}

/**
 * Importa un respaldo.
 * · `replace = true`: borra todo lo actual y restaura una copia con id nuevos
 *   (sirve para cualquier cuenta o proyecto).
 * · `replace = false`: combina conservando los id (para la MISMA cuenta: las
 *   filas con el mismo id se sobrescriben).
 */
export async function importBackup(file: Blob, replace: boolean, progress: Progress = () => {}): Promise<ImportResult> {
  progress('Leyendo archivo…');
  const zip = await JSZip.loadAsync(file);
  const json = zip.file('data.json');
  if (!json) throw new Error('El archivo no es un respaldo válido (falta data.json).');
  const data = JSON.parse(await json.async('string')) as BackupData;
  if (data.format !== FORMAT) throw new Error('El archivo no es un respaldo de Guardarropa.');
  if (data.version > VERSION) throw new Error('El respaldo es de una versión más nueva de la app.');
  if (!data.tables || typeof data.tables !== 'object') throw new Error('El respaldo está dañado (faltan las tablas).');

  const uid = getUserId();
  /** Lleva la ruta a la carpeta del usuario actual; null si no tiene la forma esperada. */
  const toMine = (path: unknown) => (typeof path === 'string' && isSafePhotoPath(relative(path)) ? `${uid}/${relative(path)}` : null);
  const db = getDB();

  // Un respaldo v1 no trae armarios: se conservan los actuales (si no, te
  // quedarías sin ninguno) y sus prendas van al armario actual.
  const bringsClosets = (data.tables.closets ?? []).length > 0;

  if (replace) {
    progress('Borrando datos actuales…');
    const keep = new Set(allPhotoPaths(data.tables).map(relative));
    for (const t of [...SYNC_TABLES].reverse()) {
      if (t === 'user_settings') continue;
      if (t === 'closets' && !bringsClosets) continue;
      const rows = (await db.table(t).toArray()) as RowByTable[typeof t][];
      if (t === 'garments') for (const g of rows as RowByTable['garments'][]) if (g.photo_path && !keep.has(relative(g.photo_path))) await removePhoto(g.photo_path);
      if (t === 'outfits') for (const o of rows as RowByTable['outfits'][]) for (const p of o.photo_paths) if (!keep.has(relative(p))) await removePhoto(p);
      await softDelete(t, rows as never);
    }
  }

  const tables = replace ? remapIds(data.tables) : data.tables;
  let count = 0;
  for (const t of SYNC_TABLES) {
    const rows = tables[t] ?? [];
    if (rows.length === 0) continue;
    progress(`Importando ${t}… (${rows.length})`);
    // Se calcula aquí porque los armarios se importan antes que las prendas.
    const closets = t === 'garments' || t === 'user_settings' ? await closetsNow() : null;
    const fixed: Record<string, unknown>[] = [];
    for (const r of rows) {
      const row: Record<string, unknown> = { ...r, user_id: uid, deleted_at: null };
      if (t === 'garments' && typeof row.photo_path === 'string') row.photo_path = toMine(row.photo_path);
      if (t === 'outfits' && Array.isArray(row.photo_paths)) row.photo_paths = row.photo_paths.map(toMine).filter((p): p is string => p !== null);
      if (t === 'garments' && closets) {
        // Sin armario (respaldo v1) o con uno que no existe: el que ya tenía
        // la prenda en este dispositivo o, si es nueva, el armario actual.
        // Sin armarios todavía, no se manda la columna.
        if (typeof row.closet_id !== 'string' || !closets.live.has(row.closet_id)) {
          const mine = await db.garments.get(String(row.id));
          const keepId = mine?.closet_id && closets.live.has(mine.closet_id) ? mine.closet_id : closets.current;
          if (keepId) row.closet_id = keepId;
          else delete row.closet_id;
        }
      }
      if (t === 'user_settings' && closets) {
        // Se combina con la fila actual: un respaldo v1 no trae el armario
        // predeterminado, y uno que no existe haría fallar el envío.
        const mine = await db.user_settings.get(uid);
        const wanted = typeof row.default_closet_id === 'string' && closets.live.has(row.default_closet_id) ? row.default_closet_id : undefined;
        Object.assign(row, { ...mine, ...row, user_id: uid, deleted_at: null });
        if (wanted) row.default_closet_id = wanted;
        else if (mine && 'default_closet_id' in mine) row.default_closet_id = mine.default_closet_id ?? null;
        else delete row.default_closet_id;
      }
      fixed.push(row);
    }
    for (let i = 0; i < fixed.length; i += 500) await saveRows(t, fixed.slice(i, i + 500) as never);
    count += fixed.length;
  }

  let photos = 0;
  let missing = 0;
  const entries = Object.values(zip.files).filter((f) => !f.dir && f.name.startsWith('photos/'));
  for (const entry of entries) {
    progress(`Fotos ${photos + missing + 1} de ${entries.length}…`);
    const rel = entry.name.slice('photos/'.length);
    try {
      if (!isSafePhotoPath(rel)) throw new Error('Ruta de foto no válida');
      const bytes = new Uint8Array(await entry.async('arraybuffer'));
      const type = imageTypeOf(bytes);
      if (!type) throw new Error('No es una imagen JPEG ni WebP');
      await storeRawPhoto(`${uid}/${rel}`, new Blob([bytes], { type }));
      photos++;
    } catch {
      missing++;
    }
  }
  scheduleSync(200);
  return { rows: count, photos, missingPhotos: missing };
}

/** Armarios vivos en este momento y el actual. */
async function closetsNow(): Promise<{ live: Set<string>; current: string | null }> {
  const db = getDB();
  const sorted = sortClosets(await db.closets.toArray());
  const settings = await db.user_settings.get(getUserId());
  return { live: new Set(sorted.map((c) => c.id)), current: resolveCurrentCloset(sorted, settings?.default_closet_id)?.id ?? null };
}
