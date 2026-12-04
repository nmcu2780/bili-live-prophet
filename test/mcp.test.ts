// MCP 桥接：harness 侧用 MCP 客户端调用工具，扩展侧用一个假扩展（WebSocket 客户端）应答
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createHub, type Hub } from '../src/mcp/hub';
import type { ExtMessage, ToolCall } from '../src/mcp/protocol';

const PORTS = [47890, 47891];
let hub: Hub | null = null;
let client: Client | null = null;

async function connectClient(h: Hub): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await h.server.connect(a);
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(b);
  return c;
}

/** 假扩展：收到工具调用就按 reply 应答 */
function fakeExtension(port: number, reply: (call: ToolCall) => ExtMessage, origin = 'chrome-extension://test') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin });
  ws.on('message', (data) => ws.send(JSON.stringify(reply(JSON.parse(String(data)) as ToolCall))));
  return ws;
}

const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

afterEach(async () => {
  await client?.close();
  await hub?.close();
  hub = null;
  client = null;
});

describe('MCP 桥接', () => {
  it('列出全部工具，下注工具标为有破坏性', async () => {
    hub = await createHub({ ports: PORTS });
    client = await connectClient(hub);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'delete_factor',
        'get_balance',
        'get_danmaku',
        'get_history',
        'get_live_prophets',
        'get_paper_bets',
        'get_permissions',
        'get_room_records',
        'get_status',
        'list_factors',
        'paper_bet',
        'place_bet',
        'run_strategy',
        'save_factor',
      ].sort(),
    );
    expect(tools.find((t) => t.name === 'place_bet')?.annotations?.destructiveHint).toBe(true);
  });

  it('工具调用转给扩展执行，结果原样返回；扩展报错时返回 isError', async () => {
    hub = await createHub({ ports: PORTS });
    client = await connectClient(hub);
    const ext = fakeExtension(hub.port, (c) =>
      c.tool === 'place_bet'
        ? { type: 'result', id: c.id, ok: false, error: '用户没有允许 AI 下注' }
        : { type: 'result', id: c.id, ok: true, result: { tool: c.tool, args: c.args } },
    );
    const live = await client.callTool({ name: 'get_live_prophets', arguments: { room_id: 10001 } });
    expect(JSON.parse(text(live))).toEqual({ tool: 'get_live_prophets', args: { room_id: 10001 } });
    const bet = await client.callTool({ name: 'place_bet', arguments: { room_id: 1, prophet_id: '9', side: 'A' } });
    expect(bet.isError).toBe(true);
    expect(text(bet)).toContain('没有允许');
    ext.close();
  });

  it('扩展迟迟不连：在等待时间内连上就继续，超时给出明确提示', async () => {
    hub = await createHub({ ports: PORTS, connectTimeoutMs: 300 });
    client = await connectClient(hub);
    const timeout = await client.callTool({ name: 'get_status', arguments: {} });
    expect(timeout.isError).toBe(true);
    expect(text(timeout)).toContain('启用 MCP 接入');

    const pending = client.callTool({ name: 'get_status', arguments: {} });
    const ext = fakeExtension(hub.port, (c) => ({ type: 'result', id: c.id, ok: true, result: 'ok' }));
    expect(text(await pending)).toBe('"ok"');
    ext.close();
  });

  it('拒绝非扩展来源的连接（网页连不进来）', async () => {
    hub = await createHub({ ports: PORTS });
    const ws = new WebSocket(`ws://127.0.0.1:${hub.port}`, { origin: 'https://evil.example' });
    const err = await new Promise<string>((resolve) => ws.on('error', (e) => resolve(String(e))));
    expect(err).toContain('401');
  });

  it('端口被占用时换下一个', async () => {
    hub = await createHub({ ports: PORTS });
    const second = await createHub({ ports: PORTS });
    expect(second.port).toBe(PORTS[1]);
    await second.close();
  });
});
