import { describe, expect, it } from 'vitest';
import { dayLabel } from '../src/domain/format';
import type { RoomProphet } from '../src/domain/room';
import { roomRows, rowOutcome, type ProphetRow } from '../src/domain/rows';
import type { HistoryRecord, Prophet } from '../src/domain/types';

const hist = (id: string, extra: Partial<HistoryRecord> = {}): HistoryRecord => ({
  id,
  question: 'q',
  answerA: '能',
  answerB: '不能',
  status: 3,
  correctAnswer: 2,
  publishTime: 100,
  myAnswer: 2,
  coinChange: 5,
  anchorName: 'A',
  counts: null,
  ticket: 10,
  ...extra,
});

const record = (id: string, extra: Partial<RoomProphet> = {}): RoomProphet => ({
  id,
  anchorUid: 1,
  roomId: 2,
  anchorName: 'A',
  question: 'q',
  answerA: '能',
  answerB: '不能',
  ticket: 10,
  status: 3,
  correctAnswer: 1,
  myAnswer: 0,
  pushTime: 0,
  publishTime: 300,
  countDown: 0,
  samples: [[290, 4, 6]],
  ...extra,
});

describe('roomRows', () => {
  it('后台记录、当前列表、我的历史按 id 合并：没参与的题也在，参与的题带上我的选择和收益', () => {
    const prophet = { ...record('2'), countA: 1, countB: 2, pushTime: 200, status: 1, correctAnswer: 0 } as Prophet;
    const rows = roomRows([record('1'), record('3', { publishTime: 50 })], [prophet], [hist('3', { coinChange: -10 })], 'A');
    expect(rows.map((r) => r.id)).toEqual(['1', '2', '3']);
    expect(rows[0]).toMatchObject({ counts: { a: 4, b: 6 }, gain: null, myAnswer: 0 });
    expect(rows[1]).toMatchObject({ counts: { a: 1, b: 2 }, status: 1 });
    // 后台记录的状态为准，收益与我的选择来自历史
    expect(rows[2]).toMatchObject({ correctAnswer: 1, myAnswer: 2, gain: -10 });
  });
});

describe('rowOutcome', () => {
  const row = (r: Partial<ProphetRow>) => ({ ...roomRows([], [], [hist('1')], 'A')[0]!, ...r });
  it('有收益按正负；收益为 0 或没参与不描边', () => {
    expect(rowOutcome(row({ gain: 3 }))).toBe('win');
    expect(rowOutcome(row({ gain: -3 }))).toBe('lose');
    expect(rowOutcome(row({ gain: 0 }))).toBeNull();
    expect(rowOutcome(row({ gain: null, myAnswer: 0 }))).toBeNull();
  });
  it('收益未知时按押对押错', () => {
    expect(rowOutcome(row({ gain: null, myAnswer: 2, correctAnswer: 2 }))).toBe('win');
    expect(rowOutcome(row({ gain: null, myAnswer: 1, correctAnswer: 2 }))).toBe('lose');
    expect(rowOutcome(row({ gain: null, myAnswer: 1, status: 1, correctAnswer: 0 }))).toBeNull();
  });
});

describe('dayLabel', () => {
  const now = new Date(2026, 10, 28, 12, 0, 0);
  const ts = (d: Date) => Math.floor(d.getTime() / 1000);
  it('今天 / 昨天 / 日期 + 星期 / 跨年带年份', () => {
    expect(dayLabel(ts(new Date(2026, 10, 28, 0, 1)), now)).toBe('今天');
    expect(dayLabel(ts(new Date(2026, 10, 27, 23, 59)), now)).toBe('昨天');
    expect(dayLabel(ts(new Date(2026, 10, 25, 20, 0)), now)).toBe('11月25日 周三');
    expect(dayLabel(ts(new Date(2025, 11, 31, 20, 0)), now)).toBe('2025年12月31日 周三');
  });
});
