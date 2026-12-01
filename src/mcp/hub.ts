// MCP 桥接核心：MCP 工具定义 + 等待浏览器扩展连接 + 把工具调用转给扩展执行。
// 只监听 127.0.0.1，并且只接受浏览器扩展发起的连接（Origin 为 chrome-extension://），网页连不进来。
import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { WebSocketServer, type WebSocket } from 'ws';
import { BRIDGE_PORTS, TOOL_SPECS, type ExtMessage, type ToolCall, type ToolName } from './protocol';

export interface HubOptions {
  ports?: readonly number[];
  /** 扩展还没连上时，工具调用最多等多久（扩展后台约每 30 秒找一次桥接程序） */
  connectTimeoutMs?: number;
  /** 单次工具调用的超时 */
  callTimeoutMs?: number;
  log?: (msg: string) => void;
}

export interface Hub {
  server: Server;
  port: number;
  close(): Promise<void>;
}

const NOT_CONNECTED =
  '浏览器扩展没有连上 MCP 桥接程序。请确认：浏览器开着、扩展已启用，并在扩展「设置 › AI 接入」里打开了「启用 MCP 接入」。扩展每 30 秒左右会自动寻找一次。';

async function listen(ports: readonly number[]): Promise<{ wss: WebSocketServer; port: number }> {
  for (const port of ports) {
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port,
      verifyClient: (info: { origin?: string }) => (info.origin ?? '').startsWith('chrome-extension://'),
    });
    const listening = Promise.withResolvers<boolean>();
    wss.once('listening', () => listening.resolve(true));
    wss.once('error', () => listening.resolve(false));
    const ok = await listening.promise;
    if (ok) return { wss, port };
    wss.close();
  }
  throw new Error(`端口 ${ports[0]}–${ports.at(-1)} 都被占用（同时开着的 harness 会话太多？）`);
}

export async function createHub(opts: HubOptions = {}): Promise<Hub> {
  const log = opts.log ?? (() => {});
  const connectTimeout = opts.connectTimeoutMs ?? 35_000;
  const callTimeout = opts.callTimeoutMs ?? 30_000;
  const { wss, port } = await listen(opts.ports ?? BRIDGE_PORTS);
  log(`监听 127.0.0.1:${port}，等待浏览器扩展连接`);

  let ext: WebSocket | null = null;
  const waiters = new Set<() => void>();
  const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  wss.on('connection', (ws) => {
    ext?.close();
    ext = ws;
    log('浏览器扩展已连接');
    for (const w of waiters) w();
    waiters.clear();
    ws.on('message', (data) => {
      let msg: ExtMessage;
      try {
        msg = JSON.parse(String(data)) as ExtMessage;
      } catch {
        return;
      }
      if (msg.type !== 'result') return;
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error));
    });
    ws.on('close', () => {
      if (ext === ws) ext = null;
      log('浏览器扩展已断开');
    });
  });

  async function waitForExtension(): Promise<WebSocket> {
    if (ext) return ext;
    const arrived = Promise.withResolvers<void>();
    const done = () => {
      clearTimeout(timer);
      arrived.resolve();
    };
    const timer = setTimeout(() => {
      waiters.delete(done);
      arrived.reject(new Error(NOT_CONNECTED));
    }, connectTimeout);
    waiters.add(done);
    await arrived.promise;
    if (!ext) throw new Error(NOT_CONNECTED);
    return ext;
  }

  async function call(tool: ToolName, args: Record<string, unknown>): Promise<unknown> {
    const ws = await waitForExtension();
    const id = randomUUID();
    const msg: ToolCall = { type: 'call', id, tool, args };
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`扩展执行 ${tool} 超时`));
    }, callTimeout);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify(msg));
    return promise;
  }

  // 用底层 Server 直接注册 JSON Schema，和扩展里「填 API」的模型调用共用同一份工具定义
  const server = new Server({ name: 'bili-prophet', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_SPECS.map((t) => ({ ...t })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name as ToolName;
    if (!TOOL_SPECS.some((t) => t.name === name)) {
      return { content: [{ type: 'text', text: `未知工具 ${name}` }], isError: true };
    }
    try {
      const result = await call(name, req.params.arguments ?? {});
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (e) {
      return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
    }
  });

  return {
    server,
    port,
    close: async () => {
      for (const p of pending.values()) clearTimeout(p.timer);
      ext?.close();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await server.close();
    },
  };
}
