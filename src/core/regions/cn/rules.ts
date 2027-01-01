import { SYNC_SOURCE } from "../../../types/sync";

export const cnRules = {
  label: "国服",
  catalogCredit: "曲库和定数来自落雪，曲绘来自 OTOGE DB。",
  legacyCatalogVersion: /^LXNS-CN-/,
  onlyScoreSource: SYNC_SOURCE,
  manualScores: false,
  syncHistory: false,
  opB30: true,
  customExportNickname: false,
  previewCurrentTitle: false,
} as const;
