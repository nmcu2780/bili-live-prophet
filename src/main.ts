// content script 入口
import { createActions } from './app/actions';
import { initialState, Store } from './app/store';
import { mountUI } from './ui/mount';

// 房间号（兼容 /blanc/、/h5/ 前缀路径）
const roomId = location.pathname.match(/^\/(?:blanc\/|h5\/)?(\d+)\/?$/)?.[1];

if (roomId && !document.getElementById('bli-host')) {
  const start = () => {
    const store = new Store(initialState);
    const actions = createActions(roomId, store);
    mountUI(store, actions);
    void actions.init();
    void actions.refreshAll();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
