// 展板「总数据」顶部：硬币余额 + 余额折线（lightweight-charts，绿涨红跌）
// 图表实例常驻，展板重绘时只换数据，保留缩放位置；滚轮缩放、拖动平移、「复位」回到全部。
import { AreaSeries, ColorType, createChart, CrosshairMode, LineType, type IChartApi, type UTCTimestamp } from 'lightweight-charts';
import type { State, Store } from '../../app/store';
import { balanceSeries, CHART_RANGES, clipSeries, localTzOffset, pendingStake, type SeriesPoint } from '../../domain/balance';
import { fmtSigned } from '../../domain/format';
import { settled, sumGain } from '../../domain/stats';
import { ProphetStatus } from '../../domain/types';
import { el } from '../dom';
import { tip } from '../tip';

const UP = '#2fcf8f';
const DOWN = '#ff5c61';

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

  const rangeBtns = CHART_RANGES.map((r) => {
    const b = el('button', 'bli-tf-btn', r.label);
    b.onclick = () => store.set({ chartRange: r.value });
    return b;
  });
  const resetBtn = el('button', 'bli-tf-btn', '复位');
  resetBtn.title = '显示全部（滚轮缩放、拖动平移）';
  const toolbar = el('div', 'bli-tf');
  toolbar.append(...rangeBtns, el('span', 'bli-tf-gap'), resetBtn);

  const box = el('div', 'bli-asset-chart');
  // 说明收进「?」：估算部分的含义、操作方式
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
  const line = chart.addSeries(AreaSeries, {
    lineColor: UP,
    topColor: 'rgba(47, 207, 143, 0.35)',
    bottomColor: 'rgba(47, 207, 143, 0.02)',
    lineWidth: 2,
    lineType: LineType.WithSteps,
    priceLineVisible: false,
  });
  resetBtn.onclick = () => chart.timeScale().fitContent();

  /** 换了范围就重新「显示全部」一次，之后保留用户的缩放 */
  let fittedRange: string | null = null;

  function update(state: State): void {
    CHART_RANGES.forEach((r, i) => rangeBtns[i]?.classList.toggle('active', r.value === state.chartRange));

    const bets = settled(state.history)
      .filter((h) => h.publishTime && h.status === ProphetStatus.Settled)
      .map((h) => ({ t: h.publishTime, change: h.coinChange, ticket: h.ticket }));
    const nowSec = Math.floor(Date.now() / 1000);
    // K 线只看结算后的余额：在押的门票（下注时已扣、还没结算）还算在余额里
    const pending = pendingStake(state.prophets);
    const latest = state.coins !== null ? { t: nowSec, v: state.coins + pending } : null;
    const all = balanceSeries(state.balances, bets, latest);
    const range = CHART_RANGES.find((r) => r.value === state.chartRange) ?? CHART_RANGES[0]!;
    const from = range.from(new Date());
    const points = from ? clipSeries(all, from) : all;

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
    // 同一秒只保留最后一个点（图表要求时间严格递增）；最后延伸到现在
    const lineData: { time: UTCTimestamp; value: number }[] = [];
    const push = (t: number, v: number) => {
      const time = (t + tz) as UTCTimestamp;
      if (lineData.at(-1)?.time === time) lineData[lineData.length - 1]!.value = v;
      else lineData.push({ time, value: v });
    };
    for (const p of points) push(p.t, p.v);
    const last = points.at(-1);
    if (last && last.t < nowSec) push(nowSec, settledNow ?? last.v);
    // 范围内总体涨了绿色、跌了红色
    const rise = lineData.length < 2 || lineData.at(-1)!.value >= lineData[0]!.value;
    line.applyOptions({
      lineColor: rise ? UP : DOWN,
      topColor: rise ? 'rgba(47, 207, 143, 0.35)' : 'rgba(255, 92, 97, 0.35)',
      bottomColor: rise ? 'rgba(47, 207, 143, 0.02)' : 'rgba(255, 92, 97, 0.02)',
    });
    line.setData(lineData);

    const estimateText = points.some((p) => p.estimated)
      ? '第一次记录到余额之前的部分是按预言收益倒推的估算（不含签到、任务等收入），之后以实际余额为准。'
      : '';
    help.dataset.tip = `只记结算后的余额：下注时先扣的门票在结算前仍算在余额里。${estimateText}滚轮缩放、拖动平移，「复位」显示全部。`;
    // 图表刚挂上时宽度可能还是 0，等有了尺寸再「显示全部」；换范围时也重新显示全部，之后保留用户的缩放
    if (fittedRange !== state.chartRange && lineData.length) {
      const r = state.chartRange;
      requestAnimationFrame(() => {
        if (fittedRange === r || !box.clientWidth) return;
        chart.timeScale().fitContent();
        fittedRange = r;
      });
    }
  }

  return { root, update };
}
