import { useId, useLayoutEffect, useRef, useState } from "react";
import { formatScore } from "../../core/score/rating";
import type { SingleRating } from "../../types/score";

export function DeleteScoreDialog({ record, disabled, onDelete, onClose }: {
  record: SingleRating;
  disabled: boolean;
  onDelete: (record: SingleRating) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const recordId = useId();
  const descriptionId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  return <dialog ref={dialog} className="modal delete-score-dialog" role="alertdialog"
    aria-labelledby={titleId} aria-describedby={`${recordId} ${descriptionId}`}
    onCancel={event => {
      event.preventDefault();
      if (!pending) close();
    }}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (pending || disabled) return;
      setPending(true);
      setError(null);
      try {
        await onDelete(record);
        close();
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "删除成绩失败，请重试。");
        setPending(false);
      }
    }}>
      <h2 id={titleId}>删除成绩？</h2>
      <div id={recordId} className="delete-score-record">
        <strong>{record.title}</strong>
        <div className="delete-score-summary">
          <span className={`diff-tag ${record.difficulty.toLowerCase()}`}>{record.difficulty}</span>
          <span className="delete-score-value">{formatScore(record.score)}</span>
        </div>
      </div>
      <p id={descriptionId}>只删除日服工作区中的这条本地成绩。</p>
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" autoFocus disabled={pending} onClick={close}>取消</button>
        <button type="submit" className="delete-score-confirm" disabled={pending || disabled}>
          {pending ? "删除中…" : "删除成绩"}
        </button>
      </div>
    </form>
  </dialog>;
}
