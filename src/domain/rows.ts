// 展板列表的统一行：把后台记录、当前直播间预言、我的预言历史按预言 ID 合成一份
import { finalCounts, roomProphetTime, type RoomProphet } from './room';
import { ProphetStatus, type Answer, type HistoryRecord, type Prophet } from './types';

export interface ProphetRow {
  id: string;
  question: string;
  answerA: string;
  answerB: string;
  anchorName: string;
  ticket: number;
  status: number;
  correctAnswer: Answer;
  myAnswer: Answer;
  /** 时间戳（秒），用于排序和按天分隔 */
  time: number;
  counts: { a: number; b: number } | null;
  /** 我的硬币变化；没参与或还不知道时为 null */
  gain: number | null;
}

export function historyRow(h: HistoryRecord): ProphetRow {
  return {
    id: h.id,
    question: h.question,
    answerA: h.answerA,
    answerB: h.answerB,
    anchorName: h.anchorName,
    ticket: h.ticket,
    status: h.status,
    correctAnswer: h.correctAnswer,
    myAnswer: h.myAnswer,
    time: h.publishTime,
    counts: h.counts,
    gain: h.coinChange,
  };
}

const sortRows = (rows: ProphetRow[]) => rows.sort((x, y) => y.time - x.time || Number(y.id) - Number(x.id));

/** 我的预言历史，按时间倒序 */
export const historyRows = (history: readonly HistoryRecord[]) => sortRows(history.map(historyRow));

/**
 * 一个直播间的全部题目：后台记录（最全，含没参与的）> 当前直播间预言列表 > 我的预言历史，
 * 同一题以前者为准；我的选择和收益取自预言历史。
 */
export function roomRows(
  records: readonly RoomProphet[],
  prophets: readonly Prophet[],
  history: readonly HistoryRecord[],
  anchorName: string,
): ProphetRow[] {
  const byId = new Map<string, ProphetRow>();
  for (const h of history) byId.set(h.id, historyRow(h));
  const overlay = (row: Omit<ProphetRow, 'gain'>) => {
    const mine = byId.get(row.id);
    byId.set(row.id, {
      ...row,
      counts: row.counts ?? mine?.counts ?? null,
      myAnswer: row.myAnswer || mine?.myAnswer || 0,
      gain: mine?.gain ?? null,
    });
  };
  for (const p of prophets) {
    overlay({
      ...p,
      anchorName,
      time: p.pushTime || p.publishTime || p.countDown,
      counts: { a: p.countA, b: p.countB },
    });
  }
  for (const r of records) overlay({ ...r, time: roomProphetTime(r), counts: finalCounts(r) });
  return sortRows([...byId.values()]);
}

/** 赚 / 亏：已知收益按正负；不知道收益时按押对押错；没参与或未结算为 null */
export function rowOutcome(r: ProphetRow): 'win' | 'lose' | null {
  if (r.gain !== null) return r.gain > 0 ? 'win' : r.gain < 0 ? 'lose' : null;
  if (!r.myAnswer || r.status !== ProphetStatus.Settled || !r.correctAnswer) return null;
  return r.myAnswer === r.correctAnswer ? 'win' : 'lose';
}
