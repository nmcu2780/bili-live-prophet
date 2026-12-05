// 场景插件「PvZ 杂交版」：主播玩创意工坊关卡，用户手动填关卡号，
// 从官网 www.pvzhe.com 的关卡页取关卡数据（完成 / 失败 / 放弃、标签），每轮题目记下当时的关卡、第几次尝试和关卡数据。
// 官网计数是游戏上报的事件次数：一局结束报一个完成 / 失败 / 放弃；「游玩」是进入关卡的次数（一次进入可以连打好几局），
// 所以「局数」= 完成 + 失败 + 放弃。直播时观众会跟着打同一关，跑盘模式定时取数，看直播中新增的局里通关的比例。

/** 官网关卡数据 */
export interface PvzLevel {
  id: number;
  name: string;
  author: string;
  tags: string[];
  /** 地图（背景），如 FrontlawnNight */
  map: string;
  /** 胜利条件，如 Wave */
  finishMethod: string;
  plays: number;
  likes: number;
  dislikes: number;
  completions: number;
  failures: number;
  abandons: number;
  /** 取到数据的时间（秒） */
  fetchedAt: number;
}

/** 官网的四个计数 */
export type PvzCounts = Pick<PvzLevel, 'plays' | 'completions' | 'failures' | 'abandons'>;

/** 某一时刻的计数（t：秒） */
export interface PvzSnap extends PvzCounts {
  t: number;
}

/** 某个主播当前在打的关卡（用户填的） */
export interface PvzCurrent {
  level: number;
  /** 这一段（同一关卡、从第 1 次尝试算起）开始的时间（秒）；换关或「重置次数」时更新 */
  since: number;
  /** collect：填关卡号时取一次数据；run：直播中每隔一会儿重新取一次（跑实盘 / 模拟盘时用） */
  mode: 'collect' | 'run';
}

/** 一道题当时的关卡信息 */
export interface PvzTag {
  prophetId: string;
  anchorUid: number;
  level: number;
  /** 属于哪一段（PvzCurrent.since） */
  session: number;
  /** 这一段里第几次尝试（同一轮的两道题相同） */
  attempt: number;
  /** 题目开出的时间（秒） */
  t: number;
  /** 当时的关卡数据；没取到时为 null */
  info: Omit<PvzLevel, 'fetchedAt'> | null;
  /** 这一段开始时的计数（旧记录没有） */
  base?: PvzSnap;
  /** info 是什么时候取的（秒；旧记录没有） */
  infoAt?: number;
}

/** 局数 = 完成 + 失败 + 放弃 */
export const pvzGames = (c: Pick<PvzCounts, 'completions' | 'failures' | 'abandons'>) => c.completions + c.failures + c.abandons;

/** 全体玩家平均打几局出一次通关；还没人通关时为 null */
export function pvzGamesPerClear(c: Pick<PvzCounts, 'completions' | 'failures' | 'abandons'>): number | null {
  return c.completions ? pvzGames(c) / c.completions : null;
}

/** 比例 k/n 的 95% 置信区间（Wilson），用来表示样本少时比例有多不可靠 */
export function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** 直播中（开打后）新增的局：多少局、通关几局、通关率和 95% 范围（0–1）、每分钟几局 */
export interface PvzLive {
  games: number;
  clears: number;
  failures: number;
  abandons: number;
  rate: number | null;
  range: [number, number];
  minutes: number;
  perMin: number;
  /** 开打前的数和直播中的数合起来估计的每局通关率（0–1，加一平滑） */
  estimate: number;
}

export function pvzLive(base: PvzSnap, now: PvzCounts, nowSec: number): PvzLive {
  const clears = Math.max(0, now.completions - base.completions);
  const failures = Math.max(0, now.failures - base.failures);
  const abandons = Math.max(0, now.abandons - base.abandons);
  const games = clears + failures + abandons;
  const minutes = Math.max(0, (nowSec - base.t) / 60);
  return {
    games,
    clears,
    failures,
    abandons,
    rate: games ? clears / games : null,
    range: wilson(clears, games),
    minutes,
    perMin: minutes > 0 ? games / minutes : 0,
    estimate: (now.completions + 1) / (pvzGames(now) + 2),
  };
}

/** 同一轮（同时开的两道题）之间最多隔多久（秒）：一轮的两道题前后差几秒，快的时候两轮只隔一分钟 */
export const PVZ_ROUND_SEC = 30;

/** 这么久没开新题，就算主播已经不在打这一关了（下播、换游戏、忘了填新关卡号） */
export const PVZ_IDLE_SEC = 30 * 60;

/**
 * 一段里还算数的题和过期的题：从这一段开始（或上一道题）起超过 PVZ_IDLE_SEC 才开的题，
 * 连同之后的题都不属于这一段（这一关在那之前就已经结束了）。
 */
export function splitIdle<T extends Pick<PvzTag, 't'>>(tags: readonly T[], since: number): { valid: T[]; stale: T[] } {
  const sorted = [...tags].sort((a, b) => a.t - b.t);
  let last = since;
  for (const [i, t] of sorted.entries()) {
    if (t.t - last > PVZ_IDLE_SEC) return { valid: sorted.slice(0, i), stale: sorted.slice(i) };
    last = t.t;
  }
  return { valid: sorted, stale: [] };
}

/** 关卡页 */
export const pvzLevelUrl = (id: number) => `https://www.pvzhe.com/levels/${id}`;

/** 通关率 / 失败率 / 放弃率（%）：分母是完成 + 失败 + 放弃；还没人打过时为 null */
export function pvzRates(l: Pick<PvzLevel, 'completions' | 'failures' | 'abandons'>): {
  clear: number;
  fail: number;
  abandon: number;
} | null {
  const n = l.completions + l.failures + l.abandons;
  if (!n) return null;
  return { clear: (l.completions / n) * 100, fail: (l.failures / n) * 100, abandon: (l.abandons / n) * 100 };
}

// ---------- 解析关卡页 ----------
// 页面是 Nuxt 渲染的，数据在 <script id="__NUXT_DATA__"> 里，格式是 devalue：一个大数组，对象和数组里的值是指向数组下标的数字。

const SPECIAL: Record<number, unknown> = { [-1]: undefined, [-2]: null, [-3]: Number.NaN, [-4]: Infinity, [-5]: -Infinity, [-6]: -0 };
/** devalue 里包一层的类型标记：取里面那个值 */
const WRAPPERS: Record<string, true> = {
  Reactive: true,
  ShallowReactive: true,
  Ref: true,
  ShallowRef: true,
  EmptyRef: true,
  EmptyShallowRef: true,
  NuxtError: true,
};

function hydrate(table: readonly unknown[], index: number, depth = 0): unknown {
  if (index < 0) return SPECIAL[index];
  const v = table[index];
  if (depth > 20 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    if (typeof v[0] === 'string' && WRAPPERS[v[0]]) return typeof v[1] === 'number' ? hydrate(table, v[1], depth + 1) : undefined;
    if (typeof v[0] === 'string') return undefined;
    return v.map((i) => (typeof i === 'number' ? hydrate(table, i, depth + 1) : i));
  }
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).map(([k, i]) => [k, typeof i === 'number' ? hydrate(table, i, depth + 1) : i]),
  );
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** 从关卡页 HTML 里取出这个关卡的数据；找不到时返回 null */
export function parsePvzLevelPage(html: string, id: number, nowSec: number): PvzLevel | null {
  const m = /<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  let table: unknown;
  try {
    table = JSON.parse(m[1]!);
  } catch {
    return null;
  }
  if (!Array.isArray(table)) return null;
  for (const [index, v] of table.entries()) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const keys = v as Record<string, unknown>;
    if (typeof keys.id !== 'number' || typeof keys.stats !== 'number' || typeof keys.name !== 'number') continue;
    if (table[keys.id] !== id) continue;
    const o = hydrate(table, index) as Record<string, unknown>;
    const stats = (o.stats ?? {}) as Record<string, unknown>;
    const author = (o.author ?? {}) as Record<string, unknown>;
    return {
      id,
      name: str(o.name),
      author: str(author.username),
      tags: Array.isArray(o.tags) ? o.tags.filter((t): t is string => typeof t === 'string') : [],
      map: str(o.map),
      finishMethod: str(o.finishMethod),
      plays: num(stats.plays),
      likes: num(stats.likes),
      dislikes: num(stats.dislikes),
      completions: num(stats.completions),
      failures: num(stats.failures),
      abandons: num(stats.abandons),
      fetchedAt: nowSec,
    };
  }
  return null;
}

// ---------- 尝试次数 ----------

/** 按时间重新给一段里的题编号（第几次尝试）；返回编号变了的 */
export function renumberAttempts(tags: readonly PvzTag[]): PvzTag[] {
  const sorted = [...tags].sort((a, b) => a.t - b.t);
  const changed: PvzTag[] = [];
  let attempt = 0;
  let lastT = -Infinity;
  for (const t of sorted) {
    if (t.t - lastT > PVZ_ROUND_SEC) attempt++;
    lastT = t.t;
    if (t.attempt !== attempt) changed.push({ ...t, attempt });
  }
  return changed;
}

/**
 * 新开的一道题是这一段的第几次尝试：和这一段最近一道题相隔不超过 PVZ_ROUND_SEC 算同一轮（同一次），否则加 1。
 * tags 是这一段已记下的题。
 */
export function nextAttempt(tags: readonly Pick<PvzTag, 't' | 'attempt'>[], t: number): number {
  let last: Pick<PvzTag, 't' | 'attempt'> | null = null;
  for (const x of tags) if (x.t <= t && (!last || x.t > last.t)) last = x;
  if (!last) return 1;
  return t - last.t <= PVZ_ROUND_SEC ? last.attempt : last.attempt + 1;
}

/**
 * 主播打过的每一段的结局：一段结束（后面开了新的一段，或 PVZ_IDLE_SEC 没开新题）时，
 * 最后一轮开「能」算过关，开「不能」或没等到结果算放弃 / 换关。
 * results：题目 id → 结果（1 = 能，2 = 不能）。还在打的那段（最后一段、最近还在开题）结局为 null。
 */
export function pvzSessions(
  tags: readonly PvzTag[],
  results: ReadonlyMap<string, 1 | 2>,
  nowSec: number,
): { anchorUid: number; level: number; session: number; attempts: number; outcome: 'clear' | 'quit' | null; end: number }[] {
  const by = new Map<string, PvzTag[]>();
  for (const t of tags) {
    const k = `${t.anchorUid}:${t.session}`;
    const list = by.get(k);
    if (list) list.push(t);
    else by.set(k, [t]);
  }
  const out = [...by.values()].map((list) => {
    list.sort((a, b) => a.t - b.t);
    const last = list.at(-1)!;
    // 最后一轮的题里有结果的那道
    const lastRound = list.filter((x) => x.attempt === last.attempt);
    const r = lastRound.map((x) => results.get(x.prophetId)).find((x) => x !== undefined);
    return {
      anchorUid: last.anchorUid,
      level: last.level,
      session: last.session,
      attempts: last.attempt,
      outcome: r === 1 ? ('clear' as const) : ('quit' as const),
      end: last.t,
    };
  });
  out.sort((a, b) => a.session - b.session);
  // 每个主播最后一段、而且最近还在开题：还在打，没有结局
  const latest = new Map<number, number>();
  for (const s of out) latest.set(s.anchorUid, Math.max(latest.get(s.anchorUid) ?? 0, s.session));
  return out.map((s) =>
    latest.get(s.anchorUid) === s.session && nowSec - s.end <= PVZ_IDLE_SEC ? { ...s, outcome: null } : s,
  );
}

// ---------- 关卡计数的变化曲线 ----------

/** 曲线上的一个点（t：秒；率是 0–1） */
export interface PvzSeriesPoint {
  t: number;
  /** 和上一次取数之间：每分钟新增几局、其中通关几局 */
  gamesPerMin: number;
  clearsPerMin: number;
  /** 最近 window 秒内新增的局里通关的比例和 95% 范围；局数太少时为 null */
  recent: { rate: number; lo: number; hi: number; games: number } | null;
  /** 开打以来新增的局里通关的比例；还没有新增局时为 null */
  sinceBase: number | null;
}

/**
 * 把累计计数变成看得出变化的曲线：每段时间新增多少局（流量）、最近一段时间的通关率（滑动窗口，带 95% 范围）、
 * 开打以来的通关率。累计数只会涨，直接画看不出快慢。
 */
export function pvzSeries(snaps: readonly PvzSnap[], base: PvzSnap | null, windowSec = 300, minGames = 3): PvzSeriesPoint[] {
  const out: PvzSeriesPoint[] = [];
  let j = 0;
  for (let i = 1; i < snaps.length; i++) {
    const cur = snaps[i]!;
    const prev = snaps[i - 1]!;
    const dt = Math.max(1, cur.t - prev.t) / 60;
    while (j < i - 1 && snaps[j + 1]!.t <= cur.t - windowSec) j++;
    const from = snaps[j]!;
    const games = pvzGames(cur) - pvzGames(from);
    const clears = cur.completions - from.completions;
    const [lo, hi] = wilson(clears, games);
    const fromBase = base ? pvzGames(cur) - pvzGames(base) : 0;
    out.push({
      t: cur.t,
      gamesPerMin: Math.max(0, pvzGames(cur) - pvzGames(prev)) / dt,
      clearsPerMin: Math.max(0, cur.completions - prev.completions) / dt,
      recent: games >= minGames ? { rate: clears / games, lo, hi, games } : null,
      sinceBase: base && fromBase > 0 ? (cur.completions - base.completions) / fromBase : null,
    });
  }
  return out;
}
