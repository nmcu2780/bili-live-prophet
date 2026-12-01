// 展板「直播间数据」：看某个直播间的全部题目，不管我有没有参与。
// 已追踪的直播间用后台记录（含没参与的题），再叠加当前直播间预言列表和我的预言历史。
import type { Actions } from '../../app/actions';
import type { State } from '../../app/store';
import { roomRows } from '../../domain/rows';
import type { TrackedRoom } from '../../domain/settings';
import { isToday } from '../../domain/stats';
import { ProphetStatus } from '../../domain/types';
import { el } from '../dom';
import { tip } from '../tip';
import { trackStatusText } from '../settingsWindow';
import { divider, rowList, secTitle, winBar } from './widgets';

/** 可查看的直播间：当前直播间固定第一个（没追踪也有），后面是追踪列表 */
export function roomChoices(state: State): TrackedRoom[] {
  const current: TrackedRoom[] = state.anchorId
    ? [{ roomId: state.roomId, anchorUid: state.anchorId, anchorName: state.anchorName }]
    : [];
  return [...current, ...state.settings.tracked.filter((t) => t.anchorUid !== state.anchorId)];
}

export function roomDataTab(state: State, { actions }: { actions: Actions }): HTMLElement[] {
  const choices = roomChoices(state);
  if (!choices.length) return [el('div', 'bli-empty', '正在获取直播间信息…')];
  const room = choices.find((r) => r.anchorUid === state.roomDataAnchor) ?? choices[0]!;
  const isCurrent = room.anchorUid === state.anchorId;
  const tracked = state.settings.tracked.find((t) => t.anchorUid === room.anchorUid);

  const chips = el('div', 'bli-chips');
  chips.append(
    ...choices.map((r) => {
      const label = r.anchorName || String(r.roomId);
      const c = el('button', `bli-chip${r === room ? ' active' : ''}`, r.anchorUid === state.anchorId ? `${label}（当前）` : label);
      c.onclick = () => void actions.showRoomData(r.anchorUid);
      return c;
    }),
  );

  const status = el('div', 'bli-set-row');
  if (tracked) {
    const st = trackStatusText(state.trackState[tracked.roomId]);
    status.appendChild(el('div', `bli-track-status ${st.cls}`, st.text));
  } else {
    const text = el('div', 'bli-track-status');
    text.append('未追踪', tip('没追踪的直播间只能看到本场直播和我参与过的题；追踪后，开播时会在后台记录全部题目。'));
    status.appendChild(text);
    if (isCurrent && state.roomId) {
      const btn = el('button', 'bli-btn small', '追踪');
      btn.onclick = () => {
        btn.disabled = true;
        actions.trackRoom(state.roomId).catch(() => {
          btn.textContent = '添加失败';
          btn.disabled = false;
        });
      };
      status.appendChild(btn);
    }
  }

  const rows = roomRows(
    tracked ? state.roomData : [],
    isCurrent ? state.prophets : [],
    state.history.filter((h) => h.anchorName === room.anchorName),
    room.anchorName,
  );
  const decided = rows.filter((r) => r.status === ProphetStatus.Settled && r.correctAnswer > 0);
  const leftWins = decided.filter((r) => r.correctAnswer === 1).length;
  const todayDecided = decided.filter((r) => isToday(r.time));
  const todayLeft = todayDecided.filter((r) => r.correctAnswer === 1).length;

  return [
    chips,
    status,
    el('div', 'bli-set-hint', `共 ${rows.length} 题 · 今日 ${rows.filter((r) => isToday(r.time)).length} 题`),
    secTitle('左胜 vs 右胜'),
    winBar(leftWins, decided.length - leftWins, '左胜', '右胜'),
    el('div', 'bli-set-hint', `今日：左胜 ${todayLeft} 次 / 右胜 ${todayDecided.length - todayLeft} 次`),
    divider(),
    secTitle('预言记录'),
    rowList(rows, {
      showAnchor: false,
      showMine: true,
      coinMode: state.settings.coinMode,
      empty: tracked ? '还没有记录；收到开播信号后会自动记录' : '本场直播还没有开过预言',
    }),
  ];
}
