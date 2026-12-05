// 预测逻辑库（类似量化交易的因子库）与模拟预测（回测）：纯函数。
// 因子分两类：
//   信号因子：看一道题，投票押 A 或 B（带权重）；
//   过滤因子：对投票选出的一边做检查，不满足就这题不下注。
// 策略 = 打开的因子组合：信号按权重加总，票多的一边胜出（平票不下注），再过过滤因子。
// 回测：按时间顺序把策略套到已结束的题上，每题押一张门票，按封盘人数估算赔率。
import type { HistoryRecord, Prophet, Side } from './types';
import { ProphetStatus } from './types';
import { finalCounts, roomProphetTime, type RoomProphet } from './room';
import { odds, winGain } from './stats';
import { pvzGames, pvzGamesPerClear, pvzLive, pvzRates, type PvzTag } from './pvz';

// ---------- 因子定义 ----------

export type ParamValue = number | string;

export interface ParamSpec {
  key: string;
  label: string;
  type: 'number' | 'select' | 'text';
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: { value: string; label: string }[];
}

/** 回测用的一道题（已结束的题 result 为正确答案；进行中的为 null） */
export interface BtItem {
  id: string;
  /** 时间（秒） */
  t: number;
  anchor: string;
  question: string;
  ticket: number;
  /** 两边人数 */
  a: number;
  b: number;
  result: Side | null;
  /** 场景插件 PvZ：这道题当时的关卡和第几次尝试（用户填了关卡号才有） */
  pvz?: PvzTag;
}

type Params = Record<string, ParamValue>;

interface FactorBase {
  id: FactorId;
  name: string;
  /** 一句话说明（界面上放在「?」里） */
  desc: string;
  params: ParamSpec[];
  defaultOn: boolean;
}
interface SignalFactor extends FactorBase {
  kind: 'signal';
  /** prior：同一主播、时间更早、已结束的题（时间升序） */
  vote(item: BtItem, prior: readonly BtItem[], p: Params): Side | null;
}
interface FilterFactor extends FactorBase {
  kind: 'filter';
  pass(item: BtItem, side: Side, p: Params): boolean;
}
export type Factor = SignalFactor | FilterFactor;

export type FactorId = 'contrarian' | 'majority' | 'anchorBias' | 'streak' | 'keyword' | 'oddsRange' | 'ticketMax';

const n = (v: ParamValue | undefined) => Number(v) || 0;
const share = (item: BtItem, side: Side) => {
  const total = item.a + item.b;
  return total ? ((side === 1 ? item.a : item.b) / total) * 100 : 0;
};
const minority = (item: BtItem): Side => (item.a <= item.b ? 1 : 2);
const other = (s: Side): Side => (s === 1 ? 2 : 1);
const weight: ParamSpec = { key: 'weight', label: '权重', type: 'number', default: 1, min: 0, max: 10, step: 0.5 };
const sideOptions = [
  { value: 'A', label: 'A（能）' },
  { value: 'B', label: 'B（不能）' },
];

export const FACTORS: readonly Factor[] = [
  {
    id: 'contrarian',
    kind: 'signal',
    name: '押冷门',
    desc: '人少的一边赔率高。冷门一边的人数占比不低于下限时押冷门（占比太低往往是真没戏）。',
    params: [{ key: 'minShare', label: '冷门占比 ≥', type: 'number', default: 15, min: 0, max: 50, step: 1, unit: '%' }, weight],
    defaultOn: true,
    vote(item, _prior, p) {
      const side = minority(item);
      return item.a !== item.b && share(item, side) >= n(p.minShare) ? side : null;
    },
  },
  {
    id: 'majority',
    kind: 'signal',
    name: '跟大众',
    desc: '多数人押的一边占比足够高时跟着押（赚得少，胜率高）。',
    params: [{ key: 'minShare', label: '大众占比 ≥', type: 'number', default: 70, min: 50, max: 100, step: 1, unit: '%' }, weight],
    defaultOn: false,
    vote(item, _prior, p) {
      const side = other(minority(item));
      return item.a !== item.b && share(item, side) >= n(p.minShare) ? side : null;
    },
  },
  {
    id: 'anchorBias',
    kind: 'signal',
    name: '主播倾向',
    desc: '看这个主播最近若干道题的结果：某一边赢的比例够高就押那一边。样本太少时不投票。',
    params: [
      { key: 'window', label: '最近', type: 'number', default: 20, min: 3, max: 200, step: 1, unit: '题' },
      { key: 'minRate', label: '一边胜率 ≥', type: 'number', default: 70, min: 50, max: 100, step: 1, unit: '%' },
      { key: 'minSamples', label: '至少', type: 'number', default: 8, min: 1, max: 200, step: 1, unit: '题' },
      weight,
    ],
    defaultOn: false,
    vote(_item, prior, p) {
      const recent = prior.slice(-Math.max(1, n(p.window)));
      if (recent.length < n(p.minSamples)) return null;
      const winsA = recent.filter((x) => x.result === 1).length;
      const rateA = (winsA / recent.length) * 100;
      if (rateA >= n(p.minRate)) return 1;
      if (100 - rateA >= n(p.minRate)) return 2;
      return null;
    },
  },
  {
    id: 'streak',
    kind: 'signal',
    name: '连续结果',
    desc: '这个主播最近连续几题都是同一边赢时：「顺势」押同一边，「反转」押另一边。',
    params: [
      { key: 'length', label: '连续', type: 'number', default: 3, min: 2, max: 20, step: 1, unit: '题' },
      {
        key: 'mode',
        label: '方向',
        type: 'select',
        default: 'follow',
        options: [
          { value: 'follow', label: '顺势' },
          { value: 'reverse', label: '反转' },
        ],
      },
      weight,
    ],
    defaultOn: false,
    vote(_item, prior, p) {
      const k = Math.max(1, n(p.length));
      const tail = prior.slice(-k);
      if (tail.length < k) return null;
      const s = tail[0]!.result;
      if (!s || tail.some((x) => x.result !== s)) return null;
      return p.mode === 'reverse' ? other(s) : s;
    },
  },
  {
    id: 'keyword',
    kind: 'signal',
    name: '题目关键词',
    desc: '题目里包含关键词时押指定的一边，比如某个主播「胡牌」类题目总是不能。',
    params: [
      { key: 'text', label: '关键词', type: 'text', default: '' },
      { key: 'side', label: '押', type: 'select', default: 'B', options: sideOptions },
      weight,
    ],
    defaultOn: false,
    vote(item, _prior, p) {
      const text = String(p.text).trim();
      if (!text || !item.question.includes(text)) return null;
      return p.side === 'A' ? 1 : 2;
    },
  },
  {
    id: 'oddsRange',
    kind: 'filter',
    name: '赔率范围',
    desc: '押的那一边猜对时「额外获得 ÷ 门票」的倍数不在范围内就不下注。倍数太低赚不到，太高多半是冷门里的冷门。',
    params: [
      { key: 'min', label: '倍数 ≥', type: 'number', default: 0.2, min: 0, max: 100, step: 0.1 },
      { key: 'max', label: '倍数 ≤', type: 'number', default: 10, min: 0, max: 1000, step: 0.5 },
    ],
    defaultOn: false,
    pass(item, side, p) {
      const { multA, multB } = odds(item.a, item.b);
      const m = side === 1 ? multA : multB;
      return m >= n(p.min) && m <= n(p.max);
    },
  },
  {
    id: 'ticketMax',
    kind: 'filter',
    name: '门票上限',
    desc: '门票高于上限的题不下注，控制单题风险。',
    params: [{ key: 'max', label: '门票 ≤', type: 'number', default: 50, min: 1, max: 100000, step: 1 }],
    defaultOn: false,
    pass(item, _side, p) {
      return item.ticket <= n(p.max);
    },
  },
];

export const factorById = (id: FactorId) => FACTORS.find((f) => f.id === id)!;

// ---------- 自定义因子（AI 写的规则） ----------
// 不执行任意代码（扩展禁止 eval），而是用「特征 + 比较 + 押哪边」的声明式规则，能校验、能回测。

export interface FeatureSpec {
  key: string;
  label: string;
  /** 文字特征只能用 contains / not_contains */
  text?: boolean;
  /** 需要「最近多少题」参数 */
  windowed?: boolean;
}

export const FEATURES: readonly FeatureSpec[] = [
  { key: 'share_a', label: 'A 人数占比（%）' },
  { key: 'share_b', label: 'B 人数占比（%）' },
  { key: 'minority_share', label: '冷门一边人数占比（%）' },
  { key: 'mult_a', label: '押 A 猜对的倍数（对面人数 ÷ 己方人数）' },
  { key: 'mult_b', label: '押 B 猜对的倍数' },
  { key: 'ticket', label: '门票' },
  { key: 'total', label: '两边总人数' },
  { key: 'anchor_rate_a', label: '这个主播最近 window 题里 A 赢的比例（%）；没有历史时条件不成立', windowed: true },
  { key: 'anchor_count', label: '这个主播最近 window 题里有结果的题数', windowed: true },
  { key: 'last_result', label: '这个主播上一题的结果（1 = A，2 = B，0 = 没有）' },
  { key: 'streak_len', label: '这个主播最近连续同一边赢的题数' },
  { key: 'streak_side', label: '连续赢的是哪一边（1 = A，2 = B，0 = 没有）' },
  { key: 'hour', label: '本地时间的小时（0–23）' },
  { key: 'gap_min', label: '距这个主播上一轮开题过了多少分钟（上一轮拖得久说明那把打得久）；没有上一轮时条件不成立' },
  { key: 'question', label: '题目文字', text: true },
  // 场景插件 PvZ 杂交版（用户在面板里填了关卡号的题才有，其余题条件不成立）
  { key: 'level_clear', label: 'PvZ：关卡通关率（%，官网 完成 ÷（完成 + 失败 + 放弃））' },
  { key: 'level_fail', label: 'PvZ：关卡失败率（%）' },
  { key: 'level_abandon', label: 'PvZ：关卡放弃率（%）' },
  { key: 'level_plays', label: 'PvZ：关卡游玩次数（官网）' },
  { key: 'level_attempt', label: 'PvZ：主播这一关第几次尝试' },
  { key: 'level_games_per_clear', label: 'PvZ：全体玩家平均几局出一次通关（开打前的官网计数：局数 = 完成 + 失败 + 放弃）；还没人通关时条件不成立' },
  { key: 'level_attempt_ratio', label: 'PvZ：主播已打局数 ÷ 全体平均几局通关一次' },
  { key: 'level_live_clear', label: 'PvZ：直播中（开打后观众跟打）新增的局里通关的比例（%）；还没有新增局时条件不成立' },
  { key: 'level_live_games', label: 'PvZ：直播中新增了多少局（样本量，配合 level_live_clear 用）' },
  { key: 'level_live_per_min', label: 'PvZ：直播中每分钟新增几局（跟打热度）' },
  { key: 'level_est_clear', label: 'PvZ：开打前加直播中合起来估计的每局通关率（%）' },
  { key: 'level_edge', label: 'PvZ：估计每局通关率（%）减 A 人数占比（%）；正数说明「能」被低估' },
  { key: 'level_tags', label: 'PvZ：关卡标签（用「、」连起来的文字，如 运气关、我是僵尸）', text: true },
  {
    key: 'anchor_clear_rate',
    label: 'PvZ：这个主播最近 window 关里过关的比例（%；一关最后一轮开「能」算过关，开「不能」算放弃）；没有历史时条件不成立',
    windowed: true,
  },
  { key: 'anchor_avg_attempts', label: 'PvZ：这个主播最近 window 关平均每关尝试几次', windowed: true },
];

/** 主播过去打完的关（不含当前这一段）：每段的尝试次数和结局，按时间先后 */
function pastSessions(item: BtItem, prior: readonly BtItem[]): { attempts: number; clear: boolean }[] {
  const by = new Map<number, BtItem[]>();
  for (const x of prior) {
    if (!x.pvz || !x.result || x.pvz.session === item.pvz?.session) continue;
    const list = by.get(x.pvz.session);
    if (list) list.push(x);
    else by.set(x.pvz.session, [x]);
  }
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, list]) => {
      const last = list.reduce((m, x) => (x.t > m.t ? x : m));
      return { attempts: last.pvz!.attempt, clear: last.result === 1 };
    });
}

export const OPS = ['>', '>=', '<', '<=', '==', '!=', 'contains', 'not_contains'] as const;
export type Op = (typeof OPS)[number];

export const RULE_SIDES = [
  { value: 'A', label: 'A（能）' },
  { value: 'B', label: 'B（不能）' },
  { value: 'minority', label: '冷门一边' },
  { value: 'majority', label: '大众一边' },
  { value: 'follow_streak', label: '连续赢的一边' },
  { value: 'against_streak', label: '连续赢的另一边' },
  { value: 'follow_last', label: '上一题赢的一边' },
  { value: 'against_last', label: '上一题赢的另一边' },
] as const;
export type RuleSide = (typeof RULE_SIDES)[number]['value'];

export interface Condition {
  feature: string;
  op: Op;
  value: number | string;
  /** windowed 特征的「最近多少题」，默认 20 */
  window?: number;
}

export interface CustomFactor {
  /** 以 custom_ 开头 */
  id: string;
  name: string;
  desc: string;
  /** 全部满足才投票 */
  conditions: Condition[];
  side: RuleSide;
  weight: number;
  on: boolean;
  author: 'ai' | 'user';
  createdAt: number;
}

export const MAX_CUSTOM = 30;
const MAX_CONDITIONS = 8;

function featureValue(c: Condition, item: BtItem, prior: readonly BtItem[]): number | string | null {
  const total = item.a + item.b;
  const recent = () => prior.slice(-Math.max(1, Math.min(500, c.window ?? 20)));
  const streak = () => {
    const s = prior.at(-1)?.result ?? null;
    let len = 0;
    for (let i = prior.length - 1; i >= 0 && s && prior[i]!.result === s; i--) len++;
    return { side: s ?? 0, len };
  };
  const { multA, multB } = odds(item.a, item.b);
  switch (c.feature) {
    case 'share_a':
      return total ? (item.a / total) * 100 : null;
    case 'share_b':
      return total ? (item.b / total) * 100 : null;
    case 'minority_share':
      return total ? (Math.min(item.a, item.b) / total) * 100 : null;
    case 'mult_a':
      return multA;
    case 'mult_b':
      return multB;
    case 'ticket':
      return item.ticket;
    case 'total':
      return total;
    case 'anchor_rate_a': {
      const r = recent();
      return r.length ? (r.filter((x) => x.result === 1).length / r.length) * 100 : null;
    }
    case 'anchor_count':
      return recent().length;
    case 'last_result':
      return prior.at(-1)?.result ?? 0;
    case 'streak_len':
      return streak().len;
    case 'streak_side':
      return streak().side;
    case 'gap_min': {
      const last = prior.at(-1);
      return last ? (item.t - last.t) / 60 : null;
    }
    case 'hour':
      return new Date(item.t * 1000).getHours();
    case 'question':
      return item.question;
    case 'level_clear':
    case 'level_fail':
    case 'level_abandon': {
      const rates = item.pvz?.info ? pvzRates(item.pvz.info) : null;
      if (!rates) return null;
      return c.feature === 'level_clear' ? rates.clear : c.feature === 'level_fail' ? rates.fail : rates.abandon;
    }
    case 'level_plays':
      return item.pvz?.info?.plays ?? null;
    case 'level_attempt':
      return item.pvz?.attempt ?? null;
    case 'level_games_per_clear':
    case 'level_attempt_ratio': {
      const counts = item.pvz?.base ?? item.pvz?.info;
      const per = counts ? pvzGamesPerClear(counts) : null;
      if (per === null) return null;
      return c.feature === 'level_games_per_clear' ? per : item.pvz!.attempt / per;
    }
    case 'level_live_clear':
    case 'level_live_games':
    case 'level_live_per_min':
    case 'level_est_clear':
    case 'level_edge': {
      const tag = item.pvz;
      if (!tag?.info) return null;
      const live = tag.base ? pvzLive(tag.base, tag.info, tag.infoAt ?? tag.t) : null;
      switch (c.feature) {
        case 'level_live_clear':
          return live?.rate != null ? live.rate * 100 : null;
        case 'level_live_games':
          return live?.games ?? null;
        case 'level_live_per_min':
          return live?.perMin ?? null;
        case 'level_est_clear':
          return ((tag.info.completions + 1) / (pvzGames(tag.info) + 2)) * 100;
        default:
          return total ? ((tag.info.completions + 1) / (pvzGames(tag.info) + 2)) * 100 - (item.a / total) * 100 : null;
      }
    }
    case 'level_tags':
      return item.pvz?.info ? item.pvz.info.tags.join('、') : null;
    case 'anchor_clear_rate':
    case 'anchor_avg_attempts': {
      const past = pastSessions(item, prior).slice(-Math.max(1, Math.min(500, c.window ?? 20)));
      if (!past.length) return null;
      return c.feature === 'anchor_clear_rate'
        ? (past.filter((x) => x.clear).length / past.length) * 100
        : past.reduce((n, x) => n + x.attempts, 0) / past.length;
    }
    default:
      return null;
  }
}

function test(c: Condition, item: BtItem, prior: readonly BtItem[]): boolean {
  const v = featureValue(c, item, prior);
  if (v === null) return false;
  if (c.op === 'contains' || c.op === 'not_contains') {
    const has = String(v).includes(String(c.value));
    return c.op === 'contains' ? has : !has;
  }
  const x = Number(v);
  const y = Number(c.value);
  switch (c.op) {
    case '>':
      return x > y;
    case '>=':
      return x >= y;
    case '<':
      return x < y;
    case '<=':
      return x <= y;
    case '==':
      return x === y;
    case '!=':
      return x !== y;
  }
}

function ruleSide(side: RuleSide, item: BtItem, prior: readonly BtItem[]): Side | null {
  const last = prior.at(-1)?.result ?? null;
  switch (side) {
    case 'A':
      return 1;
    case 'B':
      return 2;
    case 'minority':
      return item.a === item.b ? null : item.a < item.b ? 1 : 2;
    case 'majority':
      return item.a === item.b ? null : item.a > item.b ? 1 : 2;
    case 'follow_streak':
    case 'follow_last':
      return last;
    case 'against_streak':
    case 'against_last':
      return last ? other(last) : null;
  }
}

function customVote(f: CustomFactor, item: BtItem, prior: readonly BtItem[]): Side | null {
  return f.conditions.every((c) => test(c, item, prior)) ? ruleSide(f.side, item, prior) : null;
}

/**
 * 校验并规范一个自定义因子；不合法时抛出说明原因的错误（会原样返回给 AI，让它改了再试）。
 * 没给 id（或不是 custom_ 开头）时按 now 生成新 id；带上已有 id 就是修改那个因子。
 */
export function parseCustomFactor(raw: unknown, now: number, author: 'ai' | 'user' = 'ai'): CustomFactor {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 30) : '';
  if (!name) throw new Error('name（因子名）不能为空');
  if (!RULE_SIDES.some((s) => s.value === r.side)) {
    throw new Error(`side 只能是 ${RULE_SIDES.map((s) => s.value).join(' / ')}`);
  }
  if (!Array.isArray(r.conditions) || !r.conditions.length) throw new Error('conditions 至少要有一个条件');
  if (r.conditions.length > MAX_CONDITIONS) throw new Error(`条件最多 ${MAX_CONDITIONS} 个`);
  const conditions = r.conditions.map((c: unknown, i: number): Condition => {
    const x = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    const spec = FEATURES.find((f) => f.key === x.feature);
    if (!spec) throw new Error(`第 ${i + 1} 个条件：feature 不存在（可用：${FEATURES.map((f) => f.key).join('、')}）`);
    if (!OPS.includes(x.op as Op)) throw new Error(`第 ${i + 1} 个条件：op 只能是 ${OPS.join(' ')}`);
    const textOp = x.op === 'contains' || x.op === 'not_contains';
    if (!!spec.text !== textOp) {
      throw new Error(`第 ${i + 1} 个条件：${spec.text ? '文字特征只能用 contains / not_contains' : '数值特征不能用 contains'}`);
    }
    const value = textOp ? String(x.value ?? '') : Number(x.value);
    if (textOp ? !value : !Number.isFinite(value)) throw new Error(`第 ${i + 1} 个条件：value 不合法`);
    const cond: Condition = { feature: spec.key, op: x.op as Op, value };
    if (spec.windowed) cond.window = Math.max(1, Math.min(500, Math.round(Number(x.window) || 20)));
    return cond;
  });
  const weight = Number(r.weight ?? 1);
  return {
    id: typeof r.id === 'string' && r.id.startsWith('custom_') ? r.id : `custom_${now.toString(36)}`,
    name,
    desc: typeof r.desc === 'string' ? r.desc.trim().slice(0, 200) : '',
    conditions,
    side: r.side as RuleSide,
    weight: Number.isFinite(weight) ? Math.max(0, Math.min(10, weight)) : 1,
    on: typeof r.on === 'boolean' ? r.on : true,
    author: r.author === 'user' || r.author === 'ai' ? r.author : author,
    createdAt: Number(r.createdAt) || now,
  };
}

const OP_TEXT: Record<Op, string> = {
  '>': '>',
  '>=': '≥',
  '<': '<',
  '<=': '≤',
  '==': '=',
  '!=': '≠',
  contains: '包含',
  not_contains: '不包含',
};
const SHORT_FEATURE: Record<string, string> = {
  share_a: 'A 占比%',
  share_b: 'B 占比%',
  minority_share: '冷门占比%',
  mult_a: 'A 倍数',
  mult_b: 'B 倍数',
  ticket: '门票',
  total: '总人数',
  anchor_rate_a: '主播近{w}题 A 胜率%',
  anchor_count: '主播近{w}题题数',
  last_result: '上题结果',
  streak_len: '连胜长度',
  streak_side: '连胜一边',
  hour: '小时',
  gap_min: '距上一轮分钟',
  question: '题目',
  level_clear: '关卡通关率%',
  level_fail: '关卡失败率%',
  level_abandon: '关卡放弃率%',
  level_plays: '关卡游玩数',
  level_attempt: '第几次尝试',
  level_games_per_clear: '平均几局通关',
  level_attempt_ratio: '已打局数÷平均局数',
  level_live_clear: '直播中通关率%',
  level_live_games: '直播中局数',
  level_live_per_min: '直播中每分钟局数',
  level_est_clear: '估计通关率%',
  level_edge: '通关率−A占比',
  level_tags: '关卡标签',
  anchor_clear_rate: '主播近{w}关过关率%',
  anchor_avg_attempts: '主播近{w}关平均尝试',
};

/** 「冷门占比% ≥ 20 且 小时 < 12 → 押 冷门一边」 */
export function describeRule(f: Pick<CustomFactor, 'conditions' | 'side'>): string {
  const cond = f.conditions
    .map((c) => `${(SHORT_FEATURE[c.feature] ?? c.feature).replace('{w}', String(c.window ?? 20))} ${OP_TEXT[c.op]} ${c.value}`)
    .join(' 且 ');
  return `${cond} → 押${RULE_SIDES.find((s) => s.value === f.side)?.label ?? f.side}`;
}

// ---------- 配置（存在设置里） ----------

export interface FactorConfig {
  on: boolean;
  params: Params;
}
export interface LogicConfig {
  builtin: Record<FactorId, FactorConfig>;
  custom: CustomFactor[];
}

export function defaultLogic(): LogicConfig {
  return {
    builtin: Object.fromEntries(
      FACTORS.map((f) => [f.id, { on: f.defaultOn, params: Object.fromEntries(f.params.map((p) => [p.key, p.default])) }]),
    ) as LogicConfig['builtin'],
    custom: [],
  };
}

function normalizeParam(spec: ParamSpec, v: unknown): ParamValue {
  if (spec.type === 'number') {
    const x = typeof v === 'number' && Number.isFinite(v) ? v : Number(spec.default);
    return Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, x));
  }
  if (spec.type === 'select') return spec.options!.some((o) => o.value === v) ? (v as string) : spec.default;
  return typeof v === 'string' ? v : spec.default;
}

/** 读入的配置可能来自旧版本（1.8.0 没有 builtin / custom 两层）：缺的因子、参数用默认值，越界的参数夹回范围，坏的自定义因子丢掉 */
export function normalizeLogic(raw: unknown): LogicConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const b = (r.builtin && typeof r.builtin === 'object' ? r.builtin : r) as Partial<Record<string, Partial<FactorConfig>>>;
  const builtin = Object.fromEntries(
    FACTORS.map((f) => {
      const c = b[f.id] ?? {};
      const params = (c.params && typeof c.params === 'object' ? c.params : {}) as Record<string, unknown>;
      return [
        f.id,
        {
          on: typeof c.on === 'boolean' ? c.on : f.defaultOn,
          params: Object.fromEntries(f.params.map((p) => [p.key, normalizeParam(p, params[p.key])])),
        },
      ];
    }),
  ) as LogicConfig['builtin'];
  const custom: CustomFactor[] = [];
  for (const c of Array.isArray(r.custom) ? r.custom : []) {
    try {
      const f = parseCustomFactor(c, 0);
      if (f.createdAt && !custom.some((x) => x.id === f.id)) custom.push(f);
    } catch {
      // 坏的规则丢掉
    }
  }
  return { builtin, custom: custom.slice(0, MAX_CUSTOM) };
}

/** 所有因子的 id 和名字（内置 + 自定义），给界面和 AI 用 */
export function factorName(logic: LogicConfig, id: string): string {
  return FACTORS.find((f) => f.id === id)?.name ?? logic.custom.find((f) => f.id === id)?.name ?? id;
}

/** 只打开指定的因子（内置信号 / 过滤 / 自定义），其他全部关闭：AI 选因子回测、下注时用 */
export function selectFactors(logic: LogicConfig, ids: readonly string[]): LogicConfig {
  const want = new Set(ids);
  return {
    builtin: Object.fromEntries(
      FACTORS.map((f) => [f.id, { ...logic.builtin[f.id], on: want.has(f.id) }]),
    ) as LogicConfig['builtin'],
    custom: logic.custom.map((f) => ({ ...f, on: want.has(f.id) })),
  };
}

/** 当前打开的因子 id */
export function activeFactorIds(logic: LogicConfig): string[] {
  return [...FACTORS.filter((f) => logic.builtin[f.id].on).map((f) => f.id), ...logic.custom.filter((f) => f.on).map((f) => f.id)];
}

// ---------- 决策 ----------

export interface Decision {
  side: Side | null;
  /** 投了票的信号因子（内置或自定义） */
  votes: { id: string; name: string; side: Side; weight: number }[];
  /** 被哪个过滤因子拦下 */
  blockedBy?: FactorId;
}

export function decide(item: BtItem, prior: readonly BtItem[], logic: LogicConfig): Decision {
  const votes: Decision['votes'] = [];
  for (const f of FACTORS) {
    const c = logic.builtin[f.id];
    if (f.kind !== 'signal' || !c.on) continue;
    const side = f.vote(item, prior, c.params);
    const w = n(c.params.weight ?? 1);
    if (side && w > 0) votes.push({ id: f.id, name: f.name, side, weight: w });
  }
  for (const f of logic.custom) {
    if (!f.on || f.weight <= 0) continue;
    const side = customVote(f, item, prior);
    if (side) votes.push({ id: f.id, name: f.name, side, weight: f.weight });
  }
  const score = votes.reduce((s, v) => s + (v.side === 1 ? v.weight : -v.weight), 0);
  if (score === 0) return { side: null, votes };
  const side: Side = score > 0 ? 1 : 2;
  for (const f of FACTORS) {
    const c = logic.builtin[f.id];
    if (f.kind === 'filter' && c.on && !f.pass(item, side, c.params)) return { side: null, votes, blockedBy: f.id };
  }
  return { side, votes };
}

/** 押 side 一张门票的盈亏：猜对按人数比得额外硬币，猜错亏门票 */
export function betGain(item: BtItem, side: Side): number {
  if (item.result !== side) return -item.ticket;
  return winGain(item.ticket, item.a, item.b, side);
}

// ---------- 数据 ----------

/**
 * 合并各来源的已结束题目，按时间升序。同一题以追踪记录为准（全部题，含没参与的），其次当前直播间，最后我的历史。
 * 我的历史只有参与过的题，人数是封盘时的；没有人数或门票的旧记录无法估算盈亏，跳过。
 */
export function buildItems(src: {
  history?: readonly HistoryRecord[];
  rooms?: readonly RoomProphet[];
  live?: { anchor: string; prophets: readonly Prophet[] };
  /** 场景插件 PvZ 记下的每道题的关卡信息 */
  pvz?: ReadonlyMap<string, PvzTag>;
}): BtItem[] {
  const byId = new Map<string, BtItem>();
  const add = (it: BtItem) => {
    if (byId.has(it.id) || it.ticket <= 0 || it.a + it.b <= 0) return;
    const tag = src.pvz?.get(it.id);
    byId.set(it.id, tag ? { ...it, pvz: tag } : it);
  };
  const result = (status: number, correct: number): Side | null =>
    status === ProphetStatus.Settled && (correct === 1 || correct === 2) ? correct : null;
  for (const p of src.rooms ?? []) {
    const r = result(p.status, p.correctAnswer);
    const c = finalCounts(p);
    if (r) add({ id: p.id, t: roomProphetTime(p), anchor: p.anchorName, question: p.question, ticket: p.ticket, a: c.a, b: c.b, result: r });
  }
  for (const p of src.live?.prophets ?? []) {
    const r = result(p.status, p.correctAnswer);
    if (r) {
      const t = p.pushTime || p.publishTime;
      add({ id: p.id, t, anchor: src.live!.anchor, question: p.question, ticket: p.ticket, a: p.countA, b: p.countB, result: r });
    }
  }
  for (const h of src.history ?? []) {
    const r = result(h.status, h.correctAnswer);
    if (r && h.counts) {
      add({ id: h.id, t: h.publishTime, anchor: h.anchorName, question: h.question, ticket: h.ticket, a: h.counts.a, b: h.counts.b, result: r });
    }
  }
  return [...byId.values()].sort((x, y) => x.t - y.t || (x.id < y.id ? -1 : 1));
}

/** 策略对进行中题目的建议；这个主播已结束的题都算作历史 */
export function liveSignals(
  prophets: readonly Prophet[],
  anchor: string,
  items: readonly BtItem[],
  logic: LogicConfig,
  nowSec: number,
  pvz?: ReadonlyMap<string, PvzTag>,
): { prophet: Prophet; decision: Decision }[] {
  const prior = items.filter((x) => x.anchor === anchor && x.result);
  return prophets
    .filter((p) => p.status === ProphetStatus.Ongoing && p.countDown > nowSec)
    .map((p) => {
      const item: BtItem = {
        id: p.id,
        t: p.pushTime || nowSec,
        anchor,
        question: p.question,
        ticket: p.ticket,
        a: p.countA,
        b: p.countB,
        result: null,
      };
      const tag = pvz?.get(p.id);
      return { prophet: p, decision: decide(tag ? { ...item, pvz: tag } : item, prior, logic) };
    });
}

// ---------- 回测 ----------

export interface Trade {
  item: BtItem;
  side: Side;
  gain: number;
}

export interface BacktestResult {
  /** 参与回测的题数（含没下注的） */
  total: number;
  bets: number;
  wins: number;
  /** 总投入（门票） */
  staked: number;
  pnl: number;
  /** 收益率 = 盈亏 ÷ 投入 */
  roi: number;
  /** 最大回撤（累计盈亏从高点回落的最大值） */
  maxDrawdown: number;
  /** 累计盈亏曲线 [题目序号（范围内第几题，从 1 起）, 累计]，每注一个点；序号对齐，几条曲线能画在同一横轴上 */
  curve: [number, number][];
  trades: Trade[];
}

export type Decider = (item: BtItem, prior: readonly BtItem[]) => Side | null;

/**
 * 同一轮的题（主播常常一次开两道，结果总是一样）几乎同时开盘、同时结算；时间相差这么多秒以内的算同一轮。
 * 回测时同一轮的另一道题不能当作「历史」，否则等于提前知道了答案。
 */
export const ROUND_SEC = 90;

/** items 需时间升序；period 外的题不下注，但仍作为后面题目的「历史」 */
export function backtest(items: readonly BtItem[], decider: Decider, inRange: (it: BtItem) => boolean = () => true): BacktestResult {
  const priors = new Map<string, BtItem[]>();
  const trades: Trade[] = [];
  const curve: [number, number][] = [];
  let pnl = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let total = 0;
  for (const it of items) {
    const prior = priors.get(it.anchor) ?? [];
    if (inRange(it)) {
      total++;
      // 只看更早的轮次（去掉同一轮已经排在前面的那道题）
      const cutoff = it.t - ROUND_SEC;
      const visible = prior.length && prior.at(-1)!.t > cutoff ? prior.filter((x) => x.t <= cutoff) : prior;
      const side = decider(it, visible);
      if (side) {
        const gain = betGain(it, side);
        trades.push({ item: it, side, gain });
        pnl += gain;
        peak = Math.max(peak, pnl);
        maxDrawdown = Math.max(maxDrawdown, peak - pnl);
        curve.push([total, pnl]);
      }
    }
    prior.push(it);
    priors.set(it.anchor, prior);
  }
  const staked = trades.reduce((s, t) => s + t.item.ticket, 0);
  return {
    total,
    bets: trades.length,
    wins: trades.filter((t) => t.item.result === t.side).length,
    staked,
    pnl,
    roi: staked ? pnl / staked : 0,
    maxDrawdown,
    curve,
    trades,
  };
}

export const strategyDecider =
  (logic: LogicConfig): Decider =>
  (it, prior) =>
    decide(it, prior, logic).side;

/** 只开一个信号因子（过滤因子保持不变），看它单独的表现 */
export function soloLogic(logic: LogicConfig, id: string): LogicConfig {
  const filters = FACTORS.filter((f) => f.kind === 'filter' && logic.builtin[f.id].on).map((f) => f.id);
  return selectFactors(logic, [id, ...filters]);
}

export interface BacktestReport {
  strategy: BacktestResult;
  /** 每个打开的信号因子（内置和自定义）单独的表现 */
  factors: { id: string; name: string; result: BacktestResult }[];
  /** 对照：每题都押 A / 都押 B */
  allA: BacktestResult;
  allB: BacktestResult;
}

export function runReport(items: readonly BtItem[], logic: LogicConfig, inRange?: (it: BtItem) => boolean): BacktestReport {
  const signals = [
    ...FACTORS.filter((f) => f.kind === 'signal' && logic.builtin[f.id].on),
    ...logic.custom.filter((f) => f.on),
  ];
  return {
    strategy: backtest(items, strategyDecider(logic), inRange),
    factors: signals.map((f) => ({
      id: f.id,
      name: f.name,
      result: backtest(items, strategyDecider(soloLogic(logic, f.id)), inRange),
    })),
    allA: backtest(items, () => 1, inRange),
    allB: backtest(items, () => 2, inRange),
  };
}

/** 回测范围：主播（空 = 全部）和最近天数（0 = 全部） */
export function rangeFilter(anchor: string, days: number, nowSec: number): (it: BtItem) => boolean {
  const since = days > 0 ? nowSec - days * 86400 : 0;
  return (it) => (!anchor || it.anchor === anchor) && it.t >= since;
}

/** 给 AI 看的因子库：全部因子（含关着的）及参数、规则 */
export function describeFactors(logic: LogicConfig) {
  return [
    ...FACTORS.map((f) => ({
      id: f.id,
      kind: f.kind === 'signal' ? '信号' : '过滤',
      name: f.name,
      on: logic.builtin[f.id].on,
      desc: f.desc,
      params: Object.fromEntries(
        f.params.map((p) => {
          const v = logic.builtin[f.id].params[p.key];
          return [p.label.replace(/\s*[≥≤]$/, ''), `${p.options?.find((o) => o.value === v)?.label ?? v}${p.unit ?? ''}`];
        }),
      ),
    })),
    ...logic.custom.map((f) => ({
      id: f.id,
      kind: '自定义信号',
      name: f.name,
      on: f.on,
      desc: f.desc,
      rule: describeRule(f),
      weight: f.weight,
      author: f.author === 'ai' ? 'AI 写的' : '用户写的',
    })),
  ];
}
