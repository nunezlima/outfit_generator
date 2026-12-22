// Armarios: cuál es el actual y a qué armario pertenece cada prenda.
//
// Sigue las mismas reglas que el servidor (trigger garments_closet, ver
// docs/ARMARIOS_Y_VIAJES.md), así la interfaz muestra lo mismo antes y
// después de sincronizar:
//   · el armario actual es el predeterminado; si falta o se eliminó, el
//     primero por sort_order, created_at e id;
//   · una prenda sin armario, o cuyo armario ya no existe, cuenta como del
//     armario actual: nunca desaparece de la vista.

import type { Closet, Garment, UUID } from './types';

export const CLOSET_NAME_MAX = 60;
export const CLOSET_LOCATION_MAX = 80;

const time = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

/** Mismo orden que usa el servidor para elegir el "primer" armario. */
export function compareClosets(a: Closet, b: Closet): number {
  return a.sort_order - b.sort_order || time(a.created_at) - time(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Armarios sin borrar, ordenados. */
export function sortClosets(closets: Closet[]): Closet[] {
  return closets.filter((c) => !c.deleted_at).sort(compareClosets);
}

/** Armario actual: el predeterminado si existe; si no, el primero. null si no hay armarios. */
export function resolveCurrentCloset(sorted: Closet[], defaultId: UUID | null | undefined): Closet | null {
  return (defaultId ? sorted.find((c) => c.id === defaultId) : undefined) ?? sorted[0] ?? null;
}

/** Armario de una prenda: el suyo si sigue existiendo; si no, el actual. */
export function closetIdOf(g: Pick<Garment, 'closet_id'>, live: ReadonlySet<UUID>, currentId: UUID | null): UUID | null {
  return g.closet_id && live.has(g.closet_id) ? g.closet_id : currentId;
}

/** Cuántas prendas tiene cada armario (también las archivadas: impiden eliminarlo). */
export function countByCloset(garments: Garment[], live: ReadonlySet<UUID>, currentId: UUID | null): Map<UUID, { total: number; archived: number }> {
  const out = new Map<UUID, { total: number; archived: number }>();
  for (const g of garments) {
    if (g.deleted_at) continue;
    const cid = closetIdOf(g, live, currentId);
    if (!cid) continue;
    const c = out.get(cid) ?? { total: 0, archived: 0 };
    c.total++;
    if (g.status === 'archived') c.archived++;
    out.set(cid, c);
  }
  return out;
}

export interface ClosetDraft {
  name: string;
  location: string | null;
}

/** Limpia los textos: nombre sin espacios sobrantes y ubicación vacía = null. */
export function normalizeClosetDraft(d: ClosetDraft): ClosetDraft {
  const location = d.location?.trim() ?? '';
  return { name: d.name.trim(), location: location ? location : null };
}

/** Mismas reglas que la base. Devuelve los problemas en palabras (vacío = válido). */
export function validateCloset(d: ClosetDraft, others: Pick<Closet, 'name'>[] = []): string[] {
  const n = normalizeClosetDraft(d);
  const errors: string[] = [];
  if (!n.name) errors.push('Escribe un nombre.');
  else if (n.name.length > CLOSET_NAME_MAX) errors.push(`El nombre admite hasta ${CLOSET_NAME_MAX} caracteres.`);
  else if (others.some((c) => c.name.trim().toLocaleLowerCase('es') === n.name.toLocaleLowerCase('es'))) errors.push('Ya tienes un armario con ese nombre.');
  if (n.location && n.location.length > CLOSET_LOCATION_MAX) errors.push(`La ubicación admite hasta ${CLOSET_LOCATION_MAX} caracteres.`);
  return errors;
}
