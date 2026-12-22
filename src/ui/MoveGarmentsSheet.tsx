// Hoja "Mover a otro armario": eliges el destino y confirmas con el botón.
// Solo cambia el armario de las prendas (sus id, fotos, outfits, historial y
// maletas siguen igual) y el aviso ofrece deshacer.

import { ArrowRightLeft } from 'lucide-react';
import { useState } from 'react';
import { moveGarments, undoMoveGarments } from '../data/repo';
import type { Garment, UUID } from '../domain/types';
import { useClosetIndex } from './ClosetContext';
import { CheckBox } from './common';
import { useFeedback } from './feedback';
import { Sheet } from './Sheet';

export function MoveGarmentsSheet({ garments, onClose, onDone }: { garments: Garment[]; onClose: () => void; onDone?: () => void }) {
  const closets = useClosetIndex();
  const { toast } = useFeedback();
  const [target, setTarget] = useState<UUID | null>(null);
  const [busy, setBusy] = useState(false);

  // Si todas están en el mismo armario, ese no se ofrece como destino.
  const from = new Set(garments.map((g) => closets.closetIdOf(g)));
  const onlyIn = from.size === 1 ? [...from][0] : null;
  const options = closets.closets.filter((c) => c.id !== onlyIn);
  const chosen = target ? closets.byId.get(target) : undefined;
  const n = garments.length;

  const move = async () => {
    if (!target || busy) return;
    setBusy(true);
    try {
      const moves = await moveGarments(garments, target);
      onClose();
      onDone?.();
      const name = closets.byId.get(target)?.name ?? 'el armario';
      if (moves.length === 0) toast(`Ya estaban en «${name}»`);
      else toast(`${moves.length === 1 ? '1 prenda movida' : `${moves.length} prendas movidas`} a «${name}»`, { label: 'Deshacer', run: () => void undoMoveGarments(moves) }, 7000);
    } catch (e) {
      toast(`No se pudo mover: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Mover a otro armario"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={!chosen || busy} onClick={() => void move()}>
          <ArrowRightLeft /> {chosen ? `Mover a «${chosen.name}»` : 'Elige un armario'}
        </button>
      }
    >
      <div className="stack">
        <p className="small muted">
          {n === 1 ? `“${garments[0].name}” cambia` : `${n} prendas cambian`} de armario. No se borra ni se copia nada: sus outfits, su historial y las maletas
          de tus viajes siguen igual.
        </p>
        <div className="card-list" role="radiogroup" aria-label="Armario de destino">
          {options.map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={target === c.id} className="list-item" onClick={() => setTarget(c.id)}>
              <CheckBox on={target === c.id} />
              <span className="grow">
                <span className="row" style={{ gap: 6 }}>
                  {c.name}
                  {c.id === closets.current?.id && <span className="badge accent">Actual</span>}
                </span>
                {c.location && <span className="small muted" style={{ display: 'block' }}>{c.location}</span>}
              </span>
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
