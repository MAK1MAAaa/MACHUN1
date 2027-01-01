import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { CatalogChart } from "../types/catalog";
import type { SingleRating } from "../types/score";
import { chartKey } from "../core/catalog/chartKey";
import { catalog, catalogByKey } from "../core/catalog";
import { ImageExportDialog } from "../features/image-export/components/ImageExportDialog";
import { initialRegionView, useRegionTransition } from "./region/RegionSwitcher";
import { RegionTransition } from "./region/RegionTransition";
import { WorkspaceHeader } from "./WorkspaceHeader";
import type { WorkspaceNotice, WorkspaceSnapshot } from "../types/workspace";
import { workspaceRegion } from "../platform/region";
import { REGION_RULES } from "../core/regions/rules";
import { useWorkspace } from "./useWorkspace";
import { SyncNotice } from "../features/settings/SyncNotice";
import { WorkspaceNavigation, workspacePanelId, useWorkspacePanels } from "./navigation/WorkspaceNavigation";
import { WorkspaceSettings } from "../features/settings/WorkspaceSettings";
import { useSettingsActions } from "../features/settings/useSettingsActions";
import { OverPowerSection } from "../features/overpower/OverPowerSection";
import { B30_IMAGE_LABELS } from "../features/best30/exportModes";
import { B30Section } from "../features/best30/B30Section";
import { useB30Export } from "../features/best30/useB30Export";
import { DeleteScoreDialog } from "../features/records/DeleteScoreDialog";
import { ScoreEntryDialog, type ScoreEntry } from "../features/records/ScoreEntryDialog";
import { RecordsSection } from "../features/records/RecordsSection";
import { ConstantTableSection } from "../features/constant-table/ConstantTableSection";
import { TitleSection } from "../features/titles/TitleSection";
import { SongDetailsDialog } from "../features/song-details/SongDetailsDialog";
import { getSongCharts } from "../core/catalog/songDetails";

const RatesSection = lazy(() => import("../features/achievement-rates/RatesSection"));

interface AppProps {
  initial: WorkspaceSnapshot;
  initialNotice?: string;
}

function App({ initial, initialNotice }: AppProps) {
  const isChina = workspaceRegion === "cn";
  const rules = REGION_RULES[workspaceRegion];
  const { destination, switchRegion, viewRef } = useRegionTransition();
  const cn = useWorkspace(isChina ? initial : null, "cn");
  const jp = useWorkspace(isChina ? null : initial, "jp");
  const workspace = isChina ? cn : jp;
  const localState = workspace.snapshot.state;
  const { activePanel, selectPanel, direction, visited } = useWorkspacePanels(initialRegionView?.panel);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<WorkspaceNotice | null>(initialNotice ? { kind: "warning", text: initialNotice } : null);
  const { sourceSync, scoreActionsBusy, ...settingsActions } = useSettingsActions(jp, isChina ? cn : undefined, setNotice);
  const [selectedSong, setSelectedSong] = useState<CatalogChart | null>(null);
  const selectedAliases = useMemo(() => selectedSong ? [...new Set([
    ...catalog.filter(chart => chart.id === selectedSong.id).flatMap(chart => chart.nickname),
    ...(localState.nicknameOverrides[selectedSong.id] ?? []),
  ].map(alias => alias.trim()).filter(Boolean))] : [], [selectedSong, localState.nicknameOverrides]);
  const [scoreEntry, setScoreEntry] = useState<ScoreEntry | null>(null);
  const [scoreToDelete, setScoreToDelete] = useState<SingleRating | null>(null);
  const { b30, exportingImage, imageExport, exportB30Image, closeImageExport } = useB30Export(
    localState.scores,
    rules.opB30,
    (rules.customExportNickname && workspace.snapshot.exportNickname) || sourceSync.connections.lxns.identity?.label,
    setNotice,
  );
  const imageExportDisabled = exportingImage !== null || sourceSync.loading || workspace.busy;

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 4_000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const deleteScore = async (record: SingleRating) => {
    const result = await workspace.action({ type: "delete", key: chartKey(record) });
    setNotice({ kind: "success", text: result.notice ?? "成绩已删除" });
  };

  return (<>
    <div className="app-shell" inert={!!destination}>
      <div className={activePanel === "b30" ? "workspace-b30-view" : undefined}>
        <WorkspaceHeader disabled={scoreActionsBusy} destination={destination} onSelect={switchRegion}>
          <WorkspaceNavigation activePanel={activePanel} onSelect={selectPanel} />
          <div className="site-header-settings">
            <WorkspaceSettings sourceSync={sourceSync} {...settingsActions}
              open={settingsOpen} onOpenChange={open => {
                setSettingsOpen(open);
                if (open && isChina) void jp.reload();
              }}
              feedback={!jp.loaded && jp.error ? <div className="status-banner error" role="alert">
                <span>{jp.error}</span>
                <button type="button" disabled={jp.busy} onClick={() => void jp.reload()}>重新读取日服数据</button>
              </div> : settingsOpen && notice && <p className={`settings-feedback ${notice.kind}`} role="status">{notice.text}</p>} />
          </div>
        </WorkspaceHeader>

        {workspace.error && (
          <div className="status-banner error" role="alert">
            <div>
              <strong>数据库请求失败</strong>
              <span>{workspace.error} 当前页面数据保留。</span>
            </div>
            <button type="button" onClick={() => { void workspace.reload(); }}>重新读取</button>
          </div>
        )}

        {!settingsOpen && notice && <div className={`toast ${notice.kind}`} role="status">{notice.text}</div>}
        {sourceSync.outcome && <SyncNotice key={sourceSync.outcome.source} outcome={sourceSync.outcome} onDismiss={sourceSync.dismissOutcome} />}

        <main className="workspace-main" data-direction={direction}>
          <B30Section id={workspacePanelId("b30")} active={activePanel === "b30"} data={b30} includeOp={rules.opB30}
            exporting={exportingImage} exportDisabled={imageExportDisabled}
            onExport={mode => { void exportB30Image(mode); }}
            onOpenSong={slot => { setSelectedSong(catalogByKey.get(chartKey(slot)) ?? null); }} />

          <div id={workspacePanelId("records")} hidden={activePanel !== "records"}>
            <RecordsSection
              active={activePanel === "records"}
              initialView={initialRegionView?.panel === "records" ? initialRegionView : undefined}
              viewRef={activePanel === "records" ? viewRef : undefined}
              region={workspaceRegion}
              scores={localState.scores}
              nicknameOverrides={localState.nicknameOverrides}
              disabled={scoreActionsBusy}
              scoreActions={rules.manualScores ? {
                edit: (chart, record) => setScoreEntry({ chart, record }),
                remove: setScoreToDelete,
              } : undefined}
              onOpenSong={setSelectedSong}
            />
          </div>
          <div id={workspacePanelId("constants")} hidden={activePanel !== "constants"}>
            <ConstantTableSection scores={localState.scores} onOpenSong={setSelectedSong} active={activePanel === "constants"}
              initialView={initialRegionView?.panel === "constants" ? initialRegionView : undefined}
              viewRef={activePanel === "constants" ? viewRef : undefined} />
          </div>
          <div id={workspacePanelId("titles")} hidden={activePanel !== "titles"}>
            <TitleSection region={workspaceRegion} scores={localState.scores} onOpenSong={setSelectedSong}
              initialView={initialRegionView?.panel === "titles" ? initialRegionView : undefined}
              viewRef={activePanel === "titles" ? viewRef : undefined} />
          </div>
          <div id={workspacePanelId("overpower")} hidden={activePanel !== "overpower"}>
            {visited.includes("overpower") && <OverPowerSection active={activePanel === "overpower"}
              initialView={initialRegionView?.panel === "overpower" ? initialRegionView : undefined}
              viewRef={activePanel === "overpower" ? viewRef : undefined}
              scores={localState.scores} nicknameOverrides={localState.nicknameOverrides} />}
          </div>
          <div id={workspacePanelId("rates")} hidden={activePanel !== "rates"}>
            {visited.includes("rates") && <Suspense fallback={<p role="status">正在读取达成率…</p>}>
              <RatesSection active={activePanel === "rates"} scores={localState.scores} onOpenSong={setSelectedSong}
                initialView={initialRegionView?.panel === "rates" ? initialRegionView : undefined}
                viewRef={activePanel === "rates" ? viewRef : undefined} />
            </Suspense>}
          </div>
        </main>
        <footer>
          <span>UNOFFICIAL FAN TOOL</span>
          <p>{rules.catalogCredit}</p>
        </footer>
      </div>

      {selectedSong && <SongDetailsDialog
        region={workspaceRegion}
        chart={selectedSong}
        charts={getSongCharts(selectedSong.id)}
        scores={localState.scores}
        aliases={selectedAliases}
        personalAliases={localState.nicknameOverrides[selectedSong.id] ?? []}
        onSaveAliases={async (aliases) => { await workspace.action({ type: "aliases", id: selectedSong.id, aliases }); }}
        onClose={() => setSelectedSong(null)}
      />}

      {activePanel === "b30" && imageExport && <ImageExportDialog
        file={imageExport.file}
        label={B30_IMAGE_LABELS[imageExport.mode]}
        previewAlt={imageExport.mode === "op" ? "OP B30 分表，包含单曲 OP、理论值、分数、评级和达成标记" : undefined}
        missingCovers={imageExport.missingCovers}
        onClose={closeImageExport}
      />}

      {scoreEntry && <ScoreEntryDialog {...scoreEntry} disabled={scoreActionsBusy}
        onSave={async score => {
          const result = await workspace.action({
            type: scoreEntry.record ? "edit" : "manual", key: chartKey(scoreEntry.chart), score,
          });
          setNotice({ kind: "success", text: result.notice ?? "分数已保存，来源标记为神秘游客" });
        }}
        onClose={() => setScoreEntry(null)} />}

      {scoreToDelete && <DeleteScoreDialog record={scoreToDelete} disabled={scoreActionsBusy}
        onDelete={deleteScore} onClose={() => setScoreToDelete(null)} />}

    </div>
    {destination && <RegionTransition region={destination} phase="exit" />}
  </>
  );
}

export default App;
