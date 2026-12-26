import type { ComponentProps, ReactNode } from "react";
import { CATALOG_DATE } from "../core/catalog";
import { RegionSwitcher } from "./RegionSwitcher";

type HeaderProps = ComponentProps<typeof RegionSwitcher> & { children?: ReactNode; loading?: boolean };

export function WorkspaceHeader({ children, loading = false, ...switcher }: HeaderProps) {
  return <header className="site-header" inert={loading} aria-hidden={loading || undefined}>
    <h1 className="brand-wordmark">MACHUN<span className="brand-suffix">1</span></h1>
    <RegionSwitcher {...switcher} />
    <time className="catalog-date" dateTime={CATALOG_DATE} title="曲库日期">曲库 {CATALOG_DATE.replaceAll("-", ".")}</time>
    {children}
  </header>;
}
