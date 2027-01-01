import type { WorkspaceRegion } from '../../types/workspace';
import { isAndroidApp } from '../androidBridge';
import { isIosApp } from '../iosBridge';
import { REGIONS } from './rules';

export const DEFAULT_WORKSPACE_REGION: WorkspaceRegion = 'cn';
const STORAGE_KEY = 'machun1-workspace-region';

export function isWorkspaceRegion(value: unknown): value is WorkspaceRegion {
  return REGIONS.some(region => region === value);
}

function selectedRegion(): WorkspaceRegion {
  if (typeof window === 'undefined') return DEFAULT_WORKSPACE_REGION;
  const fromUrl = new URLSearchParams(window.location?.search).get('region');
  if (isWorkspaceRegion(fromUrl)) return fromUrl;
  if (!isIosApp() && !isAndroidApp()) {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (isWorkspaceRegion(saved)) return saved;
    } catch { /* The address bar remains usable with storage disabled. */ }
  }
  return DEFAULT_WORKSPACE_REGION;
}

export const workspaceRegion = selectedRegion();

export function selectWorkspaceRegion(region: WorkspaceRegion): void {
  if (region === workspaceRegion) return;
  const url = new URL(window.location.href);
  url.searchParams.set('region', region);
  if (!isIosApp() && !isAndroidApp()) {
    try { window.localStorage.setItem(STORAGE_KEY, region); }
    catch { /* The URL still carries the selected region. */ }
  }
  // Each document keeps one region for its entire lifetime, including pending writes.
  window.location.replace(url.href);
}

export function workspaceApiPath(path: string, region = workspaceRegion): string {
  if (region === DEFAULT_WORKSPACE_REGION) return path;
  return `${path}${path.includes('?') ? '&' : '?'}region=${region}`;
}
