// 展板「数据」页：策略回测（逻辑库的因子组合套到历史题目上，和全押 A / 全押 B 对比）
import type { State, Store } from '../../app/store';
import { fmtTime } from '../../domain/format';
import { rangeFilter, runReport, type BacktestResult, type BtItem } from '../../domain/logic';
import { el } from '../dom';
import { tip } from '../tip';
import { gainSpan, loadItems, pctText } from './aiLogic';

export interface DataTab {
  root: HTMLElement;
  /** 切到这一页时调用：重新读数据 */
  show(state: State): void;
}

// ---------- 模拟预测（回测） ----------

const PERIODS = [
  { days: 0, label: '全部' },
  { days: 30, label: '30 天' },
  { days: 7, label: '7 天' },
  { days: 1, label: '24 小时' },
];

/** 累计盈亏曲线：策略实线，全押 A / B 虚线对照；横轴是题目序号（直播之间的时间空档不占地方） */
export function curveChart(series: { curve: [number, number][]; color: string; dash?: boolean }[]): SVGSVGElement {
  const W = 360;
  const H = 150;
  const PAD = 6;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'bli-bt-chart');
  const pts = series.flatMap((s) => s.curve);
  if (!pts.length) return svg;
  const t1 = Math.max(...pts.map((p) => p[0]));
  const v0 = Math.min(0, ...pts.map((p) => p[1]));
  const v1 = Math.max(0, ...pts.map((p) => p[1]));
  const x = (t: number) => PAD + (t / (t1 || 1)) * (W - 2 * PAD);
  const y = (v: number) => PAD + (1 - (v - v0) / (v1 - v0 || 1)) * (H - 2 * PAD);
  const zero = document.createElementNS(NS, 'line');
  for (const [k, v] of Object.entries({ x1: PAD, x2: W - PAD, y1: y(0), y2: y(0) })) zero.setAttribute(k, String(v));
  zero.setAttribute('class', 'bli-bt-zero');
  svg.appendChild(zero);
  for (const s of series) {
    if (!s.curve.length) continue;
    // 阶梯线：从 0 开始，每注跳一次
    let d = `M${x(0).toFixed(1)},${y(0).toFixed(1)}`;
    for (const [t, v] of s.curve) d += ` H${x(t).toFixed(1)} V${y(v).toFixed(1)}`;
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', s.color);
    path.setAttribute('stroke-width', s.dash ? '1' : '1.8');
    if (s.dash) path.setAttribute('stroke-dasharray', '4 3');
    svg.appendChild(path);
  }
  return svg;
}

export function statCell(label: string, value: HTMLElement | string, help?: string): HTMLElement {
  const c = el('div', 'bli-bt-stat');
  const v = el('div', 'bli-bt-stat-v');
  v.append(value);
  const l = el('div', 'bli-bt-stat-l', label);
  if (help) l.appendChild(tip(help));
  c.append(v, l);
  return c;
}

function compareTable(rows: { name: string; r: BacktestResult; color?: string }[]): HTMLElement {
  const t = el('table', 'bli-bt-table');
  const head = el('tr');
  for (const h of ['策略', '下注', '胜率', '盈亏', '收益率']) head.appendChild(el('th', '', h));
  t.appendChild(head);
  for (const { name, r, color } of rows) {
    const tr = el('tr');
    const n = el('td', '', name);
    if (color) n.style.borderLeft = `3px solid ${color}`;
    const gain = el('td');
    gain.appendChild(gainSpan(r.pnl));
    tr.append(
      n,
      el('td', '', `${r.bets}/${r.total}`),
      el('td', '', pctText(r.wins, r.bets)),
      gain,
      el('td', '', r.staked ? `${(r.roi * 100).toFixed(1)}%` : '--'),
    );
    t.appendChild(tr);
  }
  return t;
}


export function legend(items: readonly (readonly [string, string])[]): HTMLElement {
  const box = el('div', 'bli-bt-legend');
  for (const [name, color] of items) {
    const i = el('span', '', name);
    i.style.setProperty('--c', color);
    box.appendChild(i);
  }
  return box;
}

export const PINK = '#ff6699';
export const BLUE = '#12a8e6';
export const GREY = '#9b9ba5';
export const GOLD = '#e0b25a';

// ---------- 策略回测 ----------

function strategySection(store: Store): HTMLElement {
  const box = el('div', 'bli-bt-out');
  const anchorSel = el('select', 'bli-select');
  const periodSel = el('select', 'bli-select');
  for (const p of PERIODS) {
    const o = el('option', '', p.label);
    o.value = String(p.days);
    periodSel.appendChild(o);
  }
  const controls = el('div', 'bli-bt-controls');
  controls.append(anchorSel, periodSel);
  const out = el('div', 'bli-bt-out');
  box.append(
    el('div', 'bli-set-hint', '把逻辑库里打开的因子组合套到过去已结束的题上：假设每题都按策略押一张门票，看会赚还是亏。'),
    controls,
    out,
  );
  let items: BtItem[] = [];

  function run(): void {
    const logic = store.state.settings.logic;
    const filter = rangeFilter(anchorSel.value, Number(periodSel.value), Math.floor(Date.now() / 1000));
    const rep = runReport(items, logic, filter);
    const s = rep.strategy;
    if (!rep.allA.total) {
      out.replaceChildren(
        el('div', 'bli-set-hint', '这个范围里没有可回测的题：需要有两边人数、已结束的题。在设置里追踪直播间能记下每一道题（包括没参与的）。'),
      );
      return;
    }
    const stats = el('div', 'bli-bt-stats');
    stats.append(
      statCell('盈亏', gainSpan(s.pnl), '每题押一张门票。猜对得「门票 × 对面人数 ÷ 己方人数」，猜错亏门票。'),
      statCell('胜率', pctText(s.wins, s.bets)),
      statCell('下注 / 题数', `${s.bets}/${s.total}`),
      statCell('收益率', s.staked ? `${(s.roi * 100).toFixed(1)}%` : '--', '盈亏 ÷ 投入的门票总数'),
      statCell('最大回撤', s.maxDrawdown ? `-${s.maxDrawdown}` : '0', '累计盈亏从最高点往下回落的最大幅度：中途最多会亏回去多少'),
    );
    const chart = curveChart([
      { curve: rep.allA.curve, color: BLUE, dash: true },
      { curve: rep.allB.curve, color: GREY, dash: true },
      { curve: s.curve, color: PINK },
    ]);
    const table = compareTable([
      { name: '策略（组合）', r: s, color: PINK },
      ...rep.factors.map((f) => ({ name: `只用「${f.name}」`, r: f.result })),
      { name: '全押 A', r: rep.allA, color: BLUE },
      { name: '全押 B', r: rep.allB, color: GREY },
    ]);
    const trades = el('details', 'bli-guide');
    trades.appendChild(el('summary', '', `下注明细（最近 ${Math.min(50, s.trades.length)} 笔）`));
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
      legend([
        ['策略', PINK],
        ['全押 A', BLUE],
        ['全押 B', GREY],
      ]),
      chart,
      table,
      trades,
      el('div', 'bli-set-hint', '按封盘时的人数估算赔率，实际下注时人数还在变；样本少时结果偶然性很大。改因子在 AI 页的「预测逻辑库」里。'),
    );
  }

  anchorSel.onchange = run;
  periodSel.onchange = run;
  out.appendChild(el('div', 'bli-set-hint', '加载数据中…'));
  void loadItems(store.state).then((loaded) => {
    items = loaded;
    const anchors = [...new Set(items.map((i) => i.anchor))].filter(Boolean);
    const all = el('option', '', `全部主播（${items.length} 题）`);
    all.value = '';
    anchorSel.appendChild(all);
    for (const a of anchors) {
      const o = el('option', '', `${a}（${items.filter((i) => i.anchor === a).length} 题）`);
      o.value = a;
      anchorSel.appendChild(o);
    }
    if (anchors.includes(store.state.anchorName)) anchorSel.value = store.state.anchorName;
    run();
  });
  return box;
}

export function createDataTab(store: Store): DataTab {
  const root = el('div', 'bli-bt-tab');
  return {
    root,
    show() {
      root.replaceChildren(el('div', 'bli-set-sub', '策略回测'), strategySection(store));
    },
  };
}
