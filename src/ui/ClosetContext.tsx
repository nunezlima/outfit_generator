// Armario actual disponible en toda la app: Armario, Generar, Cesto y
// Análisis usan solo sus prendas (ver docs/ARMARIOS_Y_VIAJES.md).
//
// Espera a que cargue la configuración antes de mostrar nada, para no
// enseñar un momento el armario equivocado ni crear prendas sin armario.

import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { getDB, getUserId } from '../data/db';
import { useGarments } from '../data/hooks';
import { closetIdOf, resolveCurrentCloset, sortClosets } from '../domain/closets';
import type { Closet, Garment, UUID } from '../domain/types';

export interface ClosetIndex {
  /** Armarios sin borrar, ordenados. */
  closets: Closet[];
  byId: Map<UUID, Closet>;
  /** Armario actual (el predeterminado o, si falta, el primero). null si aún no hay armarios. */
  current: Closet | null;
  /**
   * Hay armarios: el servidor ya tiene la migración y se sincronizó. Si no,
   * la app funciona como antes (sin filtrar ni enviar closet_id) y Viajes
   * queda desactivado.
   */
  ready: boolean;
  /** Más de un armario: solo entonces se muestran insignias, filtros y "Mover". */
  multi: boolean;
  /** Armario de una prenda: el suyo si existe; si no, el actual. */
  closetIdOf: (g: Pick<Garment, 'closet_id'>) => UUID | null;
  closetOf: (g: Pick<Garment, 'closet_id'>) => Closet | null;
  /** ¿La prenda está en el armario actual? Sin armarios, todas lo están. */
  inCurrent: (g: Pick<Garment, 'closet_id'>) => boolean;
}

const Ctx = createContext<ClosetIndex | null>(null);

export function ClosetProvider({ children }: { children: ReactNode }) {
  const data = useLiveQuery(async () => {
    const db = getDB();
    const [closets, settings] = await Promise.all([db.closets.toArray(), db.user_settings.get(getUserId())]);
    return { closets, defaultId: settings?.default_closet_id ?? null };
  }, []);
  const value = useMemo<ClosetIndex | null>(() => {
    if (!data) return null;
    const closets = sortClosets(data.closets);
    const byId = new Map(closets.map((c) => [c.id, c]));
    const live = new Set(byId.keys());
    const current = resolveCurrentCloset(closets, data.defaultId);
    const currentId = current?.id ?? null;
    const idOf = (g: Pick<Garment, 'closet_id'>) => closetIdOf(g, live, currentId);
    return {
      closets,
      byId,
      current,
      ready: closets.length > 0,
      multi: closets.length > 1,
      closetIdOf: idOf,
      closetOf: (g) => byId.get(idOf(g) ?? '') ?? null,
      inCurrent: (g) => !currentId || idOf(g) === currentId,
    };
  }, [data]);
  if (!value) return null;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useClosetIndex(): ClosetIndex {
  const v = useContext(Ctx);
  if (!v) throw new Error('ClosetProvider falta');
  return v;
}

/** Prendas del armario actual (ordenadas por nombre). `undefined` mientras cargan. */
export function useCurrentGarments(): Garment[] | undefined {
  const garments = useGarments();
  const { inCurrent } = useClosetIndex();
  return useMemo(() => garments?.filter(inCurrent), [garments, inCurrent]);
}
