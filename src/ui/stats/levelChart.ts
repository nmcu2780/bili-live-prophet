// 「数据 › 关卡」顶部：某一关官网数据的变化曲线（lightweight-charts）。
// 只画四个数：通关率、失败率、放弃率（右轴 %）和游玩次数（左轴）；「刷新」马上去官网取一次。
import { ColorType, createChart, CrosshairMode, LineSeries, type IChartApi, type UTCTimestamp } from 'lightweight-charts';
import { localTzOffset } from '../../domain/balance';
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
        tip('官网的通关率、失败率、放弃率（右边刻度，%）和游玩次数（左边刻度）随时间的变化。跑盘模式下每 45 秒取一次，「刷新」马上取一次。'),
      );
      const last = list.at(-1);
      const r = last ? pvzRates(last) : null;
      latest.replaceChildren(
        ...(last && r
          ? [
              el('span', '', `通关 ${r.clear.toFixed(1)}%`),
              el('span', '', `失败 ${r.fail.toFixed(1)}%`),
              el('span', '', `放弃 ${r.abandon.toFixed(1)}%`),
              el('span', '', `游玩 ${last.plays.toLocaleString('zh-CN')}`),
            ]
          : []),
      );
      chart?.remove();
      chart = null;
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
