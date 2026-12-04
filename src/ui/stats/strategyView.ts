// 数据页「量化回测」：逻辑库的因子组合套到过去已结束的题上。
// 曲线图画哪几条由用户选（最多三条）：组合策略、任一信号因子单独、全押 A / B；横轴可按题目序号或按时间。
import type { Store } from '../../app/store';
import { fmtTime } from '../../domain/format';
import {
  backtest,
  FACTORS,
  runReport,
  soloLogic,
  strategyDecider,
  type BacktestResult,
  type BtItem,
  type LogicConfig,
} from '../../domain/logic';
import { el } from '../dom';
import { gainSpan, loadItems, pctText } from './aiLogic';
import { BLUE, compareTable, curveChart, GOLD, GREY, legend, PINK, statCell } from './btWidgets';
import { createTimeRange, inSpan } from './timeRange';

/** 曲线最多画几条，按选择顺序配色 */
const MAX_CURVES = 3;
const CURVE_COLORS = [PINK, BLUE, GOLD];

interface Candidate {
  key: string;
  name: string;
  run(items: readonly BtItem[], inRange: (it: BtItem) => boolean): BacktestResult;
}

/** 能画的曲线：组合策略、全押 A / B、每个信号因子单独（含没打开的） */
function candidates(logic: LogicConfig): Candidate[] {
  const solo = (id: string, name: string): Candidate => ({
    key: id,
    name: `只用「${name}」`,
    run: (items, inRange) => backtest(items, strategyDecider(soloLogic(logic, id)), inRange),
  });
  return [
    { key: 'strategy', name: '策略（组合）', run: (items, inRange) => backtest(items, strategyDecider(logic), inRange) },
    { key: 'allA', name: '全押 A', run: (items, inRange) => backtest(items, () => 1, inRange) },
    { key: 'allB', name: '全押 B', run: (items, inRange) => backtest(items, () => 2, inRange) },
    ...FACTORS.filter((f) => f.kind === 'signal').map((f) => solo(f.id, f.name)),
    ...logic.custom.map((f) => solo(f.id, f.name)),
  ];
}

export interface StrategyView {
  root: HTMLElement;
  show(): void;
}

export function createStrategyView(store: Store): StrategyView {
  const root = el('div', 'bli-bt-out');
  const anchorSel = el('select', 'bli-select');
  const range = createTimeRange();
  const controls = el('div', 'bli-bt-controls');
  controls.append(anchorSel, range.select);
  const out = el('div', 'bli-bt-out');
  root.append(
    el('div', 'bli-set-hint', '把逻辑库里打开的因子组合套到过去已结束的题上：假设每题都按策略押一张门票，看会赚还是亏。'),
    controls,
    out,
  );

  let items: BtItem[] = [];
  let picked = ['strategy', 'allA', 'allB'];
  let byTime = false;

  function run(): void {
    const logic = store.state.settings.logic;
    const anchor = anchorSel.value;
    const span = range.span();
    const inRange = (it: BtItem) => (!anchor || it.anchor === anchor) && inSpan(span, it.t);
    const rep = runReport(items, logic, inRange);
    const s = rep.strategy;
    if (!rep.allA.total) {
      out.replaceChildren(
        el('div', 'bli-set-hint', '这个范围里没有可回测的题：需要有两边人数、已结束的题。在设置里追踪直播间能记下每一道题（包括没参与的）。'),
      );
      return;
    }
    const stats = el('div', 'bli-bt-stats');
    stats.append(
      statCell('盈亏', gainSpan(s.pnl), '组合策略的成绩。每题押一张门票：猜对得「门票 × 对面人数 ÷ 己方人数」，猜错亏门票。'),
      statCell('胜率', pctText(s.wins, s.bets)),
      statCell('下注 / 题数', `${s.bets}/${s.total}`),
      statCell('收益率', s.staked ? `${(s.roi * 100).toFixed(1)}%` : '--', '盈亏 ÷ 投入的门票总数'),
      statCell('最大回撤', s.maxDrawdown ? `-${s.maxDrawdown}` : '0', '累计盈亏从最高点往下回落的最大幅度：中途最多会亏回去多少'),
    );

    // 曲线：选了哪几条画哪几条
    const all = candidates(logic);
    picked = picked.filter((k) => all.some((c) => c.key === k));
    const known = new Map<string, BacktestResult>([
      ['strategy', s],
      ['allA', rep.allA],
      ['allB', rep.allB],
      ...rep.factors.map((f): [string, BacktestResult] => [f.id, f.result]),
    ]);
    const lines = picked.map((key, i) => {
      const c = all.find((x) => x.key === key)!;
      const r = known.get(key) ?? c.run(items, inRange);
      // 每注一个点：按时间时横轴换成这一注的题目时间
      const curve = byTime ? r.curve.map(([, v], k): [number, number] => [r.trades[k]!.item.t, v]) : r.curve;
      return { name: c.name, color: CURVE_COLORS[i]!, curve };
    });

    const chips = el('div', 'bli-chips');
    for (const c of all) {
      const at = picked.indexOf(c.key);
      const chip = el('button', `bli-chip${at >= 0 ? ' active' : ''}`, c.name);
      if (at >= 0) chip.style.background = CURVE_COLORS[at]!;
      chip.disabled = at < 0 && picked.length >= MAX_CURVES;
      chip.onclick = () => {
        picked = at >= 0 ? picked.filter((k) => k !== c.key) : [...picked, c.key];
        run();
      };
      chips.appendChild(chip);
    }
    const axis = el('div', 'bli-seg');
    for (const [label, v] of [
      ['按题目', false],
      ['按时间', true],
    ] as const) {
      const b = el('button', `bli-seg-btn${byTime === v ? ' active' : ''}`, label);
      b.onclick = () => {
        byTime = v;
        run();
      };
      axis.appendChild(b);
    }
    const chartHead = el('div', 'bli-sec-row');
    chartHead.append(el('div', 'bli-set-sub', `曲线（选 ${picked.length} / ${MAX_CURVES}）`), axis);

    const table = compareTable([
      { name: '策略（组合）', r: s, color: PINK },
      ...rep.factors.map((f) => ({ name: `只用「${f.name}」`, r: f.result })),
      { name: '全押 A', r: rep.allA, color: BLUE },
      { name: '全押 B', r: rep.allB, color: GREY },
    ]);
    const trades = el('details', 'bli-guide');
    trades.appendChild(el('summary', '', `组合策略下注明细（最近 ${Math.min(50, s.trades.length)} 笔）`));
    for (const tr of s.trades.slice(-50).reverse()) {
      const row = el('div', 'bli-bt-trade');
      const info = el('div', 'bli-bt-trade-info');
      info.append(
        el('div', 'bli-bt-trade-q', tr.item.question || '预言'),
        el('div', 'bli-set-hint', `${tr.item.anchor} · ${fmtTime(tr.item.t)} · 押 ${tr.side === 1 ? 'A' : 'B'} · ${tr.item.a}:${tr.item.b}`),
      );
      row.append(info, gainSpan(tr.gain));
      trades.appendChild(row);
    }
    out.replaceChildren(
      stats,
      chartHead,
      chips,
      ...(lines.length
        ? [legend(lines.map((l) => [l.name, l.color] as const)), curveChart(lines, byTime)]
        : [el('div', 'bli-set-hint', '在上面选要画的策略（最多三条）')]),
      table,
      trades,
      el('div', 'bli-set-hint', '按封盘时的人数估算赔率，实际下注时人数还在变；样本少时结果偶然性很大。改因子在 AI 页的「预测逻辑库」里。'),
    );
  }

  anchorSel.onchange = run;
  range.select.addEventListener('change', run);

  return {
    root,
    show() {
      out.replaceChildren(el('div', 'bli-set-hint', '加载数据中…'));
      void loadItems(store.state).then((loaded) => {
        items = loaded.items;
        const prev = anchorSel.value;
        const anchors = [...new Set(items.map((i) => i.anchor))].filter(Boolean);
        const all = el('option', '', `全部主播（${items.length} 题）`);
        all.value = '';
        anchorSel.replaceChildren(
          all,
          ...anchors.map((a) => {
            const o = el('option', '', `${a}（${items.filter((i) => i.anchor === a).length} 题）`);
            o.value = a;
            return o;
          }),
        );
        anchorSel.value = anchors.includes(prev) ? prev : anchors.includes(store.state.anchorName) ? store.state.anchorName : '';
        range.setTimes(items.map((i) => i.t));
        run();
      });
    },
  };
}
