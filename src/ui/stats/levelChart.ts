// 「数据 › 关卡」顶部：某一关官网计数的变化曲线（lightweight-charts，两个窗格共用时间轴）
// 上：通关率——最近 5 分钟（实线，虚线是 95% 范围）和开打以来（金色）；下：每分钟新增几局（灰）、其中通关几局（绿）。
import {
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { localTzOffset } from '../../domain/balance';
import { pvzSeries, type PvzSnap } from '../../domain/pvz';
import { el } from '../dom';
import { tip } from '../tip';

const GREEN = '#2fcf8f';
const GOLD = '#e0b25a';
const GREY = 'rgba(155, 155, 165, 0.55)';

export interface LevelChart {
  root: HTMLElement;
  /** 画某一关：snaps 是这一关的计数序列，base 是开打前的计数，[from, to] 是要看的时间段（秒） */
  show(title: string, snaps: readonly PvzSnap[], base: PvzSnap | null, from: number, to: number): void;
}

export function createLevelChart(): LevelChart {
  const root = el('div', 'bli-bt-out');
  const head = el('div', 'bli-set-sub');
  const summary = el('div', 'bli-set-hint');
  const box = el('div', 'bli-level-chart');
  const empty = el('div', 'bli-set-hint');
  const credit = el('a', 'bli-asset-credit', 'Charts by TradingView Lightweight Charts™');
  credit.href = 'https://www.tradingview.com/';
  credit.target = '_blank';
  credit.rel = 'noopener noreferrer';
  root.append(head, summary, box, empty, credit);

  let chart: IChartApi | null = null;

  const options = {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: '#1f1f27' },
      textColor: '#9b9ba5',
      fontSize: 11,
      attributionLogo: false,
    },
    grid: { vertLines: { color: '#2a2a33' }, horzLines: { color: '#2a2a33' } },
    rightPriceScale: { borderColor: '#34343e' },
    timeScale: {
      borderColor: '#34343e',
      timeVisible: true,
      secondsVisible: false,
    },
    crosshair: { mode: CrosshairMode.Normal },
    localization: {
      locale: 'zh-CN',
      priceFormatter: (n: number) => n.toFixed(1),
    },
  };

  return {
    root,
    show(title, snaps, base, from, to) {
      const list = snaps.filter((x) => x.t >= from - 300 && x.t <= to);
      const points = pvzSeries(list, base);
      head.replaceChildren(
        `${title} 关卡数据变化`,
        tip(
          '官网计数是累计的，只会涨；这里画的是变化。上图：最近 5 分钟新增的局里通关的比例（白线，上下虚线是 95% 可能范围，局数少时范围很宽）和主播开打以来新增局的通关率（金线）。下图：每分钟新增几局（灰柱）、其中通关几局（绿柱），能看出观众跟打的热度。跑盘模式下每 45 秒取一次数。',
        ),
      );
      chart?.remove();
      chart = null;
      if (points.length < 2) {
        box.hidden = true;
        credit.hidden = true;
        summary.textContent = '';
        empty.textContent = '这一关还没有足够的计数：在「跑盘」模式下，插件每 45 秒取一次官网数据，攒几分钟就能画出来。';
        return;
      }
      box.hidden = false;
      credit.hidden = false;
      empty.textContent = '';
      chart = createChart(box, options);
      const tz = localTzOffset();
      const T = (t: number) => (t + tz) as UTCTimestamp;
      const pct = (v: number) => Math.round(v * 1000) / 10;

      const recent = chart.addSeries(LineSeries, {
        color: '#e8e8ec',
        lineWidth: 2,
        priceLineVisible: false,
        title: '近5分钟',
      });
      const lo = chart.addSeries(LineSeries, {
        color: 'rgba(232,232,236,0.4)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      const hi = chart.addSeries(LineSeries, {
        color: 'rgba(232,232,236,0.4)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      const since = chart.addSeries(LineSeries, {
        color: GOLD,
        lineWidth: 2,
        priceLineVisible: false,
        title: '开打以来',
      });
      const games = chart.addSeries(HistogramSeries, { color: GREY, priceLineVisible: false, title: '局/分' }, 1);
      const clears = chart.addSeries(HistogramSeries, { color: GREEN, priceLineVisible: false, title: '通关/分' }, 1);

      const withRecent = points.filter((p) => p.recent);
      recent.setData(withRecent.map((p) => ({ time: T(p.t), value: pct(p.recent!.rate) })));
      lo.setData(withRecent.map((p) => ({ time: T(p.t), value: pct(p.recent!.lo) })));
      hi.setData(withRecent.map((p) => ({ time: T(p.t), value: pct(p.recent!.hi) })));
      since.setData(points.filter((p) => p.sinceBase !== null).map((p) => ({ time: T(p.t), value: pct(p.sinceBase!) })));
      games.setData(
        points.map((p) => ({
          time: T(p.t),
          value: Math.round(p.gamesPerMin * 10) / 10,
        })),
      );
      clears.setData(
        points.map((p) => ({
          time: T(p.t),
          value: Math.round(p.clearsPerMin * 10) / 10,
        })),
      );
      chart.panes()[1]?.setHeight(90);
      chart.timeScale().fitContent();

      const last = points.at(-1)!;
      const first = list[0]!;
      const end = list.at(-1)!;
      const dGames = end.completions + end.failures + end.abandons - (first.completions + first.failures + first.abandons);
      summary.textContent = [
        `${Math.round((end.t - first.t) / 60)} 分钟新增 ${dGames} 局、通关 ${end.completions - first.completions} 局`,
        last.recent ? `最近 5 分钟通关 ${pct(last.recent.rate)}%（${pct(last.recent.lo)}–${pct(last.recent.hi)}%）` : '',
        last.sinceBase !== null ? `开打以来 ${pct(last.sinceBase)}%` : '',
      ]
        .filter(Boolean)
        .join(' · ');
    },
  };
}
