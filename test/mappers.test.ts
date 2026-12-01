import { describe, expect, it } from 'vitest';
import { toHistoryRecord, toProphet } from '../src/api/mappers';

describe('toProphet', () => {
  it('映射接口字段', () => {
    const p = toProphet({
      my_answer: 2,
      prophet: {
        prophet_id: 123,
        prophet_status: 1,
        smh_spend: 10,
        count_down_time: 1700000000,
        correct_answer: 0,
        question: { question: '能赢吗', answer_a: '能', answer_b: '不能' },
        answer_count: { a: 3, b: 5 },
      },
    });
    expect(p).toEqual({
      id: '123',
      status: 1,
      myAnswer: 2,
      question: '能赢吗',
      answerA: '能',
      answerB: '不能',
      correctAnswer: 0,
      publishTime: 0,
      ticket: 10,
      countA: 3,
      countB: 5,
      countDown: 1700000000,
      pushTime: 0,
    });
  });

  it('缺 prophet_id 时丢弃', () => {
    expect(toProphet({ prophet: {} })).toBeNull();
    expect(toProphet(null)).toBeNull();
  });

  it('非法的选项值归一为 0', () => {
    expect(toProphet({ my_answer: 7, prophet: { prophet_id: 1, correct_answer: -1 } })).toMatchObject({
      myAnswer: 0,
      correctAnswer: 0,
    });
  });
});

describe('toHistoryRecord', () => {
  it('带上收益与主播名', () => {
    const h = toHistoryRecord({
      my_answer: 1,
      smh_num_change: -20,
      anchor_name: '主播',
      prophet: { prophet_id: 'x', prophet_status: 3, correct_answer: 1, publish_time: 1700000000 },
    });
    expect(h).toMatchObject({ id: 'x', status: 3, myAnswer: 1, correctAnswer: 1, coinChange: -20, anchorName: '主播' });
  });
});
