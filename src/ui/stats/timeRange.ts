// 数据页共用的时间范围下拉：全部 / 今天 / 最近 7 天 / 最近 30 天 / 有数据的某一天
import { dayKey, dayLabel } from '../../domain/format';
import { el } from '../dom';

/** [from, to)，单位秒；null = 全部 */
export type TimeSpan = readonly [number, number] | null;

export interface TimeRange {
  select: HTMLSelectElement;
  /** 按有数据的时间（秒）重建「某一天」选项，保留当前选择（那天没数据了就回到全部） */
  setTimes(times: readonly number[]): void;
  span(): TimeSpan;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;

export function createTimeRange(initial = 'all'): TimeRange {
  const select = el('select', 'bli-select');
  let value = initial;
  let days: { key: string; from: number }[] = [];

  function setTimes(times: readonly number[]): void {
    // 今天已经有「今天」选项，单日只列更早的
    const today = dayKey(Date.now() / 1000);
    const seen = new Map<string, number>();
    for (const t of times) {
      const key = dayKey(t);
      if (key !== today && !seen.has(key)) seen.set(key, startOfDay(new Date(t * 1000)));
    }
    days = [...seen].map(([key, from]) => ({ key, from })).sort((a, b) => b.from - a.from);
    const opts: [string, string][] = [
      ['all', '全部时间'],
      ['today', '今天'],
      ['7d', '最近 7 天'],
      ['30d', '最近 30 天'],
      ...days.map((d): [string, string] => [`day:${d.key}`, dayLabel(d.from)]),
    ];
    if (!opts.some(([v]) => v === value)) value = 'all';
    select.replaceChildren(
      ...opts.map(([v, label]) => {
        const o = el('option', '', label);
        o.value = v;
        o.selected = v === value;
        return o;
      }),
    );
  }

  function span(): TimeSpan {
    const now = Date.now() / 1000;
    if (value === 'today') return [startOfDay(new Date()), Infinity];
    if (value === '7d') return [now - 7 * 86400, Infinity];
    if (value === '30d') return [now - 30 * 86400, Infinity];
    const day = days.find((d) => `day:${d.key}` === value);
    // 下一天零点（跨夏令时也对）
    if (day) return [day.from, startOfDay(new Date((day.from + 36 * 3600) * 1000))];
    return null;
  }

  select.addEventListener('change', () => (value = select.value));
  return { select, setTimes, span };
}

/** t（秒）在范围内 */
export const inSpan = (span: TimeSpan, t: number) => !span || (t >= span[0] && t < span[1]);
