import type { ReactNode } from "react";
import "./WorkspaceSection.css";

export function WorkspaceSection({ id, title, className, headingAction, children }: {
  id: string;
  title: string;
  className: string;
  headingAction?: ReactNode;
  children: ReactNode;
}) {
  return <section className={`${className} workspace-section`} aria-labelledby={id}>
    <header className="workspace-section-header">
      <h2 id={id} className="workspace-section-heading">{title}</h2>
      {headingAction}
    </header>
    <div id={`${id}-content`} className="workspace-section-content">{children}</div>
  </section>;
}
