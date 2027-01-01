import type { WorkspaceRegion } from "../../types/workspace";
import { cnRules } from "./cn/rules";
import { jpRules } from "./jp/rules";

export const REGION_RULES = { cn: cnRules, jp: jpRules };
export const REGIONS = Object.keys(REGION_RULES) as WorkspaceRegion[];

export function acceptsScoreSource(region: WorkspaceRegion, source: unknown): boolean {
  const required = REGION_RULES[region].onlyScoreSource;
  return required === null || source === required;
}
