import { useEffect, useState } from "react";
import { scrollSpeeds } from "./engine/chartPlayback";
import type { PlayfieldSettings } from "./renderers/chartPlayfield";

export const aidModes = ["off", "on", "effects"] as const;
export type ChartAidMode = typeof aidModes[number];
export const divisions = [0, 2, 4, 8, 16] as const;
export const brightnessLevels = [0, -1, -2, -3, -4, -5] as const;

export interface ChartPreferences extends PlayfieldSettings {
  speed: number;
  airHeight: boolean;
  originalScroll: boolean;
  bpm: ChartAidMode;
  scroll: ChartAidMode;
  intervals: boolean;
}

export const defaultPreferences: ChartPreferences = {
  speed: 8, wall: 0, brightness: 0, divisions: 4,
  airHeight: true, originalScroll: true, bpm: "off", scroll: "off", intervals: false,
};

const storageKey = "machun1-chart-preferences";

function readPreferences(): ChartPreferences {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      // A previous tab's temporary cues shouldn't turn on hints for a new player.
      return { ...defaultPreferences, intervals: sessionStorage.getItem("machun1-chart-intervals") === "1" };
    }
    const p: Partial<ChartPreferences> = JSON.parse(raw);
    return {
      speed: p.speed !== undefined && scrollSpeeds.includes(p.speed) ? p.speed : defaultPreferences.speed,
      wall: p.wall !== undefined && Number.isInteger(p.wall) && p.wall >= 0 && p.wall <= 16 ? p.wall : 0,
      brightness: brightnessLevels.find(level => level === p.brightness) ?? defaultPreferences.brightness,
      divisions: p.divisions !== undefined && divisions.includes(p.divisions) ? p.divisions : defaultPreferences.divisions,
      airHeight: p.airHeight !== false,
      originalScroll: p.originalScroll !== false,
      bpm: p.bpm && aidModes.includes(p.bpm) ? p.bpm : defaultPreferences.bpm,
      scroll: p.scroll && aidModes.includes(p.scroll) ? p.scroll : defaultPreferences.scroll,
      intervals: p.intervals === true,
    };
  } catch { return defaultPreferences; }
}

export function useChartPreferences() {
  const [preferences, setPreferences] = useState(readPreferences);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setPreferences(readPreferences());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function update(changes: Partial<ChartPreferences>) {
    const next = { ...preferences, ...changes };
    setPreferences(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); }
    catch { /* Keep the current preview usable when storage is disabled. */ }
  }
  return [preferences, update] as const;
}
