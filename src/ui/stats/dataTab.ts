// 展板「数据」页：顶部切换子模块——量化回测，以及扩展存在本机的各类数据（我的预言、直播间记录、余额快照、AI 模拟单、弹幕、PvZ 关卡）。
// 子模块都是常驻实例：切走再切回来保留筛选；每次进入重新读数据。
import type { Actions } from '../../app/actions';
import type { State, Store } from '../../app/store';
import { fmtBytes } from '../../domain/format';
import { el } from '../dom';
import { createPaperView } from './paperView';
import { createBalanceView, createDanmuView, createPvzView, createRowsView } from './storedData';
import { createStrategyView } from './strategyView';

export interface DataTab {
  root: HTMLElement;
  /** 切到这一页时调用：重新读数据 */
  show(state: State): void;
}

export function createDataTab(store: Store, actions: Actions): DataTab {
  const paper = createPaperView();
  const subs = [
    { key: 'backtest', label: '量化回测', view: createStrategyView(store) },
    { key: 'mine', label: '我的预言', view: createRowsView('mine') },
    { key: 'room', label: '直播间', view: createRowsView('room') },
    { key: 'balance', label: '余额', view: createBalanceView() },
    { key: 'paper', label: '模拟单', view: { root: paper.root, show: (s: State) => paper.update(s) } },
    { key: 'danmu', label: '弹幕', view: createDanmuView() },
    { key: 'pvz', label: '关卡', view: createPvzView() },
  ];
  const root = el('div', 'bli-bt-tab');
  const seg = el('div', 'bli-seg bli-data-seg');
  const usage = el('div', 'bli-set-hint');
  const body = el('div', 'bli-bt-out');
  root.append(seg, usage, body);
  let current = subs[0]!;

  function open(state: State): void {
    for (const [i, s] of subs.entries()) seg.children[i]?.classList.toggle('active', s === current);
    body.replaceChildren(current.view.root);
    current.view.show(state);
  }
  for (const s of subs) {
    const b = el('button', 'bli-seg-btn', s.label);
    b.onclick = () => {
      current = s;
      open(store.state);
    };
    seg.appendChild(b);
  }

  return {
    root,
    show(state) {
      void actions.storageStats().then((st) => {
        usage.textContent = `本机共存 ${fmtBytes(st.bytes)}（不含弹幕）：我的预言 ${st.history} 条 · 直播间题目 ${st.roomProphets} 题 · 余额快照 ${st.balances} 条 · 模拟单 ${state.paper.length} 笔 · 记了关卡的题 ${st.pvzTags} 道`;
      });
      open(state);
    },
  };
}
