// 后台：连接本机的 MCP 桥接程序（harness 启动的 stdio MCP 服务），执行它转来的工具调用。
// 只在设置里打开「启用 MCP 接入」时工作；下注另需「允许 AI 下注」。
import {
  fetchAnchorName,
  fetchHistory,
  fetchNavWbi,
  fetchProphets,
  fetchRoomInit,
  joinProphet,
  type RoomInit,
} from '../api/endpoints';
import {
  loadBalances,
  loadHistory,
  loadPaper,
  loadPvzBase,
  loadPvzCurrent,
  loadPvzLevel,
  loadPvzTags,
  loadRoomProphets,
  loadSettings,
  loadTrackState,
  saveHistory,
  saveMcpState,
  savePaper,
  saveSettings,
} from '../app/storage';
import { balanceSeries, localTzOffset, toCandles, type Timeframe } from '../domain/balance';
import { mergeHistory } from '../domain/history';
import { danmuStats, queryDanmu } from './danmu';
import { pvzGamesPerClear, pvzLive, pvzRates, type PvzTag } from '../domain/pvz';
import {
  activeFactorIds,
  buildItems,
  describeFactors,
  describeRule,
  FACTORS,
  factorName,
  FEATURES,
  liveSignals,
  MAX_CUSTOM,
  OPS,
  parseCustomFactor,
  rangeFilter,
  RULE_SIDES,
  runReport,
  selectFactors,
  type BacktestResult,
} from '../domain/logic';
import { summarizePaper, type PaperBet, type PaperSummary } from '../domain/paper';
import { finalCounts, roomProphetTime } from '../domain/room';
import type { Settings } from '../domain/settings';
import { odds, settled, sumGain, winGain } from '../domain/stats';
import { ProphetStatus, STATUS_LABELS, type Answer, type Prophet, type Side } from '../domain/types';
import { BRIDGE_PORTS, TOOL_NAMES, type ExtMessage, type ToolCall, type ToolName } from '../mcp/protocol';

/** 扩展后台被浏览器回收后靠定时器唤醒，桥接程序最多等这么久就能被找到 */
export const MCP_SCAN_ALARM = 'bli-mcp-scan';

const sockets = new Map<number, WebSocket>();
let enabled = false;

const iso = (sec: number) => (sec ? new Date(sec * 1000).toISOString() : null);
const sideOf = (a: Answer) => (a === 1 ? 'A' : a === 2 ? 'B' : null);

function publishState(): void {
  const ports = [...sockets].filter(([, ws]) => ws.readyState === WebSocket.OPEN).map(([p]) => p);
  void saveMcpState({ ports, updatedAt: Date.now() });
}

async function uid(): Promise<number> {
  const { uid } = await fetchNavWbi();
  if (!uid) throw new Error('浏览器里没有登录 B 站');
  return uid;
}

function prophetView(p: Prophet, nowSec: number) {
  const { multA, multB } = odds(p.countA, p.countB);
  return {
    prophet_id: p.id,
    question: p.question,
    options: { A: p.answerA || '能', B: p.answerB || '不能' },
    status: STATUS_LABELS[p.status] ?? String(p.status),
    open: p.status === ProphetStatus.Ongoing && p.countDown > nowSec,
    ticket: p.ticket,
    counts: { A: p.countA, B: p.countB },
    odds: { A: Number(multA.toFixed(3)), B: Number(multB.toFixed(3)) },
    expected_gain_if_win: { A: winGain(p.ticket, p.countA, p.countB, 1), B: winGain(p.ticket, p.countA, p.countB, 2) },
    seconds_left: p.status === ProphetStatus.Ongoing ? Math.max(0, p.countDown - nowSec) : 0,
    deadline: iso(p.countDown),
    my_choice: sideOf(p.myAnswer),
    result: p.status === ProphetStatus.Settled ? sideOf(p.correctAnswer) : null,
  };
}

type Handler = (args: Record<string, unknown>) => Promise<unknown>;

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** PvZ 插件记下的一道题的关卡信息（给 AI 看） */
function pvzTagView(t: PvzTag) {
  const rates = t.info ? pvzRates(t.info) : null;
  return {
    level_id: t.level,
    attempt: t.attempt,
    level_name: t.info?.name ?? null,
    tags: t.info?.tags ?? [],
    plays: t.info?.plays ?? null,
    clear_rate: rates ? Number(rates.clear.toFixed(1)) : null,
    fail_rate: rates ? Number(rates.fail.toFixed(1)) : null,
    abandon_rate: rates ? Number(rates.abandon.toFixed(1)) : null,
  };
}

/** 直播间开了 PvZ 插件时：当前关卡和这一关已经第几次尝试 */
async function pvzContext(anchorUid: number) {
  if ((await loadSettings()).scenes[String(anchorUid)] !== 'pvz') return {};
  const cur = await loadPvzCurrent(anchorUid);
  if (!cur) return { pvz: { current_level: null, note: '开了 PvZ 插件，但用户还没填当前关卡' } };
  const [level, tags, base] = await Promise.all([loadPvzLevel(cur.level), loadPvzTags(anchorUid), loadPvzBase(anchorUid, cur.since)]);
  const attempt = Math.max(0, ...tags.filter((t) => t.session === cur.since && t.level === cur.level).map((t) => t.attempt));
  const rates = level ? pvzRates(level) : null;
  const per = base ? pvzGamesPerClear(base) : level ? pvzGamesPerClear(level) : null;
  const live = base && level ? pvzLive(base, level, level.fetchedAt) : null;
  const pct1 = (v: number) => Number((v * 100).toFixed(1));
  return {
    pvz: {
      current_level: cur.level,
      level_name: level?.name ?? null,
      tags: level?.tags ?? [],
      plays: level?.plays ?? null,
      clear_rate: rates ? Number(rates.clear.toFixed(1)) : null,
      fail_rate: rates ? Number(rates.fail.toFixed(1)) : null,
      abandon_rate: rates ? Number(rates.abandon.toFixed(1)) : null,
      attempts_so_far: attempt,
      level_started_at: iso(cur.since),
      mode: cur.mode,
      games_per_clear_before_stream: per === null ? null : Number(per.toFixed(1)),
      live: live
        ? {
            games: live.games,
            clears: live.clears,
            failures: live.failures,
            abandons: live.abandons,
            clear_rate: live.rate === null ? null : pct1(live.rate),
            clear_rate_95: [pct1(live.range[0]), pct1(live.range[1])],
            games_per_min: Number(live.perMin.toFixed(2)),
            minutes: Number(live.minutes.toFixed(1)),
            data_at: iso(level!.fetchedAt),
          }
        : null,
      note: '关卡数据来自 www.pvzhe.com（全体玩家），一局结束上报一个完成 / 失败 / 放弃，率 = 各自 ÷ 三者之和；games_per_clear_before_stream = 主播开打前全体平均几局出一次通关；live 是开打后观众跟打新增的局（跑盘模式每 45 秒更新，clear_rate_95 是 95% 可能范围）；attempts_so_far 是主播这一关已开过几轮题',
    },
  };
}

const handlers: Record<ToolName, Handler> = {
  async get_status() {
    const [settings, track, me] = await Promise.all([loadSettings(), loadTrackState(), fetchNavWbi()]);
    const last = me.uid ? (await loadBalances(me.uid)).at(-1) : undefined;
    return {
      logged_in: me.uid > 0,
      uid: me.uid || null,
      balance: last ? { coins: last.v, recorded_at: iso(last.t) } : null,
      permissions: permissions(settings),
      tracked_rooms: settings.tracked.map((t) => ({
        room_id: t.roomId,
        anchor: t.anchorName,
        live: track[t.roomId]?.live ?? null,
        recording: track[t.roomId]?.recording ?? false,
      })),
    };
  },

  async get_permissions() {
    return permissions(await loadSettings());
  },

  async get_live_prophets(args) {
    const room = await fetchRoomInit(num(args.room_id, 0));
    const { prophets, balance } = await fetchProphets(room.anchorUid, await uid());
    const now = Math.floor(Date.now() / 1000);
    return {
      room_id: room.roomId,
      live: room.liveStatus === 1,
      balance,
      ...(await pvzContext(room.anchorUid)),
      prophets: prophets.map((p) => prophetView(p, now)),
    };
  },

  async get_history(args) {
    const me = await uid();
    let history = await loadHistory(me);
    try {
      const { merged, changed } = mergeHistory(history, await fetchHistory(me), []);
      history = merged;
      await saveHistory(me, changed);
    } catch {
      // 接口失败时用本地库
    }
    const name = typeof args.anchor_name === 'string' ? args.anchor_name : '';
    const rows = (name ? history.filter((h) => h.anchorName === name) : history).slice(0, num(args.limit, 50));
    return {
      total_in_library: history.length,
      records: rows.map((h) => ({
        prophet_id: h.id,
        time: iso(h.publishTime),
        anchor: h.anchorName,
        question: h.question,
        options: { A: h.answerA || '能', B: h.answerB || '不能' },
        result: h.status === ProphetStatus.Settled ? sideOf(h.correctAnswer) : null,
        my_choice: sideOf(h.myAnswer),
        coin_change: h.coinChange,
        ticket: h.ticket || null,
        counts: h.counts ? { A: h.counts.a, B: h.counts.b } : null,
      })),
    };
  },

  async get_room_records(args) {
    const room = await fetchRoomInit(num(args.room_id, 0));
    const list = await loadRoomProphets(room.anchorUid);
    const tracked = (await loadSettings()).tracked.some((t) => t.roomId === room.roomId);
    const pvz = new Map((await loadPvzTags(room.anchorUid)).map((t) => [t.prophetId, t]));
    return {
      room_id: room.roomId,
      tracked,
      total: list.length,
      records: list.slice(0, num(args.limit, 50)).map((p) => {
        const c = finalCounts(p);
        return {
          prophet_id: p.id,
          time: iso(roomProphetTime(p)),
          question: p.question,
          options: { A: p.answerA || '能', B: p.answerB || '不能' },
          status: STATUS_LABELS[p.status] ?? String(p.status),
          result: p.status === ProphetStatus.Settled ? sideOf(p.correctAnswer) : null,
          ticket: p.ticket,
          final_counts: { A: c.a, B: c.b },
          my_choice: sideOf(p.myAnswer),
          ...(pvz.get(p.id) ? { pvz: pvzTagView(pvz.get(p.id)!) } : {}),
          samples: p.samples.map(([t, a, b]) => ({ time: iso(t), A: a, B: b })),
        };
      }),
    };
  },

  async get_danmaku(args) {
    const stats = (await danmuStats()).map((s) => ({
      room_id: s.room,
      count: s.count,
      first: new Date(s.first).toISOString(),
      last: new Date(s.last).toISOString(),
    }));
    if (args.room_id === undefined) return { collecting: (await loadSettings()).danmuCollect, rooms: stats };
    const roomId = (await fetchRoomInit(num(args.room_id, 0))).roomId;
    const time = (v: unknown, fallback: number) => {
      const t = typeof v === 'string' ? Date.parse(v) : Number.NaN;
      return Number.isFinite(t) ? t : fallback;
    };
    const end = time(args.end, Date.now());
    const start = time(args.start, end - 3 * 3600_000);
    const list = await queryDanmu(roomId, start, end, Math.min(num(args.limit, 2000), 20000));
    return {
      room_id: roomId,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      count: list.length,
      messages: list.map((d) => ({
        time: new Date(d.t).toISOString(),
        text: d.text,
        kind: d.kind,
        emote: d.emote,
        admin: d.admin,
        medal: d.medal,
        guard: d.guard,
        who: d.who,
      })),
    };
  },

  async get_balance(args) {
    const me = await uid();
    const [balances, history] = await Promise.all([loadBalances(me), loadHistory(me)]);
    const bets = settled(history)
      .filter((h) => h.publishTime)
      .map((h) => ({ t: h.publishTime, change: h.coinChange, ticket: h.ticket }));
    const now = Math.floor(Date.now() / 1000);
    const points = balanceSeries(balances, bets, null);
    const tf = (typeof args.timeframe === 'string' ? args.timeframe : '1h') as Timeframe;
    const tz = localTzOffset();
    const candles = toCandles(points, tf, tz, now).slice(-num(args.limit, 48));
    return {
      current: points.at(-1)?.v ?? null,
      prophet_total_gain: sumGain(settled(history)),
      note: '第一次记录到余额之前的部分按预言收益倒推（estimated=true），不含签到等收入',
      timeframe: tf,
      candles: candles.map((c) => ({
        time: iso(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        bets: c.bets,
        stake: c.stake,
        estimated: c.estimated,
      })),
    };
  },

  async list_factors() {
    const s = await loadSettings();
    return {
      factors: describeFactors(s.logic),
      can_edit: s.allowEditLogic,
      how_it_works:
        '信号因子按权重投票押 A 或 B，票多的一边胜出（平票不下注）；过滤因子不满足就不下注。自定义因子是声明式规则：conditions 全部满足时投票押 side。',
      rule_features: FEATURES.map((f) => ({ feature: f.key, meaning: f.label, ...(f.windowed ? { window: '最近多少题，默认 20' } : {}) })),
      rule_ops: OPS,
      rule_sides: RULE_SIDES,
    };
  },

  async run_strategy(args) {
    const [settings, me, rooms] = await Promise.all([loadSettings(), uid(), loadRoomProphets()]);
    const history = await loadHistory(me);
    let logic = settings.logic;
    if (Array.isArray(args.use_factors)) {
      const ids = args.use_factors.map(String);
      const known = new Set([...FACTORS.map((f) => f.id as string), ...logic.custom.map((f) => f.id)]);
      const unknown = ids.filter((id) => !known.has(id));
      if (unknown.length) throw new Error(`没有这些因子：${unknown.join('、')}（先用 list_factors 查 id）`);
      logic = selectFactors(logic, ids);
    }
    if (Array.isArray(args.extra_rules)) {
      const extra = args.extra_rules.map((r, i) => {
        try {
          return { ...parseCustomFactor({ ...(r as object), id: `custom_tmp${i + 1}` }, Date.now()), on: true };
        } catch (e) {
          throw new Error(`extra_rules 第 ${i + 1} 条：${e instanceof Error ? e.message : String(e)}`);
        }
      });
      logic = { ...logic, custom: [...logic.custom, ...extra] };
    }
    // 给了直播间：拉当前题目（本场已结束的也并进数据），并给进行中的题出建议
    let live: { anchor: string; prophets: Prophet[] } | undefined;
    if (num(args.room_id, 0) > 0) {
      const room = await fetchRoomInit(num(args.room_id, 0));
      const [anchor, { prophets }] = await Promise.all([
        fetchAnchorName(String(room.roomId)),
        fetchProphets(room.anchorUid, me),
      ]);
      live = { anchor, prophets };
    }
    const pvz = new Map((await loadPvzTags()).map((t) => [t.prophetId, t]));
    const items = buildItems({ history, rooms, live, pvz });
    const anchor = typeof args.anchor_name === 'string' ? args.anchor_name : '';
    const report = runReport(items, logic, rangeFilter(anchor, num(args.days, 0), Math.floor(Date.now() / 1000)));
    const summary = (r: BacktestResult) => ({
      questions: r.total,
      bets: r.bets,
      wins: r.wins,
      win_rate: r.bets ? Number((r.wins / r.bets).toFixed(3)) : null,
      staked: r.staked,
      pnl: r.pnl,
      roi: Number(r.roi.toFixed(3)),
      max_drawdown: r.maxDrawdown,
    });
    const now = Math.floor(Date.now() / 1000);
    const signals = live ? liveSignals(live.prophets, live.anchor, items, logic, now, pvz) : null;
    return {
      factors_used: activeFactorIds(logic).map((id) => ({ id, name: factorName(logic, id) })),
      note: '回测每题押一张门票，按封盘时人数估算赔率（实际下注时赔率不同）；数据来自我的历史库、追踪直播间记录和给定直播间本场的题',
      strategy: summary(report.strategy),
      by_factor: report.factors.map((f) => ({ id: f.id, factor: f.name, ...summary(f.result) })),
      baseline_all_A: summary(report.allA),
      baseline_all_B: summary(report.allB),
      current_signals:
        signals?.map(({ prophet: p, decision: d }) => ({
          prophet_id: p.id,
          question: p.question,
          suggestion: sideOf(d.side ?? 0),
          votes: d.votes.map((v) => ({ factor: v.name, side: sideOf(v.side), weight: v.weight })),
          blocked_by: d.blockedBy ? factorName(logic, d.blockedBy) : null,
        })) ?? null,
    };
  },

  async save_factor(args) {
    const s = await loadSettings();
    if (!s.allowEditLogic) throw new Error('用户没有允许 AI 编辑逻辑库（展板 AI › 权限）。可以把规则告诉用户。');
    const parsed = parseCustomFactor(args, Date.now(), 'ai');
    // 同名的视为修改（AI 常常忘了带 id）
    const old = s.logic.custom.find((x) => x.id === parsed.id || x.name === parsed.name);
    const f = old ? { ...parsed, id: old.id, createdAt: old.createdAt } : parsed;
    const exists = !!old;
    if (!exists && s.logic.custom.length >= MAX_CUSTOM) throw new Error(`自定义因子最多 ${MAX_CUSTOM} 个，先删掉没用的`);
    const custom = exists ? s.logic.custom.map((x) => (x.id === f.id ? f : x)) : [...s.logic.custom, f];
    await saveSettings({ ...s, logic: { ...s.logic, custom } });
    return { ok: true, saved: { id: f.id, name: f.name, on: f.on, rule: describeRule(f) }, updated: exists };
  },

  async delete_factor(args) {
    const s = await loadSettings();
    if (!s.allowEditLogic) throw new Error('用户没有允许 AI 编辑逻辑库（展板 AI › 权限）');
    const id = String(args.id ?? '');
    if (!s.logic.custom.some((x) => x.id === id)) throw new Error(`没有自定义因子 ${id}`);
    await saveSettings({ ...s, logic: { ...s.logic, custom: s.logic.custom.filter((x) => x.id !== id) } });
    return { ok: true, deleted: id };
  },

  async paper_bet(args) {
    const s = await loadSettings();
    if (!s.allowPaperBet) throw new Error('用户没有允许 AI 模拟下注（展板 AI › 权限）');
    const side = args.side === 'A' ? 1 : args.side === 'B' ? 2 : args.side === 'SKIP' ? 0 : -1;
    if (side < 0) throw new Error('side 只能是 A、B 或 SKIP');
    const prophetId = String(args.prophet_id ?? '');
    if ((await loadPaper()).some((b) => b.id === prophetId && !b.real)) throw new Error('这道题已经模拟下过了（每题只记一次）');
    const { room, anchor, p } = await liveProphet(num(args.room_id, 0), prophetId);
    if (side && (p.status !== ProphetStatus.Ongoing || p.countDown * 1000 <= Date.now())) throw new Error('这道题已经截止');
    const bet = paperEntry({ room, anchor, p, side: side as Side | 0, args, real: false, auto: false });
    await savePaper([bet]);
    return { ok: true, recorded: { prophet_id: p.id, side: args.side, status: bet.status, counts_now: bet.countsAtBet } };
  },

  async get_paper_bets(args) {
    const list = await loadPaper();
    const sum = (s: PaperSummary) => ({
      settled: s.bets,
      wins: s.wins,
      win_rate: s.bets ? Number((s.wins / s.bets).toFixed(3)) : null,
      pnl: s.pnl,
      roi: Number(s.roi.toFixed(3)),
      max_drawdown: s.maxDrawdown,
      open: s.open,
      skipped: s.skips,
    });
    return {
      paper: sum(summarizePaper(list, false)),
      real: sum(summarizePaper(list, true)),
      recent: list.slice(0, num(args.limit, 30)).map((b) => ({
        prophet_id: b.id,
        real: b.real,
        auto: b.auto,
        time: iso(b.at),
        anchor: b.anchorName,
        question: b.question,
        side: b.side ? sideOf(b.side) : 'SKIP',
        factors: b.factors,
        reason: b.reason,
        status: b.status,
        result: b.result ? sideOf(b.result) : null,
        gain: b.gain ?? null,
        counts_at_bet: b.countsAtBet,
        final_counts: b.finalCounts ?? null,
      })),
    };
  },

  async place_bet(args) {
    if (!(await loadSettings()).allowBet) {
      throw new Error('用户没有允许 AI 下注（扩展设置 › AI 接入 › 允许 AI 下注）。可以把建议告诉用户，由用户自己下注。');
    }
    const side = args.side === 'A' ? 1 : args.side === 'B' ? 2 : 0;
    if (!side) throw new Error('side 只能是 A 或 B');
    const prophetId = String(args.prophet_id ?? '');
    const { room, anchor, p, me } = await liveProphet(num(args.room_id, 0), prophetId);
    if (p.myAnswer) throw new Error(`已经参与过这道题（选了 ${sideOf(p.myAnswer)}）`);
    if (p.status !== ProphetStatus.Ongoing || p.countDown * 1000 <= Date.now()) throw new Error('这道题已经截止');
    const csrf = (await chrome.cookies.get({ url: 'https://www.bilibili.com', name: 'bili_jct' }))?.value;
    if (!csrf) throw new Error('取不到 B 站的 CSRF（bili_jct），请在浏览器里重新登录 B 站');
    await joinProphet({ anchorId: room.anchorUid, uid: me, prophetId, answer: side }, csrf);
    await savePaper([paperEntry({ room, anchor, p, side, args, real: true, auto: false })]);
    return { ok: true, prophet_id: prophetId, side: args.side, ticket: p.ticket, question: p.question };
  },
};

/** 某直播间的一道题（当前接口里的） */
async function liveProphet(roomIdArg: number, prophetId: string) {
  const room = await fetchRoomInit(roomIdArg);
  const me = await uid();
  const [anchor, { prophets }] = await Promise.all([fetchAnchorName(String(room.roomId)), fetchProphets(room.anchorUid, me)]);
  const p = prophets.find((x) => x.id === prophetId);
  if (!p) throw new Error(`直播间 ${room.roomId} 没有预言 ${prophetId}`);
  return { room, anchor, p, me };
}

function paperEntry(o: {
  room: RoomInit;
  anchor: string;
  p: Prophet;
  side: Side | 0;
  args: Record<string, unknown>;
  real: boolean;
  auto: boolean;
}): PaperBet {
  const { p } = o;
  return {
    id: p.id,
    real: o.real,
    auto: o.auto,
    anchorUid: o.room.anchorUid,
    roomId: o.room.roomId,
    anchorName: o.anchor,
    question: p.question,
    answerA: p.answerA,
    answerB: p.answerB,
    ticket: p.ticket,
    side: o.side,
    factors: Array.isArray(o.args.factors) ? o.args.factors.map(String).slice(0, 20) : [],
    reason: typeof o.args.reason === 'string' ? o.args.reason.slice(0, 500) : '',
    at: Math.floor(Date.now() / 1000),
    countsAtBet: { a: p.countA, b: p.countB },
    status: o.side ? 'open' : 'skip',
  };
}

/** AI 的权限（设置里的开关） */
function permissions(s: Settings) {
  const no = '（展板 AI › 权限 里打开）';
  return {
    read: true,
    bet: s.allowBet,
    paper_bet: s.allowPaperBet,
    edit_logic: s.allowEditLogic,
    auto_paper: s.autoPaper && s.allowPaperBet,
    note: [
      s.allowBet ? '可以真实下注（只在用户明确要求时）' : `不能真实下注${no}`,
      s.allowPaperBet ? '可以模拟下注' : `不能模拟下注${no}`,
      s.allowEditLogic ? '可以编辑逻辑库的自定义因子' : `不能编辑逻辑库${no}`,
    ].join('；'),
  };
}

async function onCall(ws: WebSocket, msg: ToolCall): Promise<void> {
  let reply: ExtMessage;
  try {
    if (!TOOL_NAMES.includes(msg.tool)) throw new Error(`未知工具 ${msg.tool}`);
    reply = { type: 'result', id: msg.id, ok: true, result: await handlers[msg.tool](msg.args ?? {}) };
  } catch (e) {
    reply = { type: 'result', id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
}

function connect(port: number): void {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.set(port, ws);
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'hello', version: chrome.runtime.getManifest().version } satisfies ExtMessage));
    publishState();
  };
  ws.onmessage = (ev) => {
    let msg: ToolCall;
    try {
      msg = JSON.parse(String(ev.data)) as ToolCall;
    } catch {
      return;
    }
    if (msg.type === 'call') void onCall(ws, msg);
  };
  ws.onclose = () => {
    if (sockets.get(port) === ws) sockets.delete(port);
    publishState();
  };
}

/** 找一遍本机的桥接程序端口，连上还没连的（没有桥接程序的端口会立刻连接失败） */
function scan(): void {
  if (!enabled) return;
  for (const port of BRIDGE_PORTS) if (!sockets.has(port)) connect(port);
}

/** 按设置开关 MCP 接入；设置变化、启动、定时器唤醒时调用 */
export async function syncMcp(): Promise<void> {
  enabled = (await loadSettings()).mcpEnabled;
  if (enabled) {
    await chrome.alarms.create(MCP_SCAN_ALARM, { periodInMinutes: 0.5 });
    scan();
  } else {
    await chrome.alarms.clear(MCP_SCAN_ALARM);
    for (const ws of sockets.values()) ws.close();
    sockets.clear();
    publishState();
  }
}

export const onMcpAlarm = scan;

/** 执行一个工具（MCP 和「填 API」的模型共用） */
export function runTool(name: ToolName, args: Record<string, unknown>): Promise<unknown> {
  if (!TOOL_NAMES.includes(name)) return Promise.reject(new Error(`未知工具 ${name}`));
  return handlers[name](args);
}
