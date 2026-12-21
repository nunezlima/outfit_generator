// Crear o editar un viaje: nombre, fechas opcionales, días y notas. Con las
// dos fechas, los días salen de ellas (la base exige que cuadren). Al acortar
// un viaje se avisa qué outfits pasarán al último día.

import { Save } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTripOutfits } from '../../data/hooks';
import { createTrip, updateTrip } from '../../data/repo';
import { endDateFor, MAX_TRIP_DAYS, normalizeTripDraft, TRIP_NAME_MAX, TRIP_NOTES_MAX, validateTrip, type TripDraft } from '../../domain/trips';
import type { Trip } from '../../domain/types';
import { NumberStepper } from '../../ui/common';
import { useFeedback } from '../../ui/feedback';
import { Sheet } from '../../ui/Sheet';

export function TripFormSheet({ trip, onClose }: { trip: Trip | null; onClose: () => void }) {
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const outfits = useTripOutfits(trip?.id) ?? [];
  const [draft, setDraft] = useState<TripDraft>(() =>
    trip ? { name: trip.name, days: trip.days, start_date: trip.start_date, end_date: trip.end_date, notes: trip.notes } : { name: '', days: 3, start_date: null, end_date: null, notes: null },
  );
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  const n = normalizeTripDraft(draft);
  const errors = validateTrip(draft);
  const datesFixDays = !!(n.start_date && n.end_date && n.end_date >= n.start_date);
  const moved = trip ? outfits.filter((o) => o.day_number > n.days).length : 0;

  const setDays = (days: number) =>
    // Con salida y regreso, cambiar los días mueve el regreso para que cuadre.
    setDraft((d) => ({ ...d, days, end_date: d.start_date && d.end_date ? endDateFor(d.start_date, days) : d.end_date }));

  const save = async () => {
    setTouched(true);
    if (busy || errors.length) return;
    setBusy(true);
    try {
      if (trip) {
        await updateTrip(trip, draft);
        toast(moved > 0 ? `Viaje actualizado. ${moved === 1 ? '1 outfit pasó' : `${moved} outfits pasaron`} al día ${n.days}.` : 'Viaje actualizado');
        onClose();
      } else {
        const created = await createTrip(draft);
        onClose();
        navigate(`/viajes/${created.id}`);
      }
    } catch (e) {
      toast(`No se pudo guardar: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={trip ? 'Editar viaje' : 'Nuevo viaje'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || (touched && errors.length > 0)} onClick={() => void save()}>
          <Save /> {trip ? 'Guardar' : 'Crear viaje'}
        </button>
      }
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="t-name">Nombre</label>
          <input id="t-name" className={`input${touched && !n.name ? ' invalid' : ''}`} value={draft.name} maxLength={TRIP_NAME_MAX} placeholder="p. ej. Playa en marzo" onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus={!trip} />
        </div>
        <div className="row" style={{ gap: 10 }}>
          <div className="field grow">
            <label htmlFor="t-start">Salida (opcional)</label>
            <input id="t-start" className="input" type="date" value={draft.start_date ?? ''} onChange={(e) => setDraft({ ...draft, start_date: e.target.value || null })} />
          </div>
          <div className="field grow">
            <label htmlFor="t-end">Regreso (opcional)</label>
            <input id="t-end" className="input" type="date" value={draft.end_date ?? ''} min={draft.start_date ?? undefined} onChange={(e) => setDraft({ ...draft, end_date: e.target.value || null })} />
          </div>
        </div>
        <div className="spread">
          <div>
            <div className="label">Días</div>
            <div className="hint">{datesFixDays ? 'Se calculan con las fechas' : 'Día 1, Día 2…'}</div>
          </div>
          <NumberStepper label="días del viaje" value={datesFixDays ? n.days : draft.days} min={1} max={MAX_TRIP_DAYS} onChange={setDays} />
        </div>
        {moved > 0 && (
          <div className="callout warn">
            <span>
              {moved === 1 ? '1 outfit planeado' : `${moved} outfits planeados`} después del día {n.days} {moved === 1 ? 'pasará' : 'pasarán'} al día {n.days}. No se borra ninguno.
            </span>
          </div>
        )}
        <div className="field">
          <label htmlFor="t-notes">Notas (opcional)</label>
          <textarea id="t-notes" className="textarea" maxLength={TRIP_NOTES_MAX} value={draft.notes ?? ''} placeholder="Clima, eventos, qué no olvidar…" onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        </div>
        {touched && errors.length > 0 && <span className="error-text">{errors[0]}</span>}
      </div>
    </Sheet>
  );
}
