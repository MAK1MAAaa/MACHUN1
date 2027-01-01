import { DIFFICULTIES } from "../../../types/catalog";
import type { SingleRating } from "../../../types/score";
import { downloadBlob } from "../../fileDelivery";
import { SCORE_MAX, scoreGrade } from "../../score/rating";

const GRADES = ["D", "C", "B", "BB", "BBB", "A", "AA", "AAA", "S", "S+", "SS", "SS+", "SSS", "SSS+"];

// The JP workspace keeps one merged best per chart, without account IDs or play logs.
export function createMunetSongData(records: readonly SingleRating[]) {
  if (!records.length) throw new Error("日服还没有可导出的成绩。");
  const userMusicDetailList = records.map(record => {
    const musicId = Number(record.id);
    const level = DIFFICULTIES.indexOf(record.difficulty);
    if (!Number.isSafeInteger(musicId) || musicId <= 0 || String(musicId) !== record.id || level < 0) {
      throw new Error("存在 MuNET 无法识别的曲目编号或难度，未导出文件。");
    }
    const perfect = record.score === SCORE_MAX;
    const isAllJustice = perfect || record.combo === "aj" || record.combo === "ajc";
    return {
      musicId, level,
      scoreMax: record.score,
      scoreRank: GRADES.indexOf(scoreGrade(record.score)),
      isSuccess: record.clear && record.clear !== "failed" ? 1 : 0,
      isFullCombo: isAllJustice || record.combo === "fc",
      isAllJustice,
      fullChain: record.fullChain === "platinum" ? 1 : record.fullChain === "gold" ? 2 : 0,
      // Use the minimum known counts and MuNET's converter defaults for missing history.
      playCount: 1,
      theoryCount: perfect ? 1 : 0,
      missCount: 0,
      maxComboCount: 0,
      maxChain: 0,
      ext1: 0,
      isLock: false,
    };
  });
  userMusicDetailList.sort((a, b) => a.musicId - b.musicId || a.level - b.level);
  return { gameId: "SDHD", userMusicDetailList };
}

export function downloadMunetSongData(records: readonly SingleRating[]) {
  const data = createMunetSongData(records);
  return downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), "machun1-munet-scores.json");
}
