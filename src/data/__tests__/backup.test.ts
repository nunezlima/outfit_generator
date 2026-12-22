import { describe, expect, it } from 'vitest';
import { imageTypeOf, isSafePhotoPath, remapIds } from '../backup';

describe('respaldo: fotos que vienen en el archivo', () => {
  it('acepta solo rutas con la forma que genera la app', () => {
    for (const ok of [
      'garments/0f8fad5b-d9cb-469f-a165-70867728950e-1761600000000.webp',
      'garments/0f8fad5b-d9cb-469f-a165-70867728950e-1761600000000_thumb.webp',
      'garments/vieja.jpg',
      'outfits/7c9e6679-7425-40de-944b-e07fc1f90ae7/16fd2706-8baf-433b-82eb-8c7fada847da.webp',
    ]) {
      expect(isSafePhotoPath(ok), ok).toBe(true);
    }
    for (const bad of [
      '',
      '../x.webp',
      'garments/../../otro-usuario/x.webp',
      '/garments/x.webp',
      'garments/sub/x.webp',
      'otra-carpeta/x.webp',
      'garments/x.svg',
      'garments/x.webp.html',
      'garments/x .webp',
      'garments/x%2F..%2Fy.webp',
      'outfits/x.webp',
    ]) {
      expect(isSafePhotoPath(bad), bad).toBe(false);
    }
  });

  it('reconoce WebP y JPEG por su contenido, no por el nombre', () => {
    const bytes = (...parts: (string | number[])[]) =>
      new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
    expect(imageTypeOf(bytes('RIFF', [0x24, 0, 0, 0], 'WEBPVP8 '))).toBe('image/webp');
    expect(imageTypeOf(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).toBe('image/jpeg');
    expect(imageTypeOf(bytes('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'))).toBeNull();
    expect(imageTypeOf(bytes('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(imageTypeOf(bytes('RIFF', [0, 0, 0, 0], 'WAVE'))).toBeNull();
    expect(imageTypeOf(new Uint8Array())).toBeNull();
  });
});

describe('respaldo: reasignación de id al restaurar', () => {
  const u = 'user-1';
  const row = (extra: Record<string, unknown>) => ({ user_id: u, created_at: 'x', updated_at: 'x', deleted_at: null, ...extra });
  const tables = {
    positions: [row({ id: 'p1', role: 'top' })],
    garment_types: [row({ id: 't1', position_id: 'p1' }), row({ id: 't2', position_id: 'p1' })],
    styles: [row({ id: 's1' }), row({ id: 's2' })],
    garments: [row({ id: 'g1', type_id: 't1', style_ids: ['s1', 's2'] }), row({ id: 'g2', type_id: 't2', style_ids: [] })],
    style_compat: [row({ style_a: 's1', style_b: 's2', compatible: false })],
    type_rules: [row({ type_a: 't1', type_b: 't2', allowed: false })],
    garment_rules: [row({ garment_a: 'g1', garment_b: 'g2', allowed: true })],
    presets: [row({ id: 'pr1', config: { excludedTypeIds: ['t1'], excludedStyleIds: [], excludedGarmentIds: ['g2'], targetStyleId: 's2', weather: 'hot' } })],
    outfit_events: [row({ id: 'ev1', name: 'Pulcro', sort_order: 10 })],
    perfumes: [row({ id: 'pf1', name: 'Prada L’Homme', notes: null, status: 'available' })],
    occasions: [row({ id: 'oc1', event_id: 'ev1', name: 'Oficina', style_ids: ['s1'], perfumes_hot: [], perfumes_mild: ['pf1'], perfumes_cold: ['pf1'], sort_order: 10 })],
    outfits: [row({ id: 'o1', garment_ids: ['g1', 'g2'] })],
    wear_log: [row({ id: 'w1', garment_ids: ['g1'], outfit_id: 'o1', perfume_id: 'pf1' })],
    garment_events: [row({ id: 'e1', kind: 'shown', garment_ids: ['g2'] })],
    user_settings: [row({ prefs: {} })],
  };

  it('cambia todos los id y conserva las relaciones', () => {
    let n = 0;
    // id nuevos que invierten el orden alfabético, para comprobar que los pares se reordenan (a < b)
    const out = remapIds(tables, () => `z${String(99 - n++).padStart(2, '0')}`);
    const id = (t: keyof typeof out, i = 0) => String(out[t]![i].id);
    const g1 = id('garments', 0);
    const g2 = id('garments', 1);
    expect(g1).not.toBe('g1');
    expect(out.garment_types![0].position_id).toBe(id('positions'));
    expect(out.garments![0].type_id).toBe(id('garment_types', 0));
    expect(out.garments![0].style_ids).toEqual([id('styles', 0), id('styles', 1)]);
    const sc = out.style_compat![0];
    expect(String(sc.style_a) < String(sc.style_b)).toBe(true);
    expect([sc.style_a, sc.style_b].sort()).toEqual([id('styles', 0), id('styles', 1)].sort());
    const gr = out.garment_rules![0];
    expect(String(gr.garment_a) < String(gr.garment_b)).toBe(true);
    expect(out.outfits![0].garment_ids).toEqual([g1, g2]);
    expect(out.wear_log![0].outfit_id).toBe(id('outfits'));
    expect(out.wear_log![0].perfume_id).toBe(id('perfumes'));
    const oc = out.occasions![0];
    expect(oc.id).not.toBe('oc1');
    expect(oc.event_id).toBe(id('outfit_events'));
    expect(oc.style_ids).toEqual([id('styles', 0)]);
    expect(oc.perfumes_mild).toEqual([id('perfumes')]);
    expect(oc.perfumes_cold).toEqual([id('perfumes')]);
    expect(out.garment_events![0].garment_ids).toEqual([g2]);
    const cfg = out.presets![0].config as Record<string, unknown>;
    expect(cfg.excludedTypeIds).toEqual([id('garment_types', 0)]);
    expect(cfg.excludedGarmentIds).toEqual([g2]);
    expect(cfg.targetStyleId).toBe(id('styles', 1));
    expect(cfg.weather).toBe('hot');
  });
});

describe('respaldo v2: armarios y viajes', () => {
  const u = 'user-1';
  const row = (extra: Record<string, unknown>) => ({ user_id: u, created_at: 'x', updated_at: 'x', deleted_at: null, ...extra });
  const tables = {
    closets: [row({ id: 'c1', name: 'Casa', location: null, sort_order: 10 }), row({ id: 'c2', name: 'Playa', location: 'Acapulco', sort_order: 20 })],
    garments: [row({ id: 'g1', type_id: 't1', style_ids: [], closet_id: 'c1' }), row({ id: 'g2', type_id: 't1', style_ids: [], closet_id: 'c2' }), row({ id: 'g3', type_id: 't1', style_ids: [], closet_id: null })],
    outfits: [row({ id: 'o1', garment_ids: ['g1', 'g2'] })],
    trips: [row({ id: 'tr1', name: 'Viaje', days: 2, start_date: null, end_date: null, notes: null, suitcase_garment_ids: ['g1', 'g2'] })],
    trip_outfits: [
      row({ id: 'to1', trip_id: 'tr1', day_number: 1, name: null, garment_ids: ['g2'], source_outfit_id: 'o1', sort_order: 10 }),
      row({ id: 'to2', trip_id: 'tr1', day_number: 2, name: 'Cena', garment_ids: [], source_outfit_id: null, sort_order: 10 }),
    ],
    user_settings: [row({ prefs: {}, default_closet_id: 'c2' })],
  };

  it('reasigna armarios, maleta, outfits del viaje y armario predeterminado', () => {
    let n = 0;
    const out = remapIds(tables, () => `n${n++}`);
    const id = (t: keyof typeof out, i = 0) => String(out[t]![i].id);
    const [c1, c2] = [id('closets', 0), id('closets', 1)];
    const [g1, g2] = [id('garments', 0), id('garments', 1)];
    expect(c1).not.toBe('c1');
    expect(out.garments!.map((g) => g.closet_id)).toEqual([c1, c2, null]);
    expect(out.trips![0].suitcase_garment_ids).toEqual([g1, g2]);
    expect(out.trip_outfits![0].trip_id).toBe(id('trips'));
    expect(out.trip_outfits![0].garment_ids).toEqual([g2]);
    expect(out.trip_outfits![0].source_outfit_id).toBe(id('outfits'));
    expect(out.trip_outfits![1].source_outfit_id).toBeNull();
    expect(out.user_settings![0].default_closet_id).toBe(c2);
    // Todos los id son nuevos y no se repiten.
    const all = (['closets', 'garments', 'outfits', 'trips', 'trip_outfits'] as const).flatMap((t) => out[t]!.map((r) => String(r.id)));
    expect(new Set(all).size).toBe(all.length);
    expect(all.some((x) => ['c1', 'c2', 'g1', 'g2', 'g3', 'o1', 'tr1', 'to1', 'to2'].includes(x))).toBe(false);
  });

  it('un outfit del viaje cuyo outfit de origen se borró queda sin origen (si no, el servidor lo rechazaría)', () => {
    const withDeleted = { ...tables, trip_outfits: [row({ id: 'to3', trip_id: 'tr1', day_number: 1, name: null, garment_ids: ['g1'], source_outfit_id: 'o-borrado', sort_order: 20 })] };
    let n = 0;
    const out = remapIds(withDeleted, () => `n${n++}`);
    expect(out.trip_outfits![0].source_outfit_id).toBeNull();
    expect(out.trip_outfits![0].trip_id).toBe(String(out.trips![0].id));
  });

  it('un respaldo v1 (sin armarios) no inventa columnas: el armario se asigna al importar', () => {
    const v1 = { garments: [row({ id: 'g1', type_id: 't1', style_ids: [] })], user_settings: [row({ prefs: { unusedDays: 30 } })] };
    const out = remapIds(v1, () => 'nuevo');
    expect('closet_id' in out.garments![0]).toBe(false);
    expect('default_closet_id' in out.user_settings![0]).toBe(false);
    expect(out.closets).toEqual([]);
    expect(out.trips).toEqual([]);
  });
});
