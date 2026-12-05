// 扩展本地存储（chrome.storage.local）：设置、我的预言历史库、追踪直播间的预言记录、余额快照、后台追踪状态。
// 存在扩展自己的存储里，B 站页面脚本读不到；记录一条一个键，只写有变化的。
// content script 与后台 service worker 共用本模块。
import type { BalancePoint } from '../domain/balance';
import { sortHistory } from '../domain/history';
import { sortRoomProphets, type RoomProphet } from '../domain/room';
import { normalizeSettings, type Settings } from '../domain/settings';
import type { ChatTurn } from '../ai/chat';
import type { PaperBet } from '../domain/paper';
import type { PvzCurrent, PvzLevel, PvzSnap, PvzTag } from '../domain/pvz';
import type { HistoryRecord } from '../domain/types';

const SETTINGS_KEY = 'settings';
const TRACK_STATE_KEY = 'track:state';
const historyPrefix = (uid: number) => `history:${uid}:`;
const ROOM_PREFIX = 'room:';
const BALANCE_PREFIX = 'balance:';
const roomKey = (p: Pick<RoomProphet, 'anchorUid' | 'id'>) => `${ROOM_PREFIX}${p.anchorUid}:${p.id}`;
const MCP_STATE_KEY = 'mcp:state';

/** MCP 连接状态（后台写，设置界面读） */
export interface McpState {
  /** 已连上的桥接程序（每个 harness 会话一个）的端口 */
  ports: number[];
  updatedAt: number;
}

export async function loadMcpState(): Promise<McpState> {
  const a = area();
  const empty = { ports: [], updatedAt: 0 };
  if (!a) return empty;
  try {
    return ((await a.get(MCP_STATE_KEY))[MCP_STATE_KEY] as McpState | undefined) ?? empty;
  } catch {
    return empty;
  }
}

export const saveMcpState = (s: McpState) => setItems({ [MCP_STATE_KEY]: s });
export const isMcpStateKey = (k: string) => k === MCP_STATE_KEY;

/** 后台追踪的连接状态，按真实房间号 */
export interface RoomTrackState {
  /** 弹幕长连接已认证 */
  connected: boolean;
  live: boolean;
  /** 正在记录预言（直播中） */
  recording: boolean;
  error: string;
  updatedAt: number;
}
export type TrackState = Record<string, RoomTrackState>;

/** 扩展上下文失效（扩展被重载）或在普通页面里运行时为 null */
function area(): chrome.storage.LocalStorageArea | null {
  try {
    return globalThis.chrome?.storage?.local ?? null;
  } catch {
    return null;
  }
}

async function getAll(): Promise<Record<string, unknown>> {
  const a = area();
  if (!a) return {};
  try {
    return await a.get(null);
  } catch {
    return {};
  }
}

async function setItems(items: Record<string, unknown>): Promise<void> {
  const a = area();
  if (!a || !Object.keys(items).length) return;
  try {
    await a.set(items);
  } catch {
    // 配额不足或扩展上下文失效：这些记录要等内容再变化时才会补写
  }
}

// ---------- 设置 ----------

export async function loadSettings(): Promise<Settings> {
  const a = area();
  if (!a) return normalizeSettings(null);
  try {
    return normalizeSettings((await a.get(SETTINGS_KEY))[SETTINGS_KEY]);
  } catch {
    return normalizeSettings(null);
  }
}

export const saveSettings = (s: Settings) => setItems({ [SETTINGS_KEY]: s });

// ---------- 我的预言历史 ----------

export async function loadHistory(uid: number): Promise<HistoryRecord[]> {
  const p = historyPrefix(uid);
  const records = Object.entries(await getAll())
    .filter(([k]) => k.startsWith(p))
    // 旧版本存下的记录没有 ticket
    .map(([, v]) => {
      const h = v as HistoryRecord;
      return { ...h, ticket: h.ticket ?? 0 };
    });
  return sortHistory(records);
}

export const saveHistory = (uid: number, records: readonly HistoryRecord[]) =>
  setItems(Object.fromEntries(records.map((h) => [historyPrefix(uid) + h.id, h])));

// ---------- 追踪直播间的预言记录 ----------

/** 某主播（省略时所有主播）的记录，按时间倒序 */
export async function loadRoomProphets(anchorUid?: number): Promise<RoomProphet[]> {
  const p = anchorUid === undefined ? ROOM_PREFIX : `${ROOM_PREFIX}${anchorUid}:`;
  const list = Object.entries(await getAll())
    .filter(([k]) => k.startsWith(p))
    .map(([, v]) => v as RoomProphet);
  return sortRoomProphets(list);
}

export const saveRoomProphets = (list: readonly RoomProphet[]) =>
  setItems(Object.fromEntries(list.map((p) => [roomKey(p), p])));

// ---------- AI 对话记录（展板 AI 页） ----------

const CHATS_KEY = 'ai:chats';
/** 最多保留的对话数，超出时丢最旧的 */
const MAX_CHATS = 50;

export interface ChatSession {
  id: string;
  /** 第一句提问 */
  title: string;
  updatedAt: number;
  turns: ChatTurn[];
}

export async function loadChats(): Promise<ChatSession[]> {
  const a = area();
  if (!a) return [];
  try {
    const v = (await a.get(CHATS_KEY))[CHATS_KEY];
    return Array.isArray(v) ? (v as ChatSession[]) : [];
  } catch {
    return [];
  }
}

/** 新对话放最前，按更新时间倒序 */
export async function saveChat(chat: ChatSession): Promise<ChatSession[]> {
  const list = [chat, ...(await loadChats()).filter((c) => c.id !== chat.id)]
    .sort((x, y) => y.updatedAt - x.updatedAt)
    .slice(0, MAX_CHATS);
  await setItems({ [CHATS_KEY]: list });
  return list;
}

export async function deleteChat(id: string): Promise<ChatSession[]> {
  const list = (await loadChats()).filter((c) => c.id !== id);
  await setItems({ [CHATS_KEY]: list });
  return list;
}

// ---------- AI 模拟盘 ----------

const PAPER_PREFIX = 'paper:';

export async function loadPaper(): Promise<PaperBet[]> {
  return Object.entries(await getAll())
    .filter(([k]) => k.startsWith(PAPER_PREFIX))
    .map(([, v]) => v as PaperBet)
    .sort((x, y) => y.at - x.at);
}

export const savePaper = (list: readonly PaperBet[]) =>
  setItems(Object.fromEntries(list.map((b) => [`${PAPER_PREFIX}${b.real ? 'real:' : ''}${b.id}`, b])));

export const isPaperKey = (k: string) => k.startsWith(PAPER_PREFIX);

// ---------- 场景插件 PvZ 杂交版 ----------

const PVZ_PREFIX = 'pvz:';
const pvzCurKey = (anchorUid: number) => `${PVZ_PREFIX}cur:${anchorUid}`;
const pvzLevelKey = (id: number) => `${PVZ_PREFIX}level:${id}`;
const pvzTagPrefix = (anchorUid?: number) => `${PVZ_PREFIX}tag:${anchorUid === undefined ? '' : `${anchorUid}:`}`;

async function getOne<T>(key: string): Promise<T | null> {
  const a = area();
  if (!a) return null;
  try {
    return ((await a.get(key))[key] as T | undefined) ?? null;
  } catch {
    return null;
  }
}

/** 主播当前在打的关卡（用户填的）；没填为 null */
export const loadPvzCurrent = (anchorUid: number) => getOne<PvzCurrent>(pvzCurKey(anchorUid));
export async function savePvzCurrent(anchorUid: number, cur: PvzCurrent | null): Promise<void> {
  if (cur) return setItems({ [pvzCurKey(anchorUid)]: cur });
  try {
    await area()?.remove(pvzCurKey(anchorUid));
  } catch {
    // 扩展上下文失效
  }
}

export const loadPvzLevel = (id: number) => getOne<PvzLevel>(pvzLevelKey(id));
export const savePvzLevel = (l: PvzLevel) => setItems({ [pvzLevelKey(l.id)]: l });

/** 每道题的关卡记录：不给主播时读全部 */
export async function loadPvzTags(anchorUid?: number): Promise<PvzTag[]> {
  const p = pvzTagPrefix(anchorUid);
  return Object.entries(await getAll())
    .filter(([k]) => k.startsWith(p))
    .map(([, v]) => v as PvzTag);
}
export const savePvzTags = (tags: readonly PvzTag[]) =>
  setItems(Object.fromEntries(tags.map((t) => [`${pvzTagPrefix(t.anchorUid)}${t.prophetId}`, t])));

export async function removePvzTags(tags: readonly PvzTag[]): Promise<void> {
  if (!tags.length) return;
  try {
    await area()?.remove(tags.map((t) => `${pvzTagPrefix(t.anchorUid)}${t.prophetId}`));
  } catch {
    // 扩展上下文失效
  }
}

/** 关卡计数的时间序列（每次取到的数和上次不同才追加），按时间升序 */
const pvzSnapKey = (id: number) => `${PVZ_PREFIX}snap:${id}`;
const MAX_SNAPS = 3000;
export const loadPvzSnaps = async (id: number) => (await getOne<PvzSnap[]>(pvzSnapKey(id))) ?? [];
export async function appendPvzSnap(id: number, snap: PvzSnap): Promise<void> {
  const list = await loadPvzSnaps(id);
  const last = list.at(-1);
  if (
    last &&
    last.plays === snap.plays &&
    last.completions === snap.completions &&
    last.failures === snap.failures &&
    last.abandons === snap.abandons
  ) {
    return;
  }
  await setItems({ [pvzSnapKey(id)]: [...list, snap].slice(-MAX_SNAPS) });
}

/** 一段（主播的某一关）开始时的计数：直播中的新增都和它比 */
const pvzBaseKey = (anchorUid: number, since: number) => `${PVZ_PREFIX}base:${anchorUid}:${since}`;
export const loadPvzBase = (anchorUid: number, since: number) => getOne<PvzSnap>(pvzBaseKey(anchorUid, since));
export const savePvzBase = (anchorUid: number, since: number, base: PvzSnap) => setItems({ [pvzBaseKey(anchorUid, since)]: base });

export const isPvzKey = (k: string) => k.startsWith(PVZ_PREFIX);

// ---------- 追踪状态（后台写，界面读） ----------

export async function loadTrackState(): Promise<TrackState> {
  const a = area();
  if (!a) return {};
  try {
    return ((await a.get(TRACK_STATE_KEY))[TRACK_STATE_KEY] as TrackState | undefined) ?? {};
  } catch {
    return {};
  }
}

export const saveTrackState = (s: TrackState) => setItems({ [TRACK_STATE_KEY]: s });

// ---------- 硬币余额快照（K 线的校准点） ----------

const balancePrefix = (uid: number) => `${BALANCE_PREFIX}${uid}:`;

/** 某账号的余额快照，按时间升序 */
export async function loadBalances(uid: number): Promise<BalancePoint[]> {
  const p = balancePrefix(uid);
  return Object.entries(await getAll())
    .filter(([k]) => k.startsWith(p))
    .map(([k, v]) => ({ t: Number(k.slice(p.length)), v: Number(v) }))
    .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.v))
    .sort((x, y) => x.t - y.t);
}

/**
 * 余额记录器：余额和上一次记录的不同才写一条（键里带秒级时间戳，多个写入方互不覆盖）。
 * 返回写入的快照，没写返回 null。
 */
export function createBalanceRecorder(uid: number): (value: number) => Promise<BalancePoint | null> {
  let last: Promise<number | null> | null = null;
  return async (value) => {
    last ??= loadBalances(uid).then((list) => list.at(-1)?.v ?? null);
    const prev = await last;
    if (prev === value) return null;
    last = Promise.resolve(value);
    const point = { t: Math.floor(Date.now() / 1000), v: value };
    await setItems({ [balancePrefix(uid) + point.t]: value });
    return point;
  };
}

// ---------- 数据管理 ----------

export interface StorageStats {
  bytes: number;
  history: number;
  roomProphets: number;
  balances: number;
  /** PvZ 插件记下关卡的题数 */
  pvzTags: number;
}

export async function storageStats(): Promise<StorageStats> {
  const a = area();
  const keys = Object.keys(await getAll());
  let bytes = 0;
  try {
    bytes = a ? await a.getBytesInUse(null) : 0;
  } catch {
    // 拿不到占用时显示 0
  }
  return {
    bytes,
    history: keys.filter((k) => k.startsWith('history:')).length,
    roomProphets: keys.filter((k) => k.startsWith(ROOM_PREFIX)).length,
    balances: keys.filter((k) => k.startsWith(BALANCE_PREFIX)).length,
    pvzTags: keys.filter((k) => k.startsWith(pvzTagPrefix())).length,
  };
}

/** 导出全部数据（不含后台追踪的临时状态） */
export async function exportData(): Promise<Record<string, unknown>> {
  const all = await getAll();
  const history: unknown[] = [];
  const rooms: unknown[] = [];
  const balances: unknown[] = [];
  const pvz: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith(PVZ_PREFIX)) pvz[k.slice(PVZ_PREFIX.length)] = v;
    const parts = k.split(':');
    if (k.startsWith('history:')) history.push({ uid: Number(parts[1]), ...(v as object) });
    else if (k.startsWith(ROOM_PREFIX)) rooms.push(v);
    else if (k.startsWith(BALANCE_PREFIX)) balances.push({ uid: Number(parts[1]), t: Number(parts[2]), v });
  }
  // 导出文件可能被分享：去掉模型 API Key
  const settings = normalizeSettings(all[SETTINGS_KEY]);
  return {
    exportedAt: new Date().toISOString(),
    settings: { ...settings, ai: { ...settings.ai, apiKey: '' } },
    history,
    roomProphets: rooms,
    balances,
    pvz,
  };
}

/** 清空历史库、直播间记录、余额快照和 AI 模拟盘；保留设置（含追踪列表、逻辑库） */
export async function clearData(): Promise<void> {
  const a = area();
  if (!a) return;
  const keys = Object.keys(await getAll()).filter(
    (k) =>
      k.startsWith('history:') ||
      k.startsWith(ROOM_PREFIX) ||
      k.startsWith(BALANCE_PREFIX) ||
      k.startsWith(PAPER_PREFIX) ||
      k.startsWith(PVZ_PREFIX),
  );
  try {
    await a.remove(keys);
  } catch {
    // 扩展上下文失效
  }
}

/** 监听存储变化；返回取消函数。在普通页面里（无扩展 API）为空操作 */
export function onStorageChanged(fn: (keys: string[]) => void): () => void {
  let events: typeof chrome.storage.onChanged | undefined;
  try {
    events = globalThis.chrome?.storage?.onChanged;
  } catch {
    events = undefined;
  }
  if (!events) return () => {};
  const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
    if (areaName === 'local') fn(Object.keys(changes));
  };
  events.addListener(listener);
  return () => events.removeListener(listener);
}

export const isSettingsKey = (k: string) => k === SETTINGS_KEY;
export const isRoomKey = (k: string) => k.startsWith(ROOM_PREFIX);
export const isTrackStateKey = (k: string) => k === TRACK_STATE_KEY;
