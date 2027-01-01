export const jpRules = {
  label: "日服",
  catalogCredit: "曲库数据来自 CHUNITHM 官方与 OTOGE DB。",
  legacyCatalogVersion: /^Mate-/i,
  onlyScoreSource: null,
  manualScores: true,
  syncHistory: true,
  opB30: false,
  customExportNickname: true,
  previewCurrentTitle: true,
} as const;
