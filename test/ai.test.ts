// 「填 API」对话：用假的 fetch 模拟模型接口，检查请求格式和工具调用循环
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runChat, toAnthropicContent, toOpenAiContent } from '../src/ai/chat';
import type { AiConfig } from '../src/domain/settings';

const ctx = { roomId: 10001, anchorName: '示例主播' };

function mockFetch(responses: unknown[]) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(responses.shift()), { status: 200 });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('OpenAI 兼容接口', () => {
  const cfg: AiConfig = { provider: 'openai', baseUrl: 'https://api.deepseek.com/', apiKey: 'sk-x', model: 'deepseek-chat' };

  it('模型调用工具 → 执行 → 结果回传 → 拿到最终回答', async () => {
    const calls = mockFetch([
      {
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'c1', function: { name: 'get_live_prophets', arguments: '{"room_id":10001}' } }],
            },
          },
        ],
      },
      { choices: [{ message: { role: 'assistant', content: '建议押「不能」' } }] },
    ]);
    const run = vi.fn(async () => ({ prophets: [] }));
    const events: string[] = [];
    const text = await runChat(cfg, [{ role: 'user', content: '押哪边' }], ctx, run, (e) => events.push(e.type));

    expect(text).toBe('建议押「不能」');
    expect(run).toHaveBeenCalledWith('get_live_prophets', { room_id: 10001 });
    expect(events).toEqual(['tool', 'tool_done']);
    expect(calls[0]!.url).toBe('https://api.deepseek.com/chat/completions');
    expect(calls[0]!.headers.authorization).toBe('Bearer sk-x');
    expect((calls[0]!.body.tools as unknown[]).length).toBe(14);
    const second = calls[1]!.body.messages as { role: string; tool_call_id?: string; content: string }[];
    expect(second.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1', content: '{"prophets":[]}' });
    expect(second[0]!.content).toContain('10001');
  });

  it('工具报错时把错误回传给模型，而不是中断对话', async () => {
    const calls = mockFetch([
      {
        choices: [
          { message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', function: { name: 'place_bet', arguments: '{}' } }] } },
        ],
      },
      { choices: [{ message: { role: 'assistant', content: '没有下注权限' } }] },
    ]);
    const run = vi.fn(async () => {
      throw new Error('用户没有允许 AI 下注');
    });
    expect(await runChat(cfg, [{ role: 'user', content: '帮我下注' }], ctx, run, () => {})).toBe('没有下注权限');
    const msgs = calls[1]!.body.messages as { content: string }[];
    expect(msgs.at(-1)!.content).toContain('错误：用户没有允许 AI 下注');
  });

  it('接口返回错误状态时给出可读的错误', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"invalid key"}', { status: 401 })));
    await expect(runChat(cfg, [{ role: 'user', content: 'hi' }], ctx, vi.fn(), () => {})).rejects.toThrow(/401.*invalid key/);
  });
});

describe('Anthropic 接口', () => {
  const cfg: AiConfig = { provider: 'anthropic', baseUrl: '', apiKey: 'ak', model: 'claude-x' };

  it('tool_use → tool_result 循环，使用默认地址和必需的请求头', async () => {
    const calls = mockFetch([
      { content: [{ type: 'tool_use', id: 't1', name: 'get_history', input: { limit: 3 } }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: '你今天亏了 183' }], stop_reason: 'end_turn' },
    ]);
    const run = vi.fn(async () => ({ records: [] }));
    const text = await runChat(cfg, [{ role: 'user', content: '我今天怎么样' }], ctx, run, () => {});

    expect(text).toBe('你今天亏了 183');
    expect(run).toHaveBeenCalledWith('get_history', { limit: 3 });
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0]!.headers['x-api-key']).toBe('ak');
    expect(calls[0]!.headers['anthropic-version']).toBe('2023-06-01');
    expect((calls[0]!.body.tools as { input_schema: unknown }[])[0]!.input_schema).toBeDefined();
    const msgs = calls[1]!.body.messages as { role: string; content: unknown }[];
    expect(msgs.at(-1)).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"records":[]}' }],
    });
  });

  it('没填 Key 或模型直接报错', async () => {
    expect(() => runChat({ ...cfg, apiKey: '' }, [], ctx, vi.fn(), () => {})).toThrow(/API Key/);
  });
});

describe('附件', () => {
  const turn = {
    role: 'user' as const,
    content: '看看',
    attachments: [
      { kind: 'image' as const, name: 'a.png', mime: 'image/png', data: 'AAAA' },
      { kind: 'text' as const, name: 'b.csv', text: 'x,y' },
    ],
  };

  it('OpenAI：文本文件拼进正文，图片转 image_url 分段', () => {
    expect(toOpenAiContent(turn)).toEqual([
      { type: 'text', text: '看看\n\n【附件 b.csv】\nx,y' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ]);
    expect(toOpenAiContent({ role: 'user', content: 'hi' })).toBe('hi');
  });

  it('Anthropic：图片转 base64 image 块放在文字前面', () => {
    expect(toAnthropicContent(turn)).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      { type: 'text', text: '看看\n\n【附件 b.csv】\nx,y' },
    ]);
  });
});
