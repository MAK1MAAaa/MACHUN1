import type { CSSProperties } from "react";
import type { WorkspaceRegion } from "../../types/workspace";
import { REGION_EXIT_MS } from "./RegionSwitcher";
import chinaMark from "../../assets/brand/region/cn/2027.svg?inline";
import japanMark from "../../assets/brand/region/jp/mate-plus.svg?inline";
import "./RegionTransition.css";

interface RegionTransitionProps {
  region: WorkspaceRegion;
  phase: "exit" | "loading" | "enter";
  onFinish?: () => void;
}

// Both documents meet at the same opaque frame, even when the catalog takes time to load.
export function RegionTransition({ region, phase, onFinish }: RegionTransitionProps) {
  return <div className="region-transition" aria-hidden="true" data-region={region} data-phase={phase}
    style={{ "--region-exit": `${REGION_EXIT_MS}ms` } as CSSProperties}
    onAnimationEnd={event => {
      if (phase === "enter" && event.animationName === "region-unveil") onFinish?.();
    }}>
    <img className="region-mark" src={region === "cn" ? chinaMark : japanMark} alt="" draggable={false} />
  </div>;
}
