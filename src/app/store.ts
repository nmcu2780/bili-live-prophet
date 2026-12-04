// 单一状态源：set 合并补丁并通知订阅者
import type { BalancePoint, ChartRange } from '../domain/balance';
import type { PaperBet } from '../domain/paper';
import type { RoomProphet } from '../domain/room';
import { DEFAULT_SETTINGS, type Settings } from '../domain/settings';
import type { HistoryRecord, Prophet } from '../domain/types';
import type { PvzView } from './pvz';
import type { McpState, TrackState } from './storage';

export type StatsTab = 'total' | 'room' | 'ai' | 'data';

export interface State {
  uid: number;
  /** 当前页面的真实房间号（短号换成长号后）；未取到为 0 */
  roomId: number;
  anchorId: number;
  anchorName: string;
  coins: number | null;
  /** 当前直播间的预言（含历史，prophet.status 区分） */
  prophets: Prophet[];
  /** 用户所有预言历史 */
  history: HistoryRecord[];
  /** 正在提交参与请求 */
  busy: boolean;
  msg: string;
  panelOpen: boolean;
  /** 展板（数据统计副窗，主面板右侧）；只在主面板打开时显示 */
  boardOpen: boolean;
  statsTab: StatsTab;
  /** 余额快照（K 线校准点），时间升序 */
  balances: BalancePoint[];
  /** 余额折线的时间范围 */
  chartRange: ChartRange;
  /** 「各直播间」下拉选中的主播名；空 = 当前直播间 */
  anchorPick: string;
  /** 设置（主面板左侧）；只在主面板打开时显示 */
  settingsOpen: boolean;
  settings: Settings;
  /** 后台追踪状态，按真实房间号 */
  trackState: TrackState;
  /** MCP 连接状态（已连上的桥接程序） */
  mcpState: McpState;
  /** 展板「直播间数据」当前查看的主播与其记录 */
  roomDataAnchor: number;
  roomData: RoomProphet[];
  /** AI 模拟盘（含 AI 的实盘单），按下单时间倒序 */
  paper: PaperBet[];
  /** 场景插件 PvZ：当前直播间打开了才有 */
  pvz: PvzView | null;
}

export const initialState: State = {
  uid: 0,
  roomId: 0,
  anchorId: 0,
  anchorName: '',
  coins: null,
  prophets: [],
  history: [],
  busy: false,
  msg: '',
  panelOpen: false,
  boardOpen: false,
  statsTab: 'total',
  balances: [],
  chartRange: '7d',
  anchorPick: '',
  settingsOpen: false,
  settings: DEFAULT_SETTINGS,
  trackState: {},
  mcpState: { ports: [], updatedAt: 0 },
  roomDataAnchor: 0,
  roomData: [],
  paper: [],
  pvz: null,
};

export type Listener = (state: State, prev: State) => void;

export class Store {
  #state: State;
  readonly #listeners = new Set<Listener>();

  constructor(initial: State) {
    this.#state = initial;
  }

  get state(): State {
    return this.#state;
  }

  set(patch: Partial<State>): void {
    const prev = this.#state;
    this.#state = { ...prev, ...patch };
    for (const fn of this.#listeners) fn(this.#state, prev);
  }

  subscribe(fn: Listener): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }
}
