// Búsqueda y filtros de prendas por categoría (posición) y, opcionalmente,
// por color y por armario. Lo usan el selector de prendas y "Mi maleta".

import { useMemo } from 'react';
import { getColor, PALETTE } from '../domain/colors';
import type { Garment, UUID } from '../domain/types';
import { useCatalogIndex } from './CatalogContext';
import { useClosetIndex } from './ClosetContext';
import { Chip, SearchInput, normalize } from './common';
import { ColorSwatch } from './GarmentViews';

export interface GarmentFilter {
  q: string;
  pos: UUID | null;
  color: string | null;
  closet: UUID | null;
}

export const NO_GARMENT_FILTER: GarmentFilter = { q: '', pos: null, color: null, closet: null };

/** Prendas que pasan los filtros (mismo orden que la lista recibida). */
export function useFilteredGarments(garments: Garment[], f: GarmentFilter): Garment[] {
  const idx = useCatalogIndex();
  const { closetIdOf } = useClosetIndex();
  return useMemo(() => {
    const nq = normalize(f.q.trim());
    return garments.filter((g) => {
      if (f.pos && idx.positionOfType(g.type_id)?.id !== f.pos) return false;
      if (f.color && g.color !== f.color) return false;
      if (f.closet && closetIdOf(g) !== f.closet) return false;
      if (!nq) return true;
      return normalize(`${g.name} ${idx.typeName(g.type_id)} ${getColor(g.color)?.label ?? ''}`).includes(nq);
    });
  }, [garments, f, idx, closetIdOf]);
}

/**
 * Fila de armarios (solo si las prendas están en más de uno). Con un filtro
 * activo se sigue mostrando, aunque ya no queden prendas de ese armario (p. ej.
 * se quitaron de la maleta), para que se pueda quitar.
 */
export function ClosetChips({ garments, value, onChange }: { garments: Garment[]; value: UUID | null; onChange: (id: UUID | null) => void }) {
  const closets = useClosetIndex();
  const used = closets.closets.filter((c) => c.id === value || (closets.multi && garments.some((g) => closets.closetIdOf(g) === c.id)));
  if (used.length < 2 && value === null) return null;
  return (
    <div className="chips scroll" aria-label="Filtrar por armario">
      <Chip on={value === null} onClick={() => onChange(null)}>
        Todos los armarios
      </Chip>
      {used.map((c) => (
        <Chip key={c.id} on={value === c.id} onClick={() => onChange(value === c.id ? null : c.id)}>
          {c.name}
        </Chip>
      ))}
    </div>
  );
}

/** Fila de colores presentes (solo si hay más de uno, o si hay un filtro activo que quitar). */
export function ColorChips({ garments, value, onChange }: { garments: Garment[]; value: string | null; onChange: (key: string | null) => void }) {
  const used = PALETTE.filter((c) => c.key === value || garments.some((g) => g.color === c.key));
  if (used.length < 2 && value === null) return null;
  return (
    <div className="chips scroll" aria-label="Filtrar por color">
      {used.map((c) => (
        <Chip key={c.key} on={value === c.key} title={c.label} onClick={() => onChange(value === c.key ? null : c.key)}>
          <ColorSwatch color={c.key} size={12} /> {c.label}
        </Chip>
      ))}
    </div>
  );
}

/** Búsqueda, categorías, armarios y colores (para "Mi maleta"). */
export function GarmentFilterBar({ garments, value, onChange, placeholder = 'Buscar prenda…' }: { garments: Garment[]; value: GarmentFilter; onChange: (f: GarmentFilter) => void; placeholder?: string }) {
  const idx = useCatalogIndex();
  const set = (patch: Partial<GarmentFilter>) => onChange({ ...value, ...patch });
  const usedPositions = idx.catalog.positions.filter((p) => garments.some((g) => idx.positionOfType(g.type_id)?.id === p.id));
  return (
    <>
      <SearchInput value={value.q} onChange={(q) => set({ q })} placeholder={placeholder} />
      <div className="chips scroll" aria-label="Filtrar por categoría">
        <Chip on={value.pos === null} onClick={() => set({ pos: null })}>
          Todas
        </Chip>
        {usedPositions.map((p) => (
          <Chip key={p.id} on={value.pos === p.id} onClick={() => set({ pos: value.pos === p.id ? null : p.id })}>
            {p.name}
          </Chip>
        ))}
      </div>
      <ClosetChips garments={garments} value={value.closet} onChange={(closet) => set({ closet })} />
      <ColorChips garments={garments} value={value.color} onChange={(color) => set({ color })} />
    </>
  );
}
