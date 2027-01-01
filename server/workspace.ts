import type { DatabaseSync } from 'node:sqlite';
import { localTransaction, withLocalDatabase } from './db/sqlite';
import { catalogByKey } from '../src/core/catalog';
import { DEFAULT_WORKSPACE_REGION } from '../src/core/regions';
import { acceptsScoreSource, REGION_RULES } from '../src/core/regions/rules';
import type { WorkspaceRegion, LocalState, WorkspaceSnapshot, WorkspaceResult } from '../src/types/workspace';
import { calculateChartRating } from '../src/core/score/rating';
import { chartKey } from '../src/core/catalog/chartKey';
import { EMPTY_STATE } from '../src/core/storage';
import { applyWorkspaceAction, mergeLegacyWorkspace, parseLegacyWorkspace, validateWorkspaceAction, type WorkspaceMutation } from '../src/core/workspaceActions';
import { readSyncHistory } from '../src/core/syncHistory';
import { mergeSyncResult, parseSyncScores } from '../src/core/sync';
import { SYNC_SOURCE, type SourceConnection, type SyncResult } from '../src/types/sync';
import type { CatalogChart } from '../src/types/catalog';
import type { SingleRating } from '../src/types/score';
import { SyncError } from './provider';

type ScoreRow = {
  song_id: SingleRating['id'];
  difficulty: SingleRating['difficulty'];
  score: SingleRating['score'];
  source: SingleRating['source'];
  combo: SingleRating['combo'] | null;
  full_chain: SingleRating['fullChain'] | null;
  clear_status: SingleRating['clear'] | null;
  updated_at: SingleRating['updatedAt'];
};
type WorkspaceRow = { revision: number; legacy_migrated: number; export_nickname: string };

function invalid(message = '工作区请求格式无效。'): never { throw new SyncError('INVALID_REQUEST', message, 400); }

export class WorkspaceRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly charts: Map<string, CatalogChart> = catalogByKey,
    private readonly region: WorkspaceRegion = DEFAULT_WORKSPACE_REGION,
  ) {}

  private metadata(): WorkspaceRow {
    return this.db.prepare('SELECT revision, legacy_migrated, export_nickname FROM workspace WHERE id = 1').get() as WorkspaceRow;
  }

  getSyncHistory() {
    if (this.region !== 'jp') return;
    return withLocalDatabase(() => {
      const raw = this.db.prepare('SELECT sync_history FROM workspace WHERE id = 1').get()?.sync_history;
      return typeof raw === 'string' ? readSyncHistory(JSON.parse(raw)) : undefined;
    });
  }

  private read(): LocalState {
    const state = structuredClone(EMPTY_STATE);
    const history = this.getSyncHistory();
    if (history) state.syncHistory = history;
    const scores = this.db.prepare('SELECT song_id, difficulty, score, source, combo, full_chain, clear_status, updated_at FROM scores').all() as ScoreRow[];
    for (const row of scores) {
      if (!acceptsScoreSource(this.region, row.source)) continue;
      const chart = this.charts.get(`${row.song_id}:${row.difficulty}`);
      if (!chart) continue;
      state.scores[chartKey(chart)] = {
        id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant,
        score: row.score, rating: calculateChartRating(row.score, chart.constant), source: row.source, updatedAt: row.updated_at,
        ...(row.combo ? { combo: row.combo } : {}), ...(row.full_chain ? { fullChain: row.full_chain } : {}), ...(row.clear_status ? { clear: row.clear_status } : {}),
      };
    }
    const aliases = this.db.prepare('SELECT song_id, aliases FROM personal_aliases').all() as { song_id: string; aliases: string }[];
    for (const row of aliases) state.nicknameOverrides[row.song_id] = JSON.parse(row.aliases);
    return state;
  }

  private write(before: LocalState, after: LocalState): void {
    const deleteScore = this.db.prepare('DELETE FROM scores WHERE song_id = ? AND difficulty = ?');
    for (const [key, previous] of Object.entries(before.scores)) {
      if (!after.scores[key]) deleteScore.run(previous.id, previous.difficulty);
    }
    const saveScore = this.db.prepare(`
      INSERT INTO scores (song_id, difficulty, score, source, combo, full_chain, clear_status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(song_id, difficulty) DO UPDATE SET
        score = excluded.score, source = excluded.source, combo = excluded.combo,
        full_chain = excluded.full_chain, clear_status = excluded.clear_status, updated_at = excluded.updated_at
    `);
    for (const [key, record] of Object.entries(after.scores)) {
      if (JSON.stringify(record) === JSON.stringify(before.scores[key])) continue;
      saveScore.run(record.id, record.difficulty, record.score, record.source, record.combo ?? null, record.fullChain ?? null, record.clear ?? null, record.updatedAt);
    }
    const deleteAliases = this.db.prepare('DELETE FROM personal_aliases WHERE song_id = ?');
    for (const id of Object.keys(before.nicknameOverrides)) {
      if (!after.nicknameOverrides[id]) deleteAliases.run(id);
    }
    const saveAliases = this.db.prepare(`
      INSERT INTO personal_aliases (song_id, aliases) VALUES (?, ?)
      ON CONFLICT(song_id) DO UPDATE SET aliases = excluded.aliases
    `);
    for (const [songId, aliases] of Object.entries(after.nicknameOverrides)) {
      if (JSON.stringify(aliases) === JSON.stringify(before.nicknameOverrides[songId])) continue;
      saveAliases.run(songId, JSON.stringify(aliases));
    }
  }

  async get(): Promise<WorkspaceSnapshot> {
    return localTransaction(this.db, () => {
      const row = this.metadata();
      return { state: this.read(), revision: row.revision, legacyMigrated: Boolean(row.legacy_migrated), exportNickname: row.export_nickname };
    });
  }

  private change(apply: (state: LocalState) => WorkspaceMutation, migrate = false, replace = false): WorkspaceResult {
    return localTransaction(this.db, () => this.persist(apply, migrate, replace));
  }

  private persist(apply: (state: LocalState) => WorkspaceMutation, migrate = false, replace = false): WorkspaceResult {
    const row = this.metadata();
    const before = this.read();
    if (migrate && row.legacy_migrated) return { state: before, revision: row.revision, legacyMigrated: true, exportNickname: row.export_nickname, notice: '旧浏览器数据已经迁移，未重复导入。' };
    let result: ReturnType<typeof apply>;
    try { result = apply(structuredClone(before)); } catch (error) {
      if (error instanceof SyncError) throw error;
      invalid(error instanceof Error ? error.message : undefined);
    }
    if (replace) this.db.exec('DELETE FROM scores; DELETE FROM personal_aliases;');
    this.write(replace ? EMPTY_STATE : before, result.state);
    const revision = row.revision + 1;
    const exportNickname = result.exportNickname ?? row.export_nickname;
    const legacyMigrated = migrate || Boolean(row.legacy_migrated);
    this.db.prepare('UPDATE workspace SET revision = ?, export_nickname = ?, legacy_migrated = ?, sync_history = ? WHERE id = 1')
      .run(revision, exportNickname, Number(legacyMigrated), result.state.syncHistory ? JSON.stringify(result.state.syncHistory) : null);
    return { ...result, revision, legacyMigrated, exportNickname };
  }

  // Stage JP first and commit CN only once JP has passed validation and written its rows.
  // A CN write failure then rolls back JP too. The two SQLite files commit separately.
  private changeBoth(
    cn: WorkspaceRepository, operation: '同步' | '导入',
    apply: (workspace: WorkspaceRepository, state: LocalState) => WorkspaceMutation,
  ) {
    if (this.region !== 'jp' || cn.region !== 'cn') invalid('落雪同步区服无效。');
    let cnCommitted = false;
    try {
      return localTransaction(this.db, () => {
        const jpResult = this.persist(state => apply(this, state));
        const cnResult = cn.change(state => apply(cn, state));
        cnCommitted = true;
        return { cn: cnResult, jp: jpResult };
      });
    } catch (error) {
      if (cnCommitted) throw new SyncError('PARTIAL_IMPORT', `国服成绩已保存，日服保存失败，请重新${operation}。`, 503);
      throw error;
    }
  }

  importLxns(cn: WorkspaceRepository, input: Record<string, unknown>): WorkspaceResult {
    if (input.type !== 'import' || input.source !== SYNC_SOURCE) invalid();
    const results = this.changeBoth(cn, '导入', (workspace, state) => applyWorkspaceAction(
      state, workspace === cn ? { ...input, region: 'cn' } : input, workspace.charts, workspace.region,
    ));
    return { ...results.jp, regionReports: { cn: results.cn.report, jp: results.jp.report } };
  }

  syncLxns(cn: WorkspaceRepository, scores: unknown, connection: SourceConnection, region: WorkspaceRegion): SyncResult {
    const parse = (workspace: WorkspaceRepository): SyncResult => ({
      source: SYNC_SOURCE, connection, ...parseSyncScores(scores, SYNC_SOURCE, workspace.charts, workspace.region),
    });
    const parsed = { cn: parse(cn), jp: parse(this) };
    const results = this.changeBoth(cn, '同步', (workspace, state) =>
      mergeSyncResult(state, parsed[workspace.region], workspace.charts, workspace.region));
    const workspace = results[region];
    return {
      ...parsed[region], workspace, report: workspace.report ?? parsed[region].report,
      regionReports: { cn: results.cn.report, jp: results.jp.report },
    };
  }

  async action(input: Record<string, unknown>): Promise<WorkspaceResult> {
    try { validateWorkspaceAction(input, this.region); } catch (error) {
      invalid(error instanceof Error ? error.message : undefined);
    }
    return this.change(state => applyWorkspaceAction(state, input, this.charts, this.region), false, input.type === 'clear' || (input.type === 'backup' && input.mode === 'replace'));
  }
  async migrate(input: Record<string, unknown>): Promise<WorkspaceResult> {
    if (this.region !== DEFAULT_WORKSPACE_REGION) throw new SyncError('NOT_FOUND', '接口不存在。', 404);
    let legacy: LocalState;
    try { legacy = parseLegacyWorkspace(input); } catch (error) {
      invalid(error instanceof Error ? error.message : undefined);
    }
    return this.change(state => mergeLegacyWorkspace(state, legacy, this.charts), true);
  }
  async mergeSync(result: SyncResult): Promise<WorkspaceResult> {
    const required = REGION_RULES[this.region].onlyScoreSource;
    if (required && (result.source !== required || result.records.some(record => record.source !== required))) {
      invalid('国服仅支持落雪成绩。');
    }
    return this.change(state => mergeSyncResult(state, result, this.charts, this.region));
  }
}
