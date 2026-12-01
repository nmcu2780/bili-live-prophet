// MCP 桥接程序入口：由 harness 以 stdio 方式启动（node mcp-bridge.mjs）。
// stdout 留给 MCP 协议，日志一律写 stderr。
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createHub } from './hub';

const log = (msg: string) => process.stderr.write(`[bili-prophet] ${msg}\n`);

try {
  const hub = await createHub({ log });
  await hub.server.connect(new StdioServerTransport());
  const shutdown = () => void hub.close().finally(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // harness 退出时 stdin 结束
  process.stdin.on('end', shutdown);
  process.stdin.on('close', shutdown);
} catch (e) {
  log(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
