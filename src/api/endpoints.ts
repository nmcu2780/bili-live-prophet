// 每个 B 站接口一个函数；失败抛 ApiError
import type { HistoryRecord, Prophet, Side } from '../domain/types';
import { get, LIVE_API, MAIN_API, post } from './http';
import { toHistoryRecord, toProphet, type RawHistoryItem, type RawProphetItem } from './mappers';
import { keyFromUrl, mixinKey, signWbi } from './wbi';

const ELDEN = '/xlive/app-ucenter/v1/elden';

export interface RoomInit {
  /** 真实房间号（短号会被换成长号） */
  roomId: number;
  anchorUid: number;
  /** 1 = 直播中 */
  liveStatus: number;
}

/** 房间号（含短号）-> 真实房间号、主播 UID、开播状态 */
export async function fetchRoomInit(roomId: string | number): Promise<RoomInit> {
  const data = await get<{ room_id: number; uid: number; live_status: number }>(LIVE_API, '/room/v1/Room/room_init', {
    id: roomId,
  });
  return { roomId: data.room_id, anchorUid: data.uid, liveStatus: data.live_status };
}

/** 当前登录用户 UID（未登录为 0）与 WBI 签名用的混合密钥 */
export async function fetchNavWbi(): Promise<{ uid: number; wbiKey: string }> {
  // 未登录时 nav 返回 code -101 但仍带 wbi_img，所以不能走 get() 的 code 校验
  const res = await fetch(`${MAIN_API}/x/web-interface/nav`, { credentials: 'include' });
  const body = (await res.json()) as { data?: { mid?: number; wbi_img?: { img_url?: string; sub_url?: string } } };
  const img = body.data?.wbi_img;
  return {
    uid: Number(body.data?.mid) || 0,
    wbiKey: img?.img_url && img.sub_url ? mixinKey(keyFromUrl(img.img_url), keyFromUrl(img.sub_url)) : '',
  };
}

/** 弹幕长连接的令牌与服务器地址（需要 WBI 签名） */
export async function fetchDanmuInfo(roomId: number, wbiKey: string): Promise<{ token: string; hosts: string[] }> {
  const query = signWbi({ id: roomId, type: 0, web_location: '444.8' }, wbiKey, Math.floor(Date.now() / 1000));
  const data = await get<{ token: string; host_list?: { host: string; wss_port: number }[] }>(
    LIVE_API,
    `/xlive/web-room/v1/index/getDanmuInfo?${query}`,
  );
  const hosts = (data.host_list ?? []).map((h) => `wss://${h.host}:${h.wss_port}/sub`);
  return { token: data.token, hosts: hosts.length ? hosts : ['wss://broadcastlv.chat.bilibili.com/sub'] };
}

/** 主播名：getRoomBaseInfo，失败时退回 get_anchor_in_room；都失败返回 '' */
export async function fetchAnchorName(roomId: string): Promise<string> {
  try {
    const data = await get<{ by_room_ids?: Record<string, { uname?: string }> }>(
      LIVE_API,
      '/xlive/web-room/v1/index/getRoomBaseInfo',
      { req_biz: 'web_room_componet', room_ids: roomId },
    );
    const rooms = data.by_room_ids;
    const room = rooms && (rooms[roomId] ?? Object.values(rooms)[0]);
    if (room?.uname) return room.uname;
  } catch {
    // 走兜底
  }
  try {
    const data = await get<{ info?: { uname?: string } }>(LIVE_API, '/live_user/v1/UserInfo/get_anchor_in_room', {
      roomid: roomId,
    });
    return data.info?.uname ?? '';
  } catch {
    return '';
  }
}

/** 主播的预言列表（含历史）与余额 */
export async function fetchProphets(
  anchorId: number,
  uid: number,
): Promise<{ prophets: Prophet[]; balance: number | null }> {
  const data = await get<{ prophets?: RawProphetItem[]; user_smh_num?: number }>(LIVE_API, `${ELDEN}/get_by_user`, {
    anchor_id: anchorId,
    uid,
    with_history: true,
  });
  const list = Array.isArray(data.prophets) ? data.prophets : [];
  return {
    prophets: list.map(toProphet).filter((p) => p !== null),
    balance: typeof data.user_smh_num === 'number' ? data.user_smh_num : null,
  };
}

/** 粉丝团接口给出的余额，用于交叉校验；取不到返回 null */
export async function fetchFansGroupBalance(anchorId: number, uid: number): Promise<number | null> {
  const data = await get<{ smh_num?: number }>(LIVE_API, `${ELDEN}/is_in_fans_group`, { anchor_id: anchorId, uid });
  return typeof data.smh_num === 'number' ? data.smh_num : null;
}

/** 用户所有预言历史（接口路径里的 hsitory 拼写来自 B 站） */
export async function fetchHistory(uid: number): Promise<HistoryRecord[]> {
  const data = await get<{ prophet_history?: RawHistoryItem[] }>(LIVE_API, `${ELDEN}/hsitory_user`, { uid });
  return (data.prophet_history ?? []).map(toHistoryRecord).filter((h) => h !== null);
}

export async function joinProphet(
  args: { anchorId: number; uid: number; prophetId: string; answer: Side },
  csrf: string,
): Promise<void> {
  await post<unknown>(
    LIVE_API,
    `${ELDEN}/user_join`,
    { anchor_id: args.anchorId, uid: args.uid, prophet_id: args.prophetId, answer: args.answer },
    csrf,
  );
}
