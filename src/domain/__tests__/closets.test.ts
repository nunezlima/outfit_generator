import { describe, expect, it } from 'vitest';
import { closetIdOf, compareClosets, countByCloset, normalizeClosetDraft, resolveCurrentCloset, sortClosets, validateCloset } from '../closets';
import type { Closet } from '../types';
import { garment, id } from './fixtures';

const closet = (name: string, sort: number, extra: Partial<Closet> = {}): Closet => ({
  id: id(`closet:${name}`),
  user_id: id('user'),
  created_at: '2026-12-20T10:00:00Z',
  updated_at: '2026-12-20T10:00:00Z',
  deleted_at: null,
  name,
  location: null,
  sort_order: sort,
  ...extra,
});

describe('armarios: cuál es el actual', () => {
  const casa = closet('Casa', 10);
  const playa = closet('Playa', 20);
  const oficina = closet('Oficina', 20, { created_at: '2026-12-21T10:00:00Z' });

  it('ordena como el servidor: sort_order, luego created_at, luego id; sin borrados', () => {
    const borrado = closet('Viejo', 0, { deleted_at: '2026-12-20T11:00:00Z' });
    expect(sortClosets([oficina, borrado, playa, casa]).map((c) => c.name)).toEqual(['Casa', 'Playa', 'Oficina']);
    const a = closet('A', 5, { id: '00000000-0000-4000-8000-0000000000aa' });
    const b = closet('B', 5, { id: '00000000-0000-4000-8000-0000000000ab' });
    expect(compareClosets(a, b)).toBeLessThan(0);
    expect(compareClosets(b, a)).toBeGreaterThan(0);
  });

  it('el predeterminado si existe; si falta o se borró, el primero; sin armarios, null', () => {
    const sorted = sortClosets([casa, playa]);
    expect(resolveCurrentCloset(sorted, playa.id)?.name).toBe('Playa');
    expect(resolveCurrentCloset(sorted, null)?.name).toBe('Casa');
    expect(resolveCurrentCloset(sorted, id('closet:no-existe'))?.name).toBe('Casa');
    expect(resolveCurrentCloset([], casa.id)).toBeNull();
  });

  it('una prenda sin armario, o con uno que ya no existe, cuenta como del actual', () => {
    const live = new Set([casa.id, playa.id]);
    expect(closetIdOf({ closet_id: playa.id }, live, casa.id)).toBe(playa.id);
    expect(closetIdOf({ closet_id: null }, live, casa.id)).toBe(casa.id);
    expect(closetIdOf({}, live, casa.id)).toBe(casa.id);
    expect(closetIdOf({ closet_id: id('closet:borrado') }, live, casa.id)).toBe(casa.id);
    expect(closetIdOf({ closet_id: null }, new Set(), null)).toBeNull();
  });

  it('cuenta prendas por armario, también archivadas, sin las borradas', () => {
    const live = new Set([casa.id, playa.id]);
    const gs = [
      garment('Camisa', 'Camisa', [], { closet_id: casa.id }),
      garment('Jeans', 'Jeans', [], { closet_id: playa.id, status: 'archived' }),
      garment('Tenis', 'Tenis', [], { closet_id: playa.id }),
      garment('Sin armario', 'Camisa', []),
      garment('Borrada', 'Camisa', [], { closet_id: playa.id, deleted_at: '2026-12-20T12:00:00Z' }),
    ];
    const counts = countByCloset(gs, live, casa.id);
    expect(counts.get(casa.id)).toEqual({ total: 2, archived: 0 });
    expect(counts.get(playa.id)).toEqual({ total: 2, archived: 1 });
  });
});

describe('armarios: validación', () => {
  it('nombre obligatorio de 1 a 60 caracteres, ubicación opcional de hasta 80', () => {
    expect(validateCloset({ name: 'Casa', location: null })).toEqual([]);
    expect(validateCloset({ name: '   ', location: null })).toEqual(['Escribe un nombre.']);
    expect(validateCloset({ name: 'x'.repeat(61), location: null })[0]).toMatch(/60/);
    expect(validateCloset({ name: 'x'.repeat(60), location: 'y'.repeat(80) })).toEqual([]);
    expect(validateCloset({ name: 'Casa', location: 'y'.repeat(81) })[0]).toMatch(/80/);
  });

  it('no repite nombres (sin importar mayúsculas ni espacios)', () => {
    expect(validateCloset({ name: '  casa ', location: null }, [{ name: 'Casa' }])).toEqual(['Ya tienes un armario con ese nombre.']);
    expect(validateCloset({ name: 'Casa 2', location: null }, [{ name: 'Casa' }])).toEqual([]);
  });

  it('limpia espacios y deja la ubicación vacía como null', () => {
    expect(normalizeClosetDraft({ name: '  Playa ', location: '   ' })).toEqual({ name: 'Playa', location: null });
    expect(normalizeClosetDraft({ name: 'Playa', location: ' Acapulco ' })).toEqual({ name: 'Playa', location: 'Acapulco' });
  });
});
