// 直播间预言记录（追踪的直播间，包括自己没参与的题）：纯函数
import type { Answer, Prophet } from './types';

/** [采样时间（秒）, 左人数, 右人数] */
export type Sample = [number, number, number];

export interface RoomProphet {
  id: string;
  anchorUid: number;
  roomId: number;
  anchorName: string;
  question: string;
  answerA: string;
  answerB: string;
  ticket: number;
  status: number;
  correctAnswer: Answer;
  myAnswer: Answer;
  pushTime: number;
  publishTime: number;
  countDown: number;
  /** 人数变化轨迹：只在人数变化时追加 */
  samples: Sample[];
}

export interface RoomContext {
  anchorUid: number;
  roomId: number;
  anchorName: string;
}

function sameMeta(a: RoomProphet, b: RoomProphet): boolean {
  return (
    a.status === b.status &&
    a.correctAnswer === b.correctAnswer &&
    a.myAnswer === b.myAnswer &&
    a.ticket === b.ticket &&
    a.pushTime === b.pushTime &&
    a.publishTime === b.publishTime &&
    a.countDown === b.countDown &&
    a.question === b.question &&
    a.answerA === b.answerA &&
    a.answerB === b.answerB &&
    a.anchorName === b.anchorName
  );
}

/**
 * 把一次拉到的预言并进已有记录，返回有变化（需要写回存储）的记录。
 * 人数和上一个采样不同才追加采样，所以同一题反复拉取不会无限增长。
 */
export function mergeRoomProphets(
  existing: ReadonlyMap<string, RoomProphet>,
  fresh: readonly Prophet[],
  ctx: RoomContext,
  nowSec: number,
): RoomProphet[] {
  const changed: RoomProphet[] = [];
  for (const p of fresh) {
    const old = existing.get(p.id);
    const last = old?.samples.at(-1);
    const sampleChanged = !last || last[1] !== p.countA || last[2] !== p.countB;
    const next: RoomProphet = {
      id: p.id,
      anchorUid: ctx.anchorUid,
      roomId: ctx.roomId,
      anchorName: ctx.anchorName || old?.anchorName || '',
      question: p.question,
      answerA: p.answerA,
      answerB: p.answerB,
      ticket: p.ticket,
      status: p.status,
      correctAnswer: p.correctAnswer,
      // 我的选择只在当前登录账号下有意义；拉到 0 时保留已知的选择
      myAnswer: p.myAnswer || old?.myAnswer || 0,
      pushTime: p.pushTime || old?.pushTime || 0,
      publishTime: p.publishTime || old?.publishTime || 0,
      countDown: p.countDown || old?.countDown || 0,
      samples: sampleChanged ? [...(old?.samples ?? []), [nowSec, p.countA, p.countB]] : old!.samples,
    };
    if (old && !sampleChanged && sameMeta(old, next)) continue;
    changed.push(next);
  }
  return changed;
}

/** 最终（最新）人数 */
export function finalCounts(p: RoomProphet): { a: number; b: number } {
  const last = p.samples.at(-1);
  return { a: last?.[1] ?? 0, b: last?.[2] ?? 0 };
}

/** 题目时间：优先开盘时间，其次结算时间，最后首次采样时间 */
export const roomProphetTime = (p: RoomProphet) => p.pushTime || p.publishTime || p.samples[0]?.[0] || 0;

/** 按时间倒序 */
export function sortRoomProphets(list: RoomProphet[]): RoomProphet[] {
  return list.sort((x, y) => roomProphetTime(y) - roomProphetTime(x) || Number(y.id) - Number(x.id));
}
