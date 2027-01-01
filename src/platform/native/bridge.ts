import { isAndroidApp } from "../android/bridge";
import { isIosApp } from "../ios/bridge";

export type NativeCall = <T>(operation: string, params?: Record<string, unknown>) => Promise<T>;

export function isNativeApp(): boolean {
  return isIosApp() || isAndroidApp();
}
