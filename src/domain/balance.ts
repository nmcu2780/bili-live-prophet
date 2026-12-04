// 硬币余额走势与 K 线：纯函数
// 余额只在扩展记录时才知道（快照）；预言历史给出每一注的时间和硬币变化。
// 第一张快照之前的余额用预言收益倒推，标记为「估算」（签到、任务等预言以外的收入拿不到）。
// 下注时门票先扣、结算时才算输赢：K 线只看结算后的余额，在押的门票算作还在余额里。

/** 已下注、还没结算的门票（下注时已从余额里扣掉；结算或取消时才有结果） */
export function pendingStake(prophets: readonly { myAnswer: number; status: number; ticket: number }[]): number {
  // 1 = 进行中，2 = 等待结算
  return prophets.filter((p) => p.myAnswer > 0 && (p.status === 1 || p.status === 2)).reduce((s, p) => s + p.ticket, 0);
}

/** 下注到结算最多隔这么久（用来找某张快照之后结算的注） */
const PENDING_WINDOW = 3 * 3600;

/** tickets 里能否挑出几个加起来正好等于 target */
function subsetSum(tickets: readonly number[], target: number): boolean {
  if (target > 100_000) return false;
  const can = new Uint8Array(target + 1);
  can[0] = 1;
  for (const t of tickets) {
    if (t <= 0) continue;
    for (let s = target; s >= t; s--) if (can[s - t]) can[s] = 1;
  }
  return can[target] === 1;
}

/**
 * 旧快照记的是接口原始余额，下注后、结算前的快照少了在押门票，K 线上会凹下去一块。
 * 从后往前推每张快照当时在押多少：相邻两张快照的差 = 期间结算的收益 − 后一张在押 + 前一张在押。
 * 推出来的在押额必须正好是之后几小时内结算的某几注门票之和才采用（否则多半是签到等其他收支），不认就当没有在押。
 * 最后一张快照当作没有在押（新快照记录时已经把在押门票加回去了）。
 */
export function settleSnapshots(snaps: readonly BalancePoint[], bets: readonly BetEvent[]): BalancePoint[] {
  const out = snaps.map((s) => ({ ...s }));
  let pendingNext = 0;
  for (let i = snaps.length - 2; i >= 0; i--) {
    const a = snaps[i]!;
    const b = snaps[i + 1]!;
    const changes = bets.filter((x) => x.t > a.t && x.t <= b.t).reduce((s, x) => s + x.change, 0);
    const p = b.v - a.v - changes + pendingNext;
    const later = bets.filter((x) => x.t > a.t && x.t <= a.t + PENDING_WINDOW).map((x) => x.ticket);
    pendingNext = p > 0 && subsetSum(later, p) ? p : 0;
    out[i]!.v = a.v + pendingNext;
  }
  return out;
}

/** 余额快照：t 为秒级时间戳 */
export interface BalancePoint {
  t: number;
  v: number;
}

/** 一注的时间、硬币变化与门票 */
export interface BetEvent {
  t: number;
  change: number;
  ticket: number;
}

export interface SeriesPoint {
  t: number;
  v: number;
  /** 第一张快照之前，由预言收益倒推 */
  estimated: boolean;
  /** 这一点是一注（不是快照或起点） */
  bet: boolean;
  /** 一注的门票，用于成交量 */
  ticket: number;
}

/** 合并快照（按时间去重，升序）；b 没有新内容时返回 a 本身 */
export function mergeBalances(a: readonly BalancePoint[], b: readonly BalancePoint[]): BalancePoint[] {
  if (!b.length) return a as BalancePoint[];
  const byT = new Map(a.map((p) => [p.t, p]));
  for (const p of b) byT.set(p.t, p);
  return [...byT.values()].sort((x, y) => x.t - y.t);
}

/**
 * 合成余额序列（时间升序），第一个点是起点（第一件事发生前的余额）。
 * 有快照时：起点 = 第一张快照 − 它之前所有收益；之后遇到一注加上收益，遇到快照直接校准到快照值
 * （差额就是预言以外的收入或支出）。没有快照时以 latest（当前余额）为终点倒推，全部算估算。
 */
export function balanceSeries(
  snaps: readonly BalancePoint[],
  bets: readonly BetEvent[],
  latest: BalancePoint | null,
): SeriesPoint[] {
  const sortedSnaps = settleSnapshots(
    [...snaps].sort((a, b) => a.t - b.t),
    [...bets].sort((a, b) => a.t - b.t),
  );
  const anchor = sortedSnaps[0] ?? latest;
  if (!anchor) return [];
  const sorted = [...bets].sort((a, b) => a.t - b.t);
  const snapshotMode = sortedSnaps.length > 0;
  const before = sorted.filter((b) => !snapshotMode || b.t <= anchor.t).reduce((s, b) => s + b.change, 0);

  let v = anchor.v - before;
  const t0 = Math.min(sorted[0]?.t ?? anchor.t, anchor.t);
  const out: SeriesPoint[] = [{ t: t0, v, estimated: !snapshotMode || t0 < anchor.t, bet: false, ticket: 0 }];
  let bi = 0;
  let si = 0;
  while (bi < sorted.length || si < sortedSnaps.length) {
    const b = sorted[bi];
    const s = sortedSnaps[si];
    if (b && (!s || b.t <= s.t)) {
      v += b.change;
      out.push({ t: b.t, v, estimated: !snapshotMode || b.t <= anchor.t, bet: true, ticket: b.ticket });
      bi++;
    } else if (s) {
      v = s.v;
      out.push({ t: s.t, v, estimated: false, bet: false, ticket: 0 });
      si++;
    }
  }
  return out;
}

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | 'session';

export const TIMEFRAMES: { value: Timeframe; label: string }[] = [
  { value: '1m', label: '1分' },
  { value: '5m', label: '5分' },
  { value: '15m', label: '15分' },
  { value: '1h', label: '1时' },
  { value: '4h', label: '4时' },
  { value: '1d', label: '1天' },
  { value: 'session', label: '场次' },
];

/** 各时段长度（秒）；按场次不按固定长度切 */
const TF_SECONDS: Record<Exclude<Timeframe, 'session'>, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 4 * 3600,
  '1d': 86400,
};

/** 展板余额折线的时间范围；from 返回起点（秒），null = 全部 */
export type ChartRange = 'today' | '7d' | '30d' | 'all';

export const CHART_RANGES: { value: ChartRange; label: string; from: (now: Date) => number | null }[] = [
  { value: 'today', label: '今日', from: (now) => new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000 },
  { value: '7d', label: '7 天', from: (now) => Math.floor(now.getTime() / 1000) - 7 * 86400 },
  { value: '30d', label: '30 天', from: (now) => Math.floor(now.getTime() / 1000) - 30 * 86400 },
  { value: 'all', label: '全部', from: () => null },
];

/** 相邻两个点相隔超过这个时间算新的一场直播 */
export const SESSION_GAP = 3600;

/**
 * 只保留 from 之后的点；from 之前的余额折成 from 时刻的起点，保证第一根 K 线的开盘正确。
 * 序列整体都在 from 之后时原样返回。
 */
export function clipSeries(points: readonly SeriesPoint[], from: number): SeriesPoint[] {
  const firstIn = points.findIndex((p) => p.t >= from);
  if (firstIn === 0) return [...points];
  const before = firstIn === -1 ? points.at(-1) : points[firstIn - 1];
  if (!before) return [];
  const start: SeriesPoint = { t: from, v: before.v, estimated: before.estimated, bet: false, ticket: 0 };
  return [start, ...(firstIn === -1 ? [] : points.slice(firstIn))];
}

export interface Candle {
  /** 时段起点（秒）；按场次时是这一场的第一个点 */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** 注数 */
  bets: number;
  /** 门票合计 */
  stake: number;
  /** 整根都是估算出来的 */
  estimated: boolean;
}

/**
 * 按时段聚合成 K 线。tzOffset：本地时区相对 UTC 的秒数（东八区 28800），
 * 让「1 天」从本地零点开始。开盘 = 上一根的收盘（第一根是序列起点）。
 * 时间时段不断档：没有交易的时段补一根横线（开高低收都等于上一根收盘），一直补到 until 所在时段。
 * 按场次没有「空时段」，一场一根。
 */
export function toCandles(
  points: readonly SeriesPoint[],
  tf: Timeframe,
  tzOffset: number,
  until?: number,
): Candle[] {
  const size = tf === 'session' ? 0 : TF_SECONDS[tf];
  const bucketOf = (t: number) => Math.floor((t + tzOffset) / size) * size - tzOffset;
  const out: Candle[] = [];
  let cur: Candle | null = null;
  let lastT = -Infinity;
  /** 在 cur 之后补横线到 end（不含） */
  const fillTo = (end: number) => {
    while (cur && tf !== 'session' && cur.time + size < end) {
      const v = cur.close;
      cur = { time: cur.time + size, open: v, high: v, low: v, close: v, bets: 0, stake: 0, estimated: cur.estimated };
      out.push(cur);
    }
  };
  for (const p of points) {
    const bucket: number = tf === 'session' ? (cur && p.t - lastT <= SESSION_GAP ? cur.time : p.t) : bucketOf(p.t);
    if (!cur || bucket !== cur.time) {
      fillTo(bucket);
      const open: number = cur ? cur.close : p.v;
      cur = { time: bucket, open, high: open, low: open, close: open, bets: 0, stake: 0, estimated: p.estimated };
      out.push(cur);
    }
    cur.high = Math.max(cur.high, p.v);
    cur.low = Math.min(cur.low, p.v);
    cur.close = p.v;
    if (p.bet) {
      cur.bets++;
      cur.stake += p.ticket;
    }
    cur.estimated &&= p.estimated;
    lastT = p.t;
  }
  if (until !== undefined) fillTo(bucketOf(until) + size);
  return out;
}

/** 本地时区相对 UTC 的秒数 */
export const localTzOffset = (at: Date = new Date()) => -at.getTimezoneOffset() * 60;
