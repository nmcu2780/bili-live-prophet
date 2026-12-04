// 后台：「填 API」的模型对话。API Key 只在扩展后台使用，不进入 B 站页面。
// 访问模型接口的域名需要用户单独授权（可选主机权限），授权在扩展自己的小窗口里完成。
import { runChat, testChat } from '../ai/chat';
import { AI_PORT, type AiPortIn, type AiPortOut, type AiRequest, type AiTestResult } from '../ai/messages';
import { loadSettings } from '../app/storage';
import { aiBaseUrl, type AiConfig } from '../domain/settings';
import { runTool } from './mcp';
import { observeProphets } from './paper';
import { observeScene } from './scene';
import { expandProphets } from './vanished';

/** 模型接口地址对应的主机权限匹配串（端口不参与匹配） */
export function originPattern(cfg: AiConfig): string | null {
  try {
    const u = new URL(aiBaseUrl(cfg));
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

async function permissionProblem(cfg: AiConfig): Promise<{ error: string; needPermission?: string } | null> {
  const pattern = originPattern(cfg);
  if (!pattern) return { error: `接口地址不正确：${cfg.baseUrl}` };
  if (await chrome.permissions.contains({ origins: [pattern] })) return null;
  return { error: `还没授权扩展访问 ${pattern.replace('/*', '')}`, needPermission: pattern };
}

async function openPermissionWindow(): Promise<void> {
  const pattern = originPattern((await loadSettings()).ai);
  if (!pattern) return;
  await chrome.windows.create({
    url: chrome.runtime.getURL(`permission.html?origin=${encodeURIComponent(pattern)}`),
    type: 'popup',
    width: 460,
    height: 300,
  });
}

chrome.runtime.onMessage.addListener((msg: AiRequest, _sender, reply) => {
  if (msg?.type === 'paper-observe') {
    void expandProphets(msg.room.anchorUid, msg.uid, msg.prophets).then((full) => {
      void observeProphets(msg.room, full);
      void observeScene(msg.room, full);
    });
    return false;
  }
  if (msg?.type === 'ai-permission') {
    void openPermissionWindow().then(() => reply(true));
    return true;
  }
  if (msg?.type === 'ai-test') {
    void (async (): Promise<AiTestResult> => {
      const cfg = (await loadSettings()).ai;
      const problem = await permissionProblem(cfg);
      if (problem) return { ok: false, ...problem };
      try {
        return { ok: true, reply: await testChat(cfg, AbortSignal.timeout(30_000)) };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    })().then(reply);
    return true;
  }
  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== AI_PORT) return;
  const abort = new AbortController();
  port.onDisconnect.addListener(() => abort.abort());
  const send = (m: AiPortOut) => {
    if (!abort.signal.aborted) port.postMessage(m);
  };
  port.onMessage.addListener((msg: AiPortIn) => {
    if (msg?.type !== 'chat') return;
    void (async () => {
      const cfg = (await loadSettings()).ai;
      const problem = await permissionProblem(cfg);
      if (problem) return send({ type: 'error', message: problem.error, needPermission: problem.needPermission });
      try {
        const text = await runChat(cfg, msg.turns, msg.context, runTool, send, abort.signal);
        send({ type: 'done', text });
      } catch (e) {
        if (!abort.signal.aborted) send({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
  });
});
