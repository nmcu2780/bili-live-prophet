// 后台 service worker：追踪设置里的直播间。
// 每个直播间保持一条弹幕长连接，只靠推送得知开播（LIVE）和下播（PREPARING），不定时巡查开播状态；
// 直播期间才定时拉取预言并记录（含自己没参与的题）。浏览器开着、已登录 B 站时工作。
import { fetchDanmuInfo, fetchNavWbi, fetchProphets, fetchRoomInit } from '../api/endpoints';
import {
  createBalanceRecorder,
  isSettingsKey,
  loadRoomProphets,
  loadSettings,
  onStorageChanged,
  saveRoomProphets,
  saveTrackState,
  type RoomTrackState,
  type TrackState,
} from '../app/storage';
import { pendingStake } from '../domain/balance';
import { mergeRoomProphets, type RoomProphet } from '../domain/room';
import type { DanmuMode, TrackedRoom } from '../domain/settings';
import { collectDanmu, danmuProphets, dropDanmuRoom, pruneDanmu } from './danmu';
import { decodeFrame, encodePacket, Op } from './danmaku';
import { MCP_SCAN_ALARM, onMcpAlarm, syncMcp } from './mcp';
// 「填 API」的模型对话：注册消息与端口监听
import './ai';
import { observeProphets, settleStale } from './paper';
import { observeScene } from './scene';
import { expandProphets } from './vanished';

/** 直播期间拉取预言的间隔 */
const RECORD_MS = 10_000;
const HEARTBEAT_MS = 30_000;
const RECONNECT_MS = [5_000, 15_000, 60_000];
/** WBI 密钥每天变化，超过这个时间重新取 */
const NAV_TTL_MS = 3 * 3600_000;
const KEEPALIVE_ALARM = 'bli-keepalive';

interface Conn {
  room: TrackedRoom;
  ws: WebSocket | null;
  heartbeat: number;
  recorder: number;
  reconnect: number;
  retry: number;
  closed: boolean;
  /** 正在建立连接（取令牌、开 WebSocket）；防止几次 sync 同时连出多条连接，弹幕重复 */
  connecting: boolean;
  /** 本直播间已记录的预言，开始记录时从存储读入一次 */
  cache: Map<string, RoomProphet> | null;
}

const conns = new Map<number, Conn>();
let nav: { uid: number; wbiKey: string; at: number } | null = null;
/** 余额快照记录器（直播中顺带记录余额，作为 K 线的校准点） */
let balanceRecorder: { uid: number; record: (v: number) => Promise<unknown> } | null = null;
let state: TrackState = {};
/** 弹幕采集模式：关 / 自动（有预言时）/ 手动（开播期间一直采） */
let collect: DanmuMode = 'off';

async function getNav(force = false) {
  if (force || !nav || Date.now() - nav.at > NAV_TTL_MS) nav = { ...(await fetchNavWbi()), at: Date.now() };
  return nav;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function setState(roomId: number, patch: Partial<RoomTrackState>): void {
  const prev = state[roomId] ?? { connected: false, live: false, recording: false, error: '', updatedAt: 0 };
  state = { ...state, [roomId]: { ...prev, ...patch, updatedAt: Date.now() } };
  void saveTrackState(state);
}

async function recordOnce(c: Conn): Promise<void> {
  try {
    const { uid } = await getNav();
    const { prophets, balance } = await fetchProphets(c.room.anchorUid, uid);
    if (balance !== null) {
      if (balanceRecorder?.uid !== uid) balanceRecorder = { uid, record: createBalanceRecorder(uid) };
      // 下注时门票先扣：记结算后的余额（加回在押门票）
      void balanceRecorder.record(balance + pendingStake(prophets));
    }
    c.cache ??= new Map((await loadRoomProphets(c.room.anchorUid)).map((p) => [p.id, p]));
    // 我参与过的题结算后会从列表里消失：从我的历史里补回结果
    const full = await expandProphets(c.room.anchorUid, uid, prophets, c.cache.values());
    const changed = mergeRoomProphets(c.cache, full, c.room, Math.floor(Date.now() / 1000));
    for (const p of changed) c.cache.set(p.id, p);
    await saveRoomProphets(changed);
    void observeProphets(c.room, full);
    void observeScene(c.room, full);
    if (collect === 'auto') danmuProphets(c.room.roomId, prophets);
    if (state[c.room.roomId]?.error) setState(c.room.roomId, { error: '' });
  } catch (e) {
    setState(c.room.roomId, { error: `记录失败：${errText(e)}` });
  }
}

function setLive(c: Conn, live: boolean): void {
  if (live && !c.recorder) {
    void recordOnce(c);
    c.recorder = setInterval(() => void recordOnce(c), RECORD_MS) as unknown as number;
  } else if (!live && c.recorder) {
    clearInterval(c.recorder);
    c.recorder = 0;
    dropDanmuRoom(c.room.roomId);
    // 下播时再拉一次，拿到最后几题的结算结果
    void recordOnce(c);
  }
  setState(c.room.roomId, { live, recording: live });
}

function scheduleReconnect(c: Conn): void {
  if (c.closed || c.reconnect) return;
  const delay = RECONNECT_MS[Math.min(c.retry, RECONNECT_MS.length - 1)]!;
  c.retry++;
  c.reconnect = setTimeout(() => {
    c.reconnect = 0;
    void connect(c);
  }, delay) as unknown as number;
}

async function connect(c: Conn): Promise<void> {
  if (c.closed || c.connecting) return;
  c.connecting = true;
  const roomId = c.room.roomId;
  try {
    // 连续失败时刷新 WBI 密钥（过期会导致令牌接口返回 -352）
    const n = await getNav(c.retry > 0);
    if (!n.uid) throw new Error('未登录 B 站');
    const init = await fetchRoomInit(roomId);
    setLive(c, init.liveStatus === 1);
    const { token, hosts } = await fetchDanmuInfo(roomId, n.wbiKey);
    if (c.closed) return;

    const ws = new WebSocket(hosts[c.retry % hosts.length]!);
    ws.binaryType = 'arraybuffer';
    c.ws = ws;
    ws.onopen = () => {
      ws.send(encodePacket(Op.Auth, { uid: n.uid, roomid: roomId, protover: 2, platform: 'web', type: 2, key: token }));
    };
    ws.onmessage = (ev) => {
      if (c.ws === ws) void onFrame(c, ev.data as ArrayBuffer);
    };
    ws.onclose = () => {
      if (c.ws !== ws) return;
      c.ws = null;
      clearInterval(c.heartbeat);
      c.heartbeat = 0;
      setState(roomId, { connected: false });
      scheduleReconnect(c);
    };
  } catch (e) {
    setState(roomId, { connected: false, error: errText(e) });
    scheduleReconnect(c);
  } finally {
    c.connecting = false;
  }
}

async function onFrame(c: Conn, data: ArrayBuffer): Promise<void> {
  for (const pkt of await decodeFrame(data)) {
    if (pkt.op === Op.AuthReply) {
      if (pkt.body.code !== 0) {
        setState(c.room.roomId, { error: `弹幕连接认证失败 (code ${pkt.body.code})` });
        c.ws?.close();
        continue;
      }
      c.retry = 0;
      setState(c.room.roomId, { connected: true, error: '' });
      const send = () => c.ws?.readyState === WebSocket.OPEN && c.ws.send(encodePacket(Op.Heartbeat));
      send();
      c.heartbeat = setInterval(send, HEARTBEAT_MS) as unknown as number;
    } else if (pkt.op === Op.Message) {
      if (pkt.body.cmd === 'LIVE') setLive(c, true);
      else if (pkt.body.cmd === 'PREPARING') setLive(c, false);
      // 只采开播期间的弹幕
      else if (collect !== 'off' && c.recorder) collectDanmu(pkt.body, c.room.roomId, c.room.anchorUid, collect === 'manual');
    }
  }
}

function close(c: Conn): void {
  c.closed = true;
  clearInterval(c.heartbeat);
  clearInterval(c.recorder);
  clearTimeout(c.reconnect);
  c.ws?.close();
  conns.delete(c.room.roomId);
  dropDanmuRoom(c.room.roomId);
}

/** 按设置里的追踪列表开关连接；已有的健康连接不动 */
async function sync(): Promise<void> {
  const { tracked, danmuMode } = await loadSettings();
  // 换了模式就丢掉各直播间的窗口状态，自动模式由下一次拉预言重建
  if (danmuMode !== collect) for (const c of conns.values()) dropDanmuRoom(c.room.roomId);
  collect = danmuMode;
  const want = new Map(tracked.map((t) => [t.roomId, t]));
  for (const c of [...conns.values()]) if (!want.has(c.room.roomId)) close(c);
  for (const room of want.values()) {
    const c = conns.get(room.roomId);
    if (!c) {
      const fresh: Conn = { room, ws: null, heartbeat: 0, recorder: 0, reconnect: 0, retry: 0, closed: false, connecting: false, cache: null };
      conns.set(room.roomId, fresh);
      void connect(fresh);
    } else {
      c.room = room;
      if (!c.ws && !c.reconnect) void connect(c);
    }
  }
  const pruned = Object.fromEntries(Object.entries(state).filter(([k]) => want.has(Number(k))));
  if (Object.keys(pruned).length !== Object.keys(state).length) {
    state = pruned;
    void saveTrackState(state);
  }
}

onStorageChanged((keys) => {
  if (keys.some(isSettingsKey)) {
    void sync();
    void syncMcp();
  }
});
// service worker 被浏览器回收后，由定时器唤醒并补连（只检查本地连接，不发请求）
chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
// 过期弹幕每小时清一次
let pruned = 0;
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === KEEPALIVE_ALARM) {
    void sync();
    void settleStale();
    if (Date.now() - pruned > 3600_000) {
      pruned = Date.now();
      void pruneDanmu().catch(() => {});
    }
  } else if (a.name === MCP_SCAN_ALARM) onMcpAlarm();
});
chrome.runtime.onStartup.addListener(() => void sync());
chrome.runtime.onInstalled.addListener(() => void sync());
// 状态从零开始（上次的连接都已不在）
void saveTrackState(state).then(sync);
void syncMcp();
