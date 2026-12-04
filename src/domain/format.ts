const pad = (n: number) => String(n).padStart(2, '0');

/** 时间戳（秒）-> YYYY-MM-DD HH:mm:ss */
export function fmtTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 截止时间戳（秒）-> 剩余时间「mm:ss」，超过一小时「h:mm:ss」；已截止返回 '' */
export function fmtClock(ts: number, nowMs: number = Date.now()): string {
  const s = Math.floor((ts * 1000 - nowMs) / 1000);
  if (!ts || s <= 0) return '';
  const h = Math.floor(s / 3600);
  const mmss = `${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return h > 0 ? `${h}:${mmss}` : mmss;
}

/** 硬币变化：+N / -N / 0 */
export const fmtSigned = (n: number) => (n > 0 ? `+${n}` : String(n));

/** 人数：一万以上显示「1.4w」 */
export function fmtCount(n: number): string {
  if (n < 10_000) return String(n);
  return `${Number((n / 10_000).toFixed(1))}w`;
}

/** 本地日期键 YYYY-MM-DD，用于按天分组 */
export function dayKey(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const WEEKDAYS = '日一二三四五六';

/** 分隔线上的日期：今天 / 昨天 / 11月28日 周五（跨年时带年份） */
export function dayLabel(ts: number, now: Date = new Date()): string {
  if (!ts) return '时间未知';
  const d = new Date(ts * 1000);
  const key = dayKey(ts);
  const nowSec = Math.floor(now.getTime() / 1000);
  if (key === dayKey(nowSec)) return '今天';
  if (key === dayKey(nowSec - 86400)) return '昨天';
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}年`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日 周${WEEKDAYS[d.getDay()]}`;
}
/** 存储占用 */
export const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;
