// 业务动作：编排接口调用并写入 store
import type { AiRequest } from '../ai/messages';
import {
  fetchAnchorName,
  fetchFansGroupBalance,
  fetchHistory,
  fetchProphets,
  fetchRoomInit,
  joinProphet,
} from '../api/endpoints';
import { ApiError } from '../api/http';
import { csrfToken, fetchUid } from '../api/session';
import { mergeBalances, pendingStake, type BalancePoint } from '../domain/balance';
import { mergeHistory } from '../domain/history';
import type { Settings } from '../domain/settings';
import type { DanmuRequest } from '../domain/danmu';
import { ProphetStatus, type HistoryRecord, type Side } from '../domain/types';
import {
  clearData,
  createBalanceRecorder,
  exportData,
  isRoomKey,
  isSettingsKey,
  isMcpStateKey,
  isPaperKey,
  isTrackStateKey,
  loadBalances,
  loadHistory,
  loadRoomProphets,
  loadSettings,
  loadMcpState,
  loadPaper,
  loadTrackState,
  onStorageChanged,
  saveHistory,
  saveSettings,
  storageStats,
  type StorageStats,
} from './storage';
import { createPvzActions, type PvzActions } from './pvz';
import type { Store } from './store';

export interface Actions {
  /** 读入设置与追踪状态，并跟随存储变化（后台追踪写入、其他标签页改设置） */
  init(): Promise<void>;
  /** 拉取主播信息、预言、历史；并发调用复用同一次刷新 */
  refreshAll(): Promise<void>;
  /** 定时刷新：静默更新预言；副窗打开、或有刚结算的预言缺收益时连历史一起；与进行中的刷新合并 */
  poll(): Promise<void>;
  refreshHistory(): Promise<void>;
  /** 参与预言；成功返回 true，失败把原因写进 msg */
  join(prophetId: string, answer: Side): Promise<boolean>;
  /** 修改通用设置（计数制度、跳过下注确认等） */
  updateSettings(patch: Partial<Omit<Settings, 'tracked'>>): Promise<void>;
  /** 按房间号（可以是短号）加入追踪；失败抛出原因 */
  trackRoom(roomInput: string | number): Promise<void>;
  untrackRoom(roomId: number): Promise<void>;
  /** 展板「直播间数据」切换查看的主播并读入记录 */
  showRoomData(anchorUid: number): Promise<void>;
  storageStats(): Promise<StorageStats>;
  exportData(): Promise<Record<string, unknown>>;
  /** 清空历史库与直播间记录（保留设置） */
  clearData(): Promise<void>;
  /** 场景插件 PvZ */
  pvz: PvzActions;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createActions(roomId: string, store: Store): Actions {
  let inflight: Promise<void> | null = null;
  /** 本地历史库只在第一次拉历史时读入一次 */
  let historyLoad: Promise<void> | null = null;

  async function ensureUid(): Promise<number> {
    if (store.state.uid) return store.state.uid;
    const uid = await fetchUid();
    if (uid) store.set({ uid });
    return uid;
  }

  /** 主播信息每个房间只需取一次；失败的部分下次再试 */
  async function ensureAnchor(): Promise<void> {
    const { anchorId, anchorName } = store.state;
    const [init, name] = await Promise.all([
      anchorId ? null : fetchRoomInit(roomId).catch(() => null),
      anchorName || fetchAnchorName(roomId),
    ]);
    store.set({ anchorName: name, ...(init ? { anchorId: init.anchorUid, roomId: init.roomId } : {}) });
  }

  async function updateSettings(patch: Partial<Settings>): Promise<void> {
    const settings = { ...store.state.settings, ...patch };
    store.set({ settings });
    await saveSettings(settings);
  }

  /** 当前查看的主播的直播间记录重新读入 */
  async function reloadRoomData(): Promise<void> {
    const anchor = store.state.roomDataAnchor;
    store.set({ roomData: anchor ? await loadRoomProphets(anchor) : [] });
  }

  let roomReload = 0;
  async function init(): Promise<void> {
    const [settings, trackState, mcpState, paper] = await Promise.all([
      loadSettings(),
      loadTrackState(),
      loadMcpState(),
      loadPaper(),
    ]);
    store.set({ settings, trackState, mcpState, paper });
    let paperReload = 0;
    onStorageChanged((keys) => {
      if (keys.some(isSettingsKey)) void loadSettings().then((s) => store.set({ settings: s }));
      if (keys.some(isTrackStateKey)) void loadTrackState().then((t) => store.set({ trackState: t }));
      if (keys.some(isMcpStateKey)) void loadMcpState().then((m) => store.set({ mcpState: m }));
      // 模拟单：卡片上显示 AI 的选择、AI 模拟盘页面；一批写入合并成一次读
      if (keys.some(isPaperKey) && !paperReload) {
        paperReload = setTimeout(() => {
          paperReload = 0;
          void loadPaper().then((p) => store.set({ paper: p }));
        }, 300) as unknown as number;
      }
      // 后台每 10 秒可能写一批，合并成一次读
      const s = store.state;
      if (keys.some(isRoomKey) && s.boardOpen && s.statsTab === 'room' && !roomReload) {
        roomReload = setTimeout(() => {
          roomReload = 0;
          void reloadRoomData();
        }, 1000) as unknown as number;
      }
    });
  }

  /** 记录余额快照（结算后的余额：接口余额 + 在押门票，和后台记录口径一致）；变化时才写，并追加到界面数据 */
  let recorder: ((v: number) => Promise<BalancePoint | null>) | null = null;
  async function recordBalance(uid: number, value: number): Promise<void> {
    recorder ??= createBalanceRecorder(uid);
    const point = await recorder(value);
    if (point) store.set({ balances: mergeBalances(store.state.balances, [point]) });
  }

  async function refreshProphets(keepMsg: boolean): Promise<void> {
    const uid = await ensureUid();
    if (!uid) return store.set({ msg: '未检测到登录状态，请先登录 B 站' });
    if (!store.state.anchorId) await ensureAnchor();
    const { anchorId } = store.state;
    if (!anchorId) return store.set({ msg: '获取主播信息失败，请刷新页面' });

    try {
      const { prophets, balance } = await fetchProphets(anchorId, uid);
      // 余额：列表接口为主，粉丝团接口交叉校验取较小值
      let coins = balance;
      try {
        const fans = await fetchFansGroupBalance(anchorId, uid);
        if (fans !== null) coins = coins !== null ? Math.min(coins, fans) : fans;
      } catch {
        // 校验失败时沿用列表接口的余额
      }
      store.set({ prophets, coins, ...(keepMsg ? {} : { msg: '' }) });
      if (balance !== null) void recordBalance(uid, balance + pendingStake(prophets));
      // AI 模拟盘：让后台结算这个主播的模拟单、看到新题时自动模拟
      if (store.state.settings.allowPaperBet) {
        const { roomId, anchorName } = store.state;
        const msg: AiRequest = { type: 'paper-observe', room: { anchorUid: anchorId, roomId, anchorName }, prophets };
        try {
          chrome.runtime.sendMessage(msg).catch(() => {});
        } catch {
          // 扩展被重载后旧页面的上下文失效
        }
      }
    } catch (e) {
      store.set({ msg: `获取预言失败：${errText(e)}` });
    }
  }

  /** 拉历史并合并进本地历史库；接口失败时仍显示库里的记录 */
  async function refreshHistory(): Promise<void> {
    const uid = await ensureUid();
    if (!uid) return;
    historyLoad ??= Promise.all([loadHistory(uid), loadBalances(uid)]).then(([saved, balances]) => {
      store.set({ balances: mergeBalances(balances, store.state.balances), ...(saved.length ? { history: saved } : {}) });
    });
    await historyLoad;
    let fresh: HistoryRecord[];
    try {
      fresh = await fetchHistory(uid);
    } catch {
      return;
    }
    const { merged, changed } = mergeHistory(store.state.history, fresh, store.state.prophets);
    if (merged !== store.state.history) store.set({ history: merged });
    await saveHistory(uid, changed);
  }

  function refreshAll(): Promise<void> {
    inflight ??= (async () => {
      store.set({ msg: '加载中...' });
      await ensureAnchor();
      await Promise.all([refreshProphets(false), refreshHistory()]);
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  /** 已结算且我参与过、但历史里还没有（拿不到收益）的预言 */
  function missingGain(): boolean {
    const { prophets, history } = store.state;
    const known = new Set(history.map((h) => h.id));
    return prophets.some((p) => p.status === ProphetStatus.Settled && p.myAnswer > 0 && !known.has(p.id));
  }

  function poll(): Promise<void> {
    inflight ??= (async () => {
      await refreshProphets(false);
      if (store.state.boardOpen || missingGain()) await refreshHistory();
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  async function join(prophetId: string, answer: Side): Promise<boolean> {
    if (store.state.busy) return false;
    const csrf = csrfToken();
    if (!csrf) {
      store.set({ msg: '未获取到 CSRF（bili_jct），请刷新页面重试' });
      return false;
    }

    store.set({ busy: true, msg: '正在参与...' });
    const { anchorId, uid } = store.state;
    let ok = false;
    let msg = '';
    try {
      await joinProphet({ anchorId, uid, prophetId, answer }, csrf);
      ok = true;
    } catch (e) {
      msg =
        e instanceof ApiError && e.code !== undefined
          ? `参与失败：${e.message} (code ${e.code}, http ${e.httpStatus})`
          : `参与失败：${errText(e)}`;
    }
    store.set({ busy: false, msg });
    await refreshProphets(true);
    return ok;
  }

  async function trackRoom(roomInput: string | number): Promise<void> {
    const init = await fetchRoomInit(roomInput);
    if (store.state.settings.tracked.some((t) => t.roomId === init.roomId)) return;
    const anchorName = await fetchAnchorName(String(init.roomId));
    const room = { roomId: init.roomId, anchorUid: init.anchorUid, anchorName };
    await updateSettings({ tracked: [...store.state.settings.tracked, room] });
  }

  async function showRoomData(anchorUid: number): Promise<void> {
    store.set({ roomDataAnchor: anchorUid });
    await reloadRoomData();
  }

  return {
    pvz: createPvzActions(store),
    init,
    refreshAll,
    poll,
    refreshHistory,
    join,
    updateSettings,
    trackRoom,
    untrackRoom: (id) => updateSettings({ tracked: store.state.settings.tracked.filter((t) => t.roomId !== id) }),
    showRoomData,
    storageStats,
    exportData,
    clearData: async () => {
      await clearData();
      // 弹幕在后台的 IndexedDB 里，让后台清
      await chrome.runtime.sendMessage({ type: 'danmu-clear' } satisfies DanmuRequest).catch(() => {});
      // 记录器记着清空前的最后余额，清空后要重新从存储读
      recorder = null;
      store.set({ history: [], roomData: [], balances: [] });
    },
  };
}
