// 预言卡片（仿 App）：题目、门票 / 倒计时 / 结算收益、能 VS 不能、人数条
import { fmtClock, fmtSigned } from '../domain/format';
import { fmtStake, type CoinMode } from '../domain/settings';
import { closedGain, winGain } from '../domain/stats';
import { ProphetStatus, STATUS_LABELS, type Prophet, type Side } from '../domain/types';
import { el } from './dom';

/** 选项上的 data-act，供面板事件委托识别 */
export const JOIN_ACT = 'join-prophet';

export function coinIcon(): HTMLElement {
  return el('span', 'bli-coin-icon');
}

/** 已封盘：等待结算、已结束，或倒计时走完了 */
const isClosed = (p: Pick<Prophet, 'status' | 'countDown'>) =>
  p.status === ProphetStatus.Pending ||
  p.status === ProphetStatus.Settled ||
  (p.status === ProphetStatus.Ongoing && p.countDown > 0 && p.countDown * 1000 <= Date.now());

/** 押 side 猜对时的收益：封盘前按当前人数估算（还没下注时把自己算进去），封盘后是准数 */
export function expectedGain(p: Prophet, side: Side): number {
  const gain = isClosed(p) || p.myAnswer > 0 ? closedGain : winGain;
  return gain(p.ticket, p.countA, p.countB, side);
}

/** 截止栏：进行中显示倒计时（data-deadline 供每秒刷新），否则显示状态 */
function fillDeadline(box: HTMLElement, p: Pick<Prophet, 'status' | 'countDown'>): void {
  if (p.status !== ProphetStatus.Ongoing) {
    box.replaceChildren(STATUS_LABELS[p.status] ?? '状态未知');
    return;
  }
  const clock = p.countDown ? fmtClock(p.countDown) : '';
  box.replaceChildren(...(clock ? [el('b', 'bli-pc-clock', clock), ' 截止'] : ['已截止']));
}

/** 选项下面的小字：封盘后不管下没下注，两边的盈利都显示 */
function optionNote(p: Prophet, side: Side, myGain: number | undefined): string {
  if (p.status === ProphetStatus.Settled && p.correctAnswer > 0) {
    if (p.correctAnswer !== side) return p.ticket ? `输 -${p.ticket}` : '';
    if (p.myAnswer === side && myGain !== undefined) return `赢 +${myGain}`;
    return p.countA + p.countB > 0 ? `赢 +${expectedGain(p, side)}` : '';
  }
  if (isClosed(p)) return p.countA + p.countB > 0 ? `猜对 +${expectedGain(p, side)}` : '';
  return p.myAnswer === side && p.status === ProphetStatus.Ongoing ? `预言成功将得${expectedGain(p, side)}硬币` : '';
}

function option(p: Prophet, side: Side, canBet: boolean, aiSide: Side | 0 | undefined, myGain: number | undefined): HTMLElement {
  const settled = p.status === ProphetStatus.Settled && p.correctAnswer > 0;
  const mine = p.myAnswer === side;
  const cls = ['bli-pc-opt', side === 1 ? 'left' : 'right'];
  if (canBet) cls.push('clickable');
  if (settled) cls.push(p.correctAnswer === side ? 'win' : 'lose');
  else if (mine) cls.push('chosen');
  if (mine) cls.push('mine');

  const box = el('div', cls.join(' '));
  box.appendChild(el('span', 'bli-pc-opt-text', side === 1 ? p.answerA || '能' : p.answerB || '不能'));
  const note = optionNote(p, side, myGain);
  if (note) box.appendChild(el('span', 'bli-pc-opt-sub', note));
  // AI 选了这一边：角上的小标
  if (aiSide === side) box.appendChild(el('span', 'bli-pc-ai-tag', 'AI'));
  if (canBet) {
    box.dataset.act = JOIN_ACT;
    box.dataset.prophetId = p.id;
    box.dataset.answer = String(side);
  }
  return box;
}

/** AI 对这道题的选择（模拟盘或 AI 实盘单） */
export interface AiPick {
  /** 0 = AI 分析后跳过 */
  side: Side | 0;
  real: boolean;
  /** 已结算的盈亏（模拟盘结算后才有） */
  gain?: number;
}

export interface CardExtra {
  /** 已结算预言的硬币变化（来自历史记录），未知时不显示 */
  gain?: number;
  /** 卡片顶部的小字（历史卡片：主播 · 时间） */
  meta?: string;
  /** 两边人数未知（旧历史记录）：不画人数条 */
  noBar?: boolean;
  ai?: AiPick;
}

/**
 * 人数条：上面一行左蓝右粉的数字和占比，下面一根细条按比例分两段（两段之间留缝）。
 * 所有「左 vs 右」的数量都用它：投注人数、左胜 / 右胜、押对 / 押错。
 */
export function stakeBar(
  a: number,
  b: number,
  text: { left?: string; right?: string; leftLabel?: string; rightLabel?: string } = {},
): HTMLElement {
  const lp = a + b > 0 ? Math.round((a / (a + b)) * 100) : 50;
  const nums = el('div', 'bli-pc-stake');
  const numL = el('span', 'bli-pc-num left');
  if (text.leftLabel) numL.append(el('small', '', `${text.leftLabel} `));
  numL.append(el('b', '', text.left ?? String(a)), el('small', '', ` ${lp}%`));
  const numR = el('span', 'bli-pc-num right');
  numR.append(el('small', '', `${100 - lp}% `), el('b', '', text.right ?? String(b)));
  if (text.rightLabel) numR.append(el('small', '', ` ${text.rightLabel}`));
  nums.append(numL, numR);
  const segL = el('div', 'bli-pc-seg left');
  segL.style.flexGrow = String(lp);
  const segR = el('div', 'bli-pc-seg right');
  segR.style.flexGrow = String(100 - lp);
  const bar = el('div', 'bli-pc-bar');
  bar.append(segL, segR);
  const wrap = el('div', 'bli-stake');
  wrap.append(nums, bar);
  return wrap;
}

/** 卡片底部一行：AI 押了哪边、可能收益 / 结算输赢 */
function aiLine(p: Prophet, ai: AiPick): HTMLElement {
  const row = el('div', 'bli-pc-ai');
  const who = ai.real ? 'AI 实盘' : 'AI';
  if (!ai.side) {
    row.append(el('span', 'bli-pc-ai-who', who), '分析后跳过');
    return row;
  }
  const name = ai.side === 1 ? p.answerA || '能' : p.answerB || '不能';
  row.append(el('span', 'bli-pc-ai-who', who), `押 ${name}`);
  const settled = p.status === ProphetStatus.Settled && p.correctAnswer > 0;
  if (p.status === ProphetStatus.Cancelled) {
    row.append(' · 已取消');
  } else if (settled) {
    const gain = ai.gain ?? (p.correctAnswer === ai.side ? expectedGain(p, ai.side) : -p.ticket);
    const g = el('span', `bli-pc-ai-gain ${gain > 0 ? 'pos' : gain < 0 ? 'neg' : ''}`);
    g.append(coinIcon(), fmtSigned(gain));
    row.append(` · ${p.correctAnswer === ai.side ? '猜对' : '猜错'} `, g);
  } else {
    row.append(` · 猜对将得 ${expectedGain(p, ai.side)} 硬币`);
  }
  return row;
}

/** coinMode：人数条两端的计数方式 */
export function renderProphetCard(p: Prophet, coinMode: CoinMode, extra: CardExtra = {}): HTMLElement {
  const { gain } = extra;
  const card = el('div', 'bli-pcard');
  if (extra.meta) card.appendChild(el('div', 'bli-pc-meta', extra.meta));

  const side = el('div', 'bli-pc-side');
  if (p.status === ProphetStatus.Settled) {
    if (gain !== undefined) {
      const g = el('div', `bli-pc-gain${gain > 0 ? ' pos' : gain < 0 ? ' neg' : ''}`);
      g.append(coinIcon(), fmtSigned(gain));
      side.appendChild(g);
    }
  } else {
    const ticket = el('div', 'bli-pc-ticket');
    ticket.append('门票：', coinIcon(), ` ${p.ticket}`);
    const deadline = el('div', 'bli-pc-deadline');
    if (p.status === ProphetStatus.Ongoing && p.countDown) deadline.dataset.deadline = String(p.countDown);
    fillDeadline(deadline, p);
    side.append(ticket, deadline);
  }
  const head = el('div', 'bli-pc-head');
  head.append(el('div', 'bli-pc-q', p.question || '预言'), side);

  const canBet = p.status === ProphetStatus.Ongoing && p.myAnswer === 0;
  const opts = el('div', 'bli-pc-opts');
  opts.append(option(p, 1, canBet, extra.ai?.side, gain), el('span', 'bli-pc-vs', 'VS'), option(p, 2, canBet, extra.ai?.side, gain));

  card.append(head, opts);
  if (!extra.noBar) {
    card.appendChild(
      stakeBar(p.countA, p.countB, { left: fmtStake(p.countA, p.ticket, coinMode), right: fmtStake(p.countB, p.ticket, coinMode) }),
    );
  }
  if (extra.ai) card.appendChild(aiLine(p, extra.ai));
  return card;
}

/** 刷新容器内所有倒计时 */
export function tickCountdowns(container: ParentNode): void {
  container.querySelectorAll<HTMLElement>('.bli-pc-deadline[data-deadline]').forEach((box) => {
    fillDeadline(box, { status: ProphetStatus.Ongoing, countDown: Number(box.dataset.deadline) });
  });
}
