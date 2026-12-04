// 内容脚本 → 后台：取 PvZ 关卡数据（官网是跨域请求，只能在后台发）
import type { PvzLevel } from './pvz';

export type PvzRequest = { type: 'pvz-fetch'; level: number };
export type PvzResult = { ok: true; level: PvzLevel } | { ok: false; error: string };
