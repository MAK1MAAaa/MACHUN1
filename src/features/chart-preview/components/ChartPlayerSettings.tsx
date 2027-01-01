import { useRef, type ReactNode } from "react";
import { scrollSpeeds } from "../engine/chartPlayback";
import { aidModes, brightnessLevels, defaultPreferences, divisions, type ChartPreferences } from "../chartPreferences";
import "./ChartPlayerSettings.css";

interface Props {
  settings: ChartPreferences;
  onSettings: (changes: Partial<ChartPreferences>) => void;
  mirror: boolean;
  onMirror: (mirror: boolean) => void;
  onClose: () => void;
}

const aidNames = { off: "关闭", on: "数值", effects: "特效" };

function LaneIcon({ count }: { count: number }) {
  return <svg viewBox="0 0 46 23" aria-hidden="true">
    <path d="M18 2h10l16 19H2Z" strokeWidth="1.4" fill="currentColor" fillOpacity="0.05" />
    {Array.from({ length: Math.max(0, count - 1) }, (_, i) => {
      const fraction = (i + 1) / count;
      return <path key={i} d={`M${18 + 10 * fraction} 2L${2 + 42 * fraction} 21`} strokeWidth={count > 8 ? 0.82 : 1.3} />;
    })}
  </svg>;
}

function BrightnessIcon({ level }: { level: number }) {
  const steps = brightnessLevels.length - 1;
  return <svg viewBox="0 0 46 24" aria-hidden="true" strokeWidth="1.5">
    <path d="M23 1v2m0 18v2M12 12h2m18 0h2M15.2 4.2l1.5 1.5m12.6 12.6 1.5 1.5m0-15.6-1.5 1.5M16.7 18.3l-1.5 1.5" />
    <circle cx="23" cy="12" r="5.8" />
    <circle cx="23" cy="12" r="2.9" strokeWidth="5.8" strokeLinecap="butt" pathLength={steps}
      strokeDasharray={`${steps + level} ${steps}`} transform="rotate(-90 23 12)" />
  </svg>;
}

function SettingSlider({ label, value, max, text, onChange, onPage, children }: {
  label: string;
  value: number;
  max: number;
  text: string;
  onChange: (value: number) => void;
  onPage?: (direction: number) => void;
  children?: ReactNode;
}) {
  return <div role="group" aria-label={label + "设置"}>
    <div className="chart-setting-heading"><strong>{label}</strong><output>{text}</output>{children}</div>
    <div className="chart-setting-slider">
      <button type="button" aria-label={label + "降低一档"} disabled={value === 0} onClick={() => onChange(value - 1)}>−</button>
      <input aria-label={label} aria-valuetext={text} type="range" min={0} max={max} step={1} value={value}
        onChange={e => onChange(e.currentTarget.valueAsNumber)}
        onKeyDown={e => {
          if (!onPage || (e.key !== "PageDown" && e.key !== "PageUp")) return;
          e.preventDefault();
          onPage(e.key === "PageUp" ? 1 : -1);
        }} />
      <button type="button" aria-label={label + "提高一档"} disabled={value === max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  </div>;
}

export function ChartPlayerSettings({ settings, onSettings, mirror, onMirror, onClose }: Props) {
  const { speed, divisions: split, wall, brightness, airHeight } = settings;
  const list = useRef<HTMLDivElement>(null);
  const index = scrollSpeeds.indexOf(speed);
  const wallLabel = wall === 0 ? "关闭" : wall === 15 ? "15 · 判定线与 AIR" : wall === 16 ? "16 · 仅 AIR" : String(wall);
  const level = brightness === 0 ? "0 · 标准" : brightness === -5 ? "−5 · 黑" : "−" + Math.abs(brightness);

  function reset() {
    const { speed, wall, brightness, airHeight, divisions, bpm, scroll } = defaultPreferences;
    onSettings({ speed, wall, brightness, airHeight, divisions, bpm, scroll });
    onMirror(false);
  }

  return <section id="chart-player-settings" className="chart-player-settings" aria-label="播放设置">
    <div className="chart-settings-header">
      <h3>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 7h3m4 0h11M3 17h11m4 0h3"/><circle cx="8" cy="7" r="2.5"/><circle cx="16" cy="17" r="2.5"/>
        </svg>
        播放设置
      </h3>
      <button type="button" aria-label="重置播放设置" title="恢复默认" onClick={reset}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 3 8M3 5v6h6" /></svg>重置
      </button>
      <button type="button" className="chart-settings-fold" aria-label="收起播放设置" onClick={onClose}>
        收起<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </button>
    </div>
    <div className="chart-settings-list" ref={list}>
      <SettingSlider label="流速" text={speed === 20 ? "SONIC" : speed.toFixed(2)}
        value={index} max={scrollSpeeds.length - 1} onChange={i => onSettings({ speed: scrollSpeeds[i] })}
        onPage={by => onSettings({ speed: Math.max(1, Math.min(speed < 15 ? 15 : 20, speed + by)) })}>
        <button type="button" role="switch" aria-checked={mirror} title="镜像 (M)" onClick={() => onMirror(!mirror)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v2m0 3v2m0 4v2m0 3v2M8 6 2 17h6zm8 0 6 11h-6z" /></svg>
          镜像<i aria-hidden="true" />
        </button>
      </SettingSlider>
      <SettingSlider label="挡板" value={wall} max={16} text={wallLabel}
        onChange={wall => onSettings({ wall })} />
      <div role="group" aria-label="轨道等分">
        <div className="chart-setting-heading"><strong>轨道等分</strong><output>{split ? split + " 等分" : "关闭"}</output></div>
        <div className="chart-lane-choices">
          {divisions.map(value => <button type="button" key={value} aria-pressed={value === split}
            aria-label={value ? value + " 等分" : "关闭等分"} onClick={() => onSettings({ divisions: value })}>
            <LaneIcon count={value} />{value || "关"}
          </button>)}
        </div>
      </div>
      <div role="group" aria-label="背景亮度">
        <div className="chart-setting-heading"><strong>背景亮度</strong><output>{level}</output></div>
        <div className="chart-lane-choices">
          {brightnessLevels.map(value => <button type="button" key={value} aria-pressed={value === brightness}
            aria-label={"背景亮度 " + value} onClick={() => onSettings({ brightness: value })}>
            <BrightnessIcon level={value} />{value === 0 ? 0 : "−" + Math.abs(value)}
          </button>)}
        </div>
      </div>
      <details onToggle={event => {
        const element = list.current;
        if (element && event.currentTarget.open) element.scrollTop = element.scrollHeight;
      }}>
        <summary>
          更多播放设置<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
        </summary>
        <div className="chart-settings-more">
          <button type="button" className="chart-setting-air" role="switch" aria-checked={airHeight}
            onClick={() => onSettings({ airHeight: !airHeight })}>
            AIR 高度<i aria-hidden="true" />
          </button>
          <label>谱面运动
            <select value={settings.originalScroll ? "original" : "flat"}
              onChange={e => onSettings({ originalScroll: e.currentTarget.value === "original" })}>
              <option value="original">原谱变速</option><option value="flat">恒速练习</option>
            </select>
          </label>
          {(["bpm", "scroll"] as const).map(key => <label key={key}>{key === "bpm" ? "BPM 提示" : "变速提示"}
            <select value={settings[key]} onChange={e => onSettings({ [key]: e.currentTarget.value })}>
              {aidModes.map(mode => <option key={mode} value={mode}>{aidNames[mode]}</option>)}
            </select>
          </label>)}
        </div>
      </details>
    </div>
  </section>;
}
