// 回测和模拟盘共用的小部件：累计盈亏曲线、统计格、对照表、图例
import { fmtTime } from '../../domain/format';
import type { BacktestResult } from '../../domain/logic';
import { el } from '../dom';
import { tip } from '../tip';
import { gainSpan, pctText } from './aiLogic';

export const PINK = '#ff6699';
export const BLUE = '#12a8e6';
export const GREY = '#9b9ba5';
export const GOLD = '#e0b25a';

export interface CurveSeries {
  /** [横轴, 累计盈亏]：横轴是题目序号，或时间（秒，time 模式） */
  curve: [number, number][];
  color: string;
  dash?: boolean;
}

/**
 * 累计盈亏阶梯线。默认横轴是题目序号（直播之间的空档不占地方）；
 * time 为真时横轴是真实时间，下面标出起止时间。
 */
export function curveChart(series: readonly CurveSeries[], time = false): HTMLElement {
  const W = 360;
  const H = 150;
  const PAD = 6;
  const NS = 'http://www.w3.org/2000/svg';
  const box = el('div', 'bli-bt-chart-box');
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'bli-bt-chart');
  box.appendChild(svg);
  const pts = series.flatMap((s) => s.curve);
  if (!pts.length) return box;
  const xs = pts.map((p) => p[0]);
  const t0 = time ? Math.min(...xs) : 0;
  const t1 = Math.max(...xs);
  const v0 = Math.min(0, ...pts.map((p) => p[1]));
  const v1 = Math.max(0, ...pts.map((p) => p[1]));
  const x = (t: number) => PAD + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * PAD);
  const y = (v: number) => PAD + (1 - (v - v0) / (v1 - v0 || 1)) * (H - 2 * PAD);
  const zero = document.createElementNS(NS, 'line');
  for (const [k, v] of Object.entries({ x1: PAD, x2: W - PAD, y1: y(0), y2: y(0) })) zero.setAttribute(k, String(v));
  zero.setAttribute('class', 'bli-bt-zero');
  svg.appendChild(zero);
  for (const s of series) {
    if (!s.curve.length) continue;
    // 阶梯线：从 0 开始，每注跳一次
    let d = `M${x(t0).toFixed(1)},${y(0).toFixed(1)}`;
    for (const [t, v] of s.curve) d += ` H${x(t).toFixed(1)} V${y(v).toFixed(1)}`;
    // 画到右端，几条线一样长
    d += ` H${x(t1).toFixed(1)}`;
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', s.color);
    path.setAttribute('stroke-width', s.dash ? '1' : '1.8');
    if (s.dash) path.setAttribute('stroke-dasharray', '4 3');
    svg.appendChild(path);
  }
  if (time) {
    const axis = el('div', 'bli-bt-axis');
    axis.append(el('span', '', fmtTime(t0)), el('span', '', fmtTime(t1)));
    box.appendChild(axis);
  }
  return box;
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

export function compareTable(rows: { name: string; r: BacktestResult; color?: string }[]): HTMLElement {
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
