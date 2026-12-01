// B 站接口的 HTTP 层：统一 JSON 解析与错误
export const LIVE_API = 'https://api.live.bilibili.com';
export const MAIN_API = 'https://api.bilibili.com';

/** B 站接口的通用返回 */
export interface ApiResponse<T> {
  code: number;
  message?: string;
  data?: T;
}

/** 网络失败、非 JSON、或业务 code ≠ 0 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Params = Record<string, string | number | boolean>;

const toSearch = (params: Params) =>
  new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));

/** 发请求并取出 data；code ≠ 0（或要求 data 却缺失）时抛 ApiError */
async function request<T>(url: string, init: RequestInit, requireData: boolean): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, credentials: 'include' });
  } catch (e) {
    throw new ApiError(`网络错误：${e instanceof Error ? e.message : String(e)}`);
  }
  let body: ApiResponse<T>;
  try {
    body = (await res.json()) as ApiResponse<T>;
  } catch {
    throw new ApiError(`响应解析失败 (http ${res.status})`, undefined, res.status);
  }
  if (body.code !== 0 || (requireData && body.data == null)) {
    throw new ApiError(body.message || `请求失败 (code ${body.code})`, body.code, res.status);
  }
  return body.data as T;
}

export function get<T>(base: string, path: string, params: Params = {}): Promise<T> {
  const qs = toSearch(params).toString();
  return request<T>(`${base}${path}${qs ? `?${qs}` : ''}`, {}, true);
}

/** 表单 POST，自动带上 CSRF；成功时 data 可能为空 */
export function post<T>(base: string, path: string, data: Params, csrf: string): Promise<T | undefined> {
  const body = toSearch({ ...data, csrf_token: csrf, csrf, visit_id: '' });
  return request<T | undefined>(
    `${base}${path}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    },
    false,
  );
}
