// 预言卡片（仿 App）：题目、门票 / 倒计时 / 结算收益、能 VS 不能、人数条
import { fmtClock, fmtSigned } from '../domain/format';
import { fmtStake, type CoinMode } from '../domain/settings';
import { odds } from '../domain/stats';
import { ProphetStatus, STATUS_LABELS, type Prophet, type Side } from '../domain/types';
import { el } from './dom';

/** 选项上的 data-act，供面板事件委托识别 */
export const JOIN_ACT = 'join-prophet';

export function coinIcon(): HTMLElement {
  return el('span', 'bli-coin-icon');
}

/** 押 side 猜对时的预计收益（按当前人数估算） */
export function expectedGain(p: Pick<Prophet, 'ticket' | 'countA' | 'countB'>, side: Side): number {
  const { multA, multB } = odds(p.countA, p.countB);
  return Math.round(p.ticket * (side === 1 ? multA : multB));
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

function option(p: Prophet, side: Side, canBet: boolean): HTMLElement {
  const settled = p.status === ProphetStatus.Settled && p.correctAnswer > 0;
  const mine = p.myAnswer === side;
  const cls = ['bli-pc-opt', side === 1 ? 'left' : 'right'];
  if (canBet) cls.push('clickable');
  if (settled) cls.push(p.correctAnswer === side ? 'win' : 'lose');
  else if (mine) cls.push('chosen');
  if (mine) cls.push('mine');

  const box = el('div', cls.join(' '));
  box.appendChild(el('span', 'bli-pc-opt-text', side === 1 ? p.answerA || '能' : p.answerB || '不能'));
  if (mine && !settled) box.appendChild(el('span', 'bli-pc-opt-sub', `预言成功将得${expectedGain(p, side)}硬币`));
  if (canBet) {
    box.dataset.act = JOIN_ACT;
    box.dataset.prophetId = p.id;
    box.dataset.answer = String(side);
  }
  return box;
}

export interface CardExtra {
  /** 已结算预言的硬币变化（来自历史记录），未知时不显示 */
  gain?: number;
  /** 卡片顶部的小字（历史卡片：主播 · 时间） */
  meta?: string;
  /** 两边人数未知（旧历史记录）：不画人数条 */
  noBar?: boolean;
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
  opts.append(option(p, 1, canBet), el('span', 'bli-pc-vs', 'VS'), option(p, 2, canBet));

  card.append(head, opts);
  if (extra.noBar) return card;

  // 人数：上面一行左蓝右粉的数字和占比，下面一根细条按比例分两段（两段之间留缝）
  const a = p.countA;
  const b = p.countB;
  const lp = a + b > 0 ? Math.round((a / (a + b)) * 100) : 50;
  const nums = el('div', 'bli-pc-stake');
  const numL = el('span', 'bli-pc-num left');
  numL.append(el('b', '', fmtStake(a, p.ticket, coinMode)), el('small', '', ` ${lp}%`));
  const numR = el('span', 'bli-pc-num right');
  numR.append(el('small', '', `${100 - lp}% `), el('b', '', fmtStake(b, p.ticket, coinMode)));
  nums.append(numL, numR);
  const segL = el('div', 'bli-pc-seg left');
  segL.style.flexGrow = String(lp);
  const segR = el('div', 'bli-pc-seg right');
  segR.style.flexGrow = String(100 - lp);
  const bar = el('div', 'bli-pc-bar');
  bar.append(segL, segR);
  card.append(nums, bar);
  return card;
}

/** 刷新容器内所有倒计时 */
export function tickCountdowns(container: ParentNode): void {
  container.querySelectorAll<HTMLElement>('.bli-pc-deadline[data-deadline]').forEach((box) => {
    fillDeadline(box, { status: ProphetStatus.Ongoing, countDown: Number(box.dataset.deadline) });
  });
}
