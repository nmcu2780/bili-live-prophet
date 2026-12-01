// 展板：数据统计副窗，由布局放在主面板右侧，不遮挡最新预言
import type { Actions } from '../app/actions';
import type { State, StatsTab, Store } from '../app/store';
import { el } from './dom';
import { createAiChat, type AiChat } from './stats/aiChat';
import { createBacktestTab, type BacktestTab } from './stats/backtestTab';
import { createBalanceChart, type BalanceChart } from './stats/balanceChart';
import { roomChoices, roomDataTab } from './stats/roomData';
import { totalTab } from './stats/tabs';

export interface TabContext {
  actions: Actions;
  /** 资产图：常驻实例，重绘时复用 */
  chart: BalanceChart;
  /** AI 对话：常驻实例，切走再切回来对话还在 */
  aiChat: AiChat;
  /** 回测：常驻实例，进入时重新读数据 */
  backtest: BacktestTab;
  store: Store;
}

const TABS: { key: StatsTab; label: string; render: (s: State, ctx: TabContext) => HTMLElement[] }[] = [
  { key: 'total', label: '总数据', render: totalTab },
  { key: 'room', label: '直播间数据', render: roomDataTab },
  {
    key: 'ai',
    label: 'AI',
    render: (s, ctx) => {
      ctx.aiChat.update(s);
      return [ctx.aiChat.root];
    },
  },
  {
    key: 'backtest',
    label: '回测',
    render: (s, ctx) => {
      ctx.backtest.show(s);
      return [ctx.backtest.root];
    },
  },
];
export interface SideWindow {
  root: HTMLElement;
  update(state: State, prev: State | null): void;
}

export const boardVisible = (s: State) => s.panelOpen && s.boardOpen;

export function createSideWindow(store: Store, actions: Actions): SideWindow {
  const root = el('div', 'bli-side');
  const close = el('button', 'bli-icon-btn bli-head-right', '×');
  close.title = '关闭';
  close.onclick = () => store.set({ boardOpen: false });
  const head = el('div', 'bli-head');
  head.append(el('div', 'bli-head-left'), el('div', 'bli-head-title', '展板'), close);

  const tabBar = el('div', 'bli-side-tabs');
  const tabButtons = TABS.map((t) => {
    const b = el('button', 'bli-side-tab', t.label);
    b.onclick = () => store.set({ statsTab: t.key });
    return b;
  });
  tabBar.append(...tabButtons);
  const body = el('div', 'bli-side-body');
  root.append(head, tabBar, body);
  const ctx: TabContext = {
    actions,
    store,
    chart: createBalanceChart(store),
    aiChat: createAiChat(store, actions),
    backtest: createBacktestTab(store),
  };

  /** 进入「直播间数据」时读入记录：保留已选的，否则看当前直播间 */
  function enterRoomData(state: State): void {
    const choices = roomChoices(state);
    const anchor = choices.some((r) => r.anchorUid === state.roomDataAnchor)
      ? state.roomDataAnchor
      : choices[0]?.anchorUid;
    if (anchor) void actions.showRoomData(anchor);
  }

  function update(state: State, prev: State | null): void {
    const visible = boardVisible(state);
    const wasVisible = prev !== null && boardVisible(prev);
    if (visible !== wasVisible) root.classList.toggle('bli-open', visible);
    if (!visible) return;
    // 设置里关掉了 AI 页：隐藏标签，正在看就退回总数据
    tabButtons[TABS.findIndex((t) => t.key === 'ai')]!.hidden = !state.settings.aiTab;
    if (state.statsTab === 'ai' && !state.settings.aiTab) {
      store.set({ statsTab: 'total' });
      return;
    }
    const tabChanged = !wasVisible || state.statsTab !== prev.statsTab;
    // AI 页和回测页不跟着数据刷新重建（会打断输入、滚动和选择）；AI 页只同步模型是否已配置
    if (state.statsTab === 'ai' && !tabChanged) {
      if (state.settings !== prev.settings) ctx.aiChat.update(state);
      return;
    }
    if (state.statsTab === 'backtest' && !tabChanged) return;
    if (
      state.statsTab === 'room' &&
      (tabChanged || state.settings.tracked !== prev?.settings.tracked || state.anchorId !== prev?.anchorId)
    ) {
      enterRoomData(state);
    }
    const stale =
      tabChanged ||
      state.history !== prev.history ||
      state.prophets !== prev.prophets ||
      state.anchorName !== prev.anchorName ||
      state.anchorId !== prev.anchorId ||
      state.settings !== prev.settings ||
      (state.statsTab === 'total' &&
        (state.balances !== prev.balances ||
          state.coins !== prev.coins ||
          state.chartTf !== prev.chartTf ||
          state.chartMode !== prev.chartMode ||
          state.anchorPick !== prev.anchorPick)) ||
      (state.statsTab === 'room' &&
        (state.roomData !== prev.roomData ||
          state.roomDataAnchor !== prev.roomDataAnchor ||
          state.trackState !== prev.trackState));
    if (!stale) return;
    if (tabChanged) body.scrollTop = 0;
    body.classList.toggle('chat', state.statsTab === 'ai');
    TABS.forEach((t, i) => tabButtons[i]?.classList.toggle('active', t.key === state.statsTab));
    const tab = TABS.find((t) => t.key === state.statsTab) ?? TABS[0]!;
    body.replaceChildren(...tab.render(state, ctx));
  }

  return { root, update };
}
