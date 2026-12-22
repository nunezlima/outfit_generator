import { describe, expect, it } from 'vitest';
import {
  clampOutfitDays,
  dayDate,
  dayLabel,
  formatTripDates,
  normalizeTripDraft,
  outfitsByDay,
  removeFromTrip,
  sortTrips,
  todayDayNumber,
  tripEndDate,
  tripStatus,
  unionIds,
  usesInTrip,
  validateTrip,
  type TripDraft,
} from '../trips';
import type { Trip, TripOutfit } from '../types';
import { id } from './fixtures';

const base = { user_id: id('user'), created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', deleted_at: null };

const trip = (name: string, extra: Partial<Trip> = {}): Trip => ({
  ...base,
  id: id(`trip:${name}`),
  name,
  days: 3,
  start_date: null,
  end_date: null,
  notes: null,
  suitcase_garment_ids: [],
  ...extra,
});

const planned = (name: string, day: number, garments: string[], extra: Partial<TripOutfit> = {}): TripOutfit => ({
  ...base,
  id: id(`to:${name}`),
  trip_id: id('trip:Playa'),
  day_number: day,
  name,
  garment_ids: garments.map((g) => id(`g:${g}`)),
  source_outfit_id: null,
  sort_order: 10,
  ...extra,
});

const draft = (extra: Partial<TripDraft> = {}): TripDraft => ({ name: 'Playa', days: 3, start_date: null, end_date: null, notes: null, ...extra });

describe('viajes: fechas y estado (se calculan, no se guardan)', () => {
  it('sin fechas: "Sin fechas"; con fechas: próximo, en curso o terminado', () => {
    const t = trip('Playa', { start_date: '2027-01-10', end_date: '2027-01-12', days: 3 });
    expect(tripStatus(trip('Sin'), '2027-01-11')).toBe('undated');
    expect(tripStatus(t, '2027-01-09')).toBe('upcoming');
    expect(tripStatus(t, '2027-01-10')).toBe('ongoing');
    expect(tripStatus(t, '2027-01-12')).toBe('ongoing');
    expect(tripStatus(t, '2027-01-13')).toBe('past');
  });

  it('solo con salida, el regreso sale de los días', () => {
    const t = trip('Playa', { start_date: '2027-02-27', days: 3 });
    expect(tripEndDate(t)).toBe('2027-03-01');
    expect(tripStatus(t, '2027-03-01')).toBe('ongoing');
    expect(tripStatus(t, '2027-03-02')).toBe('past');
  });

  it('la fecha de cada día y qué día es hoy', () => {
    const t = trip('Playa', { start_date: '2026-12-30', end_date: '2027-01-02', days: 4 });
    expect(dayDate(t, 1)).toBe('2026-12-30');
    expect(dayDate(t, 4)).toBe('2027-01-02');
    expect(dayDate(trip('Sin'), 2)).toBeNull();
    expect(todayDayNumber(t, '2027-01-01')).toBe(3);
    expect(todayDayNumber(t, '2027-01-03')).toBeNull();
    expect(todayDayNumber(trip('Sin'), '2027-01-01')).toBeNull();
  });

  it('textos de fechas y de días', () => {
    const now = new Date(2027, 0, 1);
    expect(formatTripDates(trip('Sin', { days: 1 }), now)).toBe('1 día');
    expect(formatTripDates(trip('A', { start_date: '2027-01-10', end_date: '2027-01-12' }), now)).toBe('Del 10 ene al 12 ene · 3 días');
    expect(formatTripDates(trip('B', { start_date: '2027-01-10', days: 5 }), now)).toBe('Desde el 10 ene · 5 días');
    expect(formatTripDates(trip('C', { start_date: '2028-03-01', end_date: '2028-03-01', days: 1 }), now)).toBe('1 de marzo de 2028 · 1 día');
    expect(dayLabel(trip('A', { start_date: '2027-01-10' }), 2, now)).toBe('Día 2 · 11 ene');
    expect(dayLabel(trip('Sin'), 2, now)).toBe('Día 2');
  });

  it('ordena: en curso, próximos (el más cercano primero), sin fechas y terminados', () => {
    const today = '2027-01-15';
    const list = [
      trip('Pasado', { start_date: '2027-01-01', end_date: '2027-01-03' }),
      trip('Sin fechas'),
      trip('Lejano', { start_date: '2027-06-01' }),
      trip('Ahora', { start_date: '2027-01-14', end_date: '2027-01-16' }),
      trip('Pronto', { start_date: '2027-02-01' }),
      trip('Borrado', { deleted_at: '2027-01-02T00:00:00Z' }),
    ];
    expect(sortTrips(list, today).map((t) => t.name)).toEqual(['Ahora', 'Pronto', 'Lejano', 'Sin fechas', 'Pasado']);
  });
});

describe('viajes: validación (las mismas reglas que la base)', () => {
  it('nombre obligatorio y de hasta 80 caracteres', () => {
    expect(validateTrip(draft())).toEqual([]);
    expect(validateTrip(draft({ name: '  ' }))).toEqual(['Escribe un nombre para el viaje.']);
    expect(validateTrip(draft({ name: 'x'.repeat(81) }))[0]).toMatch(/80/);
  });

  it('de 1 a 365 días', () => {
    expect(validateTrip(draft({ days: 0 }))[0]).toMatch(/1 a 365/);
    expect(validateTrip(draft({ days: 366 }))[0]).toMatch(/1 a 365/);
    expect(validateTrip(draft({ days: 365 }))).toEqual([]);
  });

  it('el regreso no puede ser antes de la salida', () => {
    expect(validateTrip(draft({ start_date: '2027-01-10', end_date: '2027-01-09' }))).toEqual(['El regreso no puede ser antes de la salida.']);
  });

  it('con las dos fechas, los días salen de ellas (y así cuadran con la base)', () => {
    expect(normalizeTripDraft(draft({ start_date: '2027-01-10', end_date: '2027-01-14', days: 2 })).days).toBe(5);
    expect(normalizeTripDraft(draft({ start_date: '2027-01-10', days: 2 })).days).toBe(2);
    expect(validateTrip(draft({ start_date: '2027-01-01', end_date: '2028-01-01' }))[0]).toMatch(/1 a 365/);
  });

  it('fechas imposibles, notas largas y textos vacíos', () => {
    expect(validateTrip(draft({ start_date: '2027-02-30' }))).toEqual(['La fecha de salida no es válida.']);
    expect(validateTrip(draft({ notes: 'x'.repeat(1001) }))[0]).toMatch(/1000/);
    expect(normalizeTripDraft(draft({ name: ' Playa ', notes: '   ', start_date: '' as never }))).toMatchObject({ name: 'Playa', notes: null, start_date: null });
  });
});

describe('viajes: maleta y plan', () => {
  it('unir prendas no duplica y conserva el orden', () => {
    expect(unionIds(['a', 'b'], ['b', 'c', 'a', 'c'])).toEqual(['a', 'b', 'c']);
    expect(unionIds([], [])).toEqual([]);
  });

  it('cuenta en cuántos outfits del viaje está cada prenda', () => {
    const uses = usesInTrip([planned('1', 1, ['camisa', 'jeans']), planned('2', 2, ['camisa', 'camisa'])]);
    expect(uses.get(id('g:camisa'))).toBe(2);
    expect(uses.get(id('g:jeans'))).toBe(1);
    expect(uses.get(id('g:tenis'))).toBeUndefined();
  });

  it('agrupa por día (varios por día, en orden) y nunca pierde un outfit de un día que ya no existe', () => {
    const a = planned('a', 1, [], { sort_order: 20 });
    const b = planned('b', 1, [], { sort_order: 10 });
    const c = planned('c', 5, []);
    const days = outfitsByDay([a, c, b], 3);
    expect(days).toHaveLength(3);
    expect(days[0].map((o) => o.name)).toEqual(['b', 'a']);
    expect(days[1]).toEqual([]);
    expect(days[2].map((o) => o.name)).toEqual(['c']);
  });

  it('al acortar el viaje, los outfits de días que desaparecen pasan al último día', () => {
    const list = [planned('a', 1, []), planned('b', 4, []), planned('c', 5, [])];
    const changed = clampOutfitDays(list, 3);
    expect(changed.map((o) => [o.name, o.day_number])).toEqual([
      ['b', 3],
      ['c', 3],
    ]);
    expect(clampOutfitDays(list, 5)).toEqual([]);
  });

  it('quitar de la maleta también la quita de los outfits que la usan, y los conserva', () => {
    const t = trip('Playa', { suitcase_garment_ids: [id('g:camisa'), id('g:jeans'), id('g:tenis')] });
    const list = [planned('1', 1, ['camisa', 'jeans']), planned('2', 2, ['camisa']), planned('3', 3, ['tenis'])];
    const r = removeFromTrip(t, list, [id('g:camisa')]);
    expect(r.trip.suitcase_garment_ids).toEqual([id('g:jeans'), id('g:tenis')]);
    expect(r.outfits.map((o) => [o.name, o.garment_ids])).toEqual([
      ['1', [id('g:jeans')]],
      ['2', []],
    ]);
    // El viaje y los outfits originales no se modifican.
    expect(t.suitcase_garment_ids).toHaveLength(3);
    expect(list[1].garment_ids).toEqual([id('g:camisa')]);
  });
});
