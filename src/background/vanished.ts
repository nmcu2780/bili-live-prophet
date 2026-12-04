// 预言列表接口的怪脾气：我参与过的题一结算就从主播的预言列表里拿掉（挪进我的历史），
// 列表里就再也看不到它的结果。列表里少了、还没结算的题，从我的历史里把结果补回来。
import { fetchHistory } from '../api/endpoints';
import { loadPaper, loadRoomProphets } from '../app/storage';
import { finalCounts, roomProphetTime, type RoomProphet } from '../domain/room';
import { ProphetStatus, type HistoryRecord, type Prophet } from '../domain/types';

/** 历史接口一次拉 100 条；短时间内多处要用时共用一次 */
const HISTORY_TTL_MS = 15_000;
let cache: { uid: number; at: number; list: Promise<HistoryRecord[]> } | null = null;

function history(uid: number): Promise<HistoryRecord[]> {
  if (!cache || cache.uid !== uid || Date.now() - cache.at > HISTORY_TTL_MS) {
    const list = fetchHistory(uid).catch(() => []);
    cache = { uid, at: Date.now(), list };
  }
  return cache.list;
}

/** 等结果的题：id，以及列表里最后见到的人数和门票（历史记录没有人数时用） */
export interface PendingProphet {
  id: string;
  countA: number;
  countB: number;
  ticket: number;
}

/** prophets 里没有、pending 里有的题，按我的历史补成已结束的预言并入列表；历史里也没有的不补 */
export async function withVanished(uid: number, prophets: readonly Prophet[], pending: readonly PendingProphet[]): Promise<Prophet[]> {
  const inList = new Set(prophets.map((p) => p.id));
  const missing = pending.filter((x) => !inList.has(x.id));
  if (!uid || !missing.length) return [...prophets];
  const byId = new Map((await history(uid)).map((h) => [h.id, h]));
  const extra: Prophet[] = [];
  for (const m of missing) {
    const h = byId.get(m.id);
    if (!h) continue;
    // 历史里没开奖前人数是 0 : 0：没有参考价值，用列表里最后见到的
    const counts = h.counts && h.counts.a + h.counts.b > 0 ? h.counts : null;
    extra.push({
      id: h.id,
      status: h.status,
      myAnswer: h.myAnswer,
      question: h.question,
      answerA: h.answerA,
      answerB: h.answerB,
      ticket: h.ticket || m.ticket,
      countA: counts?.a ?? m.countA,
      countB: counts?.b ?? m.countB,
      countDown: 0,
      correctAnswer: h.correctAnswer,
      publishTime: h.publishTime,
      pushTime: 0,
    });
  }
  return [...prophets, ...extra];
}

/** 6 小时前开的题不再去历史里找（历史接口只有最近 100 条，找不到的就是没参与） */
const PENDING_WINDOW_SEC = 6 * 3600;

/**
 * 某主播拉到的预言列表，补上列表里消失了的、还在等结果的题：AI 模拟盘未结算的单，以及追踪记录里没结算的题。
 * records 不给时从存储读这个主播的追踪记录。
 */
export async function expandProphets(
  anchorUid: number,
  uid: number,
  prophets: readonly Prophet[],
  records?: Iterable<RoomProphet>,
): Promise<Prophet[]> {
  const nowSec = Math.floor(Date.now() / 1000);
  const pending: PendingProphet[] = [];
  for (const b of await loadPaper()) {
    if (b.status !== 'open' || b.anchorUid !== anchorUid) continue;
    const c = b.finalCounts ?? b.countsAtBet;
    pending.push({ id: b.id, countA: c.a, countB: c.b, ticket: b.ticket });
  }
  for (const r of records ?? (await loadRoomProphets(anchorUid))) {
    if (r.status === ProphetStatus.Settled || r.status === ProphetStatus.Cancelled) continue;
    if (nowSec - roomProphetTime(r) > PENDING_WINDOW_SEC) continue;
    const c = finalCounts(r);
    pending.push({ id: r.id, countA: c.a, countB: c.b, ticket: r.ticket });
  }
  return withVanished(uid, prophets, pending);
}
