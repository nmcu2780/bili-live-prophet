import { describe, expect, it } from 'vitest';
import { balanceSeries, clipSeries, mergeBalances, pendingStake, settleSnapshots, toCandles } from '../src/domain/balance';

const bet = (t: number, change: number, ticket = 10) => ({ t, change, ticket });

describe('balanceSeries', () => {
  it('没有快照：以当前余额为终点倒推，全部标为估算', () => {
    const pts = balanceSeries([], [bet(100, 5), bet(200, -10)], { t: 300, v: 1000 });
    expect(pts.map((p) => p.v)).toEqual([1005, 1010, 1000]);
    expect(pts.every((p) => p.estimated)).toBe(true);
  });

  it('有快照：快照之前倒推为估算，之后按快照校准（差额是预言以外的收支）', () => {
    const pts = balanceSeries(
      [
        { t: 150, v: 1000 },
        { t: 400, v: 1100 },
      ],
      [bet(100, 5), bet(200, 20), bet(300, -10)],
      null,
    );
    expect(pts.map((p) => [p.t, p.v, p.estimated])).toEqual([
      [100, 995, true], // 起点
      [100, 1000, true],
      [150, 1000, false],
      [200, 1020, false],
      [300, 1010, false],
      [400, 1100, false], // 校准：多出来的 90 是签到等收入
    ]);
  });
});

describe('下注时先扣门票：K 线只看结算后的余额', () => {
  it('在押门票：进行中和等待结算的、我参与过的题', () => {
    const p = (myAnswer: number, status: number, ticket: number) => ({ myAnswer, status, ticket });
    expect(pendingStake([p(1, 1, 10), p(2, 2, 50), p(0, 1, 30), p(1, 3, 100), p(1, 4, 20)])).toBe(60);
  });

  it('旧快照记在下注后、结算前：把在押门票加回去，K 线不凹', () => {
    // 1000 → 下注 A（门票 10）记到 990 → 再下注 B（门票 50）记到 940 → A 赢 +4（返还 14）、B 输 → 记到 954
    const snaps = [
      { t: 100, v: 1000 },
      { t: 110, v: 990 },
      { t: 120, v: 940 },
      { t: 300, v: 954 },
    ];
    const bets = [bet(200, 4, 10), bet(210, -50, 50)];
    expect(settleSnapshots(snaps, bets).map((s) => s.v)).toEqual([1000, 1000, 1000, 954]);
    expect(balanceSeries(snaps, bets, null).map((p) => p.v)).toEqual([1000, 1000, 1000, 1000, 1004, 954, 954]);
  });

  it('凑不成门票的差额（签到等其他收支）不当作在押', () => {
    const snaps = [
      { t: 100, v: 1000 },
      { t: 300, v: 1013 },
    ];
    expect(settleSnapshots(snaps, [bet(200, 5, 10)]).map((s) => s.v)).toEqual([1000, 1013]);
  });
});

describe('toCandles', () => {
  const pts = balanceSeries([], [bet(3600 * 1 + 10, 5), bet(3600 * 1 + 20, -20), bet(3600 * 3 + 5, 30)], {
    t: 3600 * 4,
    v: 1000,
  });

  it('按小时聚合：开盘接上一根收盘，空时段补横线不断档，一直补到 until；统计注数与门票', () => {
    const cs = toCandles(pts, '1h', 0, 3600 * 5 + 100);
    expect(cs.map((c) => [c.time, c.open, c.high, c.low, c.close, c.bets, c.stake])).toEqual([
      [3600, 985, 990, 970, 970, 2, 20],
      [2 * 3600, 970, 970, 970, 970, 0, 0],
      [3 * 3600, 970, 1000, 970, 1000, 1, 10],
      [4 * 3600, 1000, 1000, 1000, 1000, 0, 0],
      [5 * 3600, 1000, 1000, 1000, 1000, 0, 0],
    ]);
  });

  it('按天聚合按本地时区零点切分', () => {
    // 东八区：UTC 16:00 是本地次日 0 点
    const p = balanceSeries([], [bet(15 * 3600, 1), bet(17 * 3600, 1)], { t: 18 * 3600, v: 10 });
    expect(toCandles(p, '1d', 8 * 3600)).toHaveLength(2);
  });

  it('按场次：相隔超过一小时算新的一场', () => {
    expect(toCandles(pts, 'session', 0).map((c) => c.bets)).toEqual([2, 1]);
  });
});

describe('mergeBalances', () => {
  it('按时间去重升序；没有新内容返回原数组', () => {
    const a = [{ t: 1, v: 1 }];
    expect(mergeBalances(a, [])).toBe(a);
    expect(mergeBalances(a, [{ t: 0, v: 5 }, { t: 1, v: 2 }])).toEqual([
      { t: 0, v: 5 },
      { t: 1, v: 2 },
    ]);
  });
});

describe('分钟线与截取', () => {
  it('5 分钟线：空档补横线', () => {
    const p = balanceSeries([], [bet(0, 1), bet(900, 2)], { t: 900, v: 10 });
    expect(toCandles(p, '5m', 0, 900).map((c) => [c.time, c.close])).toEqual([
      [0, 8],
      [300, 8],
      [600, 8],
      [900, 10],
    ]);
  });

  it('clipSeries：窗口之前的余额折成窗口起点', () => {
    const p = balanceSeries([], [bet(100, 5), bet(200, 5), bet(300, 5)], { t: 400, v: 100 });
    const clipped = clipSeries(p, 250);
    expect(clipped.map((x) => [x.t, x.v])).toEqual([
      [250, 95],
      [300, 100],
    ]);
    expect(clipSeries(p, 500).map((x) => [x.t, x.v])).toEqual([[500, 100]]);
  });
});
