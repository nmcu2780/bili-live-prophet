// 展板：数据统计副窗，由布局放在主面板右侧，不遮挡最新预言
import type { Actions } from '../app/actions';
import type { State, StatsTab, Store } from '../app/store';
import { el } from './dom';
import { createAiTab, type AiTab } from './stats/aiTab';
import { createBalanceChart, type BalanceChart } from './stats/balanceChart';
import { createDataTab, type DataTab } from './stats/dataTab';
import { roomChoices, roomDataTab } from './stats/roomData';
import { totalTab } from './stats/tabs';

export interface TabContext {
  actions: Actions;
  /** 资产图：常驻实例，重绘时复用 */
  chart: BalanceChart;
  /** AI 页（对话 + 模拟盘）：常驻实例，切走再切回来状态还在 */
  ai: AiTab;
  /** 数据页：常驻实例，进入时重新读数据 */
  data: DataTab;
  store: Store;
}

const TABS: { key: StatsTab; label: string; render: (s: State, ctx: TabContext) => HTMLElement[] }[] = [
  { key: 'total', label: '总数据', render: totalTab },
  { key: 'room', label: '直播间数据', render: roomDataTab },
  {
    key: 'ai',
    label: 'AI',
    render: (s, ctx) => {
      ctx.ai.update(s);
      return [ctx.ai.root];
    },
  },
  {
    key: 'data',
    label: '数据',
    render: (s, ctx) => {
      ctx.data.show(s);
      return [ctx.data.root];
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
    ai: createAiTab(store, actions),
    data: createDataTab(store, actions),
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
    // AI 页和数据页不跟着数据刷新重建（会打断输入、滚动和选择）；AI 页自己按需刷新（模型配置、模拟单）
    if (state.statsTab === 'ai' && !tabChanged) {
      if (state.settings !== prev.settings || state.paper !== prev.paper) ctx.ai.update(state);
      return;
    }
    if (state.statsTab === 'data' && !tabChanged) return;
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
          state.chartRange !== prev.chartRange ||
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
