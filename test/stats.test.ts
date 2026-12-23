import { describe, expect, it } from 'vitest';
import { calcTitle, closedGain, groupByAnchor, groupWinRate, isToday, odds } from '../src/domain/stats';
import type { Answer, HistoryRecord } from '../src/domain/types';

const now = new Date(2026, 10, 28, 12, 0, 0);
const ts = (d: Date) => Math.floor(d.getTime() / 1000);

function rec(myAnswer: Answer, correctAnswer: Answer, extra: Partial<HistoryRecord> = {}): HistoryRecord {
  return {
    id: '1',
    question: '',
    answerA: '',
    answerB: '',
    status: 3,
    correctAnswer,
    publishTime: ts(now),
    myAnswer,
    coinChange: 0,
    anchorName: '',
    counts: null,
    ticket: 10,
    ...extra,
  };
}

describe('isToday', () => {
  it('按本地日期边界判断', () => {
    expect(isToday(ts(new Date(2026, 10, 28, 0, 0, 0)), now)).toBe(true);
    expect(isToday(ts(new Date(2026, 10, 27, 23, 59, 59)), now)).toBe(false);
    expect(isToday(0, now)).toBe(false);
  });
});

describe('groupWinRate', () => {
  it('只统计已参与且已出结果的记录', () => {
    const r = groupWinRate([rec(1, 1), rec(2, 1), rec(0, 1), rec(1, 0)]);
    expect(r).toEqual({ total: 2, wins: 1, rate: 50 });
  });
});

describe('calcTitle', () => {
  it('不足 20 局为新手并带进度', () => {
    expect(calcTitle(19, 19, 100)).toMatchObject({ title: '新手', progress: 19 });
  });
  it.each([
    [20, 19, 0, '赌神'], // 95%
    [20, 16, 0, '赌怪'], // 80%
    [20, 10, 1, '高手'], // 50%，正收益
    [20, 10, 0, '混子'], // 50%，非正收益
    [20, 4, 1, '赔率厨'], // 20%
    [20, 4, -1, '赌徒'],
    [20, 3, 100, '韭菜'], // 15%
  ])('total=%i wins=%i gain=%i -> %s', (total, wins, gain, title) => {
    const t = calcTitle(total, wins, gain);
    expect(t.title).toBe(title);
    expect(t.progress).toBeUndefined();
  });
});

describe('odds', () => {
  it('对方人数 / (己方人数 + 1)', () => {
    expect(odds(3, 8)).toEqual({ multA: 2, multB: 3 / 9 });
    expect(odds(0, 0)).toEqual({ multA: 0, multB: 0 });
  });
});

describe('closedGain', () => {
  it('封盘后按己方人数分，向下取整；没人押时为 0', () => {
    // 真实赢单：[门票, 己方, 对面, 收益]
    for (const [t, own, other, gain] of [[50, 80, 270, 168], [50, 254, 254, 50], [50, 53, 378, 356], [10, 265, 99, 3]] as const) {
      expect(closedGain(t, own, other, 1)).toBe(gain);
      expect(closedGain(t, other, own, 2)).toBe(gain);
    }
    expect(closedGain(10, 0, 5, 1)).toBe(0);
  });
});

describe('groupByAnchor', () => {
  it('按主播分组并按胜率降序，空名归为未知主播', () => {
    const groups = groupByAnchor([
      rec(1, 2, { anchorName: 'A' }),
      rec(1, 1, { anchorName: 'B' }),
      rec(1, 1, { anchorName: '' }),
      rec(2, 1, { anchorName: '' }),
    ]);
    expect(groups.map((g) => g.name)).toEqual(['B', '未知主播', 'A']);
  });
});
