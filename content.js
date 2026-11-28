// B站直播间 预言 插件 content script
(function () {
  'use strict';

  const LIVE_API = 'https://api.live.bilibili.com';
  const MAIN_API = 'https://api.bilibili.com';

  // 提取房间号（兼容 /blanc/、/h5/ 前缀路径）
  const m = location.pathname.match(/^\/(?:blanc\/|h5\/)?(\d+)\/?$/);
  const roomId = m && m[1];
  console.log('[bli] content script 已加载, roomId=', roomId, 'url=', location.href);
  if (!roomId || window.__BLI_LOADED) { console.log('[bli] 跳过：roomId缺失或已加载', !roomId ? 'no-roomId' : 'already-loaded'); return; }
  window.__BLI_LOADED = true;

  function cookie(k) {
    const r = document.cookie.match(new RegExp('(?:^|;\\s*)' + k + '=([^;]*)'));
    return r ? r[1] : '';
  }
  const csrf = () => cookie('bili_jct');
  let _uid = Number(cookie('DedeUserID')) || 0;
  async function ensureUid() {
    if (_uid) return _uid;
    try {
      const r = await fetch(`${MAIN_API}/x/web-interface/nav`, { credentials: 'include' });
      const j = await r.json();
      if (j.code === 0 && j.data && j.data.mid) _uid = Number(j.data.mid);
    } catch (e) {}
    return _uid;
  }
  const uid = () => _uid;

  async function get(path, params) {
    const qs = new URLSearchParams(params || {}).toString();
    const r = await fetch(`${LIVE_API}${path}${qs ? '?' + qs : ''}`, { credentials: 'include' });
    return r.json();
  }
  async function post(path, data) {
    const c = csrf();
    const body = new URLSearchParams({ ...data, csrf_token: c, csrf: c, visit_id: '' });
    const r = await fetch(`${LIVE_API}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    const json = await r.json().catch(() => ({}));
    json.__httpStatus = r.status;
    return json;
  }

  const state = {
    anchorId: 0,
    anchorName: '',
    coins: null,
    prophets: [],       // 当前进行中的预言
    roomProphets: [],   // 本直播间所有预言（含历史，来自 get_by_user）
    history: [],        // 用户所有预言历史（hsitory_user）
    loaded: false,
    busy: false,
    msg: '',
    sidebarOpen: false,
    sidebarTab: 'room-today' // room-today | user-today | user-total
  };

  // ============ 预言模块 ============
  // 字段命名参考官方预言 H5 / SDK（Glasden/bili-live-prophecy 验证过）：
  //   get_by_user -> data.prophets[]，余额 data.user_smh_num
  //   item.prophet.{prophet_id, prophet_status, smh_spend, count_down_time,
  //     question.{question, answer_a, answer_b}, answer_count.{a,b}}
  //   item.my_answer 0=未选 1=A 2=B；prophet_status 1=进行中
  async function initProphet() {
    try {
      const r = await get('/room/v1/Room/room_init', { id: roomId });
      if (r.code === 0) state.anchorId = r.data.uid;
    } catch (e) {}
    // 获取主播名称（用于匹配历史记录）
    try {
      const info = await get('/xlive/web-room/v1/index/getRoomBaseInfo', { req_biz: 'web_room_componet', room_ids: roomId });
      if (info.code === 0 && info.data && info.data.by_room_ids) {
        const roomInfo = info.data.by_room_ids[String(roomId)] || Object.values(info.data.by_room_ids)[0];
        if (roomInfo && roomInfo.uname) state.anchorName = roomInfo.uname;
      }
    } catch (e) {}
    // 兜底：get_anchor_in_room
    if (!state.anchorName) {
      try {
        const info2 = await get('/live_user/v1/UserInfo/get_anchor_in_room', { roomid: roomId });
        if (info2.code === 0 && info2.data && info2.data.info && info2.data.info.uname) {
          state.anchorName = info2.data.info.uname;
        }
      } catch (e) {}
    }
  }

  // 清洗历史记录为统一结构
  function cleanHistoryItem(item) {
    const p = item && item.prophet;
    if (!p || !p.prophet_id) return null;
    return {
      id: p.prophet_id,
      question: p.question ? p.question.question : '',
      answerA: p.question ? p.question.answer_a : '',
      answerB: p.question ? p.question.answer_b : '',
      status: p.prophet_status,
      correctAnswer: p.correct_answer || 0,   // 1=A赢 2=B赢 0=未定
      publishTime: p.publish_time || 0,        // 结算/发布时间戳
      myAnswer: item.my_answer || 0,           // 1=A 2=B 0=未参与
      coinChange: item.smh_num_change || 0,    // 硬币变化
      anchorName: item.anchor_name || ''
    };
  }

  async function refreshHistory() {
    await ensureUid();
    if (!uid()) return;
    try {
      const r = await get('/xlive/app-ucenter/v1/elden/hsitory_user', { uid: uid() });
      if (r.code === 0 && r.data) {
        const list = r.data.prophet_history || [];
        state.history = list.map(cleanHistoryItem).filter(Boolean);
      }
    } catch (e) {}
  }

  function cleanProphet(item) {
    const p = item && item.prophet;
    if (!p || !p.prophet_id) return null;
    const a = p.answer_count ? p.answer_count.a : 0;
    const b = p.answer_count ? p.answer_count.b : 0;
    return {
      id: p.prophet_id,
      status: p.prophet_status,
      myAnswer: item.my_answer,
      question: p.question ? p.question.question : '',
      answerA: p.question ? p.question.answer_a : '',
      answerB: p.question ? p.question.answer_b : '',
      ticket: p.smh_spend || 0,
      countA: a || 0,
      countB: b || 0,
      countDown: p.count_down_time || 0,
      correctAnswer: p.correct_answer || 0,   // 1=A赢 2=B赢 0=未定
      publishTime: p.publish_time || 0        // 结算/发布时间戳
    };
  }

  async function refreshProphet(keepMsg) {
    await ensureUid();
    if (!uid()) { state.msg = '未检测到登录状态，请先登录 B 站'; return; }
    if (!state.anchorId) await initProphet();
    if (!state.anchorId) { state.msg = '获取主播信息失败，请刷新页面'; return; }
    const r = await get('/xlive/app-ucenter/v1/elden/get_by_user', {
      anchor_id: state.anchorId,
      uid: uid(),
      with_history: true
    });
    if (r.code === 0 && r.data) {
      // 诊断：打印完整返回结构（首次）
      if (!state._loggedGetByUser) {
        state._loggedGetByUser = true;
        console.log('[bli] get_by_user 返回 keys=', Object.keys(r.data));
      }
      const list = r.data.prophets;
      state.prophets = Array.isArray(list) ? list.map(cleanProphet).filter(Boolean) : [];
      // 本直播间所有预言（含进行中 + 历史，prophet_status 区分）
      state.roomProphets = state.prophets;
      // 余额：优先列表接口，再用 is_in_fans_group 交叉校验
      let bal = r.data.user_smh_num;
      try {
        const f = await get('/xlive/app-ucenter/v1/elden/is_in_fans_group', {
          anchor_id: state.anchorId, uid: uid()
        });
        if (f.code === 0 && f.data && typeof f.data.smh_num === 'number') {
          bal = (typeof bal === 'number') ? Math.min(bal, f.data.smh_num) : f.data.smh_num;
        }
      } catch (e) {}
      state.coins = (typeof bal === 'number') ? bal : null;
      if (!keepMsg) state.msg = '';
    } else {
      state.msg = r.message || '获取预言失败';
    }
  }

  async function joinProphet(prophetId, answer) {
    const p = (state.prophets || []).find((x) => String(x.id) === String(prophetId));
    const optText = p ? (answer === 1 ? p.answerA : p.answerB) : '';
    const side = answer === 1 ? 'A' : 'B';
    const prompt = p && p.question
      ? `参与预言将消耗${p.ticket ? ' ' + p.ticket : ''}硬币/票。\n问题：${p.question}\n选项 ${side}${optText ? '：' + optText : ''}\n确定参与吗？`
      : `参与预言将消耗硬币/票。\n预言ID：${prophetId}\n选项 ${side}\n确定参与吗？`;
    if (!window.confirm(prompt)) return;
    state.busy = true;
    state.msg = '正在参与...';
    render();
    try {
      if (!csrf()) { state.msg = '未获取到 CSRF（bili_jct），请刷新页面重试'; state.busy = false; render(); return; }
      // 官方参与接口参数：anchor_id(主播uid) + uid(观众) + prophet_id(预言ID) + answer(1=A,2=B)
      const r = await post('/xlive/app-ucenter/v1/elden/user_join', {
        anchor_id: state.anchorId,
        uid: uid(),
        prophet_id: prophetId,
        answer: answer
      });
      if (r.code === 0) {
        state.msg = '参与成功！';
      } else {
        state.msg = `参与失败：${r.message || ''} (code ${r.code}, http ${r.__httpStatus})`;
      }
    } catch (e) {
      state.msg = '网络错误：' + (e && e.message ? e.message : e);
    }
    state.busy = false;
    await refreshProphet(true);
    render();
  }

  // ============ UI ============
  const STATUS = ['未开始', '进行中', '等待结算', '已结束', '已取消'];

  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  // 倒计时：截止时间戳 -> 「还有 X天X时X分X秒」/「已截止」
  function fmtCountdown(ts) {
    if (!ts) return '';
    const remain = ts * 1000 - Date.now();
    if (remain <= 0) return '已截止';
    const s = Math.floor(remain / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const parts = [];
    if (d > 0) parts.push(`${d}天`);
    if (h > 0) parts.push(`${h}时`);
    if (m > 0) parts.push(`${m}分`);
    parts.push(`${sec}秒`);
    return `还有 ${parts.join('')}`;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // ============ 数据统计 ============
  // 判断时间戳是否为今天（本地时区）
  function isToday(ts) {
    if (!ts) return false;
    const d = new Date(ts * 1000);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
  }

  // 已结算的记录（status === 3）
  function settled(h) {
    return h.filter((x) => x.status === 3);
  }

  // 是否押对
  function isWin(h) {
    return h.myAnswer > 0 && h.correctAnswer > 0 && h.myAnswer === h.correctAnswer;
  }

  // 本直播间今日数据：今日已结算 + 属于当前主播
  function roomTodayRecords() {
    const name = state.anchorName;
    return settled(state.history).filter((h) => isToday(h.publishTime) &&
      (name ? h.anchorName === name : true));
  }

  // 用户今日数据：今日已结算
  function userTodayRecords() {
    return settled(state.history).filter((h) => isToday(h.publishTime));
  }

  function pct(part, total) {
    if (!total) return 0;
    return Math.round((part / total) * 100);
  }

  // 分组统计胜率
  function groupWinRate(records) {
    const participated = records.filter((h) => h.myAnswer > 0 && h.correctAnswer > 0);
    const wins = participated.filter(isWin).length;
    return { total: participated.length, wins, rate: pct(wins, participated.length) };
  }

  let root, panel, listBox, msgBox, fabBadge, sidebar, sidebarBody;

  // 渲染单个预言卡片
  function renderProphetCard(p) {
    const card = el('div', 'bli-card');
    card.appendChild(el('div', 'bli-title', p.question || '预言'));
    const stText = p.status === 1 ? '进行中' : (STATUS[p.status] || '状态未知');
    card.appendChild(el('div', 'bli-meta', `状态：${stText}　门票：${p.ticket} 硬币`));
    if (p.countDown) {
      const cd = el('div', 'bli-meta bli-countdown', `倒计时：${fmtCountdown(p.countDown)}`);
      cd.dataset.deadline = p.countDown;
      card.appendChild(cd);
    }
    // 已结算：显示结果
    if (p.status === 3 && p.correctAnswer > 0) {
      const winText = p.correctAnswer === 1 ? '左赢' : '右赢';
      let myText = '我未参与';
      if (p.myAnswer === 1) myText = '我押左';
      else if (p.myAnswer === 2) myText = '我押右';
      let resultText = '';
      if (p.myAnswer > 0) {
        resultText = (p.myAnswer === p.correctAnswer) ? '押对' : '押错';
      }
      const cls = (p.myAnswer > 0 && p.myAnswer === p.correctAnswer) ? 'bli-win' : (p.myAnswer > 0 ? 'bli-lose' : '');
      card.appendChild(el('div', 'bli-meta' + (cls ? ' ' + cls : ''), `结果：${winText}　${myText}${resultText ? ' · ' + resultText : ''}`));
    }

    // 左蓝右粉胜负条 + emoji + 投注信息
    const a = p.countA, b = p.countB;
    const totalCnt = a + b;
    const multA = b / (a + 1);   // 押左(A)赔率
    const multB = a / (b + 1);   // 押右(B)赔率

    // 顶部：左 emoji+能，右 不能+emoji（可点击押注）
    const canBet = p.status === 1 && p.myAnswer === 0;
    const topRow = el('div', 'bli-opt-head');
    const leftTag = el('div', 'bli-opt-tag-left' + (canBet ? ' clickable' : '') + (p.myAnswer === 1 ? ' chosen' : ''));
    leftTag.appendChild(el('span', 'bli-opt-emoji', '😁'));
    leftTag.appendChild(el('span', 'bli-opt-word', p.answerA || '能'));
    if (p.myAnswer === 1) leftTag.appendChild(el('span', 'bli-opt-chosen', '✓'));
    if (canBet) {
      leftTag.dataset.act = 'join-prophet';
      leftTag.dataset.prophetId = p.id;
      leftTag.dataset.answer = 1;
    }
    const rightTag = el('div', 'bli-opt-tag-right' + (canBet ? ' clickable' : '') + (p.myAnswer === 2 ? ' chosen' : ''));
    if (p.myAnswer === 2) rightTag.appendChild(el('span', 'bli-opt-chosen', '✓'));
    rightTag.appendChild(el('span', 'bli-opt-word', p.answerB || '不能'));
    rightTag.appendChild(el('span', 'bli-opt-emoji', '😡'));
    if (canBet) {
      rightTag.dataset.act = 'join-prophet';
      rightTag.dataset.prophetId = p.id;
      rightTag.dataset.answer = 2;
    }
    topRow.appendChild(leftTag);
    topRow.appendChild(rightTag);
    card.appendChild(topRow);

    // 条形：左蓝右粉
    const barWrap = el('div', 'bli-opt-bar');
    const lp = totalCnt > 0 ? (a / totalCnt) * 100 : 50;
    const rp = 100 - lp;
    const lseg = el('div', 'bli-opt-bar-left');
    lseg.style.width = lp + '%';
    const rseg = el('div', 'bli-opt-bar-right');
    rseg.style.width = rp + '%';
    barWrap.appendChild(lseg);
    barWrap.appendChild(rseg);
    card.appendChild(barWrap);

    // 下方：人数 + 赔率 + 预期收益（两列）
    const infoRow = el('div', 'bli-opt-info');
    const leftInfo = el('div', 'bli-opt-info-col');
    leftInfo.appendChild(el('div', 'bli-opt-info-line', `压${p.answerA || '左'} ${a} 人`));
    leftInfo.appendChild(el('div', 'bli-opt-info-line', `赔率 ${multA.toFixed(2)}x`));
    leftInfo.appendChild(el('div', 'bli-opt-info-line', `预期收益 ${Math.round(p.ticket * multA)} 硬币`));
    const rightInfo = el('div', 'bli-opt-info-col right');
    rightInfo.appendChild(el('div', 'bli-opt-info-line', `压${p.answerB || '右'} ${b} 人`));
    rightInfo.appendChild(el('div', 'bli-opt-info-line', `赔率 ${multB.toFixed(2)}x`));
    rightInfo.appendChild(el('div', 'bli-opt-info-line', `预期收益 ${Math.round(p.ticket * multB)} 硬币`));
    infoRow.appendChild(leftInfo);
    infoRow.appendChild(rightInfo);
    card.appendChild(infoRow);

    return card;
  }

  // 每秒刷新所有倒计时元素的文字
  function tickCountdown() {
    if (!listBox) return;
    listBox.querySelectorAll('.bli-countdown').forEach((cd) => {
      const deadline = Number(cd.dataset.deadline);
      if (!deadline) return;
      cd.textContent = `倒计时：${fmtCountdown(deadline)}`;
    });
  }

  function render() {
    if (!root) return;
    if (!panel) return;
    // 标题栏
    const tabBtn = panel.querySelector('.bli-tabs');
    tabBtn.innerHTML = '';
    // 最左边的小花按钮（打开数据侧边栏）
    const flowerBtn = el('button', 'bli-flower-btn', '🌸');
    flowerBtn.title = '数据统计';
    flowerBtn.onclick = () => {
      if (state.sidebarOpen) {
        toggleSidebar(false);
      } else {
        refreshHistory().then(() => toggleSidebar(true));
      }
    };
    tabBtn.appendChild(flowerBtn);
    // 顶部「预言」标签（仅展示，无切换）
    const prophetTab = el('span', 'bli-tab active', '预言');
    prophetTab.style.textAlign = 'center';
    prophetTab.style.display = 'block';
    tabBtn.appendChild(prophetTab);
    listBox.innerHTML = '';
    msgBox.textContent = state.msg || '';

    {
      const coinLine = el('div', 'bli-coins');
      if (state.coins !== null) {
        coinLine.appendChild(el('span', 'bli-coin-icon'));
        coinLine.appendChild(el('span', '', '我的硬币：'));
        coinLine.appendChild(el('span', 'bli-coin-num', String(state.coins)));
      }
      listBox.appendChild(coinLine);

      // 未结算的预言（未开始/进行中/等待结算）
      const unsettled = state.prophets.filter((p) => p.status !== 3 && p.status !== 4);
      const joined = unsettled.filter((p) => p.myAnswer > 0);
      const notJoined = unsettled.filter((p) => p.myAnswer === 0);
      // 上一轮已结算、我参与过的预言（保留显示在最下面，新一轮开启后移除）
      const lastSettled = state.prophets.filter((p) => p.status === 3 && p.myAnswer > 0);

      if (!unsettled.length) {
        listBox.appendChild(el('div', 'bli-empty', '当前主播暂无进行中的预言'));
      } else {
        // 顶部：当前正在参与的预言
        if (joined.length) {
          listBox.appendChild(el('div', 'bli-sec-title', '我参与的预言'));
          joined.forEach((p) => listBox.appendChild(renderProphetCard(p)));
          if (notJoined.length) listBox.appendChild(el('div', 'bli-divider'));
        }
        // 未参与的进行中预言
        if (notJoined.length) {
          if (joined.length) listBox.appendChild(el('div', 'bli-sec-title', '进行中的预言'));
          notJoined.forEach((p) => listBox.appendChild(renderProphetCard(p)));
        }
      }

      // 最下面：上一轮已结算的预言
      if (lastSettled.length) {
        listBox.appendChild(el('div', 'bli-divider'));
        listBox.appendChild(el('div', 'bli-sec-title', '上一轮（已结算）'));
        lastSettled.forEach((p) => listBox.appendChild(renderProphetCard(p)));
      }
    }
  }

  // ============ 侧边栏 ============
  function renderSidebar() {
    if (!sidebar || !sidebarBody) return;
    const tabs = [
      { k: 'room-today', label: '本直播间今日数据' },
      { k: 'user-today', label: '用户今日数据' },
      { k: 'user-total', label: '用户总数据' }
    ];
    // 顶部 tab
    const tabBar = sidebar.querySelector('.bli-side-tabs');
    if (tabBar) {
      tabBar.innerHTML = '';
      tabs.forEach((t) => {
        const b = el('button', 'bli-side-tab' + (state.sidebarTab === t.k ? ' active' : ''), t.label);
        b.onclick = () => { state.sidebarTab = t.k; renderSidebar(); };
        tabBar.appendChild(b);
      });
    }
    sidebarBody.innerHTML = '';

    if (state.sidebarTab === 'room-today') {
      renderRoomToday();
    } else if (state.sidebarTab === 'user-today') {
      renderUserToday();
    } else {
      renderUserTotal();
    }
  }

  // 左粉右蓝的胜负条
  function winBar(left, right, leftLabel, rightLabel) {
    const total = left + right;
    const lp = total > 0 ? pct(left, total) : 50;
    const rp = 100 - lp;
    const bar = el('div', 'bli-winbar');
    const lseg = el('div', 'bli-winbar-left');
    lseg.style.width = lp + '%';
    lseg.textContent = lp > 0 ? `${lp}%` : '';
    const rseg = el('div', 'bli-winbar-right');
    rseg.style.width = rp + '%';
    rseg.textContent = rp > 0 ? `${rp}%` : '';
    bar.appendChild(lseg);
    bar.appendChild(rseg);
    const legend = el('div', 'bli-winbar-legend');
    legend.appendChild(el('span', 'bli-legend-left', `${leftLabel} ${left} 次`));
    legend.appendChild(el('span', 'bli-legend-right', `${rightLabel} ${right} 次`));
    const wrap = el('div', 'bli-winbar-wrap');
    wrap.appendChild(bar);
    wrap.appendChild(legend);
    return wrap;
  }

  function statBig(rate, sub) {
    const box = el('div', 'bli-stat');
    box.appendChild(el('div', 'bli-stat-rate', rate + '%'));
    box.appendChild(el('div', 'bli-stat-sub', sub));
    return box;
  }

  // 根据战绩评定称号
  function calcTitle(total, wins, gain) {
    if (total < 20) {
      return { title: '新手', comment: '先去多打几场再来看看吧。', progress: total, needProgress: true };
    }
    const rate = total > 0 ? (wins / total) * 100 : 0; // 精确浮点胜率
    if (rate >= 95.0) {
      return { title: '赌神', comment: '你无敌了，这么玩谁玩得过你啊。', needProgress: false };
    } else if (rate >= 80.0) {
      return { title: '赌怪', comment: '我们一般只会用两个字形容这种人，【土块】', needProgress: false };
    } else if (rate >= 50.0) {
      if (gain > 0) return { title: '高手', comment: '玩这么多场还能赢，看来你很勇哦', needProgress: false };
      return { title: '混子', comment: '蹭局势拿到不少胜率，那收益怎么办呢？', needProgress: false };
    } else if (rate >= 20.0) {
      if (gain > 0) return { title: '赔率厨', comment: '老老实实下注，很枯燥吧。', needProgress: false };
      return { title: '赌徒', comment: '还好你是在这里玩硬币……', needProgress: false };
    } else {
      return { title: '韭菜', comment: '天台风好冷……', needProgress: false };
    }
  }

  // 收益数字：正收益绿色，负收益红色
  function gainNum(value) {
    const span = el('span', 'bli-gain-num');
    const sign = value > 0 ? '+' : (value < 0 ? '-' : '');
    span.textContent = sign + Math.abs(value) + ' 硬币';
    if (value > 0) span.classList.add('pos');
    else if (value < 0) span.classList.add('neg');
    return span;
  }

  function gainRow(label, value) {
    const row = el('div', 'bli-gain-row');
    row.appendChild(el('span', 'bli-gain-label', label));
    row.appendChild(gainNum(value));
    return row;
  }

  function historyList(records, opts) {
    opts = opts || {};
    const wrap = el('div', 'bli-history');
    if (!records.length) {
      wrap.appendChild(el('div', 'bli-empty', opts.empty || '暂无记录'));
      return wrap;
    }
    records.forEach((h) => {
      const row = el('div', 'bli-history-item');
      row.appendChild(el('div', 'bli-title', h.question || '预言'));
      let resultText;
      if (h.status !== 3) {
        resultText = '未结算';
      } else if (h.correctAnswer === 1) {
        resultText = '左赢';
      } else if (h.correctAnswer === 2) {
        resultText = '右赢';
      } else {
        resultText = '已结束';
      }
      let myText = '未参与';
      if (h.myAnswer === 1) myText = '押左';
      else if (h.myAnswer === 2) myText = '押右';
      let winText = '';
      if (h.status === 3 && h.myAnswer > 0 && h.correctAnswer > 0) {
        winText = isWin(h) ? ' · 押对' : ' · 押错';
      }
      const cls = (h.status === 3 && isWin(h)) ? ' bli-win' : (h.status === 3 && h.myAnswer > 0 ? ' bli-lose' : '');
      const meta = el('div', 'bli-meta' + cls, `结果：${resultText}　我：${myText}${winText}`);
      row.appendChild(meta);
      if (opts.showTime && h.publishTime) {
        row.appendChild(el('div', 'bli-meta', `时间：${fmtTime(h.publishTime)}`));
      }
      if (opts.showAnchor && h.anchorName) {
        row.appendChild(el('div', 'bli-meta', `主播：${h.anchorName}`));
      }
      wrap.appendChild(row);
    });
    return wrap;
  }

  function renderRoomToday() {
    // 本直播间今日数据：基于 get_by_user 返回的 roomProphets（含历史 + 进行中）
    // 今日范围内：用 publishTime 判断今天（已结算的）；进行中的也算今日
    const todayRecords = state.roomProphets.filter((p) => {
      if (p.status === 1) return true; // 进行中的算今日
      return p.publishTime && isToday(p.publishTime);
    });

    // 今日左胜 vs 右胜：统计已结算预言里左边赢的次数 vs 右边赢的次数
    const settledAll = todayRecords.filter((p) => p.status === 3 && p.correctAnswer > 0);
    const leftWins = settledAll.filter((p) => p.correctAnswer === 1).length;
    const rightWins = settledAll.filter((p) => p.correctAnswer === 2).length;

    sidebarBody.appendChild(el('div', 'bli-sec-title', '今日总概率（左胜 vs 右胜）'));
    sidebarBody.appendChild(winBar(leftWins, rightWins, '左胜', '右胜'));

    sidebarBody.appendChild(el('div', 'bli-divider'));

    // 今日过去预言记录（已结算的）
    const settledToday = todayRecords.filter((p) => p.status === 3 && p.correctAnswer > 0);
    sidebarBody.appendChild(el('div', 'bli-sec-title', '今日过去预言记录'));
    if (!settledToday.length) {
      sidebarBody.appendChild(el('div', 'bli-empty', '今日暂无已结算的预言'));
    } else {
      const wrap = el('div', 'bli-history');
      settledToday.forEach((p) => {
        const row = el('div', 'bli-history-item');
        row.appendChild(el('div', 'bli-title', p.question || '预言'));
        const resultText = p.correctAnswer === 1 ? '左赢' : (p.correctAnswer === 2 ? '右赢' : '已结束');
        row.appendChild(el('div', 'bli-meta', `结果：${resultText}　投注：左 ${p.countA} / 右 ${p.countB}`));
        if (p.publishTime) row.appendChild(el('div', 'bli-meta', `时间：${fmtTime(p.publishTime)}`));
        wrap.appendChild(row);
      });
      sidebarBody.appendChild(wrap);
    }
  }

  function renderUserToday() {
    const recs = userTodayRecords();
    const grp = groupWinRate(recs);
    // 今日总胜率：左蓝右粉条形（押对 vs 押错）
    sidebarBody.appendChild(el('div', 'bli-sec-title', '今日总胜率'));
    if (grp.total === 0) {
      sidebarBody.appendChild(el('div', 'bli-empty', '今日尚未参与预言'));
    } else {
      sidebarBody.appendChild(winBar(grp.wins, grp.total - grp.wins, '押对', '押错'));
    }

    sidebarBody.appendChild(el('div', 'bli-divider'));

    // 本直播间胜率：左蓝右粉条形（押对 vs 押错）
    const roomRecs = roomTodayRecords();
    const roomGrp = groupWinRate(roomRecs);
    sidebarBody.appendChild(el('div', 'bli-sec-title', '本直播间胜率'));
    if (roomGrp.total === 0) {
      sidebarBody.appendChild(el('div', 'bli-empty', '今日尚未参与预言'));
    } else {
      sidebarBody.appendChild(winBar(roomGrp.wins, roomGrp.total - roomGrp.wins, '押对', '押错'));
    }

    sidebarBody.appendChild(el('div', 'bli-divider'));

    // 今日收益：总收益 + 本直播间收益
    const totalGain = recs.reduce((s, h) => s + (h.coinChange || 0), 0);
    const roomGain = roomRecs.reduce((s, h) => s + (h.coinChange || 0), 0);
    sidebarBody.appendChild(el('div', 'bli-sec-title', '今日收益'));
    const gainBox = el('div', 'bli-gain-box');
    gainBox.appendChild(gainRow('总收益', totalGain));
    gainBox.appendChild(gainRow('本直播间收益', roomGain));
    sidebarBody.appendChild(gainBox);

    sidebarBody.appendChild(el('div', 'bli-divider'));

    // 今日参与历史
    sidebarBody.appendChild(el('div', 'bli-sec-title', '今日参与的预言历史'));
    sidebarBody.appendChild(historyList(recs, { showTime: true, showAnchor: true, empty: '今日暂无参与记录' }));
  }

  function renderUserTotal() {
    const all = settled(state.history);
    const grp = groupWinRate(all);
    const totalGain = all.reduce((s, h) => s + (h.coinChange || 0), 0);

    // 顶部称号栏位
    const title = calcTitle(grp.total, grp.wins, totalGain);
    const titleBox = el('div', 'bli-title-box');
    // 「评价为：」居中大字
    titleBox.appendChild(el('div', 'bli-title-label', '评价为：'));
    if (title.needProgress) {
      // 同心圆进度：圈中间 xx/20
      const ring = el('div', 'bli-ring');
      const pct20 = Math.min(100, (title.progress / 20) * 100);
      ring.style.background = `conic-gradient(#fb7299 ${pct20}%, #f0f0f0 ${pct20}%)`;
      const ringInner = el('div', 'bli-ring-inner');
      ringInner.appendChild(el('span', 'bli-ring-num', `${title.progress}`));
      ringInner.appendChild(el('span', 'bli-ring-total', '/20'));
      ring.appendChild(ringInner);
      const titleHead = el('div', 'bli-title-head');
      titleHead.appendChild(ring);
      const textCol = el('div', 'bli-title-text');
      textCol.appendChild(el('div', 'bli-title-name', title.title));
      textCol.appendChild(el('div', 'bli-title-comment', title.comment));
      titleHead.appendChild(textCol);
      titleBox.appendChild(titleHead);
    } else {
      titleBox.appendChild(el('div', 'bli-title-name big', title.title));
      titleBox.appendChild(el('div', 'bli-title-comment', title.comment));
    }
    sidebarBody.appendChild(titleBox);

    sidebarBody.appendChild(el('div', 'bli-divider'));

    // 总胜率：左蓝右粉条形（押对 vs 押错）
    sidebarBody.appendChild(el('div', 'bli-sec-title', '总胜率'));
    if (grp.total === 0) {
      sidebarBody.appendChild(el('div', 'bli-empty', '暂无参与记录'));
    } else {
      sidebarBody.appendChild(winBar(grp.wins, grp.total - grp.wins, '押对', '押错'));
    }

    // 总收益
    const gainBox = el('div', 'bli-gain-box');
    gainBox.appendChild(gainRow('总收益', totalGain));
    sidebarBody.appendChild(gainBox);

    sidebarBody.appendChild(el('div', 'bli-divider'));

    // 各直播间胜率
    sidebarBody.appendChild(el('div', 'bli-sec-title', '各直播间总胜率'));
    const byRoom = {};
    all.forEach((h) => {
      const name = h.anchorName || '未知主播';
      if (!byRoom[name]) byRoom[name] = [];
      byRoom[name].push(h);
    });
    const names = Object.keys(byRoom).sort((a, b) => {
      return groupWinRate(byRoom[b]).rate - groupWinRate(byRoom[a]).rate;
    });
    if (!names.length) {
      sidebarBody.appendChild(el('div', 'bli-empty', '暂无历史数据'));
      return;
    }
    names.forEach((name) => {
      const g = groupWinRate(byRoom[name]);
      const card = el('div', 'bli-card');
      const head = el('div', 'bli-room-row');
      head.appendChild(el('span', 'bli-room-name', name));
      head.appendChild(el('span', 'bli-room-rate', g.rate + '%'));
      card.appendChild(head);
      // 左蓝右粉胜负条（押对 vs 押错）
      card.appendChild(winBar(g.wins, g.total - g.wins, '押对', '押错'));
      // 该直播间收益
      const roomGain = byRoom[name].reduce((s, h) => s + (h.coinChange || 0), 0);
      card.appendChild(gainRow('收益', roomGain));
      sidebarBody.appendChild(card);
    });
  }

  function toggleSidebar(open) {
    state.sidebarOpen = open;
    if (sidebar) sidebar.classList.toggle('bli-open', open);
    if (open) renderSidebar();
  }

  async function refreshAll() {
    state.loaded = false;
    msgBox && (msgBox.textContent = '加载中...');
    await initProphet();
    await Promise.all([refreshProphet(), refreshHistory()]);
    state.loaded = true;
    render();
    updateBadge();
  }

  function updateBadge() {
    // 红包功能已移除，徽标不再使用
    if (fabBadge) fabBadge.style.display = 'none';
  }

  function buildUI() {
    root = el('div', 'bli-root');

    // 悬浮按钮（紫色水晶球 + 白色五角星）
    const fab = el('div', 'bli-fab');
    fab.title = '预言';
    const star = el('span', 'bli-fab-star');
    fab.appendChild(star);
    fabBadge = el('span', 'bli-fab-badge', '');
    fab.appendChild(fabBadge);
    fab.onclick = () => {
      panel.classList.toggle('bli-open');
      if (panel.classList.contains('bli-open')) refreshAll();
    };
    root.appendChild(fab);

    // 面板
    panel = el('div', 'bli-panel');
    panel.appendChild(el('div', 'bli-tabs', ''));
    msgBox = el('div', 'bli-msg', '');
    panel.appendChild(msgBox);
    listBox = el('div', 'bli-list', '');

    // 侧边栏（数据统计）：作为面板内部的覆盖层，从面板左侧滑出
    sidebar = el('div', 'bli-sidebar');
    const sideHead = el('div', 'bli-side-head');
    const backBtn = el('button', 'bli-back-btn', '←');
    backBtn.title = '返回押注界面';
    backBtn.onclick = () => toggleSidebar(false);
    sideHead.appendChild(backBtn);
    sideHead.appendChild(el('div', 'bli-side-title', '数据统计'));
    sidebar.appendChild(sideHead);
    sidebar.appendChild(el('div', 'bli-side-tabs', ''));
    sidebarBody = el('div', 'bli-side-body', '');
    sidebar.appendChild(sidebarBody);
    panel.appendChild(sidebar);

    // 事件委托：统一处理所有操作按钮点击
    listBox.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      console.log('[bli] 点击按钮', act, btn.dataset);
      if (act === 'join-prophet') {
        joinProphet(btn.dataset.prophetId, Number(btn.dataset.answer));
      }
    });
    panel.appendChild(listBox);
    const refreshBtn = el('button', 'bli-refresh', '刷新');
    refreshBtn.onclick = refreshAll;
    panel.appendChild(refreshBtn);
    root.appendChild(panel);

    document.body.appendChild(root);
    console.log('[bli] UI 已注入, fab/panel/sidebar 已挂载');
    render();
    refreshAll();
    // 每秒刷新倒计时
    setInterval(tickCountdown, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildUI);
  } else {
    buildUI();
  }
})();
