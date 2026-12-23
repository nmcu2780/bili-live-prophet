// 主面板（仿 App「预言」页）：规则、预言卡片、余额；定时刷新
import { fmtTime } from '../domain/format';
import { ProphetStatus, type HistoryRecord, type Prophet, type Side } from '../domain/types';
import type { Actions } from '../app/actions';
import type { State, Store } from '../app/store';
import { showDialog } from './dialog';
import { el } from './dom';
import { createPvzCard } from './pvzCard';
import { coinIcon, expectedGain, JOIN_ACT, renderProphetCard, tickCountdowns, type AiPick } from './prophetCard';

export interface Panel {
  root: HTMLElement;
  update(state: State, prev: State | null): void;
}

/** 面板打开时的自动刷新间隔 */
const POLL_MS = 10_000;
const TOAST_MS = 2_000;

/** 面板中央的轻提示，自动消失 */
function showToast(container: HTMLElement, text: string): void {
  container.querySelector('.bli-toast')?.remove();
  const toast = el('div', 'bli-toast', text);
  container.appendChild(toast);
  setTimeout(() => toast.remove(), TOAST_MS);
}

function prophetNodes(state: State): HTMLElement[] {
  const rules = el('div', 'bli-rules');
  rules.append('参与规则：消耗一定硬币(', coinIcon(), ')作为预言门票，预言正确会进行额外的硬币奖励');
  const nodes: HTMLElement[] = [rules];

  const done = (p: Prophet) => p.status === ProphetStatus.Settled || p.status === ProphetStatus.Cancelled;
  // AI 的选择：同一题优先看模拟单，没有再看 AI 的实盘单
  const aiPicks = new Map<string, { ai: AiPick }>();
  for (const b of state.paper) {
    if (b.real && aiPicks.has(b.id)) continue;
    aiPicks.set(b.id, { ai: { side: b.side, real: b.real, ...(b.gain !== undefined ? { gain: b.gain } : {}) } });
  }
  const unsettled = state.prophets.filter((p) => !done(p));
  const settledList = state.settings.showAll
    ? allDone(state)
    : // 上一轮已结算、我或 AI 参与过的预言（新一轮开启后由接口移除）
      state.prophets.filter((p) => p.status === ProphetStatus.Settled && (p.myAnswer > 0 || !!aiPicks.get(p.id)?.ai.side));
  if (!unsettled.length) nodes.push(el('div', 'bli-empty', '当前主播暂无进行中的预言'));
  // 已结算预言的收益来自历史记录
  const gains = new Map(state.history.map((h) => [h.id, h.coinChange]));
  const mode = state.settings.coinMode;
  nodes.push(
    ...unsettled.map((p) => renderProphetCard(p, mode, aiPicks.get(p.id))),
    ...settledList.map((p) => renderProphetCard(p, mode, { gain: gains.get(p.id), ...aiPicks.get(p.id) })),
  );
  if (state.settings.showHistory) {
    const shown = new Set([...unsettled, ...settledList].map((p) => p.id));
    const past = state.history.filter((h) => !shown.has(h.id)).slice(0, HISTORY_LIMIT);
    nodes.push(el('div', 'bli-sec-title', '预言历史'));
    if (!past.length) nodes.push(el('div', 'bli-empty', '还没有预言历史'));
    for (const h of past) {
      nodes.push(
        renderProphetCard(historyProphet(h), mode, {
          gain: h.coinChange,
          meta: [h.anchorName, fmtTime(h.publishTime)].filter(Boolean).join(' · '),
          noBar: !h.counts,
          ...aiPicks.get(h.id),
        }),
      );
    }
  }
  return nodes;
}

/** 「显示全部预言」往前列多久（秒） */
const ALL_WINDOW = 12 * 3600;

/** 当前直播间已结束的全部预言，新的在前。我参与过的题结算后会从接口的列表里消失，从我的历史里补 */
function allDone(state: State): Prophet[] {
  const from = Date.now() / 1000 - ALL_WINDOW;
  const byId = new Map<string, Prophet>();
  for (const h of state.history) {
    if (h.anchorName === state.anchorName && h.publishTime >= from) byId.set(h.id, historyProphet(h));
  }
  for (const p of state.prophets) byId.set(p.id, p);
  const time = (p: Prophet) => p.publishTime || p.pushTime;
  return [...byId.values()]
    .filter((p) => p.status === ProphetStatus.Settled || p.status === ProphetStatus.Cancelled)
    .sort((a, b) => time(b) - time(a));
}

/** 主面板里最多显示的历史条数 */
const HISTORY_LIMIT = 100;

/** 历史记录转成卡片用的预言（已结束，不能下注） */
function historyProphet(h: HistoryRecord): Prophet {
  return {
    id: h.id,
    status: h.status,
    myAnswer: h.myAnswer,
    question: h.question,
    answerA: h.answerA,
    answerB: h.answerB,
    ticket: h.ticket,
    countA: h.counts?.a ?? 0,
    countB: h.counts?.b ?? 0,
    countDown: 0,
    correctAnswer: h.correctAnswer,
    publishTime: h.publishTime,
    pushTime: 0,
  };
}

export function createPanel(store: Store, actions: Actions): Panel {
  const root = el('div', 'bli-panel');

  // 标题栏：⚙ 设置 |「预言」| ⟳ 刷新
  const settingsBtn = el('button', 'bli-icon-btn bli-head-left', '⚙');
  settingsBtn.title = '设置';
  settingsBtn.onclick = () => store.set({ settingsOpen: !store.state.settingsOpen });
  const refreshBtn = el('button', 'bli-icon-btn bli-head-right', '⟳');
  refreshBtn.title = '刷新';
  refreshBtn.onclick = () => void actions.refreshAll();
  const head = el('div', 'bli-head');
  head.append(settingsBtn, el('div', 'bli-head-title', '预言'), refreshBtn);

  const msgBox = el('div', 'bli-msg');
  const body = el('div', 'bli-body');
  // 场景插件卡片常驻在列表上面，列表重绘不碰它
  const pvzCard = createPvzCard(actions);
  const list = el('div', 'bli-body-list');
  body.append(pvzCard.root, list);

  // 页脚：余额 | 展板（打开前先拉历史）
  const coinNum = el('span', 'bli-foot-coins');
  const boardBtn = el('button', 'bli-foot-board', '展板');
  boardBtn.onclick = () => {
    if (store.state.boardOpen) store.set({ boardOpen: false });
    else void actions.refreshHistory().then(() => store.set({ boardOpen: true }));
  };
  const foot = el('div', 'bli-foot');
  foot.append(coinIcon(), coinNum, boardBtn);

  root.append(head, msgBox, body, foot);

  body.addEventListener('click', (ev) => {
    const opt = (ev.target as Element).closest<HTMLElement>(`[data-act="${JOIN_ACT}"]`);
    if (!opt || store.state.busy) return;
    const prophetId = opt.dataset.prophetId ?? '';
    const answer: Side = opt.dataset.answer === '2' ? 2 : 1;
    const p = store.state.prophets.find((x) => x.id === prophetId);
    if (!p) return;
    const join = () =>
      actions.join(prophetId, answer).then((joined) => {
        if (joined) showToast(root, '完成预言，请等待结算');
      });
    // 设置里开了「跳过下注确认」就直接下注
    if (store.state.settings.skipConfirm) {
      void join();
      return;
    }
    const gain = expectedGain(p, answer);
    void showDialog(root, {
      title: p.question || '预言',
      lines: [`我猜：${answer === 1 ? p.answerA || '能' : p.answerB || '不能'}`, `猜对将获得： ${gain}（硬币）`],
      cancel: '再想想',
      confirm: '确认',
    }).then((ok) => {
      if (ok) void join();
    });
  });

  // 倒计时与自动刷新只在面板打开时走；页面在后台时跳过刷新
  let ticker = 0;
  let poller = 0;

  function update(state: State, prev: State | null): void {
    if (state.boardOpen !== prev?.boardOpen) boardBtn.classList.toggle('active', state.boardOpen);
    if (state.settingsOpen !== prev?.settingsOpen) settingsBtn.classList.toggle('active', state.settingsOpen);
    if (state.msg !== prev?.msg) {
      msgBox.textContent = state.msg;
      msgBox.hidden = !state.msg;
    }
    if (state.coins !== prev?.coins) coinNum.textContent = state.coins === null ? '--' : String(state.coins);
    if (
      state.prophets !== prev?.prophets ||
      state.history !== prev?.history ||
      state.settings.coinMode !== prev?.settings.coinMode ||
      state.settings.showHistory !== prev?.settings.showHistory ||
      state.settings.showAll !== prev?.settings.showAll ||
      state.anchorName !== prev?.anchorName ||
      state.paper !== prev?.paper
    ) {
      list.replaceChildren(...prophetNodes(state));
    }
    if (state.pvz !== prev?.pvz) pvzCard.update(state);

    if (state.panelOpen !== prev?.panelOpen) {
      root.classList.toggle('bli-open', state.panelOpen);
      clearInterval(ticker);
      clearInterval(poller);
      if (state.panelOpen) {
        tickCountdowns(body);
        ticker = window.setInterval(() => tickCountdowns(body), 1000);
        poller = window.setInterval(() => {
          if (!document.hidden) void actions.poll();
        }, POLL_MS);
      }
    }
  }

  return { root, update };
}
