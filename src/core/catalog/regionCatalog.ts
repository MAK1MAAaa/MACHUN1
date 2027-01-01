import type { CatalogSnapshot } from "../../types/catalog";
import type { WorkspaceRegion } from "../../types/workspace";
import { createCnCatalog } from "../regions/cn/catalog";
import { jpCatalog, jpCovers } from "../regions/jp/catalog";

const catalogs = {
  cn: createCnCatalog(jpCovers),
  jp: jpCatalog,
};

export function getRegionCatalog(region: WorkspaceRegion): Required<CatalogSnapshot> {
  return catalogs[region];
}
