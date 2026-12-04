// AI 页「模拟盘」：顶部是成绩，下面是 AI 的每一单——和主页预言卡片同一个样子（简略版，带人数条），
// 人数条下面是 AI 依据的因子和理由。可以按天、按模拟 / 实盘筛选。
import type { State } from '../../app/store';
import { dayKey, dayLabel, fmtTime } from '../../domain/format';
import { factorName } from '../../domain/logic';
import { summarizePaper, type PaperBet } from '../../domain/paper';
import { el } from '../dom';
import { coinIcon, stakeBar } from '../prophetCard';
import { tip } from '../tip';
import { gainSpan, pctText } from './aiLogic';
import { curveChart, GOLD, legend, PINK, statCell } from './btWidgets';

export interface PaperView {
  root: HTMLElement;
  update(state: State): void;
}

const STATUS_TEXT: Record<PaperBet['status'], string> = {
  open: '等待结算',
  won: '猜对',
  lost: '猜错',
  cancelled: '已取消',
  expired: '没等到结果',
  skip: '跳过',
};

type Kind = 'all' | 'paper' | 'real';

/** 简略版预言卡片：题目、AI 选的一边（结算后标对错）、人数条、因子和理由 */
function paperCard(b: PaperBet, state: State): HTMLElement {
  const card = el('div', 'bli-pcard compact');
  const tags = [b.real ? '实盘' : '模拟', b.auto ? '自动' : ''].filter(Boolean).join(' · ');
  card.appendChild(el('div', 'bli-pc-meta', `${b.anchorName} · ${fmtTime(b.at)} · ${tags}`));

  const side = el('div', 'bli-pc-side');
  if (b.status === 'won' || b.status === 'lost') {
    const g = el('div', `bli-pc-gain${(b.gain ?? 0) > 0 ? ' pos' : (b.gain ?? 0) < 0 ? ' neg' : ''}`);
    g.append(coinIcon(), gainSpan(b.gain ?? 0));
    side.appendChild(g);
  } else {
    side.appendChild(el('div', 'bli-pc-deadline', STATUS_TEXT[b.status]));
  }
  side.prepend(el('div', 'bli-pc-ticket', `门票 ${b.ticket}`));
  const head = el('div', 'bli-pc-head');
  head.append(el('div', 'bli-pc-q', b.question || '预言'), side);

  const opts = el('div', 'bli-pc-opts');
  const opt = (s: 1 | 2) => {
    const cls = ['bli-pc-opt', s === 1 ? 'left' : 'right'];
    if (b.result) cls.push(b.result === s ? 'win' : 'lose');
    else if (b.side === s) cls.push('chosen');
    if (b.side === s) cls.push('mine');
    const box = el('div', cls.join(' '));
    box.appendChild(el('span', 'bli-pc-opt-text', s === 1 ? b.answerA || '能' : b.answerB || '不能'));
    if (b.side === s) box.appendChild(el('span', 'bli-pc-ai-tag', 'AI'));
    return box;
  };
  opts.append(opt(1), el('span', 'bli-pc-vs', 'VS'), opt(2));
  card.append(head, opts);

  // 人数：结算后用最终人数，否则用下单时的人数
  const c = b.finalCounts ?? b.countsAtBet;
  card.appendChild(stakeBar(c.a, c.b));
  if (b.finalCounts) {
    card.appendChild(el('div', 'bli-set-hint', `下单时 ${b.countsAtBet.a} : ${b.countsAtBet.b} → 封盘 ${c.a} : ${c.b}`));
  }

  // AI 的逻辑
  const why = el('div', 'bli-paper-why');
  if (b.factors.length) {
    const chips = el('div', 'bli-paper-factors');
    for (const id of b.factors) chips.appendChild(el('span', 'bli-paper-factor', factorName(state.settings.logic, id)));
    why.appendChild(chips);
  }
  if (b.reason) why.appendChild(el('div', 'bli-paper-reason', b.reason));
  if (why.childElementCount) card.appendChild(why);
  return card;
}

export function createPaperView(): PaperView {
  const root = el('div', 'bli-bt-out');
  const intro = el('div', 'bli-set-hint');
  intro.append(
    'AI 用模拟单下注（不花硬币），题目结算后按真实结果记盈亏。',
    tip(
      '在「权限」里打开「允许 AI 模拟下注」后，可以让 AI 在对话里模拟下注；再打开「自动模拟下注」，每出一道新题 AI 会自己选因子、分析、下模拟单（需要接入模型，会消耗 API 额度）。MCP 接入的 AI 工具也能下模拟单。AI 真实下的注也记在这里，标为「实盘」。',
    ),
  );
  const daySel = el('select', 'bli-select');
  const kindSel = el('select', 'bli-select');
  for (const [v, label] of [
    ['all', '模拟 + 实盘'],
    ['paper', '只看模拟'],
    ['real', '只看实盘'],
  ] as const) {
    const o = el('option', '', label);
    o.value = v;
    kindSel.appendChild(o);
  }
  const controls = el('div', 'bli-bt-controls');
  controls.append(daySel, kindSel);
  const out = el('div', 'bli-bt-out');
  root.append(intro, controls, out);

  let last: State | null = null;
  // 选中的日期（dayKey），空 = 全部；新的一天默认看今天
  let day = '';
  let dayTouched = false;

  function render(): void {
    const state = last;
    if (!state) return;
    const list = state.paper;
    // 日期选项：有单子的每一天，最新在前
    const days = [...new Set(list.map((b) => dayKey(b.at)))];
    if (!dayTouched) day = days.includes(dayKey(Date.now() / 1000)) ? dayKey(Date.now() / 1000) : '';
    daySel.replaceChildren(
      ...['', ...days].map((d) => {
        const o = el('option', '', d ? `${dayLabel(list.find((b) => dayKey(b.at) === d)!.at)}（${list.filter((b) => dayKey(b.at) === d).length} 单）` : `全部日期（${list.length} 单）`);
        o.value = d;
        o.selected = d === day;
        return o;
      }),
    );
    const kind = kindSel.value as Kind;
    const shown = list.filter(
      (b) => (!day || dayKey(b.at) === day) && (kind === 'all' || (kind === 'real') === b.real),
    );
    if (!shown.length) {
      out.replaceChildren(el('div', 'bli-empty', list.length ? '这一天没有 AI 的单子' : '还没有 AI 的单子'));
      return;
    }
    const sum = summarizePaper(shown);
    const stats = el('div', 'bli-bt-stats');
    stats.append(
      statCell('盈亏', gainSpan(sum.pnl), '题目结算后按最终人数算：猜对得「门票 × 对面人数 ÷ 己方人数」，猜错亏门票。'),
      statCell('胜率', pctText(sum.wins, sum.bets)),
      statCell('已结算', String(sum.bets), `另有 ${sum.open} 单等待结算、${sum.skips} 题 AI 选择跳过`),
      statCell('收益率', sum.staked ? `${(sum.roi * 100).toFixed(1)}%` : '--', '盈亏 ÷ 投入的门票总数'),
      statCell('最大回撤', sum.maxDrawdown ? `-${sum.maxDrawdown}` : '0', '累计盈亏从最高点往下回落的最大幅度'),
    );
    const nodes: HTMLElement[] = [stats];
    if (sum.bets) {
      const real = shown.filter((b) => b.real);
      const paper = shown.filter((b) => !b.real);
      nodes.push(
        legend([
          ['模拟', PINK],
          ['实盘', GOLD],
        ]),
        curveChart([
          { curve: summarizePaper(real).curve, color: GOLD },
          { curve: summarizePaper(paper).curve, color: PINK },
        ]) as unknown as HTMLElement,
      );
    }
    const cards = el('div', 'bli-paper-list');
    cards.append(...shown.slice(0, 100).map((b) => paperCard(b, state)));
    nodes.push(cards);
    out.replaceChildren(...nodes);
  }

  daySel.onchange = () => {
    day = daySel.value;
    dayTouched = true;
    render();
  };
  kindSel.onchange = render;

  return {
    root,
    update(state) {
      if (last && state.paper === last.paper && state.settings === last.settings) return;
      last = state;
      render();
    },
  };
}
