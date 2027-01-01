import type { CatalogChart } from "../../types/catalog";

export function chartKey(record: Pick<CatalogChart, "id" | "difficulty">): string {
  return `${record.id}:${record.difficulty}`;
}
