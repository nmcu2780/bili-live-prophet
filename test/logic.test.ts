// 预测逻辑库与模拟预测（回测）
import { describe, expect, it } from 'vitest';
import {
  backtest,
  buildItems,
  decide,
  defaultLogic,
  normalizeLogic,
  parseCustomFactor,
  rangeFilter,
  runReport,
  selectFactors,
  strategyDecider,
  type BtItem,
  type FactorId,
  type LogicConfig,
} from '../src/domain/logic';
import { winGain } from '../src/domain/stats';
import { settlePaper, summarizePaper, type PaperBet } from '../src/domain/paper';
import type { HistoryRecord, Prophet } from '../src/domain/types';

let seq = 0;
const item = (a: number, b: number, result: 1 | 2, extra: Partial<BtItem> = {}): BtItem => ({
  id: String(++seq),
  t: 1000 + seq,
  anchor: '示例主播',
  question: '这把能不能自摸？',
  ticket: 10,
  a,
  b,
  result,
  ...extra,
});

/** 只开指定的内置因子 */
function only(patch: Partial<Record<FactorId, { params?: Record<string, number | string> }>>): LogicConfig {
  const logic = defaultLogic();
  for (const id of Object.keys(logic.builtin) as FactorId[]) logic.builtin[id].on = id in patch;
  for (const [id, p] of Object.entries(patch)) Object.assign(logic.builtin[id as FactorId].params, p?.params ?? {});
  return logic;
}

describe('因子决策', () => {
  it('押冷门：冷门占比达到下限才押', () => {
    const logic = only({ contrarian: { params: { minShare: 15 } } });
    expect(decide(item(20, 80, 1), [], logic).side).toBe(1);
    expect(decide(item(10, 90, 1), [], logic).side).toBeNull();
    expect(decide(item(80, 20, 1), [], logic).side).toBe(2);
  });

  it('主播倾向看最近 N 题，样本不足不投票', () => {
    const logic = only({ anchorBias: { params: { window: 4, minRate: 75, minSamples: 4 } } });
    const prior = [item(1, 1, 2), item(1, 1, 2), item(1, 1, 2), item(1, 1, 1)];
    expect(decide(item(50, 50, 1), prior, logic).side).toBe(2);
    expect(decide(item(50, 50, 1), prior.slice(1), logic).side).toBeNull();
  });

  it('连续结果：顺势 / 反转', () => {
    const prior = [item(1, 1, 1), item(1, 1, 1), item(1, 1, 1)];
    expect(decide(item(5, 5, 1), prior, only({ streak: { params: { length: 3, mode: 'follow' } } })).side).toBe(1);
    expect(decide(item(5, 5, 1), prior, only({ streak: { params: { length: 3, mode: 'reverse' } } })).side).toBe(2);
  });

  it('信号按权重加总，平票不下注；过滤因子能拦下', () => {
    const both = only({ contrarian: { params: { minShare: 10 } }, majority: { params: { minShare: 60 } } });
    expect(decide(item(30, 70, 1), [], both).side).toBeNull();
    both.builtin.majority.params.weight = 2;
    expect(decide(item(30, 70, 1), [], both).side).toBe(2);
    const filtered = only({ contrarian: { params: { minShare: 10 } }, ticketMax: { params: { max: 5 } } });
    expect(decide(item(30, 70, 1), [], filtered)).toMatchObject({ side: null, blockedBy: 'ticketMax' });
  });
});

describe('回测', () => {
  it('同一轮的另一道题不算历史：结果一样的两道题不会互相「泄题」', () => {
    // 每轮两道题同时开、结果相同；「顺着上一题」如果能看到同轮的题，第二道就会全对
    const items = [
      item(10, 10, 1, { t: 100 }),
      item(10, 10, 1, { t: 100 }),
      item(10, 10, 2, { t: 400 }),
      item(10, 10, 2, { t: 401 }),
    ];
    const logic = selectFactors(defaultLogic(), []);
    logic.custom.push(parseCustomFactor({ name: 'last', conditions: [{ feature: 'last_result', op: '>=', value: 1 }], side: 'follow_last' }, 1));
    const r = backtest(items, strategyDecider(logic));
    // 第二轮两道都按第一轮的结果押 A，全错；第一轮没有历史不下注
    expect(r.trades.map((t) => [t.item.t, t.side, t.gain])).toEqual([
      [400, 1, -10],
      [401, 1, -10],
    ]);
  });

  it('距上一轮的分钟数', () => {
    const logic = selectFactors(defaultLogic(), []);
    logic.custom.push(parseCustomFactor({ name: 'gap', conditions: [{ feature: 'gap_min', op: '>=', value: 8 }], side: 'A' }, 1));
    const prior = [item(1, 1, 2, { t: 1000 })];
    expect(decide(item(5, 5, 1, { t: 1000 + 9 * 60 }), prior, logic).side).toBe(1);
    expect(decide(item(5, 5, 1, { t: 1000 + 3 * 60 }), prior, logic).side).toBeNull();
    expect(decide(item(5, 5, 1, { t: 1000 + 9 * 60 }), [], logic).side).toBeNull();
  });

  it('每题押一张门票：猜对按人数比得额外硬币，猜错亏门票；记录最大回撤', () => {
    const items = [item(20, 80, 2), item(20, 80, 2), item(25, 75, 1)];
    const r = backtest(items, () => 1);
    // 押 A 赔率 = 80 / 21、75 / 26
    expect(r.trades.map((t) => t.gain)).toEqual([-10, -10, Math.floor((10 * 75) / 26)]);
    expect(r).toMatchObject({ bets: 3, wins: 1, staked: 30, maxDrawdown: 20, pnl: -20 + Math.floor((10 * 75) / 26) });
  });

  it('范围外的题不下注，但仍算作后面题目的历史', () => {
    const items = [item(1, 1, 2, { t: 10 }), item(1, 1, 2, { t: 20 }), item(50, 50, 1, { t: 100_000 })];
    const logic = only({ anchorBias: { params: { window: 2, minRate: 100, minSamples: 2 } } });
    const r = backtest(items, strategyDecider(logic), rangeFilter('', 1, 100_000));
    expect(r.total).toBe(1);
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0]!.side).toBe(2);
  });

  it('报告里有各因子单独表现和全押对照', () => {
    const rep = runReport([item(20, 80, 1), item(20, 80, 2)], only({ contrarian: {} }));
    expect(rep.factors.map((f) => f.id)).toEqual(['contrarian']);
    expect(rep.allA.bets).toBe(2);
    expect(rep.allB.wins).toBe(1);
  });
});

describe('数据与配置', () => {
  it('合并数据：同一题以追踪记录为准，没有人数的历史跳过，按时间升序', () => {
    const h = (id: string, t: number, counts: HistoryRecord['counts']): HistoryRecord => ({
      id,
      question: 'q',
      answerA: '能',
      answerB: '不能',
      status: 3,
      correctAnswer: 2,
      publishTime: t,
      myAnswer: 1,
      coinChange: -10,
      anchorName: '示例主播',
      counts,
      ticket: 10,
    });
    const items = buildItems({
      history: [h('2', 50, { a: 1, b: 2 }), h('1', 40, null), h('3', 30, { a: 3, b: 4 })],
      rooms: [
        {
          id: '2',
          anchorUid: 1,
          roomId: 1,
          anchorName: '示例主播',
          question: 'q',
          answerA: '',
          answerB: '',
          ticket: 10,
          status: 3,
          correctAnswer: 2,
          myAnswer: 0,
          pushTime: 45,
          publishTime: 50,
          countDown: 0,
          samples: [[45, 7, 9]],
        },
      ],
    });
    expect(items.map((i) => [i.id, i.a])).toEqual([
      ['3', 3],
      ['2', 7],
    ]);
  });

  it('坏的逻辑库配置回退默认值，参数夹回范围；兼容 1.8.0 的单层格式', () => {
    expect(normalizeLogic(null)).toEqual(defaultLogic());
    const n = normalizeLogic({ contrarian: { on: false, params: { minShare: 999, weight: 'x' } }, streak: { params: { mode: 'bad' } } });
    expect(n.builtin.contrarian).toEqual({ on: false, params: { minShare: 50, weight: 1 } });
    expect(n.builtin.streak.params.mode).toBe('follow');
    const bad = { id: 'custom_x', name: '坏', conditions: [{ feature: 'nope', op: '>', value: 1 }], side: 'A', createdAt: 1 };
    const good = { id: 'custom_y', name: '好', conditions: [{ feature: 'share_a', op: '>', value: 1 }], side: 'A', createdAt: 1 };
    expect(normalizeLogic({ builtin: {}, custom: [bad, good] }).custom.map((f) => f.id)).toEqual(['custom_y']);
  });
});

describe('自定义因子（AI 写的规则）', () => {
  const rule = (r: object) => parseCustomFactor({ name: 'r', ...r }, 5);

  it('条件全部满足才投票，押哪边按 side 计算', () => {
    const logic = selectFactors(defaultLogic(), []);
    logic.custom.push(
      rule({
        conditions: [
          { feature: 'minority_share', op: '>=', value: 20 },
          { feature: 'question', op: 'contains', value: '自摸' },
        ],
        side: 'minority',
      }),
    );
    expect(decide(item(25, 75, 1), [], logic)).toMatchObject({ side: 1, votes: [{ name: 'r', side: 1 }] });
    expect(decide(item(10, 90, 1), [], logic).side).toBeNull();
    expect(decide(item(25, 75, 1, { question: '能不能胡牌' }), [], logic).side).toBeNull();
  });

  it('主播历史类特征：最近 window 题 A 胜率、连续结果', () => {
    const prior = [item(1, 1, 1), item(1, 1, 2), item(1, 1, 2), item(1, 1, 2)];
    const logic = selectFactors(defaultLogic(), []);
    logic.custom.push(
      rule({ conditions: [{ feature: 'anchor_rate_a', op: '<=', value: 0, window: 3 }], side: 'B' }),
      rule({ id: 'custom_2', conditions: [{ feature: 'streak_len', op: '>=', value: 3 }], side: 'against_streak', weight: 0.5 }),
    );
    // B 权重 1，反转（押 A）权重 0.5 → B
    expect(decide(item(5, 5, 1), prior, logic).side).toBe(2);
    expect(decide(item(5, 5, 1), prior.slice(0, 2), logic).side).toBeNull();
  });

  it('不合法的规则给出能让 AI 改正的错误', () => {
    expect(() => rule({ conditions: [], side: 'A' })).toThrow(/至少/);
    expect(() => rule({ conditions: [{ feature: 'question', op: '>', value: 1 }], side: 'A' })).toThrow(/文字特征/);
    expect(() => rule({ conditions: [{ feature: 'share_a', op: '>', value: 'x' }], side: 'A' })).toThrow(/value/);
    expect(() => rule({ conditions: [{ feature: 'share_a', op: '>', value: 1 }], side: 'C' })).toThrow(/side/);
  });
});

describe('AI 模拟盘', () => {
  const bet = (over: Partial<PaperBet> = {}): PaperBet => ({
    id: 'p1',
    real: false,
    auto: false,
    anchorUid: 1,
    roomId: 1,
    anchorName: '示例主播',
    question: 'q',
    answerA: '能',
    answerB: '不能',
    ticket: 10,
    side: 1,
    factors: [],
    reason: '',
    at: 100,
    countsAtBet: { a: 10, b: 30 },
    status: 'open',
    ...over,
  });
  const prophet = (over: Partial<Prophet>): Prophet => ({
    id: 'p1',
    status: 1,
    myAnswer: 0,
    question: 'q',
    answerA: '',
    answerB: '',
    ticket: 10,
    countA: 20,
    countB: 60,
    countDown: 0,
    correctAnswer: 0,
    publishTime: 0,
    pushTime: 0,
    ...over,
  });

  it('猜对的收益和 B 站一样向下取整（对过实际到账）', () => {
    // 2026-12-04 实际到账：门票 10、99 : 265 押不能 +3；门票 50、11 : 277 押不能 +1；门票 50、65 : 211 押不能 +15
    expect(winGain(10, 99, 265, 2)).toBe(3);
    expect(winGain(50, 11, 277, 2)).toBe(1);
    expect(winGain(50, 65, 211, 2)).toBe(15);
  });

  it('结算按最终人数算赔率；取消的不计盈亏；太久没结果的作废', () => {
    const won = settlePaper([bet()], [prophet({ status: 3, correctAnswer: 1 })], 200);
    expect(won[0]).toMatchObject({ status: 'won', gain: Math.floor((10 * 60) / 21), finalCounts: { a: 20, b: 60 } });
    expect(settlePaper([bet()], [prophet({ status: 4 })], 200)[0]).toMatchObject({ status: 'cancelled', gain: 0 });
    expect(settlePaper([bet()], [], 200)).toEqual([]);
    expect(settlePaper([bet()], [], 100 + 13 * 3600)[0]!.status).toBe('expired');
    // 还在进行：只更新人数
    expect(settlePaper([bet()], [prophet({})], 200)[0]).toMatchObject({ status: 'open', finalCounts: { a: 20, b: 60 } });
  });

  it('汇总只算已结算的单，模拟和实盘分开', () => {
    const list = [
      bet({ id: 'a', status: 'won', gain: 30, settledAt: 1 }),
      bet({ id: 'b', status: 'lost', gain: -10, settledAt: 2 }),
      bet({ id: 'c', status: 'open' }),
      bet({ id: 'd', status: 'skip', side: 0 }),
      bet({ id: 'e', real: true, status: 'lost', gain: -10, settledAt: 3 }),
    ];
    expect(summarizePaper(list, false)).toMatchObject({ bets: 2, wins: 1, pnl: 20, open: 1, skips: 1, staked: 20 });
    expect(summarizePaper(list, true)).toMatchObject({ bets: 1, pnl: -10 });
  });
});
