// Un viaje, con tres pestañas:
//   · Resumen: datos, cifras y outfits por día.
//   · Mi maleta: prendas de cualquier armario (solo referencias), con
//     búsqueda y filtros por categoría, armario y color.
//   · Planificador: cada día con sus outfits y "+ Agregar outfit".

import { CalendarDays, Check, CheckSquare, ChevronRight, CircleSlash, Luggage, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useGarmentMap, useGarments, useTrip, useTripOutfits } from '../data/hooks';
import { addToSuitcase, deleteTrip, removeFromSuitcase } from '../data/repo';
import { dayLabel, formatTripDates, outfitsByDay, todayDayNumber, TRIP_STATUS_LABELS, tripStatus, usesInTrip } from '../domain/trips';
import type { Garment, Trip, TripOutfit, UUID } from '../domain/types';
import { usePositionSort } from '../ui/CatalogContext';
import { useClosetIndex } from '../ui/ClosetContext';
import { EmptyState, Loading, Page, Tabs } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { GarmentFilterBar, NO_GARMENT_FILTER, useFilteredGarments, type GarmentFilter } from '../ui/GarmentFilters';
import { GarmentPicker } from '../ui/GarmentPicker';
import { GarmentCard, GarmentPhoto } from '../ui/GarmentViews';
import { TripFormSheet } from './trips/TripFormSheet';

type Tab = 'resumen' | 'maleta' | 'plan';
const TABS: Tab[] = ['resumen', 'maleta', 'plan'];

export function TripScreen() {
  const { id } = useParams();
  const trip = useTrip(id);
  const closets = useClosetIndex();
  if (!closets.ready) return <Navigate to="/viajes" replace />;
  if (trip === undefined) return <Loading />;
  if (trip === null)
    return (
      <Page title="Viaje" back="/viajes">
        <EmptyState icon={<CircleSlash />} title="Este viaje ya no existe" />
      </Page>
    );
  return <TripView key={trip.id} trip={trip} />;
}

function TripView({ trip }: { trip: Trip }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get('t') as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : 'resumen';
  const outfits = useTripOutfits(trip.id);
  const garments = useGarments();
  const byId = useGarmentMap(garments);
  const sortByPosition = usePositionSort();
  const [editing, setEditing] = useState(false);

  const go = (t: Tab, day?: number) => {
    const next = new URLSearchParams(params);
    if (t === 'resumen') next.delete('t');
    else next.set('t', t);
    if (day) next.set('dia', String(day));
    else next.delete('dia');
    setParams(next, { replace: true });
  };

  // Una referencia a una prenda que ya no existe no se muestra.
  const suitcase = useMemo(() => trip.suitcase_garment_ids.map((id) => byId.get(id)).filter((g): g is Garment => !!g).sort(sortByPosition), [trip.suitcase_garment_ids, byId, sortByPosition]);
  if (!outfits || !garments) return <Loading />;

  return (
    <Page
      title={trip.name}
      back="/viajes"
      actions={
        <button className="icon-btn" aria-label="Editar viaje" onClick={() => setEditing(true)}>
          <Pencil />
        </button>
      }
    >
      <div className="stack">
        <Tabs
          value={tab}
          onChange={(t) => go(t)}
          tabs={[
            { value: 'resumen', label: 'Resumen' },
            { value: 'maleta', label: `Mi maleta (${suitcase.length})` },
            { value: 'plan', label: 'Planificador' },
          ]}
        />
        {tab === 'resumen' && <SummaryTab trip={trip} suitcase={suitcase} outfits={outfits} go={go} />}
        {tab === 'maleta' && <SuitcaseTab trip={trip} suitcase={suitcase} outfits={outfits} garments={garments} />}
        {tab === 'plan' && <PlanTab trip={trip} outfits={outfits} byId={byId} />}
      </div>
      {editing && <TripFormSheet trip={trip} onClose={() => setEditing(false)} />}
    </Page>
  );
}

// ─── Resumen ───────────────────────────────────────────────────────────────

const outfitName = (o: TripOutfit, index: number) => o.name ?? `Outfit ${index + 1}`;

function SummaryTab({ trip, suitcase, outfits, go }: { trip: Trip; suitcase: Garment[]; outfits: TripOutfit[]; go: (t: Tab, day?: number) => void }) {
  const closets = useClosetIndex();
  const navigate = useNavigate();
  const { confirm, toast } = useFeedback();
  const status = tripStatus(trip);
  const days = outfitsByDay(outfits, trip.days);
  const emptyDays = days.filter((d) => d.length === 0).length;
  const today = todayDayNumber(trip);

  // De qué armarios sale la maleta (solo con varios armarios).
  const fromClosets = closets.multi
    ? closets.closets.map((c) => ({ c, n: suitcase.filter((g) => closets.closetIdOf(g) === c.id).length })).filter((x) => x.n > 0)
    : [];

  const remove = async () => {
    const ok = await confirm({
      title: `¿Eliminar “${trip.name}”?`,
      message: `Se borran el viaje, su maleta y ${outfits.length === 1 ? 'su outfit planeado' : `sus ${outfits.length} outfits planeados`}. Tus prendas y tus outfits guardados no se tocan.`,
      confirmText: 'Eliminar',
      danger: true,
    });
    if (!ok) return;
    await deleteTrip(trip);
    toast('Viaje eliminado');
    navigate('/viajes', { replace: true });
  };

  return (
    <div className="stack-lg">
      <div className="card stack" style={{ gap: 8 }}>
        <div className="row-wrap">
          <span className={status === 'ongoing' ? 'badge good' : status === 'upcoming' ? 'badge accent' : 'badge'}>{TRIP_STATUS_LABELS[status]}</span>
          {today && <span className="badge good">Hoy es el día {today}</span>}
        </div>
        <p className="row small" style={{ gap: 6 }}>
          <CalendarDays width={16} aria-hidden /> {formatTripDates(trip)}
        </p>
        {trip.notes && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{trip.notes}</p>}
      </div>

      <div className="stat-grid">
        <div className="stat">
          <b>{suitcase.length}</b>
          <span>{suitcase.length === 1 ? 'prenda en la maleta' : 'prendas en la maleta'}</span>
        </div>
        <div className="stat">
          <b>{outfits.length}</b>
          <span>{outfits.length === 1 ? 'outfit planeado' : 'outfits planeados'}</span>
        </div>
        <div className="stat">
          <b>{emptyDays}</b>
          <span>{emptyDays === 1 ? 'día sin outfit' : 'días sin outfit'}</span>
        </div>
      </div>
      {fromClosets.length > 1 && <p className="hint">La maleta sale de: {fromClosets.map((x) => `${x.c.name} (${x.n})`).join(', ')}.</p>}

      <div className="stack" style={{ gap: 6 }}>
        <h3>Outfits por día</h3>
        <div className="card-list">
          {days.map((list, i) => (
            <button key={i} type="button" className="list-item" onClick={() => go('plan', i + 1)}>
              <span style={{ flex: 'none', fontWeight: 600 }}>{dayLabel(trip, i + 1)}</span>
              <span className="grow small muted ellipsis" style={{ textAlign: 'right' }}>
                {list.length === 0 ? 'Sin outfits' : list.map(outfitName).join(' · ')}
              </span>
              <ChevronRight width={16} />
            </button>
          ))}
        </div>
      </div>

      <div className="btn-row">
        <button className="btn" onClick={() => go('maleta')}>
          <Luggage /> Mi maleta
        </button>
        <button className="btn" onClick={() => go('plan')}>
          <CalendarDays /> Planificador
        </button>
      </div>
      <button className="btn danger block" onClick={() => void remove()}>
        <Trash2 /> Eliminar viaje
      </button>
    </div>
  );
}

// ─── Mi maleta ─────────────────────────────────────────────────────────────

function SuitcaseTab({ trip, suitcase, outfits, garments }: { trip: Trip; suitcase: Garment[]; outfits: TripOutfit[]; garments: Garment[] }) {
  const closets = useClosetIndex();
  const navigate = useNavigate();
  const { confirm, toast } = useFeedback();
  const [filter, setFilter] = useState<GarmentFilter>(NO_GARMENT_FILTER);
  const [adding, setAdding] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<UUID>>(() => new Set());
  const uses = useMemo(() => usesInTrip(outfits), [outfits]);
  const shown = useFilteredGarments(suitcase, filter);
  const inSuitcase = new Set(trip.suitcase_garment_ids);
  // Para agregar: prendas de cualquier armario que aún no van (las archivadas no).
  const candidates = garments.filter((g) => g.status !== 'archived' && !inSuitcase.has(g.id));
  const usesText = (g: Garment) => {
    const n = uses.get(g.id) ?? 0;
    return n === 0 ? 'Sin usar en el plan' : `En ${n} ${n === 1 ? 'outfit' : 'outfits'}`;
  };

  const toggle = (id: UUID) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const exitSelection = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const remove = async (ids: UUID[]) => {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    const affected = outfits.filter((o) => o.garment_ids.some((id) => gone.has(id)));
    const names = suitcase.filter((g) => gone.has(g.id));
    if (affected.length > 0) {
      const ok = await confirm({
        title: ids.length === 1 ? `¿Quitar “${names[0]?.name ?? 'la prenda'}” de la maleta?` : `¿Quitar ${ids.length} prendas de la maleta?`,
        message: `${ids.length === 1 ? 'Se usa' : 'Se usan'} en ${affected.length === 1 ? '1 outfit' : `${affected.length} outfits`} de este viaje: también ${ids.length === 1 ? 'se quitará' : 'se quitarán'} de ${affected.length === 1 ? 'ese outfit' : 'esos outfits'}, que se conservan. Las prendas no se borran ni cambian de armario.`,
        confirmText: 'Quitar',
        danger: true,
      });
      if (!ok) return;
    }
    const r = await removeFromSuitcase(trip.id, ids);
    exitSelection();
    toast(`${ids.length === 1 ? 'Prenda quitada' : `${ids.length} prendas quitadas`} de la maleta${r.outfits > 0 ? ` y de ${r.outfits === 1 ? '1 outfit' : `${r.outfits} outfits`}` : ''}`, { label: 'Deshacer', run: () => void r.undo() }, 7000);
  };

  return (
    <div className="stack">
      {suitcase.length === 0 ? (
        <EmptyState icon={<Luggage />} title="La maleta está vacía" text="Agrega prendas de cualquiera de tus armarios. Solo se guardan referencias: no se mueven ni se copian.">
          <button className="btn primary" onClick={() => setAdding(true)}>
            <Plus /> Agregar prendas
          </button>
        </EmptyState>
      ) : (
        <>
          <div className="spread">
            <button className="btn sm primary" onClick={() => setAdding(true)}>
              <Plus /> Agregar prendas
            </button>
            {selecting ? (
              <button className="btn sm" onClick={exitSelection}>
                Listo
              </button>
            ) : (
              <button className="btn sm" onClick={() => setSelecting(true)}>
                <CheckSquare /> Seleccionar
              </button>
            )}
          </div>
          <GarmentFilterBar garments={suitcase} value={filter} onChange={setFilter} placeholder="Buscar en la maleta…" />
          <p className="small muted">
            {shown.length} {shown.length === 1 ? 'prenda' : 'prendas'}
            {shown.length !== suitcase.length && ` de ${suitcase.length}`}
          </p>
          {shown.length === 0 ? (
            <EmptyState icon={<Luggage />} title="Sin resultados" text="Prueba con otra búsqueda o quita filtros." />
          ) : (
            <div className="garment-grid">
              {shown.map((g) => (
                <GarmentCard
                  key={g.id}
                  garment={g}
                  selected={selecting && selected.has(g.id)}
                  corner={
                    selecting ? (
                      <span className={`select-dot${selected.has(g.id) ? ' on' : ''}`}>{selected.has(g.id) && <Check />}</span>
                    ) : closets.multi ? (
                      <span className="badge closet">{closets.closetOf(g)?.name}</span>
                    ) : null
                  }
                  sub={usesText(g)}
                  onClick={() => (selecting ? toggle(g.id) : navigate(`/guardarropa/${g.id}`))}
                />
              ))}
            </div>
          )}
          {selecting && <div aria-hidden style={{ height: 64 }} />}
        </>
      )}

      {selecting && (
        <div className="select-bar">
          <span className="small">{selected.size === 0 ? 'Elige qué quitar' : `${selected.size} ${selected.size === 1 ? 'prenda' : 'prendas'}`}</span>
          <button className="btn sm danger" disabled={selected.size === 0} onClick={() => void remove([...selected])}>
            <X /> Quitar de la maleta
          </button>
        </div>
      )}

      {adding && (
        <GarmentPicker
          title="Agregar a la maleta"
          garments={candidates}
          multiple
          multiCloset
          confirmText="Agregar"
          emptyText={garments.length === 0 ? 'Todavía no tienes prendas.' : 'Todas tus prendas ya están en la maleta.'}
          onClose={() => setAdding(false)}
          onDone={(ids) => {
            setAdding(false);
            if (ids.length === 0) return;
            void addToSuitcase(trip.id, ids).then((n) => toast(n === 1 ? '1 prenda agregada a la maleta' : `${n} prendas agregadas a la maleta`));
          }}
        />
      )}
    </div>
  );
}

// ─── Planificador ──────────────────────────────────────────────────────────

function PlanTab({ trip, outfits, byId }: { trip: Trip; outfits: TripOutfit[]; byId: Map<UUID, Garment> }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const days = outfitsByDay(outfits, trip.days);
  const today = todayDayNumber(trip);
  const focus = Number(params.get('dia')) || today;

  // Al llegar desde el resumen (o al volver de editar), mostrar ese día.
  useEffect(() => {
    if (!focus || focus <= 1) return;
    document.getElementById(`dia-${focus}`)?.scrollIntoView({ block: 'start' });
  }, [focus]);

  return (
    <div className="stack-lg">
      {trip.suitcase_garment_ids.length === 0 && (
        <div className="callout info">
          <Luggage />
          <span>
            Los outfits del viaje se arman con las prendas de <b>Mi maleta</b>. Agrégalas primero.
          </span>
        </div>
      )}
      {days.map((list, i) => {
        const day = i + 1;
        return (
          <section key={day} id={`dia-${day}`} className="stack trip-day" style={{ gap: 6 }}>
            <div className="section-title">
              <h3 className="row" style={{ gap: 6 }}>
                {dayLabel(trip, day)}
                {today === day && <span className="badge good">Hoy</span>}
              </h3>
              <button className="btn sm soft" onClick={() => navigate(`/viajes/${trip.id}/outfit/nuevo?dia=${day}`)} aria-label={`Agregar outfit al día ${day}`}>
                <Plus /> Agregar outfit
              </button>
            </div>
            {list.length === 0 ? (
              <p className="hint">Sin outfits.</p>
            ) : (
              <div className="card-list">
                {list.map((o, k) => (
                  <TripOutfitRow key={o.id} outfit={o} index={k} byId={byId} onClick={() => navigate(`/viajes/${trip.id}/outfit/${o.id}`)} />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function TripOutfitRow({ outfit, index, byId, onClick }: { outfit: TripOutfit; index: number; byId: Map<UUID, Garment>; onClick: () => void }) {
  const sortByPosition = usePositionSort();
  const items = outfit.garment_ids
    .map((id) => byId.get(id))
    .filter((g): g is Garment => !!g)
    .sort(sortByPosition);
  return (
    <button type="button" className="list-item trip-outfit" onClick={onClick}>
      <span className="grow stack" style={{ gap: 6, minWidth: 0 }}>
        <span className="spread">
          <span className="ellipsis" style={{ fontWeight: 600 }}>
            {outfitName(outfit, index)}
          </span>
          <span className="small muted" style={{ flex: 'none' }}>
            {items.length} {items.length === 1 ? 'prenda' : 'prendas'}
          </span>
        </span>
        {items.length > 0 ? (
          <span className="thumb-strip">
            {items.slice(0, 6).map((g) => (
              <GarmentPhoto key={g.id} garment={g} className="thumb sm" />
            ))}
            {items.length > 6 && <span className="small muted">+{items.length - 6}</span>}
          </span>
        ) : (
          <span className="hint">Sin prendas todavía.</span>
        )}
      </span>
      <ChevronRight width={18} />
    </button>
  );
}
