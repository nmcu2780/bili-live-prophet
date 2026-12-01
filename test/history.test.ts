import { describe, expect, it } from 'vitest';
import { mergeHistory } from '../src/domain/history';
import type { HistoryRecord, Prophet } from '../src/domain/types';

function rec(id: string, publishTime: number, extra: Partial<HistoryRecord> = {}): HistoryRecord {
  return {
    id,
    question: 'q',
    answerA: '能',
    answerB: '不能',
    status: 3,
    correctAnswer: 2,
    publishTime,
    myAnswer: 2,
    coinChange: 1,
    anchorName: 'A',
    counts: null,
    ticket: 10,
    ...extra,
  };
}

describe('mergeHistory', () => {
  it('超出接口窗口的旧记录保留，新记录并入并按时间倒序', () => {
    const saved = [rec('old', 100)];
    const { merged, changed } = mergeHistory(saved, [rec('new', 200)], []);
    expect(merged.map((h) => h.id)).toEqual(['new', 'old']);
    expect(changed.map((h) => h.id)).toEqual(['new']);
  });

  it('内容没变时不写存储，且返回原数组（界面不重绘）', () => {
    const saved = [rec('a', 100)];
    const { merged, changed } = mergeHistory(saved, [rec('a', 100)], []);
    expect(changed).toEqual([]);
    expect(merged).toBe(saved);
  });

  it('同 id 以接口为准（结算后状态和收益更新）', () => {
    const saved = [rec('a', 100, { status: 1, correctAnswer: 0, coinChange: 0 })];
    const { merged, changed } = mergeHistory(saved, [rec('a', 100, { coinChange: 19 })], []);
    expect(merged[0]).toMatchObject({ status: 3, coinChange: 19 });
    expect(changed).toHaveLength(1);
  });

  it('接口没给投注人数时沿用库里的，再退到直播间预言列表', () => {
    const saved = [rec('a', 100, { counts: { a: 1, b: 2 } })];
    const prophet = { id: 'b', countA: 5, countB: 6 } as Prophet;
    const { merged } = mergeHistory(saved, [rec('a', 100, { coinChange: 3 }), rec('b', 90)], [prophet]);
    expect(merged.find((h) => h.id === 'a')?.counts).toEqual({ a: 1, b: 2 });
    expect(merged.find((h) => h.id === 'b')?.counts).toEqual({ a: 5, b: 6 });
  });
});
