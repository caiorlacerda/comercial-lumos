import type { MarkerSyncResult } from "@lulu/core";
import type { ResolveApi } from "./api";
import { MAX_FRAMES_FORWARD, movedNote, type ResolvePlan } from "./markers";

const DURATION = 1;

/**
 * Executa o plano no Resolve: primeiro apaga os marcadores da Lulu substituídos, depois cria os novos.
 * AddMarker devolve false quando o quadro já tem marcador: vale a mesma regra do plano (próximo quadro livre, até 24).
 */
export async function applyResolvePlan(api: ResolveApi, plan: ResolvePlan): Promise<Omit<MarkerSyncResult, "clamped">> {
  let created = 0;
  let updated = 0;
  let collisions = plan.collisions;

  for (const frame of plan.deletes) await api.deleteMarkerAtFrame(frame);

  for (const marker of plan.markers) {
    if (marker.unchanged || marker.frame === null) continue;
    const plannedMoved = marker.frame > marker.desiredFrame;
    let placed = false;
    for (let frame = marker.frame; frame <= marker.desiredFrame + MAX_FRAMES_FORWARD; frame += 1) {
      const moved = frame - marker.desiredFrame;
      const note = moved > 0 ? movedNote(marker.note, moved) : marker.note;
      if (await api.addMarker(frame, marker.color, marker.name, note, DURATION, marker.customData)) {
        placed = true;
        if (moved > 0 && !plannedMoved) collisions += 1;
        break;
      }
    }
    if (!placed) {
      collisions += marker.size - (plannedMoved ? 1 : 0);
      continue;
    }
    if (marker.hasPredecessor) updated += 1;
    else created += 1;
  }

  return { created, updated, unchanged: plan.unchanged, collisions };
}
