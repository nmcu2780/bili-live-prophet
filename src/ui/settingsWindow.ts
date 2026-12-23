// 设置：独立副窗，由布局放在主面板左侧
// 通用设置（硬币计数制度）/ 数据存储（占用、导出、清空、直播间追踪）
import type { AiRequest, AiTestResult } from '../ai/messages';
import type { Actions } from '../app/actions';
import type { RoomTrackState } from '../app/storage';
import type { State, Store } from '../app/store';
import { DANMU_KEEP_DAYS, type DanmuRequest, type DanmuRoomStats } from '../domain/danmu';
import { fmtBytes, fmtTime } from '../domain/format';
import { AI_PROVIDERS, COIN_MODES, DANMU_MODES, SCENES, type AiProvider, type TrackedRoom } from '../domain/settings';
import { showDialog } from './dialog';
import { el } from './dom';
import { divider, secTitle } from './stats/widgets';
import { tip } from './tip';

export interface SettingsWindow {
  root: HTMLElement;
  update(state: State, prev: State | null): void;
}

export const settingsVisible = (s: State) => s.panelOpen && s.settingsOpen;

/** 追踪状态的一句话描述 */
export function trackStatusText(st: RoomTrackState | undefined): { text: string; cls: string } {
  if (!st) return { text: '等待后台连接', cls: '' };
  if (st.error) return { text: st.error, cls: 'err' };
  if (st.recording) return { text: '直播中 · 记录中', cls: 'live' };
  if (st.connected) return { text: '未开播 · 等待开播信号', cls: '' };
  return { text: '连接中…', cls: '' };
}


function download(data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = el('a');
  a.href = url;
  a.download = `bili-prophet-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function createSettingsWindow(store: Store, actions: Actions): SettingsWindow {
  const root = el('div', 'bli-side bli-settings');
  const close = el('button', 'bli-icon-btn bli-head-right', '×');
  close.title = '关闭';
  close.onclick = () => store.set({ settingsOpen: false });
  const head = el('div', 'bli-head');
  head.append(el('div', 'bli-head-left'), el('div', 'bli-head-title', '设置'), close);
  const body = el('div', 'bli-side-body');
  root.append(head, body);

  // ---- 通用设置 ----
  const modeBtns = COIN_MODES.map((m) => {
    const b = el('button', 'bli-seg-btn', m.label);
    b.onclick = () => void actions.updateSettings({ coinMode: m.value });
    return b;
  });
  const seg = el('div', 'bli-seg');
  seg.append(...modeBtns);
  const modeRow = el('div', 'bli-set-row');
  const modeLabel = el('span', 'bli-set-label');
  modeLabel.append('硬币计数制度', tip('投注量的显示方式：人数，或硬币（= 人数 × 门票），或两者都显示。'));
  modeRow.append(modeLabel, seg);

  /** 一行开关：标签 + 「?」说明 + 右侧开关 */
  const switchRow = (label: string, help: string, onToggle: () => void) => {
    const sw = el('button', 'bli-switch');
    sw.onclick = onToggle;
    const name = el('span', 'bli-set-label');
    name.append(label, tip(help));
    const row = el('div', 'bli-set-row');
    row.append(name, sw);
    return { row, sw };
  };
  const confirm = switchRow(
    '跳过下注确认',
    '打开后点「能 / 不能」直接下注，不再弹出「我猜 / 猜对将获得」确认框。小心误点。',
    () => void actions.updateSettings({ skipConfirm: !store.state.settings.skipConfirm }),
  );
  const allRow = switchRow(
    '显示全部预言',
    '主面板列出当前直播间最近 12 小时的全部预言，包括已结束和没参与的。关掉时只列进行中的，和刚结算、我或 AI 参与过的。',
    () => void actions.updateSettings({ showAll: !store.state.settings.showAll }),
  );
  const historyRow = switchRow(
    '显示预言历史',
    '在主面板当前预言下面列出我参与过的预言（最近 100 条），带主播、时间和盈亏。',
    () => void actions.updateSettings({ showHistory: !store.state.settings.showHistory }),
  );

  // ---- AI 接入 ----
  const mcp = switchRow(
    '启用 MCP 接入',
    '让本机的 Claude Code、Codex、pi、DeepSeek Harness 等 AI 工具通过 MCP 读取这里的数据（预言、历史、直播间记录、余额）。打开后，在 AI 工具里按下面的「接入方法」添加桥接程序即可；扩展会在 30 秒内自动连上。只连本机，网页连不进来。',
    () => void actions.updateSettings({ mcpEnabled: !store.state.settings.mcpEnabled }),
  );
  const mcpStatus = el('div', 'bli-set-hint');
  const bet = switchRow(
    '允许 AI 下注',
    '打开后 AI 可以调用下注工具（会扣门票硬币）；关闭时 AI 只能读数据，下注会被拒绝。AI 可以查询这个开关的状态。',
    () => void actions.updateSettings({ allowBet: !store.state.settings.allowBet }),
  );
  const bridgePath = '<扩展目录>/mcp-bridge.mjs';
  const guide = el('details', 'bli-guide');
  guide.appendChild(el('summary', '', '接入方法'));
  const guideLine = (title: string, code: string) => {
    const copy = el('button', 'bli-btn small', '复制');
    copy.onclick = () =>
      void navigator.clipboard.writeText(code).then(
        () => (copy.textContent = '已复制'),
        () => (copy.textContent = '复制失败'),
      );
    const head = el('div', 'bli-set-row');
    head.append(el('span', 'bli-set-label', title), copy);
    guide.append(head, el('pre', 'bli-code', code));
  };
  guide.appendChild(
    el('div', 'bli-set-hint', '把 <扩展目录> 换成你在浏览器里加载扩展时选的文件夹路径；需要本机装有 Node.js 20 以上。'),
  );
  guideLine('Claude Code', `claude mcp add bili-prophet -- node ${bridgePath}`);
  guideLine('Codex', `codex mcp add bili-prophet -- node ${bridgePath}`);
  guideLine(
    'pi / DeepSeek Harness / 其他（MCP 配置 JSON）',
    JSON.stringify({ mcpServers: { 'bili-prophet': { command: 'node', args: [bridgePath] } } }, null, 2),
  );

  // ---- 模型（填 API）----
  const aiTab = switchRow('展板显示 AI 页', '在展板里加一个「AI」页，用下面填的模型对话（模型能查这里的数据）。关掉就从展板里移除。', () =>
    void actions.updateSettings({ aiTab: !store.state.settings.aiTab }),
  );
  const modelTitle = el('div', 'bli-set-sub');
  modelTitle.append(
    '模型（填 API）',
    tip('不用 AI 工具的话，填一个模型 API 就能在展板「AI」页对话。支持 OpenAI 兼容接口（DeepSeek、通义、Kimi、OpenRouter、本地 Ollama 等）和 Anthropic。Key 只存在本机扩展里，只在扩展后台使用。'),
  );
  let provider: AiProvider = store.state.settings.ai.provider;
  const providerBtns = AI_PROVIDERS.map((p) => {
    const b = el('button', 'bli-seg-btn', p.label);
    b.onclick = () => {
      provider = p.value;
      syncProvider();
    };
    return b;
  });
  const providerSeg = el('div', 'bli-seg');
  providerSeg.append(...providerBtns);
  const providerRow = el('div', 'bli-set-row');
  providerRow.append(el('span', 'bli-set-label', '接口类型'), providerSeg);
  const field = (placeholder: string, type = 'text') => {
    const input = el('input', 'bli-input wide');
    input.type = type;
    input.placeholder = placeholder;
    input.autocomplete = 'off';
    input.spellcheck = false;
    // 阻止 B 站页面的快捷键截获输入
    input.onkeydown = (ev) => ev.stopPropagation();
    return input;
  };
  const baseInput = field('');
  const keyInput = field('API Key', 'password');
  const modelInput = field('');
  const aiMsg = el('div', 'bli-set-hint');
  const saveBtn = el('button', 'bli-btn', '保存');
  const testBtn = el('button', 'bli-btn', '测试连接');
  const grantBtn = el('button', 'bli-btn', '授权访问');
  grantBtn.hidden = true;
  const aiBtns = el('div', 'bli-set-btns');
  aiBtns.append(saveBtn, testBtn, grantBtn);

  function syncProvider(): void {
    const p = AI_PROVIDERS.find((x) => x.value === provider)!;
    AI_PROVIDERS.forEach((x, i) => providerBtns[i]?.classList.toggle('active', x.value === provider));
    baseInput.placeholder = `接口地址（默认 ${p.defaultBaseUrl}）`;
    modelInput.placeholder = `模型名，${p.modelHint}`;
  }
  function fillForm(): void {
    const ai = store.state.settings.ai;
    provider = ai.provider;
    baseInput.value = ai.baseUrl;
    keyInput.value = ai.apiKey;
    modelInput.value = ai.model;
    syncProvider();
  }
  const saveForm = () =>
    actions.updateSettings({
      ai: { provider, baseUrl: baseInput.value.trim(), apiKey: keyInput.value.trim(), model: modelInput.value.trim() },
    });
  saveBtn.onclick = () => void saveForm().then(() => (aiMsg.textContent = '已保存'));
  testBtn.onclick = async () => {
    await saveForm();
    aiMsg.className = 'bli-set-hint';
    aiMsg.textContent = '测试中…';
    grantBtn.hidden = true;
    let res: AiTestResult;
    try {
      res = (await chrome.runtime.sendMessage({ type: 'ai-test' } satisfies AiRequest)) as AiTestResult;
    } catch (e) {
      res = { ok: false, error: `扩展后台没有响应：${e instanceof Error ? e.message : String(e)}` };
    }
    aiMsg.className = `bli-set-hint ${res.ok ? 'ok' : 'err'}`;
    aiMsg.textContent = res.ok ? `连接成功，模型回复：${res.reply.slice(0, 40)}` : res.error;
    grantBtn.hidden = res.ok || !res.needPermission;
  };
  grantBtn.onclick = () => {
    void chrome.runtime.sendMessage({ type: 'ai-permission' } satisfies AiRequest);
    aiMsg.className = 'bli-set-hint';
    aiMsg.textContent = '在弹出的小窗口里点「授权」，再回来点「测试连接」。';
  };

  // ---- 数据存储 ----
  const statsLine = el('div', 'bli-set-hint');
  const exportBtn = el('button', 'bli-btn', '导出 JSON');
  exportBtn.onclick = () => void actions.exportData().then(download);
  const clearBtn = el('button', 'bli-btn danger', '清空数据');
  clearBtn.onclick = () =>
    void showDialog(root, {
      title: '清空数据',
      lines: ['删除本地保存的「我的预言」历史、全部直播间预言记录、余额快照、AI 模拟盘和采集的弹幕（设置和追踪列表保留）。此操作不可撤销。'],
      cancel: '取消',
      confirm: '清空',
    }).then(async (ok) => {
      if (!ok) return;
      await actions.clearData();
      void refreshStats();
    });
  const dataBtns = el('div', 'bli-set-btns');
  dataBtns.append(exportBtn, clearBtn);

  const trackList = el('div', 'bli-track-list');
  const trackMsg = el('div', 'bli-set-hint err');
  const trackHere = el('button', 'bli-btn', '追踪本直播间');
  trackHere.onclick = () => void addRoom(String(store.state.roomId));
  const roomInput = el('input', 'bli-input');
  roomInput.placeholder = '房间号';
  roomInput.inputMode = 'numeric';
  const addBtn = el('button', 'bli-btn', '添加');
  addBtn.onclick = () => void addRoom(roomInput.value.trim());
  roomInput.onkeydown = (ev) => {
    // 阻止 B 站页面的快捷键截获输入
    ev.stopPropagation();
    if (ev.key === 'Enter') void addRoom(roomInput.value.trim());
  };
  const addRow = el('div', 'bli-set-btns');
  addRow.append(trackHere, roomInput, addBtn);

  const trackTitle = el('div', 'bli-set-sub');
  trackTitle.append(
    '直播间追踪',
    tip('收到开播信号后自动记录本场全部预言（含没参与的题）。需要浏览器开着并登录 B 站。'),
  );
  const danmuBtns = DANMU_MODES.map((m) => {
    const b = el('button', 'bli-seg-btn', m.label);
    b.onclick = () => void actions.updateSettings({ danmuMode: m.value });
    return b;
  });
  const danmuSeg = el('div', 'bli-seg');
  danmuSeg.append(...danmuBtns);
  const danmuLabel = el('span', 'bli-set-label');
  danmuLabel.append(
    '采集弹幕（研究用）',
    tip(
      `追踪的直播间的弹幕存在本机（只存时间、文字、房管 / 粉丝牌 / 大航海等级，不存用户名和 UID；发送者只留每天换一次的匿名编号），保留 ${DANMU_KEEP_DAYS} 天。「自动」只在有预言时采：开题前 3 分钟到最后一道结算后 5 分钟，不怕忘了关。「手动」开播期间一直采，不用时记得关。`,
    ),
  );
  const danmuRow = { row: el('div', 'bli-set-row') };
  danmuRow.row.append(danmuLabel, danmuSeg);
  const danmuLine = el('div', 'bli-set-hint');

  // ---- 场景插件 ----
  const sceneRows = SCENES.map((sc) => {
    const r = switchRow(`${sc.name}：本直播间启用`, sc.desc, () => {
      const key = String(store.state.anchorId);
      if (!store.state.anchorId) return;
      const scenes = { ...store.state.settings.scenes };
      if (scenes[key] === sc.id) delete scenes[key];
      else scenes[key] = sc.id;
      void actions.updateSettings({ scenes });
    });
    return { id: sc.id, ...r };
  });
  const sceneHint = el('div', 'bli-set-hint');
  body.append(
    secTitle('通用设置'),
    modeRow,
    confirm.row,
    allRow.row,
    historyRow.row,
    divider(),
    secTitle('AI 接入'),
    mcp.row,
    mcpStatus,
    bet.row,
    guide,
    modelTitle,
    aiTab.row,
    providerRow,
    baseInput,
    keyInput,
    modelInput,
    aiBtns,
    aiMsg,
    divider(),
    secTitle('数据存储'),
    statsLine,
    dataBtns,
    trackTitle,
    trackList,
    addRow,
    trackMsg,
    danmuRow.row,
    danmuLine,
    divider(),
    secTitle('场景插件'),
    el('div', 'bli-set-hint', '按直播间打开，给押注面板加对应场景的内容、给逻辑库加特征。'),
    ...sceneRows.map((r) => r.row),
    sceneHint,
  );

  async function addRoom(input: string): Promise<void> {
    trackMsg.textContent = '';
    if (!/^\d+$/.test(input) || input === '0') {
      trackMsg.textContent = '请输入数字房间号';
      return;
    }
    try {
      await actions.trackRoom(input);
      roomInput.value = '';
    } catch (e) {
      trackMsg.textContent = `添加失败：${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async function refreshStats(): Promise<void> {
    const s = await actions.storageStats();
    statsLine.textContent = `占用 ${fmtBytes(s.bytes)} · 我的预言 ${s.history} 条 · 直播间预言 ${s.roomProphets} 题 · 余额快照 ${s.balances} 条`;
    let rooms: DanmuRoomStats[] = [];
    try {
      rooms = (await chrome.runtime.sendMessage({ type: 'danmu-stats' } satisfies DanmuRequest)) as DanmuRoomStats[];
    } catch {
      // 后台没响应：不显示
    }
    const total = rooms.reduce((n, r) => n + r.count, 0);
    danmuLine.textContent = total
      ? `已采集 ${total.toLocaleString('zh-CN')} 条弹幕（${rooms.length} 个直播间，最早 ${fmtTime(Math.floor(Math.min(...rooms.map((r) => r.first)) / 1000))}）`
      : '还没有采集到弹幕';
  }

  function renderTracked(tracked: TrackedRoom[], state: State): void {
    if (!tracked.length) {
      trackList.replaceChildren(el('div', 'bli-empty small', '还没有追踪的直播间'));
      return;
    }
    trackList.replaceChildren(
      ...tracked.map((t) => {
        const st = trackStatusText(state.trackState[t.roomId]);
        const info = el('div', 'bli-track-info');
        info.append(
          el('div', 'bli-track-name', `${t.anchorName || '未知主播'}（${t.roomId}）`),
          el('div', `bli-track-status ${st.cls}`, st.text),
        );
        const remove = el('button', 'bli-btn small', '移除');
        remove.onclick = () => void actions.untrackRoom(t.roomId);
        const row = el('div', 'bli-track-row');
        row.append(info, remove);
        return row;
      }),
    );
  }

  function update(state: State, prev: State | null): void {
    const visible = settingsVisible(state);
    const wasVisible = prev !== null && settingsVisible(prev);
    if (visible !== wasVisible) root.classList.toggle('bli-open', visible);
    if (!visible) return;
    const s = state.settings;
    if (!wasVisible || s.coinMode !== prev.settings.coinMode) {
      COIN_MODES.forEach((m, i) => modeBtns[i]?.classList.toggle('active', m.value === s.coinMode));
    }
    // 打开设置时把已保存的模型配置填进表单（之后由用户编辑，不被后台刷新覆盖）
    if (!wasVisible) fillForm();
    if (!wasVisible || s !== prev.settings || state.mcpState !== prev.mcpState) {
      aiTab.sw.classList.toggle('on', s.aiTab);
      confirm.sw.classList.toggle('on', s.skipConfirm);
      allRow.sw.classList.toggle('on', s.showAll);
      historyRow.sw.classList.toggle('on', s.showHistory);
      DANMU_MODES.forEach((m, i) => danmuBtns[i]?.classList.toggle('active', m.value === s.danmuMode));
      for (const r of sceneRows) r.sw.classList.toggle('on', s.scenes[String(state.anchorId)] === r.id);
      const others = Object.keys(s.scenes).filter((k) => k !== String(state.anchorId)).length;
      sceneHint.textContent = others ? `另有 ${others} 个直播间开着场景插件` : '';
      mcp.sw.classList.toggle('on', s.mcpEnabled);
      bet.sw.classList.toggle('on', s.allowBet);
      const n = state.mcpState.ports.length;
      mcpStatus.textContent = !s.mcpEnabled
        ? '未启用'
        : n
          ? `已连接 ${n} 个 AI 工具会话`
          : '已启用，等待 AI 工具启动桥接程序（启动后 30 秒内自动连上）';
      mcpStatus.classList.toggle('ok', s.mcpEnabled && n > 0);
    }
    if (!wasVisible || s.tracked !== prev.settings.tracked || state.trackState !== prev.trackState) {
      renderTracked(s.tracked, state);
    }
    const here = state.roomId;
    trackHere.disabled = !here || s.tracked.some((t) => t.roomId === here);
    if (!wasVisible || state.history !== prev.history || state.trackState !== prev.trackState) void refreshStats();
  }

  return { root, update };
}
