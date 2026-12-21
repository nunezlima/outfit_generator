// Gestión de armarios: crear, renombrar, ubicación, cuántas prendas tiene
// cada uno, elegir el predeterminado y eliminar (si tiene prendas, primero
// se elige a qué armario moverlas; el último no se puede eliminar).

import { ChevronRight, DoorClosed, Plus, Star, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useGarments } from '../data/hooks';
import { createCloset, deleteCloset, setDefaultCloset, updateCloset } from '../data/repo';
import { CLOSET_LOCATION_MAX, CLOSET_NAME_MAX, countByCloset, validateCloset } from '../domain/closets';
import type { Closet, UUID } from '../domain/types';
import { useClosetIndex } from '../ui/ClosetContext';
import { CheckBox, EmptyState, Loading, Page } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Sheet } from '../ui/Sheet';

export function ClosetsScreen() {
  const closets = useClosetIndex();
  const garments = useGarments();
  const [editing, setEditing] = useState<Closet | 'new' | null>(null);
  const counts = useMemo(() => countByCloset(garments ?? [], new Set(closets.byId.keys()), closets.current?.id ?? null), [garments, closets]);

  if (!garments) return <Loading />;
  if (!closets.ready)
    return (
      <Page title="Armarios" back="/ajustes">
        <EmptyState icon={<DoorClosed />} title="Aún no hay armarios" text="Se crean al sincronizar con el servidor actualizado. Conéctate a internet un momento y vuelve a entrar." />
      </Page>
    );

  return (
    <Page title="Armarios" back="/ajustes">
      <div className="stack-lg">
        <p className="hint">
          Cada prenda vive en un armario. <b>Armario, Generar, Cesto y Análisis</b> usan solo el predeterminado; los outfits guardados, el historial y los viajes ven todos.
        </p>
        <div className="card-list">
          {closets.closets.map((c) => {
            const n = counts.get(c.id);
            const isDefault = c.id === closets.current?.id;
            return (
              <button key={c.id} type="button" className="list-item" onClick={() => setEditing(c)}>
                <DoorClosed width={20} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="ellipsis" style={{ fontWeight: 600 }}>
                      {c.name}
                    </span>
                    {isDefault && <span className="badge accent">Predeterminado</span>}
                  </span>
                  <span className="small muted" style={{ display: 'block' }}>
                    {[c.location, garmentCount(n?.total ?? 0, n?.archived ?? 0)].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <ChevronRight width={18} />
              </button>
            );
          })}
        </div>
        <button className="btn primary block" onClick={() => setEditing('new')}>
          <Plus /> Nuevo armario
        </button>
      </div>
      {editing && <ClosetSheet closet={editing === 'new' ? null : editing} counts={counts} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function garmentCount(total: number, archived: number): string {
  const base = total === 1 ? '1 prenda' : `${total} prendas`;
  return archived > 0 ? `${base} (${archived} ${archived === 1 ? 'archivada' : 'archivadas'})` : base;
}

/**
 * Crear o editar un armario. Eliminar se confirma aquí mismo (sin abrir otra
 * hoja ni un diálogo encima): si tiene prendas, eliges a dónde moverlas.
 */
function ClosetSheet({ closet, counts, onClose }: { closet: Closet | null; counts: Map<UUID, { total: number; archived: number }>; onClose: () => void }) {
  const closets = useClosetIndex();
  const { toast } = useFeedback();
  const [name, setName] = useState(closet?.name ?? '');
  const [location, setLocation] = useState(closet?.location ?? '');
  const [makeDefault, setMakeDefault] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const others = closets.closets.filter((c) => c.id !== closet?.id);
  const [moveTo, setMoveTo] = useState<UUID | null>(() => (closet?.id === closets.current?.id ? others[0]?.id : closets.current?.id) ?? null);
  const errors = validateCloset({ name, location }, others);
  const isDefault = !!closet && closet.id === closets.current?.id;
  const n = closet ? (counts.get(closet.id)?.total ?? 0) : 0;

  const run = async (what: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    try {
      const msg = await what();
      onClose();
      toast(msg);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const save = () => {
    setTouched(true);
    if (errors.length) return;
    void run(async () => {
      if (closet) {
        await updateCloset(closet, { name, location });
        return 'Armario actualizado';
      }
      const created = await createCloset({ name, location });
      if (makeDefault) await setDefaultCloset(created.id);
      return makeDefault ? `«${created.name}» creado y elegido como predeterminado` : `«${created.name}» creado`;
    });
  };

  return (
    <Sheet
      title={closet ? 'Editar armario' : 'Nuevo armario'}
      onClose={onClose}
      footer={
        !deleting && (
          <button className="btn primary" disabled={busy || (touched && errors.length > 0)} onClick={save}>
            {closet ? 'Guardar' : 'Crear armario'}
          </button>
        )
      }
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="c-name">Nombre</label>
          <input id="c-name" className={`input${touched && errors.length ? ' invalid' : ''}`} value={name} maxLength={CLOSET_NAME_MAX} placeholder="p. ej. Casa de playa" onChange={(e) => setName(e.target.value)} autoFocus={!closet} />
          {touched && errors[0] && <span className="error-text">{errors[0]}</span>}
        </div>
        <div className="field">
          <label htmlFor="c-location">Ubicación (opcional)</label>
          <input id="c-location" className="input" value={location} maxLength={CLOSET_LOCATION_MAX} placeholder="p. ej. Acapulco" onChange={(e) => setLocation(e.target.value)} />
        </div>
        {!closet && (
          <button type="button" className="list-item" style={{ padding: '8px 0', borderBottom: 0 }} onClick={() => setMakeDefault((v) => !v)}>
            <CheckBox on={makeDefault} />
            <span>Usarlo como predeterminado</span>
          </button>
        )}

        {closet && (
          <>
            <p className="small muted">{garmentCount(n, counts.get(closet.id)?.archived ?? 0)}</p>
            {isDefault ? (
              <p className="hint">
                <Star width={14} style={{ verticalAlign: '-2px' }} /> Es tu armario predeterminado.
              </p>
            ) : (
              <button className="btn block" disabled={busy} onClick={() => void run(async () => (await setDefaultCloset(closet.id), `«${closet.name}» es ahora tu armario predeterminado`))}>
                <Star /> Usar como predeterminado
              </button>
            )}
            {others.length === 0 ? (
              <p className="hint">No puedes eliminar tu único armario.</p>
            ) : !deleting ? (
              <button className="btn danger block" disabled={busy} onClick={() => setDeleting(true)}>
                <Trash2 /> Eliminar armario
              </button>
            ) : (
              <div className="callout danger stack" role="alert" style={{ alignItems: 'stretch' }}>
                <div>
                  <b>¿Eliminar «{closet.name}»?</b>{' '}
                  {n === 0 ? 'No tiene prendas.' : n === 1 ? 'Su prenda no se borra: pasa al armario que elijas.' : `Sus ${n} prendas no se borran: pasan al armario que elijas.`}
                  {isDefault && ' El armario de destino pasa a ser el predeterminado.'}
                </div>
                {(n > 0 || isDefault) && (
                  <div className="field">
                    <label htmlFor="c-move">{n > 0 ? 'Mover sus prendas a' : 'Nuevo armario predeterminado'}</label>
                    <select id="c-move" className="select" value={moveTo ?? ''} onChange={(e) => setMoveTo(e.target.value || null)}>
                      {others.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="btn-row">
                  <button className="btn" disabled={busy} onClick={() => setDeleting(false)}>
                    Cancelar
                  </button>
                  <button
                    className="btn danger solid"
                    disabled={busy || ((n > 0 || isDefault) && !moveTo)}
                    onClick={() =>
                      void run(async () => {
                        const target = others.find((c) => c.id === moveTo);
                        const r = await deleteCloset(closet, n > 0 || isDefault ? (moveTo ?? null) : null);
                        return r.moved > 0 ? `Armario eliminado. ${r.moved === 1 ? '1 prenda pasó' : `${r.moved} prendas pasaron`} a «${target?.name}».` : 'Armario eliminado';
                      })
                    }
                  >
                    <Trash2 /> Eliminar
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
