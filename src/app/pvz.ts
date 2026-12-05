// 页面侧：场景插件 PvZ 的状态（当前直播间主播的关卡、关卡数据、第几次尝试）和操作
import type { PvzRequest, PvzResult } from '../domain/pvzMessages';
import type { PvzCurrent, PvzLevel, PvzSnap } from '../domain/pvz';
import { isPvzKey, loadPvzBase, loadPvzCurrent, loadPvzLevel, loadPvzTags, onStorageChanged, savePvzCurrent } from './storage';
import type { Store } from './store';

export interface PvzView {
  anchorUid: number;
  cur: PvzCurrent | null;
  level: PvzLevel | null;
  /** 这一关开打前的计数（后台记下后才有） */
  base: PvzSnap | null;
  /** 这一段已经到第几次尝试（还没开题为 0） */
  attempt: number;
  /** 取关卡数据失败的原因 */
  error: string;
  loading: boolean;
}

export interface PvzActions {
  /** 填关卡号：换关从第 1 次算起，并取一次关卡数据 */
  setLevel(level: number): Promise<void>;
  setMode(mode: PvzCurrent['mode']): Promise<void>;
  /** 同一关重新从第 1 次算 */
  resetAttempts(): Promise<void>;
  /** 不在打工坊关卡（清掉当前关卡） */
  clear(): Promise<void>;
  /** 重新取一次关卡数据 */
  refresh(): Promise<void>;
}

const nowSec = () => Math.floor(Date.now() / 1000);

export function createPvzActions(store: Store): PvzActions {
  const enabled = () => {
    const { anchorId, settings } = store.state;
    return anchorId > 0 && settings.scenes[String(anchorId)] === 'pvz';
  };

  async function reload(): Promise<void> {
    if (!enabled()) {
      if (store.state.pvz) store.set({ pvz: null });
      return;
    }
    const anchorUid = store.state.anchorId;
    const cur = await loadPvzCurrent(anchorUid);
    const [level, tags, base] = await Promise.all([
      cur ? loadPvzLevel(cur.level) : null,
      loadPvzTags(anchorUid),
      cur ? loadPvzBase(anchorUid, cur.since) : null,
    ]);
    const attempt = cur
      ? Math.max(0, ...tags.filter((t) => t.session === cur.since && t.level === cur.level).map((t) => t.attempt))
      : 0;
    const prev = store.state.pvz;
    store.set({
      pvz: { anchorUid, cur, level, base, attempt, error: prev?.anchorUid === anchorUid ? prev.error : '', loading: prev?.loading ?? false },
    });
  }

  async function fetchLevel(level: number): Promise<void> {
    const pvz = store.state.pvz;
    if (pvz) store.set({ pvz: { ...pvz, loading: true, error: '' } });
    let res: PvzResult;
    try {
      res = (await chrome.runtime.sendMessage({ type: 'pvz-fetch', level } satisfies PvzRequest)) as PvzResult;
    } catch (e) {
      res = { ok: false, error: `扩展后台没有响应：${e instanceof Error ? e.message : String(e)}` };
    }
    const after = store.state.pvz;
    if (after) store.set({ pvz: { ...after, loading: false, error: res.ok ? '' : res.error } });
    await reload();
  }

  async function saveCur(cur: PvzCurrent | null): Promise<void> {
    await savePvzCurrent(store.state.anchorId, cur);
    await reload();
  }

  // 当前主播、插件开关变了，或别处（后台记下新题、另一个标签页）改了 PvZ 数据：重读
  store.subscribe((s, prev) => {
    if (s.anchorId !== prev.anchorId || s.settings.scenes !== prev.settings.scenes) void reload();
  });
  let timer = 0;
  onStorageChanged((keys) => {
    if (!keys.some(isPvzKey) || timer) return;
    timer = setTimeout(() => {
      timer = 0;
      void reload();
    }, 300) as unknown as number;
  });
  void reload();

  return {
    async setLevel(level) {
      const prev = store.state.pvz?.cur;
      await saveCur({ level, since: nowSec(), mode: prev?.mode ?? 'collect' });
      await fetchLevel(level);
    },
    async setMode(mode) {
      const cur = store.state.pvz?.cur;
      if (cur) await saveCur({ ...cur, mode });
    },
    async resetAttempts() {
      const cur = store.state.pvz?.cur;
      if (cur) await saveCur({ ...cur, since: nowSec() });
    },
    clear: () => saveCur(null),
    async refresh() {
      const cur = store.state.pvz?.cur;
      if (cur) await fetchLevel(cur.level);
    },
  };
}
