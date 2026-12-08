import { selectWorkspaceRegion, workspaceRegion, type WorkspaceRegion } from "../core/regions";

const regions: ReadonlyArray<{ id: WorkspaceRegion; label: string }> = [
  { id: "cn", label: "国服" },
  { id: "jp", label: "MATE" },
];

export function RegionSwitcher({ disabled = false }: { disabled?: boolean }) {
  return <div className="region-switcher" role="group" aria-label="工作台区服">
    {regions.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === workspaceRegion}
      disabled={disabled && id !== workspaceRegion} onClick={() => {
        if (id !== workspaceRegion) selectWorkspaceRegion(id);
      }}>{label}</button>)}
  </div>;
}
