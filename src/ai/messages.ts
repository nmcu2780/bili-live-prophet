// 内容脚本 ⇄ 后台的 AI 消息格式（只放类型和常量，两边都能引入而不带上对方的代码）
import type { Prophet } from '../domain/types';
import type { ChatContext, ChatEvent, ChatTurn } from './chat';

/** 一次性请求 */
export type AiRequest =
  | { type: 'ai-test' }
  | { type: 'ai-permission' }
  /** 页面拉到当前直播间的题目：后台结算模拟单、触发自动模拟、记 PvZ 关卡 */
  | { type: 'paper-observe'; uid: number; room: { anchorUid: number; roomId: number; anchorName: string }; prophets: Prophet[] };

export type AiTestResult = { ok: true; reply: string } | { ok: false; error: string; needPermission?: string };

/** 对话端口 */
export const AI_PORT = 'bli-ai';
export type AiPortIn = { type: 'chat'; turns: ChatTurn[]; context: ChatContext };
export type AiPortOut =
  | ChatEvent
  | { type: 'done'; text: string }
  | { type: 'error'; message: string; needPermission?: string };
