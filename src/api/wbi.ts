// B 站网页端 WBI 签名：部分接口（如弹幕令牌 getDanmuInfo）不签名会返回 -352
import { md5 } from './md5';

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41,
  13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34,
  44, 52,
];

/** img_key + sub_key（来自 nav 接口 wbi_img 两个 URL 的文件名）打乱后取前 32 位 */
export function mixinKey(imgKey: string, subKey: string): string {
  const raw = imgKey + subKey;
  return MIXIN_KEY_ENC_TAB.map((i) => raw[i] ?? '')
    .join('')
    .slice(0, 32);
}

/** 从 wbi_img 的 URL 取出文件名（不含扩展名） */
export const keyFromUrl = (url: string) => url.slice(url.lastIndexOf('/') + 1).split('.')[0] ?? '';

/** 给参数加上 wts 与 w_rid，返回签好的查询串 */
export function signWbi(params: Record<string, string | number>, key: string, nowSec: number): string {
  const all: Record<string, string> = { wts: String(nowSec) };
  for (const [k, v] of Object.entries(params)) all[k] = String(v).replace(/[!'()*]/g, '');
  const query = Object.keys(all)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(all[k]!)}`)
    .join('&');
  return `${query}&w_rid=${md5(query + key)}`;
}
