// AI 模拟盘：AI「下注」但不花硬币，题目结算后按真实结果算盈亏，看 AI 实盘跑得怎么样。
// AI 真实下注（place_bet）也记一笔，标成 real，方便和模拟单放在一起比较。
import { betGain } from './logic';
import { ProphetStatus, type Prophet, type Side } from './types';

export type PaperStatus = 'open' | 'won' | 'lost' | 'cancelled' | 'expired' | 'skip';

export interface PaperBet {
  /** 预言 id（一道题只记一笔） */
  id: string;
  /** true = AI 用真硬币下的注 */
  real: boolean;
  /** true = 自动模拟（新题出现时 AI 自己决定的） */
  auto: boolean;
  anchorUid: number;
  roomId: number;
  anchorName: string;
  question: string;
  answerA: string;
  answerB: string;
  ticket: number;
  /** 0 = AI 决定这题不下注 */
  side: Side | 0;
  /** AI 依据的因子 id（内置或自定义） */
  factors: string[];
  reason: string;
  /** 下注时间（秒）与当时两边人数 */
  at: number;
  countsAtBet: { a: number; b: number };
  status: PaperStatus;
  /** 最后看到的人数（结算时用来算赔率） */
  finalCounts?: { a: number; b: number };
  result?: Side;
  gain?: number;
  settledAt?: number;
}

/** 超过这么久还没看到结果就作废（题目可能已被接口移除） */
export const PAPER_EXPIRE_SEC = 12 * 3600;

/** 用最新拉到的题目更新未结算的单；返回有变化的 */
export function settlePaper(open: readonly PaperBet[], prophets: readonly Prophet[], nowSec: number): PaperBet[] {
  const byId = new Map(prophets.map((p) => [p.id, p]));
  const changed: PaperBet[] = [];
  for (const b of open) {
    if (b.status !== 'open') continue;
    const p = byId.get(b.id);
    if (!p) {
      if (nowSec - b.at > PAPER_EXPIRE_SEC) changed.push({ ...b, status: 'expired', settledAt: nowSec });
      continue;
    }
    const counts = { a: p.countA, b: p.countB };
    if (p.status === ProphetStatus.Cancelled) {
      changed.push({ ...b, status: 'cancelled', finalCounts: counts, gain: 0, settledAt: nowSec });
    } else if (p.status === ProphetStatus.Settled && (p.correctAnswer === 1 || p.correctAnswer === 2) && b.side) {
      const gain = betGain({ id: b.id, t: b.at, anchor: b.anchorName, question: b.question, ticket: b.ticket, ...counts, result: p.correctAnswer }, b.side);
      changed.push({
        ...b,
        status: p.correctAnswer === b.side ? 'won' : 'lost',
        finalCounts: counts,
        result: p.correctAnswer,
        gain,
        settledAt: nowSec,
      });
    } else if (b.finalCounts?.a !== counts.a || b.finalCounts?.b !== counts.b) {
      changed.push({ ...b, finalCounts: counts });
    }
  }
  return changed;
}

/** 已结算猜对的单按最终人数重算收益（以前按四舍五入记的，B 站是向下取整）；返回改了的 */
export function fixGains(bets: readonly PaperBet[]): PaperBet[] {
  const out: PaperBet[] = [];
  for (const b of bets) {
    if (b.status !== 'won' || !b.side || !b.finalCounts || !b.result) continue;
    const c = b.finalCounts;
    const gain = betGain({ id: b.id, t: b.at, anchor: b.anchorName, question: b.question, ticket: b.ticket, ...c, result: b.result }, b.side);
    if (gain !== b.gain) out.push({ ...b, gain });
  }
  return out;
}

export interface PaperSummary {
  bets: number;
  wins: number;
  open: number;
  skips: number;
  staked: number;
  pnl: number;
  roi: number;
  maxDrawdown: number;
  /** [第几笔已结算的单, 累计盈亏] */
  curve: [number, number][];
}

/** 已结算单的汇总（按结算时间顺序）；real 为 undefined 时不区分真假 */
export function summarizePaper(list: readonly PaperBet[], real?: boolean): PaperSummary {
  const mine = list.filter((b) => real === undefined || b.real === real);
  const done = mine
    .filter((b) => b.status === 'won' || b.status === 'lost')
    .sort((x, y) => (x.settledAt ?? 0) - (y.settledAt ?? 0));
  let pnl = 0;
  let peak = 0;
  let maxDrawdown = 0;
  const curve: [number, number][] = [];
  done.forEach((b, i) => {
    pnl += b.gain ?? 0;
    peak = Math.max(peak, pnl);
    maxDrawdown = Math.max(maxDrawdown, peak - pnl);
    curve.push([i + 1, pnl]);
  });
  const staked = done.reduce((s, b) => s + b.ticket, 0);
  return {
    bets: done.length,
    wins: done.filter((b) => b.status === 'won').length,
    open: mine.filter((b) => b.status === 'open').length,
    skips: mine.filter((b) => b.status === 'skip').length,
    staked,
    pnl,
    roi: staked ? pnl / staked : 0,
    maxDrawdown,
    curve,
  };
}
