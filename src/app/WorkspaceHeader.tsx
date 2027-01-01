import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { CATALOG_DATE } from "../core/catalog";
import { RegionSwitcher } from "./region/RegionSwitcher";

type HeaderProps = ComponentProps<typeof RegionSwitcher> & { children?: ReactNode; loading?: boolean };

export function WorkspaceHeader({ children, loading = false, ...switcher }: HeaderProps) {
  const siteHeaderRef = useRef<HTMLElement>(null);
  const wordmarkRef = useRef<HTMLSpanElement>(null);
  const catalogStampRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const header = siteHeaderRef.current;
    const wordmark = wordmarkRef.current;
    const stamp = catalogStampRef.current;
    if (!header || !wordmark || !stamp) return;
    const alignWordmark = () => {
      // The computed width excludes the transform, including after a font swap.
      const naturalWidth = Number.parseFloat(getComputedStyle(wordmark).width);
      if (naturalWidth > 0) {
        const width = stamp.getBoundingClientRect().width;
        wordmark.style.transform = `scaleX(${width / naturalWidth})`;
        header.style.setProperty("--wordmark-width", `${width}px`);
      }
    };
    alignWordmark();
    const observer = new ResizeObserver(alignWordmark);
    observer.observe(wordmark);
    observer.observe(stamp);
    return () => observer.disconnect();
  }, []);

  return <header ref={siteHeaderRef} className="site-header" inert={loading} aria-hidden={loading || undefined}>
    <div className="brand-block">
      <h1><span ref={wordmarkRef} className="brand-wordmark">MACHUN<span className="brand-suffix">1</span></span></h1>
      <div ref={catalogStampRef} className="catalog-stamp">
        <RegionSwitcher {...switcher} />
        <time dateTime={CATALOG_DATE} title="曲库日期">{CATALOG_DATE.replace(/-/g, ".")}</time>
      </div>
    </div>
    {children && <div className="site-header-tools">{children}</div>}
  </header>;
}
