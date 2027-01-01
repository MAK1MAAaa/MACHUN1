import { useLayoutEffect, useRef, useState } from "react";
import type { CatalogChart } from "../../types/catalog";
import type { SingleRating } from "../../types/score";

export interface ScoreEntry {
  chart: CatalogChart;
  record?: SingleRating;
}

interface ScoreEntryDialogProps extends ScoreEntry {
  disabled: boolean;
  onSave: (score: string) => Promise<void>;
  onClose: () => void;
}

export function ScoreEntryDialog({ chart, record, disabled, onSave, onClose }: ScoreEntryDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [score, setScore] = useState(record ? String(record.score) : "");
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} className="modal score-entry-dialog" aria-labelledby="score-entry-title" onCancel={onClose}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (disabled) return;
      try {
        await onSave(score);
        onClose();
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "分数保存失败");
      }
    }}>
      <h2 id="score-entry-title">{record ? "修改分数" : "录入分数"}</h2>
      <p>{chart.title} · {chart.difficulty}</p>
      <label className="field-group">
        <span>分数</span>
        <input autoFocus inputMode="numeric" value={score}
          aria-invalid={Boolean(error)} aria-describedby={error ? "score-entry-error" : undefined}
          onChange={event => { setScore(event.target.value); setError(null); }} />
      </label>
      {error && <p id="score-entry-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" onClick={onClose}>取消</button>
        <button type="submit" className="confirm" disabled={disabled}>保存分数</button>
      </div>
    </form>
  </dialog>;
}
