import { useLayoutEffect, useRef, useState } from "react";
import { formatScore, SSS_PLUS_SCORE_MINIMUM, SSS_SCORE_MINIMUM } from "../core/rating";
import { getChartLevel } from "../core/recordsView";
import { AJ_HIGH, AJ_LOW, ajScore, formatToleranceRange, justiceRange, scoreTolerance } from "../core/scoreTolerance";
import type { SongChartDetail } from "../core/songDetails";
import { CloseButton } from "./CloseButton";
import "./ScoreToleranceDialog.css";

interface Props {
  title: string;
  coverUrl?: string;
  chart: SongChartDetail;
  onClose: () => void;
}

const targets = [
  { key: "sssPlus", grade: "SSS+", score: SSS_PLUS_SCORE_MINIMUM },
  { key: "sss", grade: "SSS", score: SSS_SCORE_MINIMUM },
] as const;

export function ScoreToleranceDialog({ title, coverUrl, chart, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [manualTotal, setManualTotal] = useState(0);
  const total = chart.notes?.total || manualTotal;
  const { difficulty, constant } = chart;

  useLayoutEffect(() => {
    const element = dialog.current!;
    const previousOverflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <dialog ref={dialog} className="tolerance-dialog" aria-label={`${title} ${difficulty} 容错计算`}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}>
      <header>
        <span className="cover-image" aria-hidden="true">
          {coverUrl && <img src={coverUrl} alt="" onError={e => { e.currentTarget.style.opacity = "0"; }} />}
        </span>
        <div>
          <h2>{title}</h2>
          <div className="tolerance-meta">
            <strong className={`diff-tag ${difficulty.toLowerCase()}`}>{difficulty} {getChartLevel(chart)}</strong>
            {constant !== null && <span>{constant.toFixed(1)}</span>}
            {total > 0 && <span>{formatScore(total)} NOTES</span>}
          </div>
        </div>
        <CloseButton label="关闭容错计算" autoFocus onClick={onClose} />
      </header>
      {total > 0 ? <>
        <ToleranceResults total={total} />
        {manualTotal > 0 && <button type="button" className="tolerance-reset" onClick={() => setManualTotal(0)}>修改物量</button>}
      </> : <form className="tolerance-total" onSubmit={event => {
        event.preventDefault();
        setManualTotal(Number(new FormData(event.currentTarget).get("total")));
      }}>
        <input type="number" name="total" min="1" max="99999" required inputMode="numeric" aria-label="谱面总物量" placeholder="输入谱面总物量" />
        <button type="submit">计算</button>
      </form>}
    </dialog>
  );
}

function ToleranceResults({ total }: { total: number }) {
  const [custom, setCustom] = useState(false);
  const [input, setInput] = useState(() => String(Math.round(total * 0.02)));
  const justice = Number(input);
  const valid = input !== "" && Number.isInteger(justice) && justice >= 0 && justice <= total;
  const reference = justiceRange(total);
  const strict = scoreTolerance(total, custom ? justice : reference.max);
  const relaxed = custom ? strict : scoreTolerance(total, reference.min);
  const hasRange = reference.min <= reference.max;

  return (
    <>
      <div className="tolerance-modes" role="group" aria-label="容错计算方式">
        <button type="button" aria-pressed={!custom} onClick={() => setCustom(false)}>AJ 区间</button>
        <button type="button" aria-pressed={custom} onClick={() => setCustom(true)}>指定小 J</button>
      </div>
      <div className="tolerance-baseline">
        <div>
          <span>AJ 参考分</span>
          <strong>{custom ? valid ? formatScore(ajScore(total, justice)) : "—"
            : `${formatScore(AJ_LOW)}–${formatScore(AJ_HIGH)}`}</strong>
        </div>
        <div>
          <span>预留小 J</span>
          {custom ? <div className="tolerance-stepper">
            <button type="button" aria-label="减少小 J" disabled={!valid || justice === 0}
              onClick={() => setInput(String(justice - 1))}>−</button>
            <input type="number" min="0" max={total} inputMode="numeric" aria-label="预留小 J"
              aria-invalid={!valid} value={input} onFocus={event => event.currentTarget.select()}
              onChange={event => setInput(event.currentTarget.value)} />
            <button type="button" aria-label="增加小 J" disabled={!valid || justice === total}
              onClick={() => setInput(String(justice + 1))}>+</button>
          </div> : <strong>{hasRange ? formatToleranceRange(reference.min, reference.max) : "—"}</strong>}
        </div>
      </div>
      {!custom && !hasRange ? <p role="alert">此物量下没有符合参考分的 AJ 成绩。</p>
        : custom && !valid ? <p role="alert">小 J 数量须为 0 到 {total} 之间的整数。</p> : <>
        <table aria-label="单项容错上限" aria-live="polite">
          <thead><tr><th>目标</th><th>仅 ATTACK</th><th>仅 MISS</th></tr></thead>
          <tbody>{targets.map(({ key, grade, score }) => {
            const low = strict[key], high = relaxed[key];
            return (
              <tr key={key}>
                <th scope="row"><b>{grade}</b><span>{formatScore(score)}</span></th>
                {low && high ? <>
                  <td>{formatToleranceRange(low.attack, high.attack)}</td>
                  <td>{formatToleranceRange(low.miss, high.miss)}</td>
                </> : <td colSpan={2} className="tolerance-over">已超限</td>}
              </tr>
            );
          })}</tbody>
        </table>
        {custom && strict.sss && strict.sss.miss > 0 && (
          <table className="tolerance-mixed" aria-label="固定 MISS 后的 ATTACK 上限">
            <caption>混合容错</caption>
            <thead><tr><th>MISS</th><th>SSS+ 余 ATK</th><th>SSS 余 ATK</th></tr></thead>
            <tbody>{Array.from({ length: strict.sss.miss }, (_, i) => {
              const misses = i + 1;
              const limits = scoreTolerance(total, justice, misses);
              return <tr key={misses}>
                <th scope="row">{misses}</th>
                {targets.map(({ key }) => <td key={key}>{limits[key]?.attack ?? "—"}</td>)}
              </tr>;
            })}</tbody>
          </table>
        )}
      </>}
    </>
  );
}
