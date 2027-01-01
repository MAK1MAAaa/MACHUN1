import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { chartKey } from "../../core/catalog/chartKey";
import type { CatalogChart } from "../../types/catalog";
import "./VirtualRecordRows.css";

const BATCH_SIZE = 10;
const SCROLL_SETTLE_MS = 50;
const FAST_SCROLL_PX_PER_MS = 7;

export function useRecordExpansion(details?: RefObject<HTMLElement | null>) {
  const [selection, setSelection] = useState<string | null>(null);
  const anchor = useRef<{ button: HTMLButtonElement; top: number } | null>(null);

  function toggleRecord(key: string, button: HTMLButtonElement) {
    anchor.current = { button, top: button.getBoundingClientRect().top };
    setSelection(selection === key ? null : key);
  }

  useLayoutEffect(() => {
    // Keep the tapped row under the finger when details above it are closed.
    const target = anchor.current;
    anchor.current = null;
    if (!target?.button.isConnected) return;
    const delta = target.button.getBoundingClientRect().top - target.top;
    if (delta) window.scrollBy({ top: delta, behavior: "instant" });
    details?.current?.scrollIntoView({ block: "nearest" });
  }, [selection, details]);

  return { selection, toggleRecord, collapse: () => setSelection(null) };
}

interface RowWindow {
  start: number;
  end: number;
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
  return { start, end };
}

const RecordRow = memo(function RecordRow({ index, render }: {
  index: number;
  render: (index: number) => ReactNode;
}) {
  return render(index);
});

type VirtualRecordRowsProps<Row> = {
  active: boolean;
  rows: readonly Row[];
  selection?: string | null;
  children: (row: Row, index: number, key: string) => ReactNode;
} & (
  | { columns: number; list?: never }
  | { columns?: never; list: { className: string; label: string; ordered?: boolean; itemClassName?: string } }
);

export function VirtualRecordRows<Row extends { chart: CatalogChart }>({
  active, rows, columns, list, selection, children,
}: VirtualRecordRowsProps<Row>) {
  const container = useRef<HTMLElement | null>(null);
  const setContainer = useCallback((node: HTMLElement | null) => { container.current = node; }, []);
  const [range, setRange] = useState({ start: 0, end: active ? BATCH_SIZE : 1 });
  const render = useCallback((index: number) => children(rows[index], index, chartKey(rows[index].chart)), [children, rows]);
  const expanded = useMemo(() => selection ? rows.findIndex(row => chartKey(row.chart) === selection) : -1,
    [rows, selection]);

  useLayoutEffect(() => {
    const body = container.current;
    if (!active || !body || !rows.length) return;
    const count = rows.length;
    let current = range;
    let height = 0;
    let position = 0;
    let extra = 0;
    let frame = 0;
    let timer = 0;
    let lastScroll = 0;
    let lastY = window.scrollY;

    const update = () => {
      frame = 0;
      const top = Math.max(0, -body.getBoundingClientRect().top);
      const offset = expanded >= 0 && top > expanded * height ? Math.max(expanded * height, top - extra) : top;
      position = offset / height;
      const first = Math.min(count - 1, Math.floor(position));
      const batch = Math.floor(first / BATCH_SIZE) * BATCH_SIZE;
      const visible = Math.ceil(window.innerHeight / height);
      const buffer = Math.ceil(visible * 0.65);
      const start = Math.max(0, batch - buffer);
      const end = Math.min(count, batch + BATCH_SIZE + visible + buffer);
      if (current.start === start && current.end === end) return;
      current = nextBatch(current, first, { start, end });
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
      const previousHeight = height;
      height = parseFloat(getComputedStyle(body).getPropertyValue("--record-row-height"));
      const open = expanded < 0 ? null : body.querySelector<HTMLElement>("[data-expanded]");
      extra = open ? Math.max(0, open.offsetHeight - height) : 0;
      // The tolerance table changes from one line to two on narrow screens.
      // Keep the same row at the top when its collapsed height changes.
      if (previousHeight && previousHeight !== height && position > 0) {
        const top = body.getBoundingClientRect().top + position * height + (position > expanded ? extra : 0);
        window.scrollBy({ top, behavior: "instant" });
      }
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
    const height = `calc(var(--record-row-height) * ${index - cursor})`;
    const key = cursor === 0 ? "before" : index === rows.length ? "after" : "between";
    items.push(columns
      ? <tr aria-hidden="true" className="record-spacer" key={key}><td colSpan={columns} style={{ height }} /></tr>
      : <li aria-hidden="true" className="record-spacer" key={key} style={{ height }} />);
  }
  function addRow(index: number) {
    spaceTo(index);
    const key = chartKey(rows[index].chart);
    const content = <RecordRow key={key} index={index} render={render} />;
    items.push(list
      ? <li key={key} className={list.itemClassName} data-chart-key={key} data-expanded={index === expanded || undefined}
          aria-posinset={index + 1} aria-setsize={rows.length}>{content}</li>
      : content);
    cursor = index + 1;
  }

  // Keep the one expanded row in normal flow so its actual height and controls survive scrolling.
  const start = range.start < rows.length ? range.start : 0;
  const end = Math.min(rows.length, start + (range.end - range.start));
  if (expanded >= 0 && expanded < start) addRow(expanded);
  for (let index = start; index < end; index++) addRow(index);
  if (expanded >= end) addRow(expanded);
  spaceTo(rows.length);

  if (!list) return <tbody ref={setContainer}>{items}</tbody>;
  const List = list.ordered ? "ol" : "ul";
  return <List className={`virtual-record-list ${list.className}`} aria-label={list.label} ref={setContainer}>{items}</List>;
}
