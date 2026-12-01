// 在 Shadow DOM 中挂载界面，并负责悬浮按钮拖动与窗口布局
import type { Actions } from '../app/actions';
import type { State, Store } from '../app/store';
import { el } from './dom';
import { makeDraggable } from './drag';
import { defaultFabPos, fabRect, placeWindows, type Point, type Rect, type Size } from './layout';
import { createPanel } from './panel';
import { createSettingsWindow, settingsVisible } from './settingsWindow';
import { boardVisible, createSideWindow } from './sideWindow';
import { installTips } from './tip';
import css from './style.css';

// 只存按钮坐标，与登录态无关
const FAB_KEY = 'bli:fab-pos';

function loadFabPos(): Point | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(FAB_KEY) ?? 'null');
    if (v && typeof v === 'object' && 'x' in v && 'y' in v && Number.isFinite(v.x) && Number.isFinite(v.y)) {
      return { x: Number(v.x), y: Number(v.y) };
    }
  } catch {
    // 损坏的值当作没有
  }
  return null;
}

const viewport = (): Size => ({
  w: document.documentElement.clientWidth || window.innerWidth,
  h: document.documentElement.clientHeight || window.innerHeight,
});

function applyRect(node: HTMLElement, r: Rect): void {
  node.style.left = `${r.x}px`;
  node.style.top = `${r.y}px`;
  node.style.width = `${r.w}px`;
  node.style.height = `${r.h}px`;
}

export function mountUI(store: Store, actions: Actions): void {
  const host = el('div');
  host.id = 'bli-host';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = el('style');
  style.textContent = css;

  // 悬浮按钮（紫色水晶球 + 白色五角星），可拖动
  const fab = el('div', 'bli-fab');
  fab.title = '预言（可拖动）';
  fab.appendChild(el('span', 'bli-fab-star'));

  const settings = createSettingsWindow(store, actions);
  const side = createSideWindow(store, actions);
  const panel = createPanel(store, actions);
  const root = el('div', 'bli-root');
  root.append(settings.root, side.root, panel.root, fab);
  installTips(root);
  shadow.append(style, root);
  document.body.appendChild(host);

  let fabPos = loadFabPos() ?? defaultFabPos(viewport());

  function layout(): void {
    const vp = viewport();
    const f = fabRect(fabPos, vp);
    fabPos = { x: f.x, y: f.y };
    fab.style.left = `${f.x}px`;
    fab.style.top = `${f.y}px`;
    const s = store.state;
    if (!s.panelOpen) return;
    const rects = placeWindows(f, vp, { left: settingsVisible(s), right: boardVisible(s) });
    applyRect(panel.root, rects.panel);
    if (rects.left) applyRect(settings.root, rects.left);
    if (rects.right) applyRect(side.root, rects.right);
  }

  makeDraggable(fab, {
    getPos: () => fabPos,
    setPos: (p) => {
      fabPos = p;
      layout();
    },
    onTap: () => {
      const panelOpen = !store.state.panelOpen;
      store.set({ panelOpen });
      if (panelOpen) void actions.refreshAll();
    },
    onDragEnd: () => {
      try {
        localStorage.setItem(FAB_KEY, JSON.stringify(fabPos));
      } catch {
        // 存不了就只在本次页面有效
      }
    },
  });
  window.addEventListener('resize', layout);

  const update = (state: State, prev: State | null) => {
    if (
      !prev ||
      state.panelOpen !== prev.panelOpen ||
      state.boardOpen !== prev.boardOpen ||
      state.settingsOpen !== prev.settingsOpen
    ) {
      layout();
    }
    panel.update(state, prev);
    settings.update(state, prev);
    side.update(state, prev);
  };
  store.subscribe(update);
  update(store.state, null);
}
