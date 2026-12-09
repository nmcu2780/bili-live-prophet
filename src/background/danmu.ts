// 后台：弹幕采集（研究用，设置里打开才采）。
// 追踪的直播间开播期间，把弹幕存进扩展自己的 IndexedDB（量大，不放 chrome.storage，免得拖慢其他数据的读取）。
// 自动模式只在有预言时存：开题前 3 分钟（内存里先留着）到最后一道结算后 5 分钟；手动模式开播期间一直存。
import { ProphetStatus, type Prophet } from '../domain/types';
import { DANMU_KEEP_DAYS, DanmuGate, parseDanmu, type DanmuRecord, type DanmuRequest, type DanmuRoomStats, type ParsedDanmu } from '../domain/danmu';

const DB_NAME = 'bli-danmu';
const STORE = 'danmu';
/** 攒一小批再写，减少事务次数 */
const FLUSH_MS = 3_000;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => {
    const store = req.result.createObjectStore(STORE, { autoIncrement: true });
    store.createIndex('room_t', ['room', 't']);
    store.createIndex('t', 't');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => {
    dbPromise = null;
    reject(req.error);
  };
  dbPromise = promise;
  return promise;
}

function done(tx: IDBTransaction): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
  return promise;
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
  return promise;
}

// ---------- 发送者哈希：按天换盐，盐只放在会话存储里（浏览器关掉就没了） ----------

let salt: { day: string; value: string } | null = null;

async function daySalt(day: string): Promise<string> {
  if (salt?.day === day) return salt.value;
  const saved = (await chrome.storage.session.get('danmu:salt'))['danmu:salt'] as typeof salt;
  if (saved?.day === day) {
    salt = saved;
    return saved.value;
  }
  const value = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
  salt = { day, value };
  await chrome.storage.session.set({ 'danmu:salt': salt });
  return value;
}

async function senderHash(key: string, t: number): Promise<string> {
  if (!key) return '';
  const d = new Date(t);
  const s = await daySalt(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${s}:${key}`));
  return [...new Uint8Array(digest).slice(0, 4)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ---------- 写入 ----------

let buffer: ParsedDanmu[] = [];
let flushTimer = 0;

async function flush(): Promise<void> {
  flushTimer = 0;
  const batch = buffer;
  buffer = [];
  if (!batch.length) return;
  const rows: DanmuRecord[] = [];
  for (const { senderKey, ...rest } of batch) rows.push({ ...rest, who: await senderHash(senderKey, rest.t) });
  const tx = (await openDb()).transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  for (const r of rows) store.add(r);
  await done(tx);
}

// 每个直播间的采集窗口：有预言时才存（见 DanmuGate）
const gates = new Map<number, DanmuGate<ParsedDanmu>>();
const gateOf = (roomId: number) => {
  let g = gates.get(roomId);
  if (!g) gates.set(roomId, (g = new DanmuGate()));
  return g;
};

function store(list: readonly ParsedDanmu[]): void {
  if (!list.length) return;
  buffer.push(...list);
  flushTimer ||= setTimeout(() => void flush().catch(() => {}), FLUSH_MS) as unknown as number;
}

/** 后台拉到某直播间最新预言时调用：有进行中 / 等待结算的题就打开采集窗口 */
export function danmuProphets(roomId: number, prophets: readonly Prophet[]): void {
  const active = prophets.some((p) => p.status === ProphetStatus.Ongoing || p.status === ProphetStatus.Pending);
  store(gateOf(roomId).observe(active, Date.now()));
}

/** 弹幕连接收到的一条消息；不是弹幕时忽略。always（手动模式）一直存，否则只存采集窗口内的 */
export function collectDanmu(body: unknown, roomId: number, anchorUid: number, always: boolean): void {
  const d = parseDanmu(body, roomId, anchorUid);
  if (d && (always || gateOf(roomId).offer(d, Date.now()))) store([d]);
}

/** 不再采这个直播间（关掉采集、取消追踪、下播）：丢掉内存里的窗口状态 */
export function dropDanmuRoom(roomId: number): void {
  gates.delete(roomId);
}

// ---------- 查询与清理 ----------

/** 某直播间 [from, to)（毫秒）内的弹幕，按时间升序，最多 limit 条 */
export async function queryDanmu(roomId: number, from: number, to: number, limit: number): Promise<DanmuRecord[]> {
  const tx = (await openDb()).transaction(STORE, 'readonly');
  const range = IDBKeyRange.bound([roomId, from], [roomId, to], false, true);
  return result(tx.objectStore(STORE).index('room_t').getAll(range, limit) as IDBRequest<DanmuRecord[]>);
}

/** 每个直播间存了多少条、最早和最晚的时间（毫秒） */
export async function danmuStats(): Promise<DanmuRoomStats[]> {
  const db = await openDb();
  const index = db.transaction(STORE, 'readonly').objectStore(STORE).index('room_t');
  const out: DanmuRoomStats[] = [];
  // 按房间号跳着走：每个房间只读第一条和最后一条
  let lower: IDBValidKey = [-Infinity, -Infinity];
  for (;;) {
    const head: IDBCursorWithValue | null = await result(index.openCursor(IDBKeyRange.lowerBound(lower, true)));
    if (!head) break;
    const firstRow = head.value as DanmuRecord;
    const range = IDBKeyRange.bound([firstRow.room, -Infinity], [firstRow.room, Infinity]);
    const [count, tail] = await Promise.all([result(index.count(range)), result(index.openCursor(range, 'prev'))]);
    out.push({ room: firstRow.room, count, first: firstRow.t, last: (tail?.value as DanmuRecord | undefined)?.t ?? 0 });
    lower = [firstRow.room, Infinity];
  }
  return out;
}

/** 删掉过期的弹幕 */
export async function pruneDanmu(now = Date.now()): Promise<void> {
  const tx = (await openDb()).transaction(STORE, 'readwrite');
  const index = tx.objectStore(STORE).index('t');
  const cutoff = now - DANMU_KEEP_DAYS * 86400_000;
  let cursor = await result(index.openKeyCursor(IDBKeyRange.upperBound(cutoff, true)));
  while (cursor) {
    tx.objectStore(STORE).delete(cursor.primaryKey);
    cursor.continue();
    cursor = await result(cursor.request as IDBRequest<IDBCursor | null>);
  }
  await done(tx);
}

export async function clearDanmu(): Promise<void> {
  const tx = (await openDb()).transaction(STORE, 'readwrite');
  tx.objectStore(STORE).clear();
  await done(tx);
}

chrome.runtime.onMessage.addListener((msg: DanmuRequest, _sender, reply) => {
  if (msg?.type === 'danmu-stats') {
    danmuStats().then(reply, () => reply([]));
    return true;
  }
  if (msg?.type === 'danmu-query') {
    queryDanmu(msg.room, msg.from, msg.to, msg.limit).then(reply, () => reply([]));
    return true;
  }
  if (msg?.type === 'danmu-clear') {
    clearDanmu().then(() => reply(true), () => reply(false));
    return true;
  }
  return false;
});
