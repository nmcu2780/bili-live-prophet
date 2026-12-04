// 展板通用小部件
import { dayKey, dayLabel, fmtSigned, fmtTime } from '../../domain/format';
import { rowOutcome, type ProphetRow } from '../../domain/rows';
import { fmtStake, type CoinMode } from '../../domain/settings';
import { pct } from '../../domain/stats';
import { ProphetStatus } from '../../domain/types';
import { el } from '../dom';
import { stakeBar } from '../prophetCard';

function answerText(r: ProphetRow): string {
  if (r.status === ProphetStatus.Cancelled) return '已取消';
  if (r.status !== ProphetStatus.Settled || !r.correctAnswer) return '未公布';
  return r.correctAnswer === 1 ? r.answerA || '能' : r.answerB || '不能';
}

function rowCard(r: ProphetRow, opts: RowListOptions): HTMLElement {
  const line = (...parts: HTMLElement[]) => {
    const row = el('div', 'bli-hc-line');
    row.append(...parts);
    return row;
  };
  const label = (t: string, cls = '') => el('span', `bli-hc-label ${cls}`, t);
  const value = (t: string) => el('span', 'bli-hc-value', t);

  const head = el('div', 'bli-hc-head');
  head.append(el('div', 'bli-hc-q', r.question || '预言'), el('div', 'bli-hc-time', fmtTime(r.time)));
  const result = line(label('题目答案：'), value(answerText(r)));
  if (r.gain !== null) {
    const cls = r.gain > 0 ? ' pos' : r.gain < 0 ? ' neg' : '';
    result.append(label('硬币：', 'gap'), el('span', `bli-hc-coin${cls}`, fmtSigned(r.gain)));
  }
  const outcome = rowOutcome(r);
  const card = el('div', `bli-hcard${outcome ? ` ${outcome}` : ''}`);
  card.append(head, result);
  if (r.counts) {
    const { a, b } = r.counts;
    card.appendChild(stakeBar(a, b, { left: fmtStake(a, r.ticket, opts.coinMode), right: fmtStake(b, r.ticket, opts.coinMode) }));
  }
  if (opts.showMine && r.myAnswer) {
    card.appendChild(line(label('我的选择：'), value(r.myAnswer === 1 ? r.answerA || '能' : r.answerB || '不能')));
  }
  if (opts.showAnchor) card.appendChild(line(label('主播名称：'), value(r.anchorName || '未知主播')));
  return card;
}

export interface RowListOptions {
  showAnchor: boolean;
  /** 显示「我的选择」（直播间数据里有没参与的题，需要区分） */
  showMine: boolean;
  coinMode: CoinMode;
  empty: string;
}

/**
 * 预言卡片列表（仿 App「我的预言」）：按天插入日期分隔线；
 * 赚了的卡片绿色描边，亏了的红色描边。rows 需已按时间倒序。
 */
export function rowList(rows: readonly ProphetRow[], opts: RowListOptions): HTMLElement {
  const wrap = el('div', 'bli-history');
  if (!rows.length) {
    wrap.appendChild(el('div', 'bli-empty', opts.empty));
    return wrap;
  }
  let day = '';
  for (const r of rows) {
    const key = r.time ? dayKey(r.time) : '';
    if (key !== day || !wrap.childElementCount) {
      day = key;
      wrap.appendChild(el('div', 'bli-day', dayLabel(r.time)));
    }
    wrap.appendChild(rowCard(r, opts));
  }
  return wrap;
}

/** 左右两边的次数（左胜 / 右胜、押对 / 押错），和预言卡片的人数条同一个样式 */
export function winBar(left: number, right: number, leftLabel: string, rightLabel: string): HTMLElement {
  return stakeBar(left, right, { leftLabel, rightLabel, left: `${left}`, right: `${right}` });
}

/** 押对 / 押错比例条；无记录时显示空提示 */
export function winRateBar(total: number, wins: number, empty: string): HTMLElement {
  return total === 0 ? el('div', 'bli-empty', empty) : winBar(wins, total - wins, '押对', '押错');
}

/** 收益行：正收益绿色，负收益红色 */
export function gainRow(label: string, value: number): HTMLElement {
  const num = el('span', 'bli-gain-num', `${fmtSigned(value)} 硬币`);
  if (value > 0) num.classList.add('pos');
  else if (value < 0) num.classList.add('neg');
  const row = el('div', 'bli-gain-row');
  row.append(el('span', 'bli-gain-label', label), num);
  return row;
}

export const secTitle = (text: string) => el('div', 'bli-sec-title', text);
export const divider = () => el('div', 'bli-divider');
