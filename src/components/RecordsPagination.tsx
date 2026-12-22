export function RecordsPagination({ label, page, pageCount, changePage }: {
  label: string;
  page: number;
  pageCount: number;
  changePage: (page: number) => void;
}) {
  return (
    <nav className="records-pagination" aria-label={label}>
      <span className="records-page-status records-sr-only" aria-live="polite">第 {page} / {pageCount} 页</span>
      <div className="records-page-controls">
        <button type="button" aria-label="首页" title="首页" disabled={page === 1} onClick={() => changePage(1)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5v10m9-10-5 5 5 5" /></svg>
        </button>
        <button type="button" aria-label="上一页" title="上一页" disabled={page === 1} onClick={() => changePage(page - 1)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 5-5 5 5 5" /></svg>
        </button>
        <label className="records-page-jump">
          <span className="records-sr-only">跳转页码</span>
          <select aria-label="跳转页码" value={page} onChange={(event) => changePage(Number(event.target.value))}>
            {Array.from({ length: pageCount }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
          </select>
          <span className="records-page-total" aria-hidden="true">/{pageCount}</span>
        </label>
        <button type="button" aria-label="下一页" title="下一页" disabled={page === pageCount} onClick={() => changePage(page + 1)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 5 5 5-5 5" /></svg>
        </button>
        <button type="button" aria-label="末页" title="末页" disabled={page === pageCount} onClick={() => changePage(pageCount)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15 5v10M6 5l5 5-5 5" /></svg>
        </button>
      </div>
    </nav>
  );
}
