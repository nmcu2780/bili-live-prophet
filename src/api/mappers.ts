// 接口原始结构 -> 内部类型
// 字段命名参考官方预言 H5 / SDK（Glasden/bili-live-prophecy 验证过）
import type { Answer, HistoryRecord, Prophet } from '../domain/types';

export interface RawProphet {
  prophet_id?: number | string;
  prophet_status?: number;
  smh_spend?: number;
  count_down_time?: number;
  /** 1=A 赢 2=B 赢 0=未定 */
  correct_answer?: number;
  publish_time?: number;
  /** 开盘（推送）时间 */
  push_time?: number;
  question?: { question?: string; answer_a?: string; answer_b?: string };
  answer_count?: { a?: number; b?: number };
}

export interface RawProphetItem {
  prophet?: RawProphet;
  /** 0=未选 1=A 2=B */
  my_answer?: number;
}

export interface RawHistoryItem extends RawProphetItem {
  smh_num_change?: number;
  anchor_name?: string;
}

const toAnswer = (v: unknown): Answer => (v === 1 || v === 2 ? v : 0);

/** Prophet 与 HistoryRecord 共有的字段 */
function base(p: RawProphet & { prophet_id: number | string }, myAnswer: unknown) {
  return {
    id: String(p.prophet_id),
    status: p.prophet_status ?? 0,
    myAnswer: toAnswer(myAnswer),
    question: p.question?.question ?? '',
    answerA: p.question?.answer_a ?? '',
    answerB: p.question?.answer_b ?? '',
    correctAnswer: toAnswer(p.correct_answer),
    publishTime: p.publish_time || 0,
  };
}

export function toProphet(item: RawProphetItem | null | undefined): Prophet | null {
  const p = item?.prophet;
  if (!p?.prophet_id) return null;
  return {
    ...base({ ...p, prophet_id: p.prophet_id }, item?.my_answer),
    ticket: p.smh_spend || 0,
    countA: p.answer_count?.a || 0,
    countB: p.answer_count?.b || 0,
    countDown: p.count_down_time || 0,
    pushTime: p.push_time || 0,
  };
}

export function toHistoryRecord(item: RawHistoryItem | null | undefined): HistoryRecord | null {
  const p = item?.prophet;
  if (!p?.prophet_id) return null;
  return {
    ...base({ ...p, prophet_id: p.prophet_id }, item?.my_answer),
    coinChange: item?.smh_num_change || 0,
    anchorName: item?.anchor_name || '',
    counts: p.answer_count ? { a: p.answer_count.a || 0, b: p.answer_count.b || 0 } : null,
    ticket: p.smh_spend || 0,
  };
}
