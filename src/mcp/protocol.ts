// MCP 桥接程序 ⇄ 浏览器扩展 之间的消息格式（本机 WebSocket，JSON）。
// 桥接程序是 harness（Claude Code、Codex、pi、dsh…）启动的 stdio MCP 服务，同时在本机监听端口；
// 扩展后台主动连过来，执行工具调用（扩展有 B 站登录态和本地数据）。
import { FEATURES, OPS, RULE_SIDES } from '../domain/logic';

/** 桥接程序依次尝试的端口：每个 harness 会话一个桥接进程，各占一个 */
export const BRIDGE_PORTS: readonly number[] = Array.from({ length: 10 }, (_, i) => 47830 + i);

export const TOOL_NAMES = [
  'get_status',
  'get_permissions',
  'get_live_prophets',
  'get_history',
  'get_room_records',
  'get_danmaku',
  'get_balance',
  'list_factors',
  'run_strategy',
  'save_factor',
  'delete_factor',
  'paper_bet',
  'get_paper_bets',
  'place_bet',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** 桥接程序 → 扩展：执行一个工具 */
export interface ToolCall {
  type: 'call';
  id: string;
  tool: ToolName;
  args: Record<string, unknown>;
}

/** JSON Schema（工具参数），MCP 和「填 API」的模型调用共用 */
export interface JsonSchema {
  type: 'object';
  properties: Record<string, Record<string, unknown>>;
  required?: string[];
}

export interface ToolSpec {
  name: ToolName;
  description: string;
  inputSchema: JsonSchema;
  /** MCP 工具注解：只读 / 有破坏性 */
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean };
}

const roomId = { type: 'integer', minimum: 1, description: 'B 站直播间房间号（短号也可以）' };
const readOnly = { readOnlyHint: true, openWorldHint: true };
const noArgs: JsonSchema = { type: 'object', properties: {} };

/** 自定义因子（规则）：全部条件满足时投票押 side */
const ruleSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: '因子名（30 字以内）' },
    desc: { type: 'string', description: '这条规则的思路' },
    conditions: {
      type: 'array',
      minItems: 1,
      maxItems: 8,
      description: '条件（全部满足才投票）',
      items: {
        type: 'object',
        properties: {
          feature: {
            type: 'string',
            enum: FEATURES.map((f) => f.key),
            description: FEATURES.map((f) => `${f.key}：${f.label}`).join('；'),
          },
          op: { type: 'string', enum: [...OPS], description: '文字特征（question）只能用 contains / not_contains' },
          value: { type: ['number', 'string'], description: '比较的值' },
          window: { type: 'integer', minimum: 1, maximum: 500, description: 'anchor_rate_a / anchor_count 的「最近多少题」，默认 20' },
        },
        required: ['feature', 'op', 'value'],
      },
    },
    side: {
      type: 'string',
      enum: RULE_SIDES.map((s) => s.value),
      description: RULE_SIDES.map((s) => `${s.value} = ${s.label}`).join('；'),
    },
    weight: { type: 'number', minimum: 0, maximum: 10, default: 1, description: '投票权重' },
  },
  required: ['name', 'conditions', 'side'],
} satisfies JsonSchema;

export const TOOL_SPECS: readonly ToolSpec[] = [
  {
    name: 'get_status',
    description:
      '当前状态：B 站登录账号 UID、最近记录的硬币余额、AI 权限（能否下注）、扩展追踪的直播间及其开播 / 记录状态。先调用它了解环境。',
    inputSchema: noArgs,
    annotations: readOnly,
  },
  {
    name: 'get_permissions',
    description: 'AI 在扩展里的权限：read（读取数据，始终可用）、bet（下注，需用户在扩展设置里允许）。下注前先查。',
    inputSchema: noArgs,
    annotations: readOnly,
  },
  {
    name: 'get_live_prophets',
    description:
      '某直播间正在进行和本场已结束的预言（竞猜）：题目、A / B 选项、门票、两边人数、赔率、猜对预计收益、剩余秒数、我的选择、结果。只在主播开播时有数据。直播间开了 PvZ 场景插件时还返回 pvz：用户填的当前工坊关卡、官网通关 / 失败 / 放弃率、标签、这一关已经第几次尝试。',
    inputSchema: { type: 'object', properties: { room_id: roomId }, required: ['room_id'] },
    annotations: readOnly,
  },
  {
    name: 'get_history',
    description: '我的预言历史（本地库，比 B 站接口的 100 条更多）：题目、答案、我的选择、硬币盈亏、两边人数、主播，按时间倒序。',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 1000, default: 50, description: '最多返回多少条' },
        anchor_name: { type: 'string', description: '只看某个主播（主播名）' },
      },
    },
    annotations: readOnly,
  },
  {
    name: 'get_room_records',
    description:
      '扩展后台追踪记录的某直播间全部预言（含我没参与的题），每题带人数随时间变化的采样；开了 PvZ 插件时带 pvz（当时的关卡、第几次尝试、关卡数据）。直播间需要在扩展设置里加入追踪。',
    inputSchema: {
      type: 'object',
      properties: { room_id: roomId, limit: { type: 'integer', minimum: 1, maximum: 1000, default: 50 } },
      required: ['room_id'],
    },
    annotations: readOnly,
  },
  {
    name: 'get_danmaku',
    description:
      '扩展采集的弹幕（研究用，用户在设置里打开「采集弹幕」后，追踪的直播间有预言时才会采：开题前 3 分钟到最后一道结算后 5 分钟）。不带 room_id 时只返回每个直播间存了多少条、时间范围。带 room_id 时返回 [start, end) 内的弹幕，按时间升序：时间、文字、kind（0 普通 / 1 节奏风暴 / 2 抽奖等自动弹幕）、emote（表情弹幕）、admin（房管）、medal（本房间粉丝牌等级）、guard（大航海 1 总督 2 提督 3 舰长）、who（发送者按天加盐的哈希，只能区分同一天里是不是同一个人）。用来找哪些弹幕信息和预言结果真的相关，可以对照 get_room_records 的题目时间。',
    inputSchema: {
      type: 'object',
      properties: {
        room_id: { ...roomId, description: '可选：直播间房间号；不填只看统计' },
        start: { type: 'string', description: 'ISO 时间，默认 3 小时前' },
        end: { type: 'string', description: 'ISO 时间，默认现在' },
        limit: { type: 'integer', minimum: 1, maximum: 20000, default: 2000 },
      },
    },
    annotations: readOnly,
  },
  {
    name: 'get_balance',
    description: '硬币余额走势：当前余额、预言总盈亏、K 线（开高低收、注数、门票）。',
    inputSchema: {
      type: 'object',
      properties: {
        timeframe: {
          type: 'string',
          enum: ['1m', '5m', '15m', '1h', '4h', '1d', 'session'],
          default: '1h',
          description: 'K 线时段',
        },
        limit: { type: 'integer', minimum: 1, maximum: 500, default: 48, description: '返回最近多少根 K 线' },
      },
    },
    annotations: readOnly,
  },
  {
    name: 'list_factors',
    description:
      '预测逻辑库（类似量化交易的因子库）：全部因子（内置信号 / 过滤因子、AI 或用户写的自定义因子）的 id、开关、参数、规则，以及写自定义因子能用的特征（feature）、比较符（op）、押哪边（side）。',
    inputSchema: noArgs,
    annotations: readOnly,
  },
  {
    name: 'run_strategy',
    description:
      '模拟预测（回测）：把因子组合套到本地历史题目上，返回总盈亏、胜率、收益率、最大回撤、各因子单独表现、全押 A / 全押 B 对照；给了 room_id 时还返回这个组合对该直播间进行中题目的建议。默认用逻辑库里打开的因子；用 use_factors 指定一组因子、用 extra_rules 临时加规则，可以比较不同组合（不会改动逻辑库）。回测按封盘人数估算赔率、样本可能很少，要说明。',
    inputSchema: {
      type: 'object',
      properties: {
        room_id: { ...roomId, description: '可选：给这个直播间进行中的题出建议' },
        anchor_name: { type: 'string', description: '可选：只回测这个主播的题' },
        days: { type: 'integer', minimum: 0, default: 0, description: '只回测最近多少天（0 = 全部）' },
        use_factors: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：只用这些因子 id（内置或自定义，含过滤因子），代替逻辑库当前的开关',
        },
        extra_rules: { type: 'array', items: ruleSchema, description: '可选：临时加入的自定义规则（不保存）' },
      },
    },
    annotations: readOnly,
  },
  {
    name: 'save_factor',
    description:
      '在逻辑库里新建或修改一个自定义因子（规则）：全部条件满足时投票押 side。需要用户允许「AI 编辑逻辑库」。保存前最好先用 run_strategy 的 extra_rules 回测过。带上已有因子的 id 就是修改它。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '可选：要修改的自定义因子 id；不填就是新建' },
        on: { type: 'boolean', default: true, description: '保存后是否打开（打开的因子参与默认策略和逻辑库信号）' },
        ...ruleSchema.properties,
      },
      required: ruleSchema.required,
    },
    annotations: { openWorldHint: false },
  },
  {
    name: 'delete_factor',
    description: '删除一个自定义因子（只能删 custom_ 开头的）。需要用户允许「AI 编辑逻辑库」。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '自定义因子 id' } },
      required: ['id'],
    },
    annotations: { destructiveHint: true, openWorldHint: false },
  },
  {
    name: 'paper_bet',
    description:
      '模拟下注：不花硬币，题目结算后按真实结果和最终人数记盈亏，用来检验你的判断。需要用户允许「AI 模拟下注」。每道题只能记一次；side 填 SKIP 表示分析后决定不下注。factors 写你依据的因子 id，reason 写理由。',
    inputSchema: {
      type: 'object',
      properties: {
        room_id: roomId,
        prophet_id: { type: 'string', description: 'get_live_prophets 返回的 prophet_id' },
        side: { type: 'string', enum: ['A', 'B', 'SKIP'] },
        factors: { type: 'array', items: { type: 'string' }, description: '依据的因子 id' },
        reason: { type: 'string', description: '一两句理由' },
      },
      required: ['room_id', 'prophet_id', 'side', 'reason'],
    },
    annotations: { openWorldHint: true },
  },
  {
    name: 'get_paper_bets',
    description: 'AI 模拟盘的成绩：已结算的盈亏、胜率、收益率、最大回撤，以及最近的单子（含 AI 用真硬币下的注）。',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 200, default: 30, description: '返回最近多少笔' } },
    },
    annotations: readOnly,
  },
  {
    name: 'place_bet',
    description:
      '参与预言（真实下注，会扣门票硬币）。需要用户在扩展设置里打开「允许 AI 下注」，否则返回未授权。side：A = 左边选项（通常是「能」），B = 右边选项。factors、reason 会记在 AI 模拟盘里（标为实盘）。',
    inputSchema: {
      type: 'object',
      properties: {
        room_id: roomId,
        prophet_id: { type: 'string', description: 'get_live_prophets 返回的 prophet_id' },
        side: { type: 'string', enum: ['A', 'B'] },
        factors: { type: 'array', items: { type: 'string' }, description: '依据的因子 id' },
        reason: { type: 'string', description: '一两句理由' },
      },
      required: ['room_id', 'prophet_id', 'side'],
    },
    annotations: { destructiveHint: true, openWorldHint: true },
  },
];

/** 扩展 → 桥接程序 */
export type ExtMessage =
  | { type: 'hello'; version: string }
  | { type: 'result'; id: string; ok: true; result: unknown }
  | { type: 'result'; id: string; ok: false; error: string };
