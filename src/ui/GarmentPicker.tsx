// Hoja para elegir una o varias prendas (con búsqueda y filtro por posición).
// Con `multiCloset` agrega filtros de armario y color y muestra el armario de
// cada prenda (para elegir de varios armarios, como en los viajes); sin esa
// propiedad se comporta igual que siempre.

import { Check } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { Garment, UUID } from '../domain/types';
import { useCatalogIndex } from './CatalogContext';
import { useClosetIndex } from './ClosetContext';
import { Chip, EmptyState, SearchInput, normalize } from './common';
import { ClosetChips, ColorChips } from './GarmentFilters';
import { GarmentCard } from './GarmentViews';
import { Sheet } from './Sheet';

interface Props {
  title: string;
  garments: Garment[];
  multiple?: boolean;
  initial?: UUID[];
  onClose: () => void;
  onDone: (ids: UUID[]) => void;
  confirmText?: string;
  /** Prendas de varios armarios: filtros de armario y color, y el armario de cada una. */
  multiCloset?: boolean;
  /** Línea extra bajo cada prenda. */
  subOf?: (g: Garment) => ReactNode;
  /** Texto cuando no hay prendas para elegir (si es por la búsqueda o un filtro, se dice eso). */
  emptyText?: string;
}

const NO_MATCH = 'No hay prendas que coincidan.';

export function GarmentPicker({ title, garments, multiple, initial = [], onClose, onDone, confirmText = 'Listo', multiCloset = false, subOf, emptyText = NO_MATCH }: Props) {
  const idx = useCatalogIndex();
  const closets = useClosetIndex();
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<UUID | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [closet, setCloset] = useState<UUID | null>(null);
  const [sel, setSel] = useState<Set<UUID>>(new Set(initial));
  const { closetIdOf } = closets;

  const shown = useMemo(() => {
    const nq = normalize(q.trim());
    return garments.filter((g) => {
      if (pos && idx.positionOfType(g.type_id)?.id !== pos) return false;
      if (color && g.color !== color) return false;
      if (closet && closetIdOf(g) !== closet) return false;
      if (!nq) return true;
      return normalize(`${g.name} ${idx.typeName(g.type_id)}`).includes(nq);
    });
  }, [garments, q, pos, color, closet, idx, closetIdOf]);
  const showCloset = multiCloset && closets.multi;

  const usedPositions = idx.catalog.positions.filter((p) => garments.some((g) => idx.positionOfType(g.type_id)?.id === p.id));

  const toggle = (id: UUID) => {
    if (!multiple) {
      onDone([id]);
      return;
    }
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        multiple ? (
          <button className="btn primary" onClick={() => onDone([...sel])}>
            <Check /> {confirmText} {sel.size > 0 ? `(${sel.size})` : ''}
          </button>
        ) : undefined
      }
    >
      <div className="stack">
        <SearchInput value={q} onChange={setQ} placeholder="Buscar prenda…" />
        <div className="chips scroll">
          <Chip on={pos === null} onClick={() => setPos(null)}>
            Todas
          </Chip>
          {usedPositions.map((p) => (
            <Chip key={p.id} on={pos === p.id} onClick={() => setPos(p.id)}>
              {p.name}
            </Chip>
          ))}
        </div>
        {multiCloset && <ClosetChips garments={garments} value={closet} onChange={setCloset} />}
        {multiCloset && <ColorChips garments={garments} value={color} onChange={setColor} />}
        {shown.length === 0 ? (
          <EmptyState icon={<Check />} title="Nada por aquí" text={garments.length === 0 ? emptyText : NO_MATCH} />
        ) : (
          <div className="garment-grid">
            {shown.map((g) => (
              <GarmentCard
                key={g.id}
                garment={g}
                selected={sel.has(g.id)}
                onClick={() => toggle(g.id)}
                corner={showCloset ? <span className="badge closet">{closets.closetOf(g)?.name}</span> : undefined}
                sub={subOf?.(g)}
              />
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}
