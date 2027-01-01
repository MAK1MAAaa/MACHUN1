import { useMemo } from "react";
import { CATALOG_VERSION, catalog, catalogByKey } from "../../core/catalog";
import { chartKey } from "../../core/catalog/chartKey";
import {
  createAjB30Export,
  createB30CandidatesExport,
  createB30Export,
  createB50Export,
  createOpB30Export,
} from "../../core/score/b30Export";
import type { SingleRating } from "../../types/score";
import type { WorkspaceNotice } from "../../types/workspace";
import { generateB30Image } from "../image-export/renderers/best30";
import { useImageExport } from "../image-export/useImageExport";
import { B30_IMAGE_LABELS, type B30ImageMode } from "./exportModes";

export function useB30Export(
  scores: Record<string, SingleRating>,
  includeOp: boolean,
  nickname: string | undefined,
  setNotice: (notice: WorkspaceNotice) => void,
) {
  const { pending: exportingImage, preview: imageExport, generate, close: closeImageExport } = useImageExport<B30ImageMode>();
  const records = useMemo(() => Object.values(scores).filter(record => catalogByKey.has(chartKey(record))), [scores]);
  const b30 = useMemo(() => createB30Export(records, catalogByKey, CATALOG_VERSION), [records]);
  const exportB30Image = async (mode: B30ImageMode) => {
    if (exportingImage !== null || (mode === "op" && !includeOp)) return;
    const imageLabel = B30_IMAGE_LABELS[mode];
    setNotice({ kind: "success", text: `正在加载曲绘并生成 ${imageLabel} 图片` });
    try {
      const data = {
        b30: () => ({ ...b30, exportedAt: new Date().toISOString() }),
        candidates: () => createB30CandidatesExport(records, catalogByKey, CATALOG_VERSION),
        aj: () => createAjB30Export(records, catalogByKey, CATALOG_VERSION),
        op: () => createOpB30Export(scores, catalog, CATALOG_VERSION),
        b50: () => createB50Export(records, catalogByKey, CATALOG_VERSION),
      }[mode]();
      if (mode === "op" && data.summary.filled === 0) {
        setNotice({ kind: "warning", text: "暂无可计算 OP 的成绩。" });
        return;
      }
      if (mode === "aj" && data.summary.filled === 0) {
        setNotice({ kind: "warning", text: "暂无定数 13.0+ 的 AJ 或 AJC 成绩。" });
        return;
      }
      const result = await generate(mode, () => generateB30Image(data, { nickname }));
      if (!result) return;
      setNotice({
        kind: result.missingCovers > 0 ? "warning" : "success",
        text: result.missingCovers > 0
          ? `${imageLabel} 图片已生成，${result.missingCovers} 张曲绘使用占位图`
          : `${imageLabel} 图片已生成，可在预览中保存`,
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : `${imageLabel} 图片导出失败`,
      });
    }
  };

  return { b30, exportingImage, imageExport, exportB30Image, closeImageExport };
}
