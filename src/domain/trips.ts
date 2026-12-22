// Viajes: días, fechas y estado (se calculan, no se guardan), validación con
// las mismas reglas que la base, y operaciones puras sobre la maleta y los
// outfits del plan. Ver docs/ARMARIOS_Y_VIAJES.md.

import { addDays, daysBetween, formatLongDate, isISODate, parseISODate, todayISO } from './dates';
import type { ISODate, Trip, TripOutfit, UUID } from './types';

export const TRIP_NAME_MAX = 80;
export const TRIP_NOTES_MAX = 1000;
export const TRIP_OUTFIT_NAME_MAX = 80;
export const MAX_TRIP_DAYS = 365;

export type TripStatus = 'upcoming' | 'ongoing' | 'past' | 'undated';

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  upcoming: 'Próximo',
  ongoing: 'En curso',
  past: 'Terminado',
  undated: 'Sin fechas',
};

export interface TripDraft {
  name: string;
  days: number;
  start_date: ISODate | null;
  end_date: ISODate | null;
  notes: string | null;
}

/** Fecha del último día: la de regreso o, si no hay, la salida + días − 1. */
export function tripEndDate(trip: Pick<Trip, 'start_date' | 'end_date' | 'days'>): ISODate | null {
  if (trip.end_date) return trip.end_date;
  return trip.start_date ? addDays(trip.start_date, trip.days - 1) : null;
}

/** Fecha del día n (1…N), si el viaje tiene fecha de salida. */
export function dayDate(trip: Pick<Trip, 'start_date'>, n: number): ISODate | null {
  return trip.start_date ? addDays(trip.start_date, n - 1) : null;
}

export function tripStatus(trip: Pick<Trip, 'start_date' | 'end_date' | 'days'>, today: ISODate = todayISO()): TripStatus {
  if (!trip.start_date) return 'undated';
  const end = tripEndDate(trip)!;
  if (today < trip.start_date) return 'upcoming';
  if (today > end) return 'past';
  return 'ongoing';
}

const SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "3 ene", "3 ene 2027" (si no es este año). */
export function formatShortDate(s: ISODate, now: Date = new Date()): string {
  const d = parseISODate(s);
  const base = `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

/** "Del 3 al 7 ene · 5 días", "Desde el 3 ene · 5 días" o "5 días". */
export function formatTripDates(trip: Pick<Trip, 'start_date' | 'end_date' | 'days'>, now: Date = new Date()): string {
  const days = `${trip.days} ${trip.days === 1 ? 'día' : 'días'}`;
  if (!trip.start_date) return days;
  if (!trip.end_date) return `Desde el ${formatShortDate(trip.start_date, now)} · ${days}`;
  if (trip.start_date === trip.end_date) return `${formatLongDate(trip.start_date)} · ${days}`;
  return `Del ${formatShortDate(trip.start_date, now)} al ${formatShortDate(trip.end_date, now)} · ${days}`;
}

/**
 * Limpia un borrador: textos sin espacios sobrantes, vacíos = null y, si hay
 * las dos fechas, la duración sale de ellas (la base exige que cuadren).
 */
export function normalizeTripDraft(d: TripDraft): TripDraft {
  const start = d.start_date || null;
  const end = d.end_date || null;
  const notes = d.notes?.trim() || null;
  let days = Math.round(Number(d.days));
  if (start && end && isISODate(start) && isISODate(end) && end >= start) days = daysBetween(start, end) + 1;
  return { name: d.name.trim(), days, start_date: start, end_date: end, notes };
}

/** Mismas reglas que la base. Devuelve los problemas en palabras (vacío = válido). */
export function validateTrip(d: TripDraft): string[] {
  const n = normalizeTripDraft(d);
  const errors: string[] = [];
  if (!n.name) errors.push('Escribe un nombre para el viaje.');
  else if (n.name.length > TRIP_NAME_MAX) errors.push(`El nombre admite hasta ${TRIP_NAME_MAX} caracteres.`);
  if (n.start_date && !isISODate(n.start_date)) errors.push('La fecha de salida no es válida.');
  if (n.end_date && !isISODate(n.end_date)) errors.push('La fecha de regreso no es válida.');
  if (n.start_date && n.end_date && n.end_date < n.start_date) errors.push('El regreso no puede ser antes de la salida.');
  if (!Number.isInteger(n.days) || n.days < 1 || n.days > MAX_TRIP_DAYS) errors.push(`El viaje debe durar de 1 a ${MAX_TRIP_DAYS} días.`);
  if (n.notes && n.notes.length > TRIP_NOTES_MAX) errors.push(`Las notas admiten hasta ${TRIP_NOTES_MAX} caracteres.`);
  return errors;
}

/** Fecha de regreso que cuadra con la salida y los días (al cambiar la duración). */
export function endDateFor(start: ISODate, days: number): ISODate {
  return addDays(start, days - 1);
}

/** Une listas de prendas sin duplicar, conservando el orden. */
export function unionIds(list: UUID[], add: UUID[]): UUID[] {
  const seen = new Set(list);
  const out = [...list];
  for (const id of add) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Cuántos outfits del viaje usan cada prenda. */
export function usesInTrip(outfits: Pick<TripOutfit, 'garment_ids'>[]): Map<UUID, number> {
  const out = new Map<UUID, number>();
  for (const o of outfits) for (const id of new Set(o.garment_ids)) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

export function compareTripOutfits(a: TripOutfit, b: TripOutfit): number {
  return a.day_number - b.day_number || a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at) || (a.id < b.id ? -1 : 1);
}

/** Outfits agrupados por día (1…N). Un outfit de un día que ya no existe va al último. */
export function outfitsByDay(outfits: TripOutfit[], days: number): TripOutfit[][] {
  const out: TripOutfit[][] = Array.from({ length: Math.max(1, days) }, () => []);
  for (const o of [...outfits].sort(compareTripOutfits)) out[Math.min(Math.max(1, o.day_number), out.length) - 1].push(o);
  return out;
}

/** Al acortar el viaje, los outfits de los días que desaparecen pasan al último día. Devuelve solo los que cambian. */
export function clampOutfitDays(outfits: TripOutfit[], days: number): TripOutfit[] {
  return outfits.filter((o) => o.day_number > days).map((o) => ({ ...o, day_number: days }));
}

/**
 * Quitar prendas de la maleta: también salen de los outfits del viaje que las
 * usan (los outfits se conservan aunque queden vacíos). Devuelve los cambios.
 */
export function removeFromTrip(trip: Trip, outfits: TripOutfit[], ids: UUID[]): { trip: Trip; outfits: TripOutfit[] } {
  const gone = new Set(ids);
  const changed = outfits.filter((o) => o.garment_ids.some((id) => gone.has(id))).map((o) => ({ ...o, garment_ids: o.garment_ids.filter((id) => !gone.has(id)) }));
  return { trip: { ...trip, suitcase_garment_ids: trip.suitcase_garment_ids.filter((id) => !gone.has(id)) }, outfits: changed };
}

const STATUS_ORDER: Record<TripStatus, number> = { ongoing: 0, upcoming: 1, undated: 2, past: 3 };

/** En curso, próximos (el más cercano primero), sin fechas (el más nuevo primero) y terminados (el más reciente primero). */
export function sortTrips(trips: Trip[], today: ISODate = todayISO()): Trip[] {
  return trips
    .filter((t) => !t.deleted_at)
    .map((t) => ({ t, s: tripStatus(t, today) }))
    .sort((a, b) => {
      if (a.s !== b.s) return STATUS_ORDER[a.s] - STATUS_ORDER[b.s];
      const sa = a.t.start_date ?? '';
      const sb = b.t.start_date ?? '';
      if (a.s === 'past') return sb.localeCompare(sa) || b.t.created_at.localeCompare(a.t.created_at);
      if (a.s === 'undated') return b.t.created_at.localeCompare(a.t.created_at);
      return sa.localeCompare(sb) || a.t.created_at.localeCompare(b.t.created_at);
    })
    .map((x) => x.t);
}

/** Día del viaje que es hoy (1…N), o null si hoy no cae dentro del viaje. */
export function todayDayNumber(trip: Pick<Trip, 'start_date' | 'end_date' | 'days'>, today: ISODate = todayISO()): number | null {
  if (tripStatus(trip, today) !== 'ongoing' || !trip.start_date) return null;
  const n = daysBetween(trip.start_date, today) + 1;
  return n >= 1 && n <= trip.days ? n : null;
}

/** Nombre del día: "Día 2 · 4 ene" o "Día 2". */
export function dayLabel(trip: Pick<Trip, 'start_date'>, n: number, now: Date = new Date()): string {
  const date = dayDate(trip, n);
  return date ? `Día ${n} · ${formatShortDate(date, now)}` : `Día ${n}`;
}
