// 弹幕采集（研究用）：从 DANMU_MSG 里取出分析要用的字段。
// 不存用户名和 UID：发送者只留一个按天加盐的短哈希（能数「多少不同的人」，认不出是谁）。

/** 弹幕只保留最近这么多天 */
export const DANMU_KEEP_DAYS = 30;

/** 一条存下来的弹幕 */
export interface DanmuRecord {
  /** 真实房间号 */
  room: number;
  /** 发送时间（毫秒） */
  t: number;
  text: string;
  /** 0 普通，1 节奏风暴，2 抽奖等自动弹幕 */
  kind: number;
  /** 是表情弹幕 */
  emote: boolean;
  /** 房管 */
  admin: boolean;
  /** 这个直播间的粉丝牌等级，没戴本房间的牌为 0 */
  medal: number;
  /** 大航海：0 无，1 总督，2 提督，3 舰长 */
  guard: number;
  /** 发送者：按天加盐的哈希（8 位十六进制） */
  who: string;
}

/** 解析出来、还没算发送者哈希的一条弹幕；senderKey 只在内存里用来算哈希 */
export type ParsedDanmu = Omit<DanmuRecord, 'who'> & { senderKey: string };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * 解析一条 DANMU_MSG（cmd 可能带后缀，如 DANMU_MSG:4:0:2:2:2:0）。
 * info[0] 元数据（[4] 毫秒时间，[7] UID 的 CRC32，[9] 弹幕类型，[12] 表情），info[1] 文字，
 * info[2] 用户（[0] UID，[2] 房管），info[3] 粉丝牌（[0] 等级，[3] 房间号，[12] 主播 UID），info[7] 大航海等级。
 */
export function parseDanmu(body: unknown, roomId: number, anchorUid: number, now = Date.now()): ParsedDanmu | null {
  const b = body as { cmd?: unknown; info?: unknown };
  if (typeof b?.cmd !== 'string' || !b.cmd.startsWith('DANMU_MSG') || !Array.isArray(b.info)) return null;
  const info = b.info as unknown[];
  const text = info[1];
  if (typeof text !== 'string' || !text) return null;
  const meta = Array.isArray(info[0]) ? (info[0] as unknown[]) : [];
  const user = Array.isArray(info[2]) ? (info[2] as unknown[]) : [];
  const medal = Array.isArray(info[3]) ? (info[3] as unknown[]) : [];
  const ownMedal = medal.length > 0 && (num(medal[3]) === roomId || (anchorUid > 0 && num(medal[12]) === anchorUid));
  const uid = num(user[0]);
  const crc = typeof meta[7] === 'string' ? meta[7] : '';
  return {
    room: roomId,
    t: num(meta[4]) || now,
    text,
    kind: num(meta[9]),
    emote: num(meta[12]) === 1,
    admin: num(user[2]) === 1,
    medal: ownMedal ? num(medal[0]) : 0,
    guard: num(info[7]),
    senderKey: uid ? `u${uid}` : crc ? `c${crc}` : '',
  };
}

/** 内容脚本 → 后台：弹幕库的统计 / 清空（弹幕存在后台的 IndexedDB 里，页面读不到） */
export type DanmuRequest =
  | { type: 'danmu-stats' }
  | { type: 'danmu-clear' }
  /** 某直播间 [from, to)（毫秒）内的弹幕，按时间升序，最多 limit 条 */
  | { type: 'danmu-query'; room: number; from: number; to: number; limit: number };

export interface DanmuRoomStats {
  room: number;
  count: number;
  /** 最早 / 最晚一条的时间（毫秒） */
  first: number;
  last: number;
}

/** 预言结算后再采这么久（毫秒）：结算后的反应也有分析价值 */
export const DANMU_AFTER_MS = 5 * 60_000;
/** 开题前的弹幕在内存里先留这么久（毫秒），开题时一并存下：分析要看开题前几分钟 */
export const DANMU_BEFORE_MS = 3 * 60_000;

/**
 * 一个直播间的弹幕采集窗口：有进行中 / 等待结算的预言时采，最后一道结算后再采 DANMU_AFTER_MS；
 * 窗口外的弹幕只在内存里留最近 DANMU_BEFORE_MS，开题时补存，其余丢掉。
 */
export class DanmuGate<T extends { t: number }> {
  #until = 0;
  #active = false;
  #pre: T[] = [];

  /** 拉到最新预言时调用：active = 有进行中或等待结算的题；返回开题时要补存的开题前弹幕 */
  observe(active: boolean, now: number): T[] {
    const opened = active && !this.#active && now >= this.#until;
    if (active) this.#until = Infinity;
    else if (this.#active) this.#until = now + DANMU_AFTER_MS;
    this.#active = active;
    if (!opened) return [];
    const pre = this.#pre.filter((d) => d.t >= now - DANMU_BEFORE_MS);
    this.#pre = [];
    return pre;
  }

  /** 收到一条弹幕：在窗口内返回 true（要存）；否则放进开题前缓冲 */
  offer(d: T, now: number): boolean {
    if (now < this.#until) return true;
    this.#pre.push(d);
    // 按时间裁掉太旧的；偶尔整理一次，避免每条都复制数组
    if (this.#pre.length > 64 && this.#pre[0]!.t < now - DANMU_BEFORE_MS) {
      this.#pre = this.#pre.filter((x) => x.t >= now - DANMU_BEFORE_MS);
    }
    return false;
  }
}
