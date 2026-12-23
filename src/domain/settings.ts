// 用户设置与追踪的直播间
import { fmtCount } from './format';
import { defaultLogic, normalizeLogic, type LogicConfig } from './logic';

/** 投注计数方式：人数 / 硬币（人数 × 门票）/ 硬币|人数 */
export type CoinMode = 'people' | 'coins' | 'both';

export const COIN_MODES: { value: CoinMode; label: string }[] = [
  { value: 'people', label: '人数' },
  { value: 'coins', label: '硬币' },
  { value: 'both', label: '硬币|人数' },
];

/** 长期追踪的直播间 */
export interface TrackedRoom {
  /** 真实房间号（非短号） */
  roomId: number;
  anchorUid: number;
  anchorName: string;
}

/** 「填 API」接入的模型：OpenAI 兼容接口（DeepSeek、通义、Kimi、OpenRouter、Ollama…）或 Anthropic */
export type AiProvider = 'openai' | 'anthropic';

export const AI_PROVIDERS: { value: AiProvider; label: string; defaultBaseUrl: string; modelHint: string }[] = [
  { value: 'openai', label: 'OpenAI 兼容', defaultBaseUrl: 'https://api.openai.com/v1', modelHint: '如 deepseek-chat、gpt-4o-mini' },
  { value: 'anthropic', label: 'Anthropic', defaultBaseUrl: 'https://api.anthropic.com', modelHint: '如 claude-sonnet-4-5' },
];

export interface AiConfig {
  provider: AiProvider;
  /** 空 = 该提供商的默认地址 */
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** 实际请求的接口地址（去掉末尾斜杠） */
export function aiBaseUrl(cfg: AiConfig): string {
  const fallback = AI_PROVIDERS.find((p) => p.value === cfg.provider)?.defaultBaseUrl ?? '';
  return (cfg.baseUrl.trim() || fallback).replace(/\/+$/, '');
}

export type DanmuMode = 'off' | 'auto' | 'manual';

export const DANMU_MODES: { value: DanmuMode; label: string }[] = [
  { value: 'off', label: '关' },
  { value: 'auto', label: '自动' },
  { value: 'manual', label: '手动' },
];

export interface Settings {
  coinMode: CoinMode;
  /** 点选项直接下注，不弹「我猜 / 猜对将获得」确认框 */
  skipConfirm: boolean;
  /** 主面板在当前预言下面显示我的预言历史（最多 100 条） */
  showHistory: boolean;
  /** 主面板列出当前直播间的全部预言，包括已结束和没参与的 */
  showAll: boolean;
  /** 允许本机 harness 通过 MCP 桥接程序连接扩展 */
  mcpEnabled: boolean;
  /** 允许 AI（MCP 或接入的模型）下注；关闭时 AI 只能读数据 */
  allowBet: boolean;
  /** 允许 AI 模拟下注（不花硬币，结算后按真实结果记盈亏） */
  allowPaperBet: boolean;
  /** 每出一道新题，AI（接入的模型）自己分析并模拟下注 */
  autoPaper: boolean;
  /** 允许 AI 在逻辑库里写、改、删自定义因子 */
  allowEditLogic: boolean;
  /** 展板里显示「AI」页 */
  aiTab: boolean;
  ai: AiConfig;
  /** 预测逻辑库：因子开关与参数（模拟预测和 AI 共用） */
  logic: LogicConfig;
  tracked: TrackedRoom[];
  /** 追踪的直播间采集弹幕（研究用，存在本机）：关 / 自动（有预言时）/ 手动（开播期间一直采） */
  danmuMode: DanmuMode;
  /** 场景插件：主播 UID → 插件 id */
  scenes: Record<string, SceneId>;
}

/** 场景插件：按直播间打开，给押注面板加对应场景的内容、给逻辑库加特征 */
export const SCENES = [
  {
    id: 'pvz',
    name: 'PvZ 杂交版（创意工坊关卡）',
    desc: '押注面板上多一张「当前关卡」卡片：填工坊关卡号，从 www.pvzhe.com 取关卡的完成 / 失败 / 放弃人数和标签，每轮题目记下当时的关卡和第几次尝试；逻辑库多出关卡通关率、放弃率、尝试次数、标签、主播过关率等特征。',
  },
] as const;
export type SceneId = (typeof SCENES)[number]['id'];

export const DEFAULT_SETTINGS: Settings = {
  coinMode: 'people',
  skipConfirm: false,
  showHistory: false,
  showAll: false,
  mcpEnabled: false,
  allowBet: false,
  allowPaperBet: false,
  autoPaper: false,
  allowEditLogic: false,
  aiTab: true,
  ai: { provider: 'openai', baseUrl: '', apiKey: '', model: '' },
  logic: defaultLogic(),
  tracked: [],
  danmuMode: 'off',
  scenes: {},
};

const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** 读入的设置可能来自旧版本或被改坏：逐项校验，坏的项用默认值 */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
  const coinMode = COIN_MODES.some((m) => m.value === r.coinMode) ? r.coinMode! : DEFAULT_SETTINGS.coinMode;
  const tracked = Array.isArray(r.tracked)
    ? r.tracked.filter(
        (t): t is TrackedRoom =>
          !!t && Number.isSafeInteger(t.roomId) && Number.isSafeInteger(t.anchorUid) && typeof t.anchorName === 'string',
      )
    : [];
  const ai = (r.ai && typeof r.ai === 'object' ? r.ai : {}) as Partial<AiConfig>;
  return {
    coinMode,
    skipConfirm: bool(r.skipConfirm, DEFAULT_SETTINGS.skipConfirm),
    showHistory: bool(r.showHistory, DEFAULT_SETTINGS.showHistory),
    showAll: bool(r.showAll, DEFAULT_SETTINGS.showAll),
    mcpEnabled: bool(r.mcpEnabled, DEFAULT_SETTINGS.mcpEnabled),
    allowBet: bool(r.allowBet, DEFAULT_SETTINGS.allowBet),
    allowPaperBet: bool(r.allowPaperBet, DEFAULT_SETTINGS.allowPaperBet),
    autoPaper: bool(r.autoPaper, DEFAULT_SETTINGS.autoPaper),
    allowEditLogic: bool(r.allowEditLogic, DEFAULT_SETTINGS.allowEditLogic),
    aiTab: bool(r.aiTab, DEFAULT_SETTINGS.aiTab),
    ai: {
      provider: AI_PROVIDERS.some((p) => p.value === ai.provider) ? ai.provider! : DEFAULT_SETTINGS.ai.provider,
      baseUrl: str(ai.baseUrl),
      apiKey: str(ai.apiKey),
      model: str(ai.model),
    },
    logic: normalizeLogic(r.logic),
    tracked,
    // 旧版本是开关：开着的按「自动」
    danmuMode: DANMU_MODES.some((m) => m.value === r.danmuMode)
      ? r.danmuMode!
      : (r as { danmuCollect?: unknown }).danmuCollect === true
        ? 'auto'
        : DEFAULT_SETTINGS.danmuMode,
    scenes: Object.fromEntries(
      Object.entries(r.scenes && typeof r.scenes === 'object' ? r.scenes : {}).filter(
        ([k, v]) => /^\d+$/.test(k) && SCENES.some((x) => x.id === v),
      ),
    ),
  };
}

/** 一边的投注量：按计数方式显示人数、硬币（人数 × 门票）或两者；门票未知时只能显示人数 */
export function fmtStake(people: number, ticket: number, mode: CoinMode): string {
  if (mode === 'people' || !ticket) return fmtCount(people);
  const coins = fmtCount(people * ticket);
  return mode === 'coins' ? coins : `${coins}|${fmtCount(people)}`;
}
