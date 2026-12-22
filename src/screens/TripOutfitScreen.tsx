// Crear o editar un outfit para un día del viaje. Se arma con las prendas de
// la maleta (de cualquier armario), con los mismos avisos de reglas que un
// outfit guardado: avisan, pero no impiden guardar. Es una pantalla y no una
// hoja para no apilar hojas (Escape las cerraría todas a la vez).

import { CircleSlash, Luggage, Plus, Save, Trash2, TriangleAlert, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useGarmentMap, useGarments, useTrip, useTripOutfit, useTripOutfits } from '../data/hooks';
import { createTripOutfit, deleteTripOutfit, updateTripOutfit } from '../data/repo';
import { validateOutfit } from '../domain/outfits';
import { dayLabel, todayDayNumber, TRIP_OUTFIT_NAME_MAX, usesInTrip } from '../domain/trips';
import type { Garment, Trip, TripOutfit, UUID } from '../domain/types';
import { useCatalogIndex, usePositionSort } from '../ui/CatalogContext';
import { useClosetIndex } from '../ui/ClosetContext';
import { EmptyState, Loading, Page } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { GarmentPicker } from '../ui/GarmentPicker';
import { GarmentRow } from '../ui/GarmentViews';

export function TripOutfitScreen() {
  const { id, outfitId } = useParams();
  const trip = useTrip(id);
  const outfit = useTripOutfit(outfitId);
  const closets = useClosetIndex();
  if (!closets.ready) return <Navigate to="/viajes" replace />;
  if (trip === undefined || (outfitId && outfit === undefined)) return <Loading />;
  if (trip === null || (outfitId && (!outfit || outfit.trip_id !== trip.id)))
    return (
      <Page title="Outfit del viaje" back={trip ? `/viajes/${trip.id}?t=plan` : '/viajes'}>
        <EmptyState icon={<CircleSlash />} title={trip ? 'Este outfit ya no existe' : 'Este viaje ya no existe'} />
      </Page>
    );
  return <TripOutfitEditor key={outfit?.id ?? 'nuevo'} trip={trip} outfit={outfit ?? null} />;
}

function TripOutfitEditor({ trip, outfit }: { trip: Trip; outfit: TripOutfit | null }) {
  const idx = useCatalogIndex();
  const closets = useClosetIndex();
  const sortByPosition = usePositionSort();
  const garments = useGarments();
  const byId = useGarmentMap(garments);
  const planned = useTripOutfits(trip.id);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { confirm, toast } = useFeedback();
  const [day, setDay] = useState(() => {
    const wanted = outfit?.day_number ?? (Number(params.get('dia')) || todayDayNumber(trip) || 1);
    return Math.min(Math.max(1, wanted), trip.days);
  });
  const [name, setName] = useState(outfit?.name ?? '');
  const [ids, setIds] = useState<UUID[]>(() => outfit?.garment_ids ?? []);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const back = `/viajes/${trip.id}?t=plan`;

  const items = useMemo(() => ids.map((id) => byId.get(id)).filter((g): g is Garment => !!g).sort(sortByPosition), [ids, byId, sortByPosition]);
  const suitcase = useMemo(() => trip.suitcase_garment_ids.map((id) => byId.get(id)).filter((g): g is Garment => !!g).sort(sortByPosition), [trip.suitcase_garment_ids, byId, sortByPosition]);
  const warnings = useMemo(() => validateOutfit(items, idx.catalog), [items, idx.catalog]);
  // Cuántos outfits del viaje usan cada prenda (sin contar este).
  const uses = useMemo(() => usesInTrip((planned ?? []).filter((o) => o.id !== outfit?.id)), [planned, outfit?.id]);

  if (!garments) return <Loading />;

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const draft = { day_number: day, name: name.trim() || null, garment_ids: items.map((g) => g.id) };
      if (outfit) await updateTripOutfit(outfit, draft);
      else await createTripOutfit(trip.id, draft);
      toast(outfit ? 'Outfit actualizado' : `Outfit agregado al día ${day}`);
      navigate(`${back}&dia=${day}`, { replace: true });
    } catch (e) {
      toast(`No se pudo guardar: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!outfit) return;
    const ok = await confirm({ title: '¿Eliminar este outfit del viaje?', message: 'Sus prendas siguen en la maleta y en su armario.', confirmText: 'Eliminar', danger: true });
    if (!ok) return;
    await deleteTripOutfit(outfit);
    toast('Outfit eliminado');
    navigate(`${back}&dia=${outfit.day_number}`, { replace: true });
  };

  const sub = (g: Garment) => {
    const parts = [idx.positionOfType(g.type_id)?.name ?? '', idx.typeName(g.type_id)];
    if (closets.multi) parts.push(closets.closetOf(g)?.name ?? '');
    if (g.status === 'laundry') parts.push('en el cesto');
    if (g.status === 'archived') parts.push('archivada');
    return parts.filter(Boolean).join(' · ');
  };

  return (
    <Page title={outfit ? (outfit.name ?? 'Outfit del viaje') : 'Nuevo outfit'} back={back}>
      <div className="stack-lg">
        <p className="small muted">
          <b>{trip.name}</b> · se arma con las prendas de la maleta.
        </p>
        <div className="stack">
          <div className="field">
            <label htmlFor="to-day">Día</label>
            <select id="to-day" className="select" value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {Array.from({ length: trip.days }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {dayLabel(trip, d)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="to-name">Nombre (opcional)</label>
            <input id="to-name" className="input" value={name} maxLength={TRIP_OUTFIT_NAME_MAX} placeholder="p. ej. Cena, Excursión" onChange={(e) => setName(e.target.value)} />
          </div>
        </div>

        {suitcase.length === 0 ? (
          <div className="callout info">
            <Luggage />
            <div className="grow">
              <span>La maleta está vacía: agrega prendas primero.</span>
              <div style={{ marginTop: 8 }}>
                <button className="btn sm" onClick={() => navigate(`/viajes/${trip.id}?t=maleta`)}>
                  <Luggage /> Ir a Mi maleta
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="stack" style={{ gap: 6 }}>
            <div className="section-title">
              <h3>Prendas ({items.length})</h3>
              <button className="btn sm soft" onClick={() => setPicking(true)}>
                <Plus /> {items.length ? 'Editar prendas' : 'Elegir prendas'}
              </button>
            </div>
            <div className="card-list">
              {items.map((g) => (
                <GarmentRow
                  key={g.id}
                  garment={g}
                  sub={sub(g)}
                  right={
                    <button type="button" className="icon-btn sm" aria-label={`Quitar ${g.name} del outfit`} onClick={() => setIds((cur) => cur.filter((x) => x !== g.id))}>
                      <X />
                    </button>
                  }
                />
              ))}
              {items.length === 0 && <p className="list-item muted">Sin prendas. Toca «Elegir prendas».</p>}
            </div>
          </div>
        )}

        {items.length > 0 && (warnings.conflicts.length > 0 || warnings.structure.length > 0) && (
          <div className="callout warn">
            <TriangleAlert />
            <div>
              <b>Según tus reglas:</b>
              <ul>
                {warnings.structure.map((s) => (
                  <li key={s}>{s}</li>
                ))}
                {warnings.conflicts.map((c) => (
                  <li key={`${c.a.id}-${c.b.id}`}>
                    “{c.a.name}” + “{c.b.name}”: {c.verdict.reason}
                  </li>
                ))}
              </ul>
              <span className="small">Puedes guardarlo igual; son solo avisos.</span>
            </div>
          </div>
        )}

        <button className="btn primary big block" disabled={busy} onClick={() => void save()}>
          <Save /> {outfit ? 'Guardar cambios' : 'Guardar outfit'}
        </button>
        {outfit && (
          <button className="btn danger block" disabled={busy} onClick={() => void remove()}>
            <Trash2 /> Eliminar outfit
          </button>
        )}
      </div>

      {picking && (
        <GarmentPicker
          title="Prendas de la maleta"
          garments={suitcase}
          multiple
          multiCloset
          initial={items.map((g) => g.id)}
          confirmText="Listo"
          subOf={(g) => {
            const n = uses.get(g.id) ?? 0;
            return n === 0 ? 'Sin usar en el plan' : `En ${n} ${n === 1 ? 'outfit más' : 'outfits más'}`;
          }}
          onClose={() => setPicking(false)}
          onDone={(next) => {
            setIds(next);
            setPicking(false);
          }}
        />
      )}
    </Page>
  );
}
