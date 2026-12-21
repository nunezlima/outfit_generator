// "Añadir a un viaje" (desde Generar o desde un outfit guardado). Una sola
// hoja: eliges el viaje, o lo creas aquí mismo sin abrir otra hoja ni perder
// el outfit, el día y un nombre opcional. Las prendas se suman a la maleta
// sin duplicar.

import { Luggage } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTrips } from '../data/hooks';
import { addOutfitToTrip, createTrip } from '../data/repo';
import { dayLabel, MAX_TRIP_DAYS, sortTrips, todayDayNumber, TRIP_NAME_MAX, TRIP_OUTFIT_NAME_MAX, TRIP_STATUS_LABELS, tripStatus, validateTrip, type TripDraft } from '../domain/trips';
import type { Trip, UUID } from '../domain/types';
import { NumberStepper } from './common';
import { useFeedback } from './feedback';
import { Sheet } from './Sheet';

const NEW = '__nuevo__';
/** Valor del selector de día para "solo a la maleta". */
const NO_DAY = 0;

function defaultDay(trip: Trip | undefined): number {
  return trip ? (todayDayNumber(trip) ?? 1) : 1;
}

/** Recorta el nombre sugerido al máximo permitido, sin partir un emoji. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return (/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut).trimEnd();
}

export function AddToTripSheet({ garmentIds, defaultName, sourceOutfitId = null, onClose }: { garmentIds: UUID[]; defaultName?: string; sourceOutfitId?: UUID | null; onClose: () => void }) {
  const all = useTrips();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const trips = useMemo(() => sortTrips(all ?? []), [all]);
  const [choice, setChoice] = useState<string | null>(null);
  const [draft, setDraft] = useState<TripDraft>({ name: '', days: 3, start_date: null, end_date: null, notes: null });
  const [day, setDay] = useState<number | null>(null);
  // El nombre sugerido sale del de una prenda y podría pasar del máximo.
  const [name, setName] = useState(() => clip(defaultName ?? '', TRIP_OUTFIT_NAME_MAX));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!all) return null;
  // Sin viajes, se empieza creando uno. Por defecto, el primero de la lista (en curso o el más próximo);
  // también si el elegido ya no existe (se borró en otra pestaña u otro dispositivo).
  const chosen = choice === NEW || trips.some((t) => t.id === choice) ? choice : null;
  const tripId = chosen ?? trips[0]?.id ?? NEW;
  const creating = tripId === NEW;
  const trip = creating ? undefined : trips.find((t) => t.id === tripId);
  const days = creating ? Math.max(1, Math.min(MAX_TRIP_DAYS, Math.round(draft.days) || 1)) : (trip?.days ?? 1);
  const chosenDay = day === null ? defaultDay(trip) : day;
  const errors = creating ? validateTrip(draft) : [];
  const n = garmentIds.length;

  const save = async () => {
    setTouched(true);
    if (busy || errors.length || (!creating && !trip)) return;
    setBusy(true);
    let created: Trip | null = null;
    try {
      if (creating) created = await createTrip(draft);
      const target = created ?? trip!;
      const d = chosenDay === NO_DAY ? null : Math.min(chosenDay, target.days);
      const r = await addOutfitToTrip(target.id, garmentIds, d, d === null ? null : name.trim() || null, sourceOutfitId);
      onClose();
      const where = d === null ? `la maleta de «${target.name}»` : `«${target.name}» · Día ${d}`;
      const extra = r.added > 0 ? ` (${r.added} ${r.added === 1 ? 'prenda nueva' : 'prendas nuevas'} en la maleta)` : '';
      toast(`Agregado a ${where}${extra}`, { label: 'Ver', run: () => navigate(`/viajes/${target.id}${d === null ? '?t=maleta' : '?t=plan'}`) }, 6000);
    } catch (e) {
      // Si el viaje ya se creó, queda elegido: al reintentar no se crea otro igual.
      if (created) setChoice(created.id);
      toast(`No se pudo agregar: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Añadir a un viaje"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || n === 0 || (touched && errors.length > 0)} onClick={() => void save()}>
          <Luggage /> {creating ? 'Crear viaje y añadir' : 'Añadir'}
        </button>
      }
    >
      <div className="stack">
        <p className="small muted">
          {n === 1 ? 'La prenda se suma' : `Las ${n} prendas se suman`} a la maleta del viaje sin duplicarse. No se mueven de su armario.
        </p>
        <div className="field">
          <label htmlFor="att-trip">Viaje</label>
          <select
            id="att-trip"
            className="select"
            value={tripId}
            onChange={(e) => {
              setChoice(e.target.value);
              setDay(null);
            }}
          >
            {trips.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {TRIP_STATUS_LABELS[tripStatus(t)]}
              </option>
            ))}
            <option value={NEW}>+ Nuevo viaje…</option>
          </select>
        </div>

        {creating && (
          <div className="card flat stack">
            <div className="field">
              <label htmlFor="att-name">Nombre del viaje</label>
              <input id="att-name" className={`input${touched && !draft.name.trim() ? ' invalid' : ''}`} value={draft.name} maxLength={TRIP_NAME_MAX} placeholder="p. ej. Playa en marzo" onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
            </div>
            <div className="spread">
              <span className="label">Días</span>
              <NumberStepper label="días del viaje" value={draft.days} min={1} max={MAX_TRIP_DAYS} onChange={(v) => setDraft({ ...draft, days: v })} />
            </div>
            <div className="field">
              <label htmlFor="att-start">Salida (opcional)</label>
              <input id="att-start" className="input" type="date" value={draft.start_date ?? ''} onChange={(e) => setDraft({ ...draft, start_date: e.target.value || null })} />
            </div>
            {touched && errors.length > 0 && <span className="error-text">{errors[0]}</span>}
          </div>
        )}

        <div className="field">
          <label htmlFor="att-day">Día</label>
          <select id="att-day" className="select" value={Math.min(chosenDay, days)} onChange={(e) => setDay(Number(e.target.value))}>
            {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {dayLabel(creating ? { start_date: draft.start_date } : trip!, d)}
              </option>
            ))}
            <option value={NO_DAY}>Sin día (solo a la maleta)</option>
          </select>
        </div>

        {chosenDay !== NO_DAY && (
          <div className="field">
            <label htmlFor="att-outfit">Nombre del outfit (opcional)</label>
            <input id="att-outfit" className="input" value={name} maxLength={TRIP_OUTFIT_NAME_MAX} placeholder="p. ej. Cena, Excursión" onChange={(e) => setName(e.target.value)} />
          </div>
        )}
      </div>
    </Sheet>
  );
}
