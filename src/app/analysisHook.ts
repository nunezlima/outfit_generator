// Análisis del armario actual memorizado + si hay un resumen mensual pendiente.
// Con varios armarios, solo cuentan sus prendas y los días que registraste
// algo con ellas (ver docs/ARMARIOS_Y_VIAJES.md).

import { useMemo } from 'react';
import { useCatalog, useGarments, usePrefs, useUsage, useWearLog } from '../data/hooks';
import { analyzeWardrobe, type WardrobeAnalysis } from '../domain/analysis';
import { monthKey } from '../domain/dates';
import { useClosetIndex } from '../ui/ClosetContext';

export function useWardrobeAnalysis(): { analysis: WardrobeAnalysis | undefined; summaryPending: boolean } {
  const garments = useGarments();
  const usage = useUsage();
  const wearLog = useWearLog();
  const catalog = useCatalog();
  const prefs = usePrefs();
  const { multi, inCurrent } = useClosetIndex();
  return useMemo(() => {
    if (!garments || !usage || !wearLog || !catalog) return { analysis: undefined, summaryPending: false };
    // Con un solo armario, exactamente igual que antes.
    const mine = multi ? garments.filter(inCurrent) : garments;
    const ids = new Set(mine.map((g) => g.id));
    const log = multi ? wearLog.filter((w) => w.garment_ids.some((id) => ids.has(id))) : wearLog;
    const analysis = analyzeWardrobe({ garments: mine, usage, wearLog: log, catalog, prefs });
    return { analysis, summaryPending: analysis.summary.length > 0 && prefs.lastSummaryMonth !== monthKey() };
  }, [garments, usage, wearLog, catalog, prefs, multi, inCurrent]);
}
