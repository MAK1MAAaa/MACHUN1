import type { WorkspaceRegion } from '../types/workspace';
import { callAndroid, isAndroidApp } from './android/bridge';
import { callIos, isIosApp } from './ios/bridge';
import { isNativeApp, type NativeCall } from './native/bridge';
import { createNativeApiFetch } from './native/workspace';
import { workspaceRegion } from './region';

export function createIosApiFetch(call: NativeCall = callIos, region: WorkspaceRegion = workspaceRegion): typeof fetch {
  return createNativeApiFetch(call, region);
}

export function createAndroidApiFetch(call: NativeCall = callAndroid, region: WorkspaceRegion = workspaceRegion): typeof fetch {
  return createNativeApiFetch((operation, params) => call(operation, { ...params, region: operation.startsWith('lxns.cn.') ? 'cn' : region }), region);
}

let iosFetch: typeof fetch | undefined;
let androidFetch: typeof fetch | undefined;
export const iosApiFetch: typeof fetch = (input, init) => (iosFetch ??= createIosApiFetch())(input, init);

let iosSettingsFetch: typeof fetch | undefined;
let androidSettingsFetch: typeof fetch | undefined;

export function selectWorkspaceFetch(webFetch: typeof fetch, region: WorkspaceRegion = workspaceRegion): typeof fetch {
  const settings = region === 'jp' && workspaceRegion === 'cn';
  if (!settings && region !== workspaceRegion && isNativeApp()) {
    // A CN URL normally omits the region, so a JP router could silently serve the wrong workspace.
    return async () => new Response(JSON.stringify({ code: 'INVALID_REGION', error: '工作区区服无效。' }), { status: 400 });
  }
  if (isAndroidApp()) {
    if (settings) return androidSettingsFetch ??= createAndroidApiFetch((op, params) => callAndroid('settings.' + op, params), 'jp');
    return androidFetch ??= createAndroidApiFetch();
  }
  if (isIosApp()) {
    if (settings) return iosSettingsFetch ??= createIosApiFetch((op, params) => callIos('settings.' + op, params), 'jp');
    return iosApiFetch;
  }
  return webFetch;
}
