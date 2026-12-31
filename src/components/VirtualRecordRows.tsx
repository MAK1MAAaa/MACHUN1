import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { chartKey } from "../core/b30";
import type { RecordsRow } from "../core/recordsView";

type RenderRow = (row: RecordsRow, index: number, key: string) => ReactNode;

const BATCH_SIZE = 10;
const SCROLL_SETTLE_MS = 50;
const FAST_SCROLL_PX_PER_MS = 7;

interface RowWindow {
  start: number;
  end: number;
  height: number;
}

// Start at the destination after a jump. Otherwise keep the overlapping rows
// and extend only one edge per frame, prioritizing the visible ones.
function nextBatch(current: RowWindow, first: number, target: RowWindow): RowWindow {
  let start = Math.max(current.start, target.start);
  let end = Math.min(current.end, target.end);
  if (first >= end || first + BATCH_SIZE <= start) {
    start = Math.max(target.start, Math.min(first, target.end - BATCH_SIZE));
    end = Math.min(target.end, start + BATCH_SIZE);
  } else if (first < start || end === target.end) {
    start = Math.max(target.start, start - BATCH_SIZE);
  } else {
    end = Math.min(target.end, end + BATCH_SIZE);
  }
  return { start, end, height: target.height };
}

const RecordRow = memo(function RecordRow({ row, index, render }: {
  row: RecordsRow;
  index: number;
  render: RenderRow;
}) {
  return render(row, index, chartKey(row.chart));
});

interface VirtualRecordRowsProps {
  active: boolean;
  rows: readonly RecordsRow[];
  columns?: number;
  selection?: string | null;
  children: RenderRow;
}

export function VirtualRecordRows({ active, rows, columns, selection, children }: VirtualRecordRowsProps) {
  const table = useRef<HTMLTableSectionElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [range, setRange] = useState({ start: 0, end: active ? BATCH_SIZE : 1, height: 67 });
  const expanded = useMemo(() => selection ? rows.findIndex(row => chartKey(row.chart) === selection) : -1,
    [rows, selection]);

  useLayoutEffect(() => {
    const body = list.current ?? table.current;
    if (!active || !body) return;
    const count = rows.length;
    let current = range;
    let height = current.height;
    let extra = 0;
    let frame = 0;
    let timer = 0;
    let lastScroll = 0;
    let lastY = window.scrollY;

    const update = () => {
      frame = 0;
      const top = Math.max(0, -body.getBoundingClientRect().top);
      const offset = expanded >= 0 && top > expanded * height ? Math.max(expanded * height, top - extra) : top;
      const first = Math.min(count - 1, Math.floor(offset / height));
      const batch = Math.floor(first / BATCH_SIZE) * BATCH_SIZE;
      const visible = Math.ceil(window.innerHeight / height);
      const buffer = Math.ceil(visible * 0.65);
      const start = Math.max(0, batch - buffer);
      const end = Math.min(count, batch + BATCH_SIZE + visible + buffer);
      if (current.start === start && current.end === end && current.height === height) return;
      current = nextBatch(current, first, { start, end, height });
      setRange(current);
      if (current.start !== start || current.end !== end) frame = requestAnimationFrame(update);
    };

    const onScroll = () => {
      const now = performance.now();
      const y = window.scrollY;
      const distance = Math.abs(y - lastY);
      const elapsed = now - lastScroll;
      lastY = y;
      lastScroll = now;
      window.clearTimeout(timer);
      // Avoid mounting records and starting cover requests for rows a fling skips.
      if (distance > Math.max(height * 1.5, elapsed * FAST_SCROLL_PX_PER_MS)) {
        cancelAnimationFrame(frame);
        frame = 0;
        timer = window.setTimeout(update, SCROLL_SETTLE_MS);
      } else if (!frame) {
        frame = requestAnimationFrame(update);
      }
    };

    const measure = () => {
      const row = body.querySelector<HTMLElement>("[data-chart-key]");
      if (!row?.offsetHeight) return;
      const details = body.querySelector<HTMLElement>(".record-list-details");
      extra = details?.offsetHeight ?? 0;
      height = row.offsetHeight - (row.contains(details) ? extra : 0);
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      update();
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", measure);
    };
  }, [active, rows.length, expanded]);

  const items: ReactNode[] = [];
  let cursor = 0;
  function spaceTo(index: number) {
    if (index <= cursor) return;
    const height = (index - cursor) * range.height;
    const key = cursor === 0 ? "before" : index === rows.length ? "after" : "between";
    items.push(columns
      ? <tr aria-hidden="true" className="record-spacer" key={key}><td colSpan={columns} style={{ height }} /></tr>
      : <li aria-hidden="true" className="record-spacer" key={key} style={{ height }} />);
  }
  function addRow(index: number) {
    spaceTo(index);
    const row = rows[index];
    items.push(<RecordRow key={chartKey(row.chart)} row={row} index={index} render={children} />);
    cursor = index + 1;
  }

  // Keep the one expanded row in normal flow so its actual height and controls survive scrolling.
  const start = range.start < rows.length ? range.start : 0;
  const end = Math.min(rows.length, start + (range.end - range.start));
  if (expanded >= 0 && expanded < start) addRow(expanded);
  for (let index = start; index < end; index++) addRow(index);
  if (expanded >= end) addRow(expanded);
  spaceTo(rows.length);

  return columns ? <tbody ref={table}>{items}</tbody>
    : <ul className="record-list" aria-label="成绩列表" ref={list}>{items}</ul>;
}
