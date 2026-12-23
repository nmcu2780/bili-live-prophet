// 纯统计函数：不读全局状态，时间相关函数可注入 now
import { ProphetStatus, type HistoryRecord, type Outcome } from './types';

/** 时间戳（秒）是否为今天（本地时区） */
export function isToday(ts: number, now: Date = new Date()): boolean {
  if (!ts) return false;
  const d = new Date(ts * 1000);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function settled<T extends Outcome>(records: readonly T[]): T[] {
  return records.filter((x) => x.status === ProphetStatus.Settled);
}

/** 是否押对 */
export function isWin(h: Outcome): boolean {
  return h.myAnswer > 0 && h.correctAnswer > 0 && h.myAnswer === h.correctAnswer;
}

export function pct(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

export interface WinRate {
  total: number;
  wins: number;
  rate: number;
}

/** 已参与且已出结果的记录的胜率 */
export function groupWinRate(records: readonly Outcome[]): WinRate {
  const participated = records.filter((h) => h.myAnswer > 0 && h.correctAnswer > 0);
  const wins = participated.filter(isWin).length;
  return { total: participated.length, wins, rate: pct(wins, participated.length) };
}

export function sumGain(records: readonly Pick<HistoryRecord, 'coinChange'>[]): number {
  return records.reduce((s, h) => s + (h.coinChange || 0), 0);
}

/** 按主播名分组，组按胜率降序 */
export function groupByAnchor(records: readonly HistoryRecord[]): { name: string; records: HistoryRecord[] }[] {
  const byName = new Map<string, HistoryRecord[]>();
  for (const h of records) {
    const name = h.anchorName || '未知主播';
    const list = byName.get(name);
    if (list) list.push(h);
    else byName.set(name, [h]);
  }
  return [...byName]
    .map(([name, list]) => ({ name, records: list, rate: groupWinRate(list).rate }))
    .sort((a, b) => b.rate - a.rate)
    .map(({ name, records: list }) => ({ name, records: list }));
}

/** 押左 / 押右的赔率（按人数估算） */
export function odds(countA: number, countB: number): { multA: number; multB: number } {
  return { multA: countB / (countA + 1), multB: countA / (countB + 1) };
}

/**
 * 押 side 猜对额外得的硬币：门票 × 对面人数 ÷（己方人数 + 1），B 站向下取整
 * （对过实际收益：门票 10、99 : 265 押不能得 3，不是四舍五入的 4）。
 */
export function winGain(ticket: number, countA: number, countB: number, side: 1 | 2): number {
  const [own, other] = side === 1 ? [countA, countB] : [countB, countA];
  // 加一点余量，免得 2.9999999 这样的浮点误差少算 1
  return Math.floor((ticket * other) / (own + 1) + 1e-9);
}

/**
 * 封盘后（人数不再变）押 side 猜对得多少：门票 × 对面人数 ÷ 己方人数，向下取整；没人押这边时为 0。
 * 用 459 注真实赢单核对过，全部一致。
 */
export function closedGain(ticket: number, countA: number, countB: number, side: 1 | 2): number {
  const [own, other] = side === 1 ? [countA, countB] : [countB, countA];
  return own ? Math.floor((ticket * other) / own + 1e-9) : 0;
}

export interface PlayerTitle {
  title: string;
  comment: string;
  /** 不足 20 局时显示进度 */
  progress?: number;
}

export const TITLE_MIN_GAMES = 20;

/** 根据战绩评定称号 */
export function calcTitle(total: number, wins: number, gain: number): PlayerTitle {
  if (total < TITLE_MIN_GAMES) {
    return { title: '新手', comment: '先去多打几场再来看看吧。', progress: total };
  }
  const rate = (wins / total) * 100;
  if (rate >= 95) return { title: '赌神', comment: '你无敌了，这么玩谁玩得过你啊。' };
  if (rate >= 80) return { title: '赌怪', comment: '我们一般只会用两个字形容这种人，【土块】' };
  if (rate >= 50) {
    return gain > 0
      ? { title: '高手', comment: '玩这么多场还能赢，看来你很勇哦' }
      : { title: '混子', comment: '蹭局势拿到不少胜率，那收益怎么办呢？' };
  }
  if (rate >= 20) {
    return gain > 0
      ? { title: '赔率厨', comment: '老老实实下注，很枯燥吧。' }
      : { title: '赌徒', comment: '还好你是在这里玩硬币……' };
  }
  return { title: '韭菜', comment: '天台风好冷……' };
}
