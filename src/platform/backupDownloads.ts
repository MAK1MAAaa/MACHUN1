import type { createFullBackup } from "../core/backup";
import { createMunetSongData } from "../core/backup/jp/munetExport";
import type { SingleRating } from "../types/score";
import { downloadBlob } from "./fileDelivery";

function downloadJson(data: object, filename: string) {
  return downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), filename);
}

export function downloadFullBackup(backup: ReturnType<typeof createFullBackup>) {
  return downloadJson(backup, "machun1-backup.json");
}

export function downloadMunetSongData(records: readonly SingleRating[]) {
  return downloadJson(createMunetSongData(records), "machun1-munet-scores.json");
}
