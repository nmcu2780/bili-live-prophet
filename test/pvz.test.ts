import { describe, expect, it } from 'vitest';
import { nextAttempt, parsePvzLevelPage, pvzRates, pvzGamesPerClear, pvzLive, pvzSeries, pvzSessions, renumberAttempts, splitIdle, wilson, type PvzTag } from '../src/domain/pvz';
import { decide, defaultLogic, parseCustomFactor, selectFactors, type BtItem } from '../src/domain/logic';

/** 按官网关卡页的 Nuxt devalue 格式拼一页（对象里的值是数组下标） */
function page(id: number): string {
  const table = [
    ['ShallowReactive', 1],
    { data: 2 },
    ['ShallowReactive', 3],
    { level: 4 },
    {
      id: 5,
      name: 6,
      author: 7,
      map: 9,
      finishMethod: 10,
      tags: 11,
      stats: 14,
    },
    id,
    '束手束脚',
    { id: 5, username: 8 },
    'Lexspire',
    'MagicGardenNight',
    'Wave',
    [12, 13],
    '自选卡',
    '运气关',
    { plays: 15, likes: 16, dislikes: 17, completions: 18, failures: 19, abandons: 20 },
    2341,
    12,
    73,
    70,
    1054,
    541,
  ];
  return `<html><script type="application/json" data-nuxt-data="nuxt-app" id="__NUXT_DATA__">${JSON.stringify(table)}</script></html>`;
}

describe('parsePvzLevelPage', () => {
  it('取出关卡名、作者、标签和完成 / 失败 / 放弃人数', () => {
    expect(parsePvzLevelPage(page(22779), 22779, 100)).toEqual({
      id: 22779,
      name: '束手束脚',
      author: 'Lexspire',
      tags: ['自选卡', '运气关'],
      map: 'MagicGardenNight',
      finishMethod: 'Wave',
      plays: 2341,
      likes: 12,
      dislikes: 73,
      completions: 70,
      failures: 1054,
      abandons: 541,
      fetchedAt: 100,
    });
  });

  it('页面里的关卡号对不上、或没有数据时返回 null', () => {
    expect(parsePvzLevelPage(page(22779), 1, 0)).toBeNull();
    expect(parsePvzLevelPage('<html></html>', 1, 0)).toBeNull();
  });

  it('通关率按 完成 ÷（完成 + 失败 + 放弃）', () => {
    const r = pvzRates({ completions: 1, failures: 2, abandons: 1 })!;
    expect([r.clear, r.fail, r.abandon]).toEqual([25, 50, 25]);
    expect(pvzRates({ completions: 0, failures: 0, abandons: 0 })).toBeNull();
  });
});

describe('nextAttempt', () => {
  it('同一轮的两道题是同一次，隔久了加 1', () => {
    expect(nextAttempt([], 1000)).toBe(1);
    expect(nextAttempt([{ t: 1000, attempt: 1 }], 1030)).toBe(1);
    expect(nextAttempt([{ t: 1000, attempt: 1 }, { t: 1030, attempt: 1 }], 1400)).toBe(2);
  });
});

const tag = (id: string, session: number, attempt: number, t: number, clear = 10): PvzTag => ({
  prophetId: id,
  anchorUid: 7,
  level: session,
  session,
  attempt,
  t,
  info: {
    id: session,
    name: '',
    author: '',
    tags: ['运气关'],
    map: '',
    finishMethod: '',
    plays: 100,
    likes: 0,
    dislikes: 0,
    completions: clear,
    failures: 100 - clear,
    abandons: 0,
  },
});

describe('renumberAttempts', () => {
  it('一分钟一轮的快速重开也分成不同的次数，只改编号错了的', () => {
    const list = [tag('a', 1, 1, 100), tag('b', 1, 1, 104), tag('c', 1, 1, 160), tag('d', 1, 1, 163), tag('e', 1, 1, 220)];
    expect(renumberAttempts(list).map((t) => [t.prophetId, t.attempt])).toEqual([
      ['c', 2],
      ['d', 2],
      ['e', 3],
    ]);
  });
});

describe('pvzSessions', () => {
  it('结束的关按最后一轮结果算过关 / 放弃，最后一关还在打', () => {
    const tags = [tag('a', 100, 1, 100), tag('b', 100, 2, 400), tag('c', 1000, 1, 1000), tag('d', 2000, 1, 2000)];
    const results = new Map<string, 1 | 2>([
      ['a', 2],
      ['b', 1],
      ['c', 2],
      ['d', 1],
    ]);
    expect(pvzSessions(tags, results, 2060).map((s) => [s.session, s.attempts, s.outcome])).toEqual([
      [100, 2, 'clear'],
      [1000, 1, 'quit'],
      [2000, 1, null],
    ]);
  });
});

describe('30 分钟没开新题', () => {
  it('最后一段超过 30 分钟没开题就算结束，按最后一轮结果判；没等到结果算放弃', () => {
    const tags = [tag('a', 100, 1, 100), tag('b', 1000, 1, 1000)];
    const results = new Map<string, 1 | 2>([['a', 2], ['b', 1]]);
    expect(pvzSessions(tags, results, 1000 + 29 * 60).at(-1)!.outcome).toBeNull();
    expect(pvzSessions(tags, results, 1000 + 31 * 60).at(-1)!.outcome).toBe('clear');
    expect(pvzSessions(tags, new Map(), 1000 + 31 * 60).map((s) => s.outcome)).toEqual(['quit', 'quit']);
  });

  it('隔了 30 分钟以上才开的题不属于这一关（第二天开播还挂着昨天的关卡号）', () => {
    const list = [{ t: 100 }, { t: 160 }, { t: 160 + 31 * 60 }, { t: 160 + 32 * 60 }];
    const { valid, stale } = splitIdle(list, 50);
    expect(valid.map((x) => x.t)).toEqual([100, 160]);
    expect(stale).toHaveLength(2);
    expect(splitIdle([{ t: 50 + 31 * 60 }], 50).stale).toHaveLength(1);
  });
});

describe('直播中的计数', () => {
  // 今晚 #22905 的实际计数：开打前 6/6/11，11 分钟后 19/19/23
  const base = { t: 0, plays: 77, completions: 6, failures: 6, abandons: 11 };
  const now = { plays: 137, completions: 19, failures: 19, abandons: 23 };

  it('平均几局通关一次 = （完成 + 失败 + 放弃）÷ 完成；没人通关时为 null', () => {
    expect(pvzGamesPerClear(base)).toBeCloseTo(23 / 6);
    expect(pvzGamesPerClear({ completions: 0, failures: 5, abandons: 1 })).toBeNull();
  });

  it('只算开打后新增的局，并给出 95% 范围', () => {
    const live = pvzLive(base, now, 660);
    expect([live.games, live.clears, live.failures, live.abandons]).toEqual([38, 13, 13, 12]);
    expect(live.rate).toBeCloseTo(13 / 38);
    expect(live.perMin).toBeCloseTo(38 / 11);
    const [lo, hi] = live.range;
    expect(lo).toBeGreaterThan(0.2);
    expect(hi).toBeLessThan(0.51);
  });

  it('变化曲线：每分钟新增几局、最近一段时间和开打以来的通关率', () => {
    const snap = (t: number, c: number, f: number, a: number) => ({ t, plays: 0, completions: c, failures: f, abandons: a });
    const snaps = [snap(0, 6, 6, 11), snap(60, 8, 7, 12), snap(120, 9, 8, 13), snap(420, 19, 19, 23)];
    const s = pvzSeries(snaps, snaps[0]!, 300);
    expect(s.map((p) => p.gamesPerMin)).toEqual([4, 3, 31 / 5]);
    expect(s[0]!.clearsPerMin).toBe(2);
    // 最后一点：最近 5 分钟从 t=120 算起，新增 61-30=31 局里通关 10 局
    expect(s[2]!.recent!.games).toBe(31);
    expect(s[2]!.recent!.rate).toBeCloseTo(10 / 31);
    // 开打以来：新增 38 局通关 13 局
    expect(s[2]!.sinceBase).toBeCloseTo(13 / 38);
  });

  it('样本越少范围越宽', () => {
    const narrow = wilson(100, 300);
    const wide = wilson(1, 3);
    expect(wide[1] - wide[0]).toBeGreaterThan(narrow[1] - narrow[0]);
  });
});

describe('逻辑库的 PvZ 特征', () => {
  const item = (id: string, t: number, result: 1 | 2 | null, pvz?: PvzTag): BtItem => ({
    id,
    t,
    anchor: '主播',
    question: '能不能过',
    ticket: 10,
    a: 30,
    b: 70,
    result,
    ...(pvz ? { pvz } : {}),
  });
  const ruleLogic = (conditions: unknown[]) => {
    const f = parseCustomFactor({ name: '测试', conditions, side: 'A' }, 1);
    const base = defaultLogic();
    return selectFactors({ ...base, custom: [f] }, [f.id]);
  };

  it('关卡通关率、第几次尝试和标签能当条件；没填关卡的题条件不成立', () => {
    const logic = ruleLogic([
      { feature: 'level_clear', op: '>=', value: 20 },
      { feature: 'level_attempt', op: '>=', value: 3 },
      { feature: 'level_tags', op: 'contains', value: '运气' },
    ]);
    expect(decide(item('x', 0, null, tag('x', 1, 3, 0, 30)), [], logic).side).toBe(1);
    expect(decide(item('x', 0, null, tag('x', 1, 2, 0, 30)), [], logic).side).toBeNull();
    expect(decide(item('x', 0, null, tag('x', 1, 3, 0, 10)), [], logic).side).toBeNull();
    expect(decide(item('x', 0, null), [], logic).side).toBeNull();
  });

  it('直播中通关率和「估计通关率 − A 占比」能当条件', () => {
    const live: PvzTag = {
      ...tag('x', 1, 1, 0, 30),
      base: { t: 0, plays: 0, completions: 30, failures: 70, abandons: 0 },
      infoAt: 600,
    };
    // 开打后新增 0 局：直播中通关率不成立
    expect(decide(item('x', 0, null, live), [], ruleLogic([{ feature: 'level_live_clear', op: '>=', value: 0 }])).side).toBeNull();
    // 估计通关率 (30+1)/(100+2) ≈ 30.4%，A 占 30/100 = 30%：差约 +0.4
    expect(decide(item('x', 0, null, live), [], ruleLogic([{ feature: 'level_edge', op: '>', value: 0 }])).side).toBe(1);
    expect(decide(item('x', 0, null, live), [], ruleLogic([{ feature: 'level_edge', op: '>', value: 1 }])).side).toBeNull();
  });

  it('主播过关率只看已经打完的关，不含当前这一关', () => {
    const prior = [
      item('a', 100, 1, tag('a', 100, 1, 100)), // 过关
      item('b', 1000, 2, tag('b', 1000, 1, 1000)), // 放弃
      item('c', 2000, 2, tag('c', 2000, 1, 2000)), // 当前这一关，不算
    ];
    const now = item('d', 2300, null, tag('d', 2000, 2, 2300));
    expect(decide(now, prior, ruleLogic([{ feature: 'anchor_clear_rate', op: '==', value: 50, window: 10 }])).side).toBe(1);
    expect(decide(now, prior, ruleLogic([{ feature: 'anchor_avg_attempts', op: '==', value: 1, window: 10 }])).side).toBe(1);
  });
});
