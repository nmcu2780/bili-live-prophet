// 押注面板顶部的「当前关卡」卡片（场景插件 PvZ 杂交版）。
// 卡片常驻：只更新文字，不重建输入框（打字时面板刷新不会打断）。
import type { Actions } from '../app/actions';
import type { State } from '../app/store';
import { fmtTime } from '../domain/format';
import { pvzGamesPerClear, pvzLevelUrl, pvzLive, pvzRates } from '../domain/pvz';
import { el } from './dom';
import { tip } from './tip';

export interface PvzCard {
  root: HTMLElement;
  update(state: State): void;
}

const pct = (v: number) => `${v.toFixed(1)}%`;

export function createPvzCard(actions: Actions): PvzCard {
  const root = el('div', 'bli-pvz');
  root.hidden = true;

  const title = el('div', 'bli-pvz-title');
  title.append(
    'PvZ 当前关卡',
    tip(
      '主播换关时填工坊关卡号（游戏里输入的那个 ID）。之后每轮题目会记下当时的关卡、第几次尝试和官网的关卡数据，逻辑库可以用这些特征回测。超过 30 分钟没开新题会自动清掉关卡号（这一关算结束），之后要重新填。「收集」只在填关卡号时取一次数据；「跑盘」直播中每 45 秒重新取一次，算出开打后观众跟打新增的局里通关的比例（带 95% 可能范围），跑实盘 / 模拟盘时用。「全体约 N 局通关一次」= 官网（完成 + 失败 + 放弃）÷ 完成，用开打前的数。',
    ),
  );
  const modeSeg = el('div', 'bli-seg');
  const modeBtns = (['collect', 'run'] as const).map((m) => {
    const b = el('button', 'bli-seg-btn', m === 'collect' ? '收集' : '跑盘');
    b.onclick = () => void actions.pvz.setMode(m);
    modeSeg.appendChild(b);
    return [m, b] as const;
  });
  const head = el('div', 'bli-pvz-head');
  head.append(title, modeSeg);

  const input = el('input', 'bli-input');
  input.placeholder = '工坊关卡号';
  input.inputMode = 'numeric';
  const setBtn = el('button', 'bli-btn small', '换关');
  const submit = () => {
    const v = input.value.trim().replace(/^#/, '');
    if (!/^\d+$/.test(v)) {
      errLine.textContent = '关卡号是数字';
      return;
    }
    input.blur();
    void actions.pvz.setLevel(Number(v));
  };
  setBtn.onclick = submit;
  input.addEventListener('keydown', (ev) => {
    // 阻止 B 站页面的快捷键截获输入
    ev.stopPropagation();
    if (ev.key === 'Enter') submit();
  });
  input.addEventListener('keyup', (ev) => ev.stopPropagation());
  const inputRow = el('div', 'bli-pvz-row');
  inputRow.append(input, setBtn);

  const name = el('a', 'bli-pvz-name');
  name.target = '_blank';
  name.rel = 'noopener noreferrer';
  const tags = el('div', 'bli-pvz-tags');
  const stats = el('div', 'bli-pvz-stats');
  const perClear = el('div', 'bli-pvz-stats');
  const live = el('div', 'bli-pvz-stats');
  const attempt = el('div', 'bli-pvz-attempt');
  const resetBtn = el('button', 'bli-btn small', '重置次数');
  resetBtn.title = '同一关重新从第 1 次算（次数算错时用）';
  resetBtn.onclick = () => void actions.pvz.resetAttempts();
  const refreshBtn = el('button', 'bli-btn small', '刷新数据');
  refreshBtn.onclick = () => void actions.pvz.refresh();
  const clearBtn = el('button', 'bli-btn small', '没在打关卡');
  clearBtn.title = '清掉当前关卡：之后的题不记关卡';
  clearBtn.onclick = () => void actions.pvz.clear();
  const attemptRow = el('div', 'bli-pvz-row');
  attemptRow.append(resetBtn, refreshBtn, clearBtn);
  const meta = el('div', 'bli-set-hint');
  const errLine = el('div', 'bli-set-hint err');
  const info = el('div', 'bli-pvz-info');
  info.append(name, tags, stats, perClear, live, attempt, attemptRow, meta);

  root.append(head, inputRow, info, errLine);

  return {
    root,
    update(state) {
      const pvz = state.pvz;
      root.hidden = !pvz;
      if (!pvz) return;
      const { cur, level } = pvz;
      for (const [m, b] of modeBtns) b.classList.toggle('active', (cur?.mode ?? 'collect') === m);
      modeSeg.hidden = !cur;
      // 输入框没在打字时跟随当前关卡（面板在 shadow root 里，焦点要从它取）
      if ((root.getRootNode() as ShadowRoot | Document).activeElement !== input) input.value = cur ? String(cur.level) : '';
      info.hidden = !cur;
      errLine.textContent = pvz.loading ? '正在取关卡数据…' : pvz.error;
      if (!cur) return;
      name.href = pvzLevelUrl(cur.level);
      name.textContent = level ? `#${cur.level} ${level.name}${level.author ? ` · ${level.author}` : ''}` : `#${cur.level}（还没取到关卡数据）`;
      tags.replaceChildren(...(level?.tags ?? []).map((t) => el('span', 'bli-paper-factor', t)));
      const rates = level ? pvzRates(level) : null;
      stats.replaceChildren(
        ...(level
          ? [
              el('span', '', `通关 ${rates ? pct(rates.clear) : '--'}`),
              el('span', '', `失败 ${rates ? pct(rates.fail) : '--'}`),
              el('span', '', `放弃 ${rates ? pct(rates.abandon) : '--'}`),
              el('span', '', `游玩 ${level.plays.toLocaleString('zh-CN')}`),
            ]
          : []),
      );
      // 全体平均几局通关一次：用开打前的计数（开打后观众跟打会改变它）
      const per = pvz.base ? pvzGamesPerClear(pvz.base) : level ? pvzGamesPerClear(level) : null;
      perClear.textContent = per === null ? '' : `全体约 ${per.toFixed(1)} 局通关一次${pvz.base ? '（开打前）' : ''}`;
      // 直播中新增的局（跑盘模式定时取数）
      const lv = pvz.base && level ? pvzLive(pvz.base, level, level.fetchedAt) : null;
      live.textContent =
        lv && lv.games
          ? `直播中 +${lv.games} 局（${lv.perMin.toFixed(1)} 局/分）· 通关 ${pct(lv.rate! * 100)}（可能 ${pct(lv.range[0] * 100)}–${pct(lv.range[1] * 100)}）`
          : cur.mode === 'run'
            ? '直播中还没有新增的局'
            : '';
      attempt.textContent = pvz.attempt ? `第 ${pvz.attempt} 次尝试` : '下一轮是第 1 次';
      meta.textContent = [
        level ? `数据取于 ${fmtTime(level.fetchedAt).slice(5, 16)}` : '',
        `${fmtTime(cur.since).slice(5, 16)} 开始这一关`,
        cur.mode === 'run' ? '每 45 秒更新一次' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    },
  };
}
