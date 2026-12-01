// 展板「回测」页：策略回测（逻辑库的因子组合套到历史题目上）和 AI 模拟盘（AI 的模拟单 / 实盘单结算后的成绩）
import { isPaperKey, loadPaper, onStorageChanged } from '../../app/storage';
import type { State, Store } from '../../app/store';
import { fmtTime } from '../../domain/format';
import { factorName, rangeFilter, runReport, type BacktestResult, type BtItem } from '../../domain/logic';
import { summarizePaper, type PaperBet, type PaperSummary } from '../../domain/paper';
import { el } from '../dom';
import { tip } from '../tip';
import { gainSpan, loadItems, pctText } from './aiLogic';

export interface BacktestTab {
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
function curveChart(series: { curve: [number, number][]; color: string; dash?: boolean }[]): SVGSVGElement {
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

function statCell(label: string, value: HTMLElement | string, help?: string): HTMLElement {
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


function legend(items: readonly (readonly [string, string])[]): HTMLElement {
  const box = el('div', 'bli-bt-legend');
  for (const [name, color] of items) {
    const i = el('span', '', name);
    i.style.setProperty('--c', color);
    box.appendChild(i);
  }
  return box;
}

const PINK = '#ff6699';
const BLUE = '#12a8e6';
const GREY = '#9b9ba5';
const GOLD = '#e0b25a';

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

// ---------- AI 模拟盘 ----------

const STATUS_TEXT: Record<PaperBet['status'], string> = {
  open: '等待结算',
  won: '猜对',
  lost: '猜错',
  cancelled: '已取消',
  expired: '没等到结果',
  skip: '跳过',
};

function paperStats(s: PaperSummary): HTMLElement {
  const stats = el('div', 'bli-bt-stats');
  stats.append(
    statCell('盈亏', gainSpan(s.pnl), '题目结算后按最终人数算：猜对得「门票 × 对面人数 ÷ 己方人数」，猜错亏门票。'),
    statCell('胜率', pctText(s.wins, s.bets)),
    statCell('已结算', String(s.bets), `另有 ${s.open} 笔等待结算、${s.skips} 题 AI 选择跳过`),
    statCell('收益率', s.staked ? `${(s.roi * 100).toFixed(1)}%` : '--', '盈亏 ÷ 投入的门票总数'),
    statCell('最大回撤', s.maxDrawdown ? `-${s.maxDrawdown}` : '0', '累计盈亏从最高点往下回落的最大幅度'),
  );
  return stats;
}

function paperRow(b: PaperBet, store: Store): HTMLElement {
  const row = el('div', 'bli-paper-row');
  const top = el('div', 'bli-set-row');
  const q = el('div', 'bli-bt-trade-q', b.question || '预言');
  const right = el('span', `bli-paper-status ${b.status}`);
  if (b.status === 'won' || b.status === 'lost') right.appendChild(gainSpan(b.gain ?? 0));
  else right.textContent = STATUS_TEXT[b.status];
  top.append(q, right);
  const sideText = b.side ? `押 ${b.side === 1 ? `A（${b.answerA || '能'}）` : `B（${b.answerB || '不能'}）`}` : '跳过';
  const result = b.result ? ` · 结果 ${b.result === 1 ? 'A' : 'B'}` : '';
  const tags = [b.real ? '实盘' : '模拟', b.auto ? '自动' : ''].filter(Boolean).join('·');
  const meta = el(
    'div',
    'bli-set-hint',
    `${tags} · ${b.anchorName} · ${fmtTime(b.at)} · ${sideText}${result} · 下注时 ${b.countsAtBet.a}:${b.countsAtBet.b}${
      b.finalCounts ? ` → ${b.finalCounts.a}:${b.finalCounts.b}` : ''
    }`,
  );
  row.append(top, meta);
  if (b.factors.length) {
    const chips = el('div', 'bli-paper-factors');
    for (const id of b.factors) chips.appendChild(el('span', 'bli-paper-factor', factorName(store.state.settings.logic, id)));
    row.appendChild(chips);
  }
  if (b.reason) row.appendChild(el('div', 'bli-paper-reason', b.reason));
  return row;
}

function paperSection(store: Store): { box: HTMLElement; refresh(): void } {
  const box = el('div', 'bli-bt-out');
  const out = el('div', 'bli-bt-out');
  const intro = el('div', 'bli-set-hint');
  intro.append(
    'AI 用模拟单下注（不花硬币），题目结算后按真实结果记盈亏。',
    tip('在 AI 页「权限」里打开「允许 AI 模拟下注」后，可以让 AI 在对话里模拟下注；再打开「自动模拟下注」，每出一道新题 AI 会自己选因子、分析、下模拟单（需要接入模型，会消耗 API 额度）。AI 真实下的注也记在这里，标为「实盘」。'),
  );
  box.append(intro, out);

  function refresh(): void {
    void loadPaper().then((list) => {
      if (!list.length) {
        out.replaceChildren(el('div', 'bli-set-hint', '还没有 AI 的单子。'));
        return;
      }
      const paper = summarizePaper(list, false);
      const real = summarizePaper(list, true);
      const filter = el('div', 'bli-chips');
      const listBox = el('div', 'bli-paper-list');
      const kinds = [
        { key: 'all', label: `全部（${list.length}）` },
        { key: 'paper', label: '模拟' },
        { key: 'real', label: '实盘' },
        { key: 'open', label: '等待结算' },
      ] as const;
      let pick: (typeof kinds)[number]['key'] = 'all';
      const chips = kinds.map((k) => {
        const c = el('button', 'bli-chip', k.label);
        c.onclick = () => {
          pick = k.key;
          renderList();
        };
        return c;
      });
      filter.append(...chips);
      const renderList = () => {
        chips.forEach((c, i) => c.classList.toggle('active', kinds[i]!.key === pick));
        const shown = list.filter((b) =>
          pick === 'paper' ? !b.real : pick === 'real' ? b.real : pick === 'open' ? b.status === 'open' : true,
        );
        listBox.replaceChildren(...shown.slice(0, 100).map((b) => paperRow(b, store)));
        if (!shown.length) listBox.appendChild(el('div', 'bli-set-hint', '没有。'));
      };
      renderList();
      out.replaceChildren(
        el('div', 'bli-set-sub', '模拟单'),
        paperStats(paper),
        // 还没有结算的单时不画空图
        ...(paper.bets || real.bets
          ? [
              legend([
                ['模拟', PINK],
                ['实盘', GOLD],
              ]),
              curveChart([
                { curve: real.curve, color: GOLD },
                { curve: paper.curve, color: PINK },
              ]),
            ]
          : []),
        ...(real.bets || real.open ? [el('div', 'bli-set-sub', 'AI 实盘'), paperStats(real)] : []),
        filter,
        listBox,
      );
    });
  }

  return { box, refresh };
}

// ---------- 页面 ----------

export function createBacktestTab(store: Store): BacktestTab {
  const root = el('div', 'bli-bt-tab');
  const seg = el('div', 'bli-seg');
  const strategyBtn = el('button', 'bli-seg-btn', '策略回测');
  const paperBtn = el('button', 'bli-seg-btn', 'AI 模拟盘');
  seg.append(strategyBtn, paperBtn);
  const body = el('div', 'bli-bt-out');
  root.append(seg, body);
  let mode: 'strategy' | 'paper' = 'strategy';
  const paper = paperSection(store);

  function render(): void {
    strategyBtn.classList.toggle('active', mode === 'strategy');
    paperBtn.classList.toggle('active', mode === 'paper');
    if (mode === 'strategy') body.replaceChildren(strategySection(store));
    else {
      body.replaceChildren(paper.box);
      paper.refresh();
    }
  }
  strategyBtn.onclick = () => {
    mode = 'strategy';
    render();
  };
  paperBtn.onclick = () => {
    mode = 'paper';
    render();
  };
  // 模拟单结算或新增时，正在看模拟盘就刷新
  onStorageChanged((keys) => {
    if (mode === 'paper' && root.isConnected && keys.some(isPaperKey)) paper.refresh();
  });

  return { root, show: render };
}
