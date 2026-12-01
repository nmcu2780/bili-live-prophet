// 「填 API」的模型对话：带工具调用的多轮循环。OpenAI 兼容接口与 Anthropic 两种协议。
// 工具与 MCP 共用同一份定义（TOOL_SPECS），执行交给调用方（扩展后台）。
import { aiBaseUrl, type AiConfig } from '../domain/settings';
import { TOOL_SPECS, type ToolName } from '../mcp/protocol';

/** 用户随消息附上的文件：图片给支持识图的模型看，文本文件直接把内容发给模型 */
export type Attachment =
  | { kind: 'image'; name: string; mime: string; /** base64，不含 data: 前缀 */ data: string }
  | { kind: 'text'; name: string; text: string };

/** 界面上的一轮对话 */
export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  attachments?: Attachment[];
}

/** 文本附件拼进消息正文 */
function withTextFiles(t: ChatTurn): string {
  const files = (t.attachments ?? []).filter((a) => a.kind === 'text');
  return [t.content, ...files.map((f) => `\n\n【附件 ${f.name}】\n${f.text}`)].join('');
}

const images = (t: ChatTurn) => (t.attachments ?? []).filter((a): a is Extract<Attachment, { kind: 'image' }> => a.kind === 'image');

/** OpenAI 兼容格式：有图片时 content 用分段数组 */
export function toOpenAiContent(t: ChatTurn): string | unknown[] {
  const imgs = images(t);
  const text = withTextFiles(t);
  if (!imgs.length) return text;
  return [
    { type: 'text', text },
    ...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } })),
  ];
}

/** Anthropic 格式：图片在前、文字在后 */
export function toAnthropicContent(t: ChatTurn): string | unknown[] {
  const imgs = images(t);
  const text = withTextFiles(t);
  if (!imgs.length) return text;
  return [
    ...imgs.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.data } })),
    { type: 'text', text },
  ];
}

export type ChatEvent =
  | { type: 'tool'; name: string; args: Record<string, unknown> }
  | { type: 'tool_done'; name: string; ok: boolean };

export interface ChatContext {
  roomId: number;
  anchorName: string;
}

export type RunTool = (name: ToolName, args: Record<string, unknown>) => Promise<unknown>;

/** 一次对话里最多调用几轮工具，防止模型陷入循环 */
const MAX_STEPS = 16;
/** 单个工具结果给模型的最大长度 */
const MAX_TOOL_TEXT = 24_000;

export function systemPrompt(ctx: ChatContext): string {
  const here = ctx.roomId ? `用户当前在 ${ctx.anchorName || '某主播'} 的直播间（房间号 ${ctx.roomId}）。` : '';
  return [
    '你是 B 站直播间「预言」（硬币竞猜）助手，运行在用户浏览器扩展里。',
    here,
    '预言是二选一竞猜：A 是左边选项（通常「能」），B 是右边选项（通常「不能」）；押对按对面人数 ÷ 己方人数获得额外硬币，押错损失门票。',
    '需要数据时调用工具查询，不要编造。回答用中文，简洁直接。',
    '用户在扩展里配了「预测逻辑库」（因子策略，类似量化交易的因子库），run_strategy 能看到它的回测表现和对当前题的建议；问押哪边时先参考它，再结合其他数据。',
    '给下注建议时，说明依据（历史胜负比例、人数占比、赔率、样本量）和风险，不要夸大把握。',
    '只有用户明确要求下注、并且 get_permissions 显示 bet 为 true 时，才调用 place_bet；没有权限就把建议告诉用户。',
  ]
    .filter(Boolean)
    .join('\n');
}

function toolText(result: unknown, ok: boolean): string {
  const text = ok ? JSON.stringify(result) : `错误：${String(result)}`;
  return text.length > MAX_TOOL_TEXT ? `${text.slice(0, MAX_TOOL_TEXT)}…（已截断）` : text;
}

async function post(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`模型接口返回 ${res.status}：${text.slice(0, 300)}`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`模型接口返回的不是 JSON：${text.slice(0, 200)}`);
  }
}

async function callTool(run: RunTool, name: string, args: Record<string, unknown>, onEvent: (e: ChatEvent) => void) {
  onEvent({ type: 'tool', name, args });
  const known = TOOL_SPECS.some((t) => t.name === name);
  try {
    if (!known) throw new Error(`未知工具 ${name}`);
    const result = await run(name as ToolName, args);
    onEvent({ type: 'tool_done', name, ok: true });
    return { text: toolText(result, true), ok: true };
  } catch (e) {
    onEvent({ type: 'tool_done', name, ok: false });
    return { text: toolText(e instanceof Error ? e.message : e, false), ok: false };
  }
}

const parseArgs = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    const v: unknown = JSON.parse(String(raw || '{}'));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

// ---------- OpenAI 兼容 ----------

interface OpenAiToolCall {
  id: string;
  function: { name: string; arguments: string };
}
interface OpenAiMessage {
  role: string;
  content: string | unknown[] | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

async function chatOpenAi(
  cfg: AiConfig,
  turns: ChatTurn[],
  ctx: ChatContext,
  run: RunTool,
  onEvent: (e: ChatEvent) => void,
  signal?: AbortSignal,
  useTools = true,
): Promise<string> {
  const messages: OpenAiMessage[] = [
    { role: 'system', content: systemPrompt(ctx) },
    ...turns.map((t) => ({ role: t.role, content: toOpenAiContent(t) })),
  ];
  const tools = TOOL_SPECS.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  for (let step = 0; step < MAX_STEPS; step++) {
    const json = (await post(
      `${aiBaseUrl(cfg)}/chat/completions`,
      { authorization: `Bearer ${cfg.apiKey}` },
      { model: cfg.model, messages, ...(useTools ? { tools } : {}) },
      signal,
    )) as { choices?: { message?: OpenAiMessage }[] };
    const msg = json.choices?.[0]?.message;
    if (!msg) throw new Error('模型接口没有返回内容');
    if (!msg.tool_calls?.length) return typeof msg.content === 'string' ? msg.content : '';
    messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls });
    for (const tc of msg.tool_calls) {
      const r = await callTool(run, tc.function.name, parseArgs(tc.function.arguments), onEvent);
      messages.push({ role: 'tool', tool_call_id: tc.id, content: r.text });
    }
  }
  throw new Error('工具调用轮数过多，已停止');
}

// ---------- Anthropic ----------

type AnthropicBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };
interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | unknown[];
}

async function chatAnthropic(
  cfg: AiConfig,
  turns: ChatTurn[],
  ctx: ChatContext,
  run: RunTool,
  onEvent: (e: ChatEvent) => void,
  signal?: AbortSignal,
  useTools = true,
): Promise<string> {
  const messages: AnthropicMessage[] = turns.map((t) => ({ role: t.role, content: toAnthropicContent(t) }));
  const tools = TOOL_SPECS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  const headers = {
    'x-api-key': cfg.apiKey,
    'anthropic-version': '2023-06-01',
    // 从浏览器直接调用 Anthropic 接口需要这个头
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  for (let step = 0; step < MAX_STEPS; step++) {
    const json = (await post(
      `${aiBaseUrl(cfg)}/v1/messages`,
      headers,
      { model: cfg.model, max_tokens: 2048, system: systemPrompt(ctx), messages, ...(useTools ? { tools } : {}) },
      signal,
    )) as { content?: AnthropicBlock[]; stop_reason?: string };
    const blocks = json.content ?? [];
    const uses = blocks.filter((b): b is Extract<AnthropicBlock, { type: 'tool_use' }> => b.type === 'tool_use');
    if (!uses.length) {
      return blocks
        .filter((b): b is Extract<AnthropicBlock, { type: 'text' }> => b.type === 'text')
        .map((b) => b.text)
        .join('');
    }
    messages.push({ role: 'assistant', content: blocks });
    const results: AnthropicBlock[] = [];
    for (const u of uses) {
      const r = await callTool(run, u.name, parseArgs(u.input), onEvent);
      results.push({ type: 'tool_result', tool_use_id: u.id, content: r.text, ...(r.ok ? {} : { is_error: true }) });
    }
    messages.push({ role: 'user', content: results });
  }
  throw new Error('工具调用轮数过多，已停止');
}

/** 跑一轮对话：模型可以多次调用工具，最后返回回答文本 */
export function runChat(
  cfg: AiConfig,
  turns: ChatTurn[],
  ctx: ChatContext,
  run: RunTool,
  onEvent: (e: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<string> {
  if (!cfg.apiKey || !cfg.model) throw new Error('还没填 API Key 或模型名（设置 › AI 接入 › 模型）');
  const impl = cfg.provider === 'anthropic' ? chatAnthropic : chatOpenAi;
  return impl(cfg, turns, ctx, run, onEvent, signal);
}

/** 测试连接：不带工具问一句，返回模型的回答 */
export function testChat(cfg: AiConfig, signal?: AbortSignal): Promise<string> {
  if (!cfg.apiKey || !cfg.model) return Promise.reject(new Error('请先填 API Key 和模型名'));
  const impl = cfg.provider === 'anthropic' ? chatAnthropic : chatOpenAi;
  const turns: ChatTurn[] = [{ role: 'user', content: '只回复两个字：连通' }];
  return impl(cfg, turns, { roomId: 0, anchorName: '' }, async () => null, () => {}, signal, false);
}
