// 本地历史库的合并规则：纯函数
import type { HistoryRecord, Prophet } from './types';

function sameRecord(a: HistoryRecord, b: HistoryRecord): boolean {
  return (
    a.status === b.status &&
    a.correctAnswer === b.correctAnswer &&
    a.myAnswer === b.myAnswer &&
    a.coinChange === b.coinChange &&
    a.publishTime === b.publishTime &&
    a.question === b.question &&
    a.answerA === b.answerA &&
    a.answerB === b.answerB &&
    a.anchorName === b.anchorName &&
    a.counts?.a === b.counts?.a &&
    a.counts?.b === b.counts?.b &&
    a.ticket === b.ticket
  );
}

/** 按时间倒序；同一秒按 id 倒序，保证顺序稳定 */
export function sortHistory(records: HistoryRecord[]): HistoryRecord[] {
  return records.sort((x, y) => y.publishTime - x.publishTime || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0));
}

/**
 * 把接口拉到的记录并进已有记录：同 id 以接口为准（状态、收益可能更新），
 * 接口没给投注人数时沿用旧值，再退到当前直播间预言列表里的人数。
 * 返回合并结果和需要写回存储的记录；没有变化时 merged 就是 existing 本身。
 */
export function mergeHistory(
  existing: HistoryRecord[],
  fresh: readonly HistoryRecord[],
  prophets: readonly Prophet[],
): { merged: HistoryRecord[]; changed: HistoryRecord[] } {
  const byId = new Map(existing.map((h) => [h.id, h]));
  const room = new Map(prophets.map((p) => [p.id, p]));
  const changed: HistoryRecord[] = [];
  for (const h of fresh) {
    const old = byId.get(h.id);
    const rp = room.get(h.id);
    const next = {
      ...h,
      counts: h.counts ?? old?.counts ?? (rp ? { a: rp.countA, b: rp.countB } : null),
      ticket: h.ticket || old?.ticket || rp?.ticket || 0,
    };
    if (old && sameRecord(old, next)) continue;
    byId.set(h.id, next);
    changed.push(next);
  }
  if (!changed.length) return { merged: existing, changed };
  return { merged: sortHistory([...byId.values()]), changed };
}