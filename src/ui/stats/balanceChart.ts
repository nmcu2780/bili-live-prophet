// 展板「总数据」顶部：硬币余额 + K 线 / 折线（lightweight-charts，绿涨红跌）
// 图表实例常驻，展板重绘时只换数据，保留缩放位置；滚轮缩放、拖动平移、「复位」回到全部。
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineType,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { State, Store } from '../../app/store';
import {
  balanceSeries,
  pendingStake,
  clipSeries,
  localTzOffset,
  TF_WINDOW,
  TIMEFRAMES,
  toCandles,
  type SeriesPoint,
} from '../../domain/balance';
import { fmtSigned } from '../../domain/format';
import { settled, sumGain } from '../../domain/stats';
import { ProphetStatus } from '../../domain/types';
import { el } from '../dom';
import { tip } from '../tip';

const UP = '#2fcf8f';
const DOWN = '#ff5c61';
/** 估算（倒推）部分用的半透明色 */
const dim = (hex: string) => `${hex}73`;

export interface BalanceChart {
  root: HTMLElement;
  update(state: State): void;
}

/** 今天零点前最后一个点的余额；没有更早的点时用序列起点 */
function valueAtTodayStart(points: readonly SeriesPoint[], now = new Date()): number | null {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
  let v: number | null = points[0]?.v ?? null;
  for (const p of points) {
    if (p.t >= start) break;
    v = p.v;
  }
  return v;
}

const signedClass = (n: number) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');

export function createBalanceChart(store: Store): BalanceChart {
  const root = el('div', 'bli-asset');
  const balance = el('div', 'bli-asset-balance');
  const sub = el('div', 'bli-asset-sub');

  const tfBtns = TIMEFRAMES.map((t) => {
    const b = el('button', 'bli-tf-btn', t.label);
    b.onclick = () => store.set({ chartTf: t.value });
    return b;
  });
  const candleBtn = el('button', 'bli-tf-btn', 'K线');
  candleBtn.onclick = () => store.set({ chartMode: 'candle' });
  const lineBtn = el('button', 'bli-tf-btn', '折线');
  lineBtn.onclick = () => store.set({ chartMode: 'line' });
  const resetBtn = el('button', 'bli-tf-btn', '复位');
  resetBtn.title = '显示全部（滚轮缩放、拖动平移）';
  const toolbar = el('div', 'bli-tf');
  toolbar.append(...tfBtns, el('span', 'bli-tf-gap'), candleBtn, lineBtn, resetBtn);

  const box = el('div', 'bli-asset-chart');
  // 说明收进「?」：成交量口径、估算部分的含义、操作方式
  const help = tip('');
  const label = el('div', 'bli-asset-label');
  label.append('硬币余额', help);
  // TradingView 许可要求的署名与链接（图上不放 logo）
  const credit = el('a', 'bli-asset-credit', 'Charts by TradingView Lightweight Charts™');
  credit.href = 'https://www.tradingview.com/';
  credit.target = '_blank';
  credit.rel = 'noopener noreferrer';

  root.append(label, balance, sub, toolbar, box, credit);

  const chart: IChartApi = createChart(box, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: '#1f1f27' },
      textColor: '#9b9ba5',
      fontSize: 11,
      // 不显示图上的 TradingView 标志，署名放在图表下方（满足其许可的署名要求）
      attributionLogo: false,
    },
    grid: { vertLines: { color: '#2a2a33' }, horzLines: { color: '#2a2a33' } },
    rightPriceScale: { borderColor: '#34343e' },
    timeScale: { borderColor: '#34343e', timeVisible: true, secondsVisible: false },
    crosshair: { mode: CrosshairMode.Normal },
    localization: { locale: 'zh-CN', priceFormatter: (n: number) => String(Math.round(n)) },
  });
  const candles = chart.addSeries(CandlestickSeries, {
    upColor: UP,
    downColor: DOWN,
    wickUpColor: UP,
    wickDownColor: DOWN,
    borderVisible: false,
    priceLineVisible: false,
  });
  // K 线之间有间隙，平盘时段只是一段段短横；叠一条阶梯收盘线把它们连成连续的横线
  const closeLine = chart.addSeries(LineSeries, {
    color: 'rgba(232, 232, 236, 0.45)',
    lineWidth: 1,
    lineType: LineType.WithSteps,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  });
  const line = chart.addSeries(AreaSeries, {
    lineColor: UP,
    topColor: 'rgba(47, 207, 143, 0.35)',
    bottomColor: 'rgba(47, 207, 143, 0.02)',
    lineWidth: 2,
    lineType: LineType.WithSteps,
  });
  const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol' });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  // 价格区让出底部给成交量，K 线不压在成交量柱上
  chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.08, bottom: 0.22 } });
  resetBtn.onclick = () => chart.timeScale().fitContent();

  /** 换了时段就重新「显示全部」一次，之后保留用户的缩放 */
  let fittedTf: string | null = null;

  function update(state: State): void {
    TIMEFRAMES.forEach((t, i) => tfBtns[i]?.classList.toggle('active', t.value === state.chartTf));
    candleBtn.classList.toggle('active', state.chartMode === 'candle');
    lineBtn.classList.toggle('active', state.chartMode === 'line');

    const bets = settled(state.history)
      .filter((h) => h.publishTime && h.status === ProphetStatus.Settled)
      .map((h) => ({ t: h.publishTime, change: h.coinChange, ticket: h.ticket }));
    const nowSec = Math.floor(Date.now() / 1000);
    // K 线只看结算后的余额：在押的门票（下注时已扣、还没结算）还算在余额里
    const pending = pendingStake(state.prophets);
    const latest = state.coins !== null ? { t: nowSec, v: state.coins + pending } : null;
    const span = TF_WINDOW[state.chartTf];
    const all = balanceSeries(state.balances, bets, latest);
    const points = span ? clipSeries(all, nowSec - span) : all;

    // 上面的大数字是当前实际余额；今日涨跌按结算后的余额算
    const current = state.coins ?? all.at(-1)?.v ?? null;
    balance.textContent = current === null ? '--' : current.toLocaleString('zh-CN');
    const settledNow = latest?.v ?? all.at(-1)?.v ?? null;
    const startToday = valueAtTodayStart(all);
    const today = settledNow !== null && startToday !== null ? settledNow - startToday : 0;
    const total = sumGain(settled(state.history));
    const pctText = startToday ? ` (${today >= 0 ? '+' : ''}${((today / startToday) * 100).toFixed(1)}%)` : '';
    sub.replaceChildren(
      '今日 ',
      el('span', `bli-gain-text ${signedClass(today)}`, `${fmtSigned(today)}${pctText}`),
      ' · 预言总盈亏 ',
      el('span', `bli-gain-text ${signedClass(total)}`, fmtSigned(total)),
      ...(pending ? [` · 在押 ${pending}`] : []),
    );

    const tz = localTzOffset();
    const people = state.settings.coinMode === 'people';
    const list = toCandles(points, state.chartTf, tz, nowSec);
    candles.setData(
      list.map((c) => {
        const color = c.close >= c.open ? UP : DOWN;
        const shade = c.estimated ? dim(color) : color;
        return {
          time: (c.time + tz) as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          color: shade,
          wickColor: shade,
        };
      }),
    );
    closeLine.setData(list.map((c) => ({ time: (c.time + tz) as UTCTimestamp, value: c.close })));
    volume.setData(
      list.map((c) => ({
        time: (c.time + tz) as UTCTimestamp,
        value: people ? c.bets : c.stake,
        color: dim(c.close >= c.open ? UP : DOWN),
      })),
    );
    // 折线：同一秒只保留最后一个点（图表要求时间严格递增）
    const lineData: { time: UTCTimestamp; value: number }[] = [];
    for (const p of points) {
      const time = (p.t + tz) as UTCTimestamp;
      if (lineData.at(-1)?.time === time) lineData[lineData.length - 1]!.value = p.v;
      else lineData.push({ time, value: p.v });
    }
    line.setData(lineData);
    candles.applyOptions({ visible: state.chartMode === 'candle' });
    closeLine.applyOptions({ visible: state.chartMode === 'candle' });
    line.applyOptions({ visible: state.chartMode === 'line' });

    const volumeText = `下方柱子是成交量：${people ? '注数' : '门票硬币'}（跟设置里的硬币计数制度）。`;
    const estimateText = points.some((p) => p.estimated)
      ? '浅色 K 线是按预言收益倒推的估算（不含签到、任务等收入），从第一次记录到余额起以实际余额为准。'
      : '';
    const windowText = span ? `这一档只显示最近 ${span / 86400} 天。` : '';
    help.dataset.tip = `${volumeText}${estimateText}没有交易的时段是一条横线。${windowText}滚轮缩放、拖动平移，「复位」显示全部。`;
    // 图表刚挂上时宽度可能还是 0，等有了尺寸再「显示全部」；换时段时也重新显示全部，之后保留用户的缩放
    if (fittedTf !== state.chartTf && list.length) {
      const tf = state.chartTf;
      requestAnimationFrame(() => {
        if (fittedTf === tf || !box.clientWidth) return;
        chart.timeScale().fitContent();
        fittedTf = tf;
      });
    }
  }

  return { root, update };
}
