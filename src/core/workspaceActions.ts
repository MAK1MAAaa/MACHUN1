import { emptySyncHistory } from './syncHistory';
import type { CatalogChart } from '../types/catalog';
import type { LocalState, WorkspaceRegion } from '../types/workspace';
import { importBackup } from './backup';
import { catalogByKey } from './catalog';
import { DEFAULT_WORKSPACE_REGION } from './regions';
import { acceptsScoreSource, REGION_RULES } from './regions/rules';
import { importSourceFile } from './sources';
import type { ExternalScoreSource, SourceImportReport } from '../types/sources';
import { correctScore, EMPTY_STATE, enterManualScore, parseLocalState } from './storage';
import { SYNC_SOURCE, SYNC_SOURCES } from '../types/sync';
import { cloneWorkspaceData } from './workspaceRuntime';

export type WorkspaceMutation = { state: LocalState; notice?: string; report?: SourceImportReport; exportNickname?: string };

function invalid(message = '工作区请求格式无效。'): never { throw new Error(message); }

function validImportSize(input: unknown): input is string {
  return typeof input === 'string' && new TextEncoder().encode(input).byteLength <= 10 * 1024 * 1024;
}

function isRegionImportSource(source: unknown, region: WorkspaceRegion): source is ExternalScoreSource {
  return SYNC_SOURCES.some(option => option === source) && acceptsScoreSource(region, source);
}

export function validateWorkspaceAction(input: Record<string, unknown>, region: WorkspaceRegion = DEFAULT_WORKSPACE_REGION): void {
  if (!REGION_RULES[region].manualScores && (input.type === 'manual' || input.type === 'edit' || input.type === 'delete')) invalid('国服仅支持落雪成绩。');
  if ((input.type === 'import' || input.type === 'backup') && input.region !== undefined && input.region !== region) {
    invalid('导入目标与当前区服不匹配。');
  }
  if (input.type === 'import' && (!isRegionImportSource(input.source, region) || Object.keys(input).some(key => !['type', 'source', 'raw', 'filename', 'region'].includes(key)))) invalid();
}

/** The caller provides a disposable state snapshot and persists only a successful result. */
export function applyWorkspaceAction(
  state: LocalState,
  input: Record<string, unknown>,
  charts: Map<string, CatalogChart> = catalogByKey,
  region: WorkspaceRegion = DEFAULT_WORKSPACE_REGION,
): WorkspaceMutation {
  validateWorkspaceAction(input, region);
  switch (input.type) {
    case 'manual':
    case 'edit': {
      if (typeof input.key !== 'string' || typeof input.score !== 'string') invalid();
      const chart = charts.get(input.key);
      if (!chart) invalid('谱面不在当前曲库中。');
      const next = input.type === 'edit' ? correctScore(state, chart, input.score) : enterManualScore(state, chart, input.score);
      return { state: next, notice: '分数已保存，来源标记为神秘游客。' };
    }
    case 'delete': {
      if (typeof input.key !== 'string') invalid();
      if (!charts.has(input.key)) invalid('谱面不在当前曲库中。');
      if (!Object.prototype.hasOwnProperty.call(state.scores, input.key)) return { state, notice: '成绩已删除。' };
      const scores = { ...state.scores };
      delete scores[input.key];
      return { state: { ...state, scores }, notice: '成绩已删除。' };
    }
    case 'clear': {
      const empty = cloneWorkspaceData(EMPTY_STATE);
      if (REGION_RULES[region].syncHistory) empty.syncHistory = emptySyncHistory();
      return { state: empty, notice: '本地成绩和个人别名已清空。' };
    }
    case 'export-nickname': {
      if (typeof input.nickname !== 'string') invalid('导出昵称格式无效。');
      const nickname = input.nickname.trim();
      if (Array.from(nickname).length > 32 || /[\u0000-\u001f\u007f]/u.test(nickname)) invalid('导出昵称最多 32 个字符，且不能包含换行或控制字符。');
      return { state, exportNickname: nickname, notice: '导出昵称已保存。' };
    }
    case 'aliases': {
      if (typeof input.id !== 'string' || ![...charts.values()].some(chart => chart.id === input.id) || !Array.isArray(input.aliases) || input.aliases.length > 128 || input.aliases.some(alias => typeof alias !== 'string' || alias.length > 128)) invalid();
      const seen = new Set<string>();
      const aliases = (input.aliases as string[]).map(alias => alias.normalize('NFKC').trim()).filter(alias => {
        const key = alias.toLocaleLowerCase('zh-CN');
        if (!alias || seen.has(key)) return false;
        seen.add(key); return true;
      });
      if (aliases.length) state.nicknameOverrides[input.id] = aliases; else delete state.nicknameOverrides[input.id];
      return { state, notice: '个人别名已保存。' };
    }
    case 'import': {
      if (!isRegionImportSource(input.source, region) || !validImportSize(input.raw) || typeof input.filename !== 'string' || input.filename.length > 512) invalid();
      const result = importSourceFile(input.raw, input.source, state, charts, input.filename, region);
      const { parsedScores, invalidEntries } = result.report;
      if (parsedScores === invalidEntries && (region === 'jp' || invalidEntries > 0)) invalid('文件中没有可识别的成绩。');
      return { state: result.state, report: result.report, notice: `导入完成：新增 ${result.report.importedScores}，更新 ${result.report.updatedScores}，跳过 ${result.report.skippedScores + result.report.invalidEntries + result.report.unknownCharts}。` };
    }
    case 'backup': {
      if (!validImportSize(input.raw) || (input.mode !== 'merge' && input.mode !== 'replace')) invalid();
      const result = importBackup(input.raw, state, charts, input.mode, region);
      return { state: result.state, notice: `备份导入完成：成绩 ${result.report.importedScores}，别名 ${result.report.importedAliases}，跳过 ${result.report.skippedScores}。` };
    }
    default: invalid();
  }
}

export function parseLegacyWorkspace(input: Record<string, unknown>): LocalState {
  try { return parseLocalState(JSON.stringify(input.state)); } catch { invalid('旧浏览器数据无效，原数据未删除。'); }
}

export function mergeLegacyWorkspace(state: LocalState, legacy: LocalState, charts: Map<string, CatalogChart> = catalogByKey): WorkspaceMutation {
  const legacyScores = Object.values(legacy.scores);
  const scores = legacyScores.filter(score => score.source === SYNC_SOURCE);
  const result = importBackup(JSON.stringify({ ...legacy, scores }), state, charts, 'merge', 'cn');
  const skipped = result.report.skippedScores + legacyScores.length - scores.length;
  return { state: result.state, notice: `旧数据迁移完成：成绩 ${result.report.importedScores}，个人别名 ${result.report.importedAliases}，跳过 ${skipped}；浏览器原副本保留。` };
}
