// 「数据 › 关卡」顶部：某一关官网数据的变化曲线（lightweight-charts）。
// 只画四个数：通关率、失败率、放弃率（右轴 %）和游玩次数（左轴）；「刷新」马上去官网取一次。
import { ColorType, createChart, CrosshairMode, LineSeries, type IChartApi, type UTCTimestamp } from 'lightweight-charts';
import { localTzOffset } from '../../domain/balance';
import { fmtTime } from '../../domain/format';
import { pvzRates, type PvzSnap } from '../../domain/pvz';
import { el } from '../dom';
import { tip } from '../tip';

const LINES = [
  { key: 'clear', label: '通关', color: '#2fcf8f' },
  { key: 'fail', label: '失败', color: '#ff5c61' },
  { key: 'abandon', label: '放弃', color: '#9b9ba5' },
] as const;
const PLAYS_COLOR = '#12a8e6';

export interface LevelChart {
  root: HTMLElement;
  /** 画某一关：snaps 是这一关的计数序列，[from, to] 是要看的时间段（秒） */
  show(title: string, snaps: readonly PvzSnap[], from: number, to: number): void;
  /** 点「刷新」时调用：去官网取一次，再用新数据调 show；失败返回原因 */
  onRefresh: (() => Promise<string | null>) | null;
}

/** 四个数：通关 / 失败 / 放弃率（各自的线色）和游玩 */
function valueSpans(snap: PvzSnap): HTMLElement[] {
  const r = pvzRates(snap);
  const out: HTMLElement[] = [];
  if (r) {
    for (const line of LINES) {
      const s = el('span', '', `${line.label} ${r[line.key].toFixed(1)}%`);
      s.style.color = line.color;
      out.push(s);
    }
  }
  const plays = el('span', '', `游玩 ${snap.plays.toLocaleString('zh-CN')}`);
  plays.style.color = PLAYS_COLOR;
  out.push(plays);
  return out;
}

export function createLevelChart(): LevelChart {
  const root = el('div', 'bli-bt-out');
  const title = el('div', 'bli-set-sub');
  const refreshBtn = el('button', 'bli-btn small', '刷新');
  const head = el('div', 'bli-sec-row');
  head.append(title, refreshBtn);
  const latest = el('div', 'bli-pvz-stats');
  const box = el('div', 'bli-level-chart');
  const empty = el('div', 'bli-set-hint');
  const credit = el('a', 'bli-asset-credit', 'Charts by TradingView Lightweight Charts™');
  credit.href = 'https://www.tradingview.com/';
  credit.target = '_blank';
  credit.rel = 'noopener noreferrer';
  root.append(head, latest, box, empty, credit);

  let chart: IChartApi | null = null;
  const api: LevelChart = {
    root,
    onRefresh: null,
    show(name, snaps, from, to) {
      const list = snaps.filter((x) => x.t >= from - 300 && x.t <= to);
      title.replaceChildren(
        `${name} 数据变化`,
        tip('官网的通关率、失败率、放弃率（右边刻度，%）和游玩次数（左边刻度）随时间的变化，光标停在哪里就显示那个时刻的四个数。跑盘模式下每 45 秒取一次，「刷新」马上取一次。'),
      );
      const last = list.at(-1);
      latest.replaceChildren(...(last ? valueSpans(last) : []));
      chart?.remove();
      chart = null;
      box.replaceChildren();
      const enough = list.length >= 2;
      box.hidden = !enough;
      credit.hidden = !enough;
      empty.textContent = enough ? '' : '数据点还不够：跑盘模式下每 45 秒取一次，或点「刷新」马上取一次。';
      if (!enough) return;

      chart = createChart(box, {
        autoSize: true,
        layout: { background: { type: ColorType.Solid, color: '#1f1f27' }, textColor: '#9b9ba5', fontSize: 11, attributionLogo: false },
        grid: { vertLines: { color: '#2a2a33' }, horzLines: { color: '#2a2a33' } },
        leftPriceScale: { visible: true, borderColor: '#34343e' },
        rightPriceScale: { borderColor: '#34343e' },
        timeScale: { borderColor: '#34343e', timeVisible: true, secondsVisible: false },
        crosshair: { mode: CrosshairMode.Normal },
        localization: { locale: 'zh-CN' },
      });
      const tz = localTzOffset();
      const rows = list.map((x) => ({ time: (x.t + tz) as UTCTimestamp, plays: x.plays, rates: pvzRates(x) }));
      for (const line of LINES) {
        const s = chart.addSeries(LineSeries, {
          color: line.color,
          lineWidth: 2,
          priceLineVisible: false,
          title: line.label,
          priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(1)}%` },
        });
        s.setData(rows.filter((x) => x.rates).map((x) => ({ time: x.time, value: x.rates![line.key] })));
      }
      const plays = chart.addSeries(LineSeries, {
        color: PLAYS_COLOR,
        lineWidth: 1,
        priceScaleId: 'left',
        priceLineVisible: false,
        title: '游玩',
        priceFormat: { type: 'custom', formatter: (v: number) => String(Math.round(v)) },
      });
      plays.setData(rows.map((x) => ({ time: x.time, value: x.plays })));
      chart.timeScale().fitContent();

      // 光标处的浮动提示：这个时刻的四个数
      const tooltip = el('div', 'bli-chart-tip');
      tooltip.hidden = true;
      box.appendChild(tooltip);
      const byTime = new Map(rows.map((x, i) => [x.time as number, list[i]!]));
      chart.subscribeCrosshairMove((param) => {
        const snap = param.time === undefined ? undefined : byTime.get(param.time as number);
        if (!snap || !param.point) {
          tooltip.hidden = true;
          return;
        }
        tooltip.replaceChildren(el('div', 'bli-chart-tip-time', fmtTime(snap.t).slice(5, 16)), ...valueSpans(snap));
        tooltip.hidden = false;
        // 放在光标右上方，靠边时翻到另一侧
        const w = tooltip.offsetWidth;
        const h = tooltip.offsetHeight;
        const x = param.point.x + 14 + w > box.clientWidth ? param.point.x - 14 - w : param.point.x + 14;
        const y = Math.max(4, Math.min(box.clientHeight - h - 4, param.point.y - h - 10));
        tooltip.style.left = `${Math.max(4, x)}px`;
        tooltip.style.top = `${y}px`;
      });
    },
  };

  refreshBtn.onclick = () => {
    if (!api.onRefresh) return;
    refreshBtn.disabled = true;
    refreshBtn.textContent = '刷新中…';
    void api.onRefresh().then((error) => {
      refreshBtn.disabled = false;
      refreshBtn.textContent = '刷新';
      if (error) empty.textContent = `刷新失败：${error}`;
    });
  };
  return api;
}
