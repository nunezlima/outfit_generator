// Viajes: tarjetas con estado, fechas, prendas en la maleta y outfits
// planeados. En curso y próximos primero.

import { CalendarDays, Luggage, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAllTripOutfits, useGarments, useTrips } from '../data/hooks';
import { formatTripDates, sortTrips, TRIP_STATUS_LABELS, tripStatus, type TripStatus } from '../domain/trips';
import { useClosetIndex } from '../ui/ClosetContext';
import { EmptyState, Loading, Page } from '../ui/common';
import { TripFormSheet } from './trips/TripFormSheet';

const STATUS_BADGE: Record<TripStatus, string> = { ongoing: 'badge good', upcoming: 'badge accent', undated: 'badge', past: 'badge' };

export function TripsScreen() {
  const closets = useClosetIndex();
  const trips = useTrips();
  const planned = useAllTripOutfits();
  const garments = useGarments();
  const [creating, setCreating] = useState(false);
  const sorted = useMemo(() => sortTrips(trips ?? []), [trips]);
  const live = useMemo(() => new Set((garments ?? []).map((g) => g.id)), [garments]);
  const outfitsByTrip = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of planned ?? []) m.set(o.trip_id, (m.get(o.trip_id) ?? 0) + 1);
    return m;
  }, [planned]);

  if (!closets.ready)
    return (
      <Page title="Viajes">
        <EmptyState icon={<Luggage />} title="Viajes aún no está disponible" text="Hace falta sincronizar con el servidor actualizado. Conéctate a internet un momento y vuelve a entrar." />
      </Page>
    );
  if (!trips || !planned || !garments) return <Loading />;

  return (
    <Page title="Viajes">
      {sorted.length === 0 ? (
        <EmptyState icon={<Luggage />} title="Planea tu primer viaje" text="Arma la maleta con prendas de todos tus armarios y decide qué ponerte cada día. Nada se mueve ni se duplica.">
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus /> Nuevo viaje
          </button>
        </EmptyState>
      ) : (
        <div className="stack">
          {sorted.map((t) => {
            const status = tripStatus(t);
            const inSuitcase = t.suitcase_garment_ids.filter((id) => live.has(id)).length;
            const outfits = outfitsByTrip.get(t.id) ?? 0;
            return (
              <Link key={t.id} to={`/viajes/${t.id}`} className={`card trip-card${status === 'past' ? ' past' : ''}`}>
                <div className="spread" style={{ alignItems: 'flex-start' }}>
                  <h3 className="ellipsis">{t.name}</h3>
                  <span className={STATUS_BADGE[status]}>{TRIP_STATUS_LABELS[status]}</span>
                </div>
                <p className="small muted row" style={{ gap: 6 }}>
                  <CalendarDays width={15} aria-hidden /> {formatTripDates(t)}
                </p>
                <p className="small">
                  <b>{inSuitcase}</b> {inSuitcase === 1 ? 'prenda' : 'prendas'} en la maleta · <b>{outfits}</b> {outfits === 1 ? 'outfit' : 'outfits'}
                </p>
              </Link>
            );
          })}
        </div>
      )}
      {sorted.length > 0 && (
        <button className="fab" onClick={() => setCreating(true)} aria-label="Nuevo viaje">
          <Plus />
        </button>
      )}
      {creating && <TripFormSheet trip={null} onClose={() => setCreating(false)} />}
    </Page>
  );
}
