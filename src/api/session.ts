// 登录态：复用网页端 Cookie，只读不存
import { get, MAIN_API } from './http';

export function readCookie(name: string): string {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return m?.[1] ?? '';
}

/** CSRF token（bili_jct） */
export const csrfToken = () => readCookie('bili_jct');

/** 当前登录用户 UID：优先 Cookie，其次 nav 接口；未登录返回 0 */
export async function fetchUid(): Promise<number> {
  const fromCookie = Number(readCookie('DedeUserID'));
  if (fromCookie) return fromCookie;
  try {
    const nav = await get<{ mid?: number }>(MAIN_API, '/x/web-interface/nav');
    return Number(nav.mid) || 0;
  } catch {
    return 0;
  }
}
