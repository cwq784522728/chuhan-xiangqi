/**
 * 弈境棋院 · 中国经典飞行棋引擎与界面 (LudoEngine + UI)
 * ------------------------------------------------------------------
 * 15×15 标准中国飞行棋棋盘（4 色循环彩格、斜切拐角、起飞三角格、4 条超级飞跃航线与交叉白圆点）
 * 完整规则：5/6 起飞（可切仅 6）、掷 6 连掷（三连 6 换人）、同色跳 4 格、
 *           超级飞跃航线（+12 格 + 击落对面航线交叉点敌机）、撞子回巢、精确进终点弹回
 * 多人支持：2 / 3 / 4 人人机、同屏多人，以及 2~4 名好友同房联机（支持空位 AI 补齐）
 * 兼容浏览器与 Node.js（供自动化测试 require）。
 */
(function (root) {
  'use strict';

  const TRACK_LEN = 52;
  const FINISH_POS = 56; // -1 停机坪, 0 起飞三角格, 1..50 外圈(50为回家拐弯格), 51..55 终点跑道(53为航线交叉白点), 56 终点

  // 颜色索引严格对应外圈格子 idx % 4：0=绿, 1=红, 2=黄, 3=蓝
  const PLAYERS = [
    { id: 0, name: '绿方', short: '绿', color: '#22c55e', dark: '#15803d', light: '#86efac', startOffset: 3,  homeArrow: 0,  shortcutFrom: 20, shortcutTo: 32 },
    { id: 1, name: '红方', short: '红', color: '#ef4444', dark: '#b91c1c', light: '#fca5a5', startOffset: 16, homeArrow: 13, shortcutFrom: 33, shortcutTo: 45 },
    { id: 2, name: '黄方', short: '黄', color: '#facc15', dark: '#ca8a04', light: '#fef08a', startOffset: 29, homeArrow: 26, shortcutFrom: 46, shortcutTo: 6  },
    { id: 3, name: '蓝方', short: '蓝', color: '#3b82f6', dark: '#1d4ed8', light: '#93c5fd', startOffset: 42, homeArrow: 39, shortcutFrom: 7,  shortcutTo: 19 },
  ];

  function getActiveIdsForCount(count) {
    const n = Math.max(2, Math.min(4, count || 4));
    if (n === 2) return [3, 1];       // 蓝(左下) vs 红(右上)
    if (n === 3) return [3, 0, 1];    // 蓝 -> 绿 -> 红 顺时针
    return [3, 0, 1, 2];              // 蓝 -> 绿 -> 红 -> 黄 顺时针
  }

  function createState(playerCount, opts) {
    const o = opts || {};
    const count = Math.max(2, Math.min(4, playerCount || 4));
    const activeIds = getActiveIdsForCount(count);
    const planes = [
      [-1, -1, -1, -1],
      [-1, -1, -1, -1],
      [-1, -1, -1, -1],
      [-1, -1, -1, -1],
    ];
    return {
      playerCount: count,
      activeIds,
      turnIdx: 0,
      planes,
      lastRoll: null,
      consecutiveSixes: 0,
      takeoff56: o.takeoff56 !== undefined ? !!o.takeoff56 : true,
      phase: 'roll', // 'roll' | 'move' | 'over'
      winner: null,
    };
  }

  function currentPlayerId(s) {
    return s.activeIds[s.turnIdx];
  }

  function toGlobalTrack(playerId, relPos) {
    if (relPos < 1 || relPos > 50) return -1;
    return (PLAYERS[playerId].startOffset + relPos - 1) % TRACK_LEN;
  }

  function canTakeoff(s, roll) {
    return roll === 6 || (s.takeoff56 && roll === 5);
  }

  function getMovablePlanes(s, playerId, roll) {
    const res = [];
    const list = s.planes[playerId];
    for (let i = 0; i < 4; i++) {
      const pos = list[i];
      if (pos === FINISH_POS) continue;
      if (pos === -1) {
        if (canTakeoff(s, roll)) res.push(i);
      } else {
        res.push(i);
      }
    }
    return res;
  }

  function computeRawStep(pos, roll) {
    if (pos === -1) return 0;
    let np = pos + roll;
    if (np > FINISH_POS) np = FINISH_POS - (np - FINISH_POS);
    return np;
  }

  function knockAtOuter(s, playerId, relPos, knocked) {
    if (relPos < 1 || relPos > 50) return;
    const g = toGlobalTrack(playerId, relPos);
    for (const oid of s.activeIds) {
      if (oid === playerId) continue;
      for (let j = 0; j < 4; j++) {
        if (toGlobalTrack(oid, s.planes[oid][j]) === g) {
          s.planes[oid][j] = -1;
          knocked.push({ playerId: oid, planeIdx: j, reason: 'outer' });
        }
      }
    }
  }

  function knockAtBridgeCross(s, playerId, knocked) {
    // 超级飞跃航线穿过对面玩家 (pid + 2) % 4 的终点跑道第 3 格 (pos === 53)
    const oppId = (playerId + 2) % 4;
    if (!s.activeIds.includes(oppId)) return;
    for (let j = 0; j < 4; j++) {
      if (s.planes[oppId][j] === 53) {
        s.planes[oppId][j] = -1;
        knocked.push({ playerId: oppId, planeIdx: j, reason: 'bridge' });
      }
    }
  }

  function applyMove(s, playerId, planeIdx, roll) {
    const prevPos = s.planes[playerId][planeIdx];
    const knocked = [];
    const path = [];
    let jumped = false;
    let shortcut = false;

    let pos = prevPos;
    if (prevPos === -1) {
      // 起飞至待飞三角格
      pos = 0;
      path.push({ pos: 0, kind: 'takeoff' });
    } else {
      // 逐格前进（含终点弹回）
      let cur = prevPos;
      let dir = 1;
      for (let step = 0; step < roll; step++) {
        if (cur === FINISH_POS) dir = -1;
        cur += dir;
        path.push({ pos: cur, kind: 'step' });
      }
      pos = cur;
      knockAtOuter(s, playerId, pos, knocked);

      // 外圈同色跳格与超级飞跃航线（pos === 50 为回家拐弯格，不跳）
      if (pos >= 1 && pos <= 49) {
        const g = toGlobalTrack(playerId, pos);
        if (g % 4 === playerId) {
          if (pos === 18) {
            // 直接踩中飞跃起点：飞跃 +12 -> 30，再同色跳 +4 -> 34
            shortcut = true;
            pos = 30;
            path.push({ pos: 30, kind: 'shortcut' });
            knockAtBridgeCross(s, playerId, knocked);
            knockAtOuter(s, playerId, 30, knocked);

            jumped = true;
            pos = 34;
            path.push({ pos: 34, kind: 'jump' });
            knockAtOuter(s, playerId, 34, knocked);
          } else {
            // 同色跳 +4
            jumped = true;
            pos = Math.min(50, pos + 4);
            path.push({ pos, kind: 'jump' });
            knockAtOuter(s, playerId, pos, knocked);

            // 若从 14 跳到 18，连带触发超级飞跃 -> 30 并停下
            if (pos === 18) {
              shortcut = true;
              pos = 30;
              path.push({ pos: 30, kind: 'shortcut' });
              knockAtBridgeCross(s, playerId, knocked);
              knockAtOuter(s, playerId, 30, knocked);
            }
          }
        }
      }
    }

    s.planes[playerId][planeIdx] = pos;

    const finished = s.planes[playerId].every((p) => p === FINISH_POS);
    if (finished) {
      s.phase = 'over';
      s.winner = playerId;
    } else if (roll === 6) {
      s.consecutiveSixes = (s.consecutiveSixes || 0) + 1;
      if (s.consecutiveSixes >= 3) {
        s.consecutiveSixes = 0;
        s.turnIdx = (s.turnIdx + 1) % s.activeIds.length;
      }
      s.phase = 'roll';
    } else {
      s.consecutiveSixes = 0;
      s.turnIdx = (s.turnIdx + 1) % s.activeIds.length;
      s.phase = 'roll';
    }

    return { prevPos, nextPos: pos, knocked, jumped, shortcut, finished, path };
  }

  function pickAIMove(s, playerId, roll) {
    const movable = getMovablePlanes(s, playerId, roll);
    if (!movable.length) return -1;
    let bestIdx = movable[0];
    let bestScore = -9999;
    for (const i of movable) {
      // 模拟结果评估
      const sim = {
        activeIds: s.activeIds,
        turnIdx: s.turnIdx,
        planes: s.planes.map((arr) => arr.slice()),
        takeoff56: s.takeoff56,
        consecutiveSixes: s.consecutiveSixes,
      };
      const res = applyMove(sim, playerId, i, roll);
      let sc = res.nextPos * 1.4;
      if (res.prevPos === -1) sc += 55;
      if (res.nextPos === FINISH_POS) sc += 180;
      if (res.shortcut) sc += 110;
      if (res.jumped) sc += 45;
      if (res.knocked.length) sc += 95 * res.knocked.length;
      if (res.nextPos > 50 && res.nextPos < FINISH_POS) sc += 30;
      sc += Math.random() * 6;
      if (sc > bestScore) { bestScore = sc; bestIdx = i; }
    }
    return bestIdx;
  }

  const LudoEngine = {
    TRACK_LEN, FINISH_POS, PLAYERS,
    getActiveIdsForCount, createState, currentPlayerId, toGlobalTrack,
    canTakeoff, getMovablePlanes, computeRawStep, applyMove, pickAIMove,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = LudoEngine;
    return;
  }

  root.LudoEngine = LudoEngine;
  if (typeof document === 'undefined') return;

  // ===================== 15×15 标准中国飞行棋几何坐标 =====================
  const TRACK_COORDS = [
    // 0..12：绿箭(7,0) -> 上左弯 -> 顶边
    [7,0],[6,0],[5,0],[4,0],[4,1],[4,2],[4,3],[3,4],[2,4],[1,4],[0,4],[0,5],[0,6],
    // 13..25：红箭(0,7) -> 上右弯 -> 右边
    [0,7],[0,8],[0,9],[0,10],[1,10],[2,10],[3,10],[4,11],[4,12],[4,13],[4,14],[5,14],[6,14],
    // 26..38：黄箭(7,14) -> 下右弯 -> 底边
    [7,14],[8,14],[9,14],[10,14],[10,13],[10,12],[10,11],[11,10],[12,10],[13,10],[14,10],[14,9],[14,8],
    // 39..51：蓝箭(14,7) -> 下左弯 -> 左边
    [14,7],[14,6],[14,5],[14,4],[13,4],[12,4],[11,4],[10,3],[10,2],[10,1],[10,0],[9,0],[8,0],
  ];

  // 斜切三角形角标（与参考图完全一致：8 个外角 + 8 个内弯飞跃角）
  // cut: 'tl'|'tr'|'bl'|'br' 表示切掉哪个角（保留对侧直角三角形）
  const CORNER_CUT = {
    3: 'tl', 10: 'tl',
    16: 'tr', 23: 'tr',
    29: 'br', 36: 'br',
    42: 'bl', 49: 'bl',
    6: 'tr', 7: 'bl',
    19: 'br', 20: 'tl',
    32: 'bl', 33: 'tr',
    45: 'tl', 46: 'br',
  };

  // 4 条超级飞跃航线
  const BRIDGES = [
    { pid: 3, from: [3, 4],  to: [3, 10],  axis: 'h', dir: 1,  cross: [3, 7]  }, // 蓝：左 -> 右
    { pid: 0, from: [4, 11], to: [10, 11], axis: 'v', dir: 1,  cross: [7, 11] }, // 绿：上 -> 下
    { pid: 1, from: [11, 10],to: [11, 4],  axis: 'h', dir: -1, cross: [11, 7] }, // 红：右 -> 左
    { pid: 2, from: [10, 3], to: [4, 3],   axis: 'v', dir: -1, cross: [7, 3]  }, // 黄：下 -> 上
  ];

  // 4 个起飞三角格（位于停机坪旁，带小飞机朝向）
  const LAUNCH_PADS = [
    { pid: 0, r: 3,  c: 0,  cut: 'br', angle: 0 },              // 绿：左上停机坪下侧，朝右
    { pid: 1, r: 0,  c: 11, cut: 'bl', angle: Math.PI / 2 },    // 红：右上停机坪左侧，朝下
    { pid: 2, r: 11, c: 14, cut: 'tl', angle: Math.PI },        // 黄：右下停机坪上侧，朝左
    { pid: 3, r: 14, c: 3,  cut: 'tr', angle: -Math.PI / 2 },   // 蓝：左下停机坪右侧，朝上
  ];

  // 4 条彩色回家跑道（每条 5 格，第 3 格为航线交叉白圆点）
  const HOME_COORDS = [
    [[7,1],[7,2],[7,3],[7,4],[7,5]],     // 0 绿
    [[1,7],[2,7],[3,7],[4,7],[5,7]],     // 1 红
    [[7,13],[7,12],[7,11],[7,10],[7,9]], // 2 黄
    [[13,7],[12,7],[11,7],[10,7],[9,7]], // 3 蓝
  ];

  // 4 个停机坪位置（左上绿、右上红、右下黄、左下蓝）
  const HANGAR_BOXES = [
    { pid: 0, r: 0.25,  c: 0.25,  size: 2.55 },
    { pid: 1, r: 0.25,  c: 12.2,  size: 2.55 },
    { pid: 2, r: 12.2,  c: 12.2,  size: 2.55 },
    { pid: 3, r: 12.2,  c: 0.25,  size: 2.55 },
  ];

  function hangarSlotCoord(pid, slotIdx) {
    const b = HANGAR_BOXES[pid];
    const sr = slotIdx < 2 ? 0.31 : 0.69;
    const sc = slotIdx % 2 === 0 ? 0.31 : 0.69;
    return [b.r + b.size * sr, b.c + b.size * sc];
  }

  function finishSlotCoord(pid, idx) {
    // 中心终点区域为 [6..9] × [6..9]，正中心是 (7.5, 7.5)
    const off = (idx - 1.5) * 0.34;
    if (pid === 0) return [7.5 + off, 6.46]; // 绿：左侧三角
    if (pid === 1) return [6.46, 7.5 + off]; // 红：上方三角
    if (pid === 2) return [7.5 + off, 8.54]; // 黄：右侧三角
    return [8.54, 7.5 + off];                // 蓝：下方三角
  }

  function trackCellVisualCenter(gIdx) {
    const [r, c] = TRACK_COORDS[gIdx];
    let cx = c + 0.5, cy = r + 0.5;
    const cut = CORNER_CUT[gIdx];
    if (cut === 'tl') { cx += 0.14; cy += 0.14; }
    else if (cut === 'tr') { cx -= 0.14; cy += 0.14; }
    else if (cut === 'bl') { cx += 0.14; cy -= 0.14; }
    else if (cut === 'br') { cx -= 0.14; cy -= 0.14; }
    return [cy, cx];
  }

  function posToVisualRC(pid, pos, planeIdx) {
    if (pos === -1) return hangarSlotCoord(pid, planeIdx);
    if (pos === 0) {
      const lp = LAUNCH_PADS[pid];
      let cy = lp.r + 0.5, cx = lp.c + 0.5;
      if (lp.cut === 'br') { cx -= 0.15; cy -= 0.15; }
      else if (lp.cut === 'bl') { cx += 0.15; cy -= 0.15; }
      else if (lp.cut === 'tl') { cx += 0.15; cy += 0.15; }
      else if (lp.cut === 'tr') { cx -= 0.15; cy += 0.15; }
      return [cy, cx];
    }
    if (pos === FINISH_POS) return finishSlotCoord(pid, planeIdx);
    if (pos <= 50) return trackCellVisualCenter(toGlobalTrack(pid, pos));
    const [hr, hc] = HOME_COORDS[pid][pos - 51];
    return [hr + 0.5, hc + 0.5];
  }

  const BOARD_THEMES = {
    night: { bg: '#141d38', bg2: '#0f162b', gap: '#0c1224', bridge: 'rgba(148, 163, 184, 0.32)', bridgeBorder: 'rgba(226, 232, 240, 0.35)' },
    wood:  { bg: '#3e2918', bg2: '#2d1c0f', gap: '#24150a', bridge: 'rgba(245, 222, 179, 0.28)', bridgeBorder: 'rgba(245, 222, 179, 0.45)' },
    ink:   { bg: '#e9e4da', bg2: '#dcd5c7', gap: '#cdc4b3', bridge: 'rgba(71, 85, 105, 0.22)', bridgeBorder: 'rgba(71, 85, 105, 0.35)' },
  };

  // ===================== UI 状态与动画 =====================
  const $ = (id) => document.getElementById(id);
  const canvas = $('board-canvas');
  const ctx = canvas.getContext('2d');
  const soundEngine = root.XiangqiSound ? new root.XiangqiSound() : null;

  let playerCount = 4;
  let onlinePlayerCount = 4;
  let takeoff56 = true;
  let state = createState(playerCount, { takeoff56 });
  let mode = 'ai'; // 'ai' | 'online' | 'pvp'
  let theme = root.BoardHubTheme ? root.BoardHubTheme.get('night') : 'night';
  document.body.setAttribute('data-theme', theme);
  document.querySelectorAll('.theme-btn').forEach((b) => b.classList.toggle('active', b.dataset.theme === theme));
  let soundEnabled = true;
  let historyLogs = [];
  let aiTimer = null;
  let diceTimer = null;
  let isAnimating = false;
  let animPlane = null; // { pid, planeIdx, r, c, angle }
  let crashAnims = []; // [{ pid, planeIdx, r0, c0, r1, c1, start, dur }]
  let pulseRaf = null;
  const vfx = root.BoardVFX ? new root.BoardVFX() : null;

  function getPlaneHeading(pid, pos) {
    if (pos === -1) return LAUNCH_PADS[pid].angle;
    if (pos === 0) return LAUNCH_PADS[pid].angle;
    if (pos >= 50) return [0, Math.PI / 2, Math.PI, -Math.PI / 2][pid];
    const g0 = toGlobalTrack(pid, pos);
    const g1 = (g0 + 1) % TRACK_LEN;
    const [r0, c0] = TRACK_COORDS[g0];
    const [r1, c1] = TRACK_COORDS[g1];
    return Math.atan2(r1 - r0, c1 - c0);
  }

  function visualRCToPx(vr, vc) {
    const size = parseFloat(canvas.style.width) || canvas.clientWidth || 540;
    const pad = Math.round(size * 0.025);
    const cell = (size - pad * 2) / 15;
    return { x: pad + vc * cell, y: pad + vr * cell, cell, size };
  }

  // 2~4 人联机状态
  let onlineClient = null;
  let onlineRoomCode = null;
  let onlineConnected = false;
  let onlineIsHost = false;
  let onlineStarted = false;
  let onlineRound = 1;
  let onlineSeq = 0;
  let onlineHbTimer = null;
  let onlineHelloTimer = null;
  let onlineGuestTriedServers = new Set();
  let myOnlineId = -1; // 0..3 or -1 spectator
  let onlineSeats = {}; // pid -> { type: 'human'|'ai'|'open', peerId, name }

  function playSound(t) {
    if (!soundEnabled || !soundEngine) return;
    if (t === 'select') soundEngine.playSelect();
    else if (t === 'move') soundEngine.playMove();
    else if (t === 'capture') soundEngine.playCapture();
    else if (t === 'check') soundEngine.playCheck();
    else if (t === 'hint') soundEngine.playHint();
    else if (t === 'win') soundEngine.playWin();
    else if (t === 'lose') soundEngine.playLose();
  }

  function showStamp(text, variant) {
    const el = $('stamp-badge');
    if (!el) return;
    el.textContent = text;
    el.className = 'stamp-badge type-' + (variant || 'capture');
    void el.offsetWidth;
    el.classList.add('animate');
  }

  function setCoach(text) {
    const el = $('coach-text');
    if (el) el.textContent = text;
  }

  function getMyNickname() {
    const v = ($('online-nickname') && $('online-nickname').value || '').trim();
    return v || (onlineIsHost ? '房主' : '好友');
  }

  // 3×3 实体骰子点数渲染
  const DICE_PIPS = {
    1: [4],
    2: [2, 6],
    3: [2, 4, 6],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
  };

  function renderDiceFace(num, rolling) {
    const box = $('dice-face');
    if (!box) return;
    box.classList.toggle('rolling', !!rolling);
    const active = DICE_PIPS[num] || [4];
    let html = '';
    for (let i = 0; i < 9; i++) {
      const on = active.includes(i);
      const isRed = on && (num === 1 || num === 4);
      html += `<span class="pip${on ? ' on' : ''}${isRed ? ' red-pip' : ''}"></span>`;
    }
    box.innerHTML = html;
  }

  function addLog(text) {
    historyLogs.push(text);
    const list = $('move-list');
    const row = document.createElement('div');
    row.className = 'move-row';
    row.innerHTML = `<span class="move-num">${historyLogs.length}.</span><span class="move-item" style="grid-column:2 / span 2;">${text}</span>`;
    list.appendChild(row);
    list.scrollTop = list.scrollHeight;
    $('move-count-label').textContent = `共 ${historyLogs.length} 步`;
  }

  function rebuildLogUI() {
    const list = $('move-list');
    list.innerHTML = '';
    historyLogs.forEach((t, idx) => {
      const row = document.createElement('div');
      row.className = 'move-row';
      row.innerHTML = `<span class="move-num">${idx + 1}.</span><span class="move-item" style="grid-column:2 / span 2;">${t}</span>`;
      list.appendChild(row);
    });
    list.scrollTop = list.scrollHeight;
    $('move-count-label').textContent = `共 ${historyLogs.length} 步`;
  }

  function isHumanTurn(pid) {
    if (isAnimating || state.phase === 'over') return false;
    if (mode === 'pvp') return true;
    if (mode === 'online') return onlineConnected && onlineStarted && pid === myOnlineId;
    return pid === state.activeIds[0];
  }

  function isOnlineAITurn(pid) {
    if (mode !== 'online' || !onlineIsHost || !onlineStarted) return false;
    const seat = onlineSeats[pid];
    return seat && seat.type === 'ai';
  }

  function updatePlayersBar() {
    const bar = $('players-bar');
    bar.className = 'ludo-players-bar count-' + state.activeIds.length;
    bar.innerHTML = '';
    const cur = currentPlayerId(state);

    for (const pid of state.activeIds) {
      const p = PLAYERS[pid];
      const done = state.planes[pid].filter((x) => x === FINISH_POS).length;
      let roleText = '玩家';
      if (mode === 'ai') {
        roleText = pid === state.activeIds[0] ? '我' : 'AI';
      } else if (mode === 'online') {
        const s = onlineSeats[pid];
        if (!s || s.type === 'open') roleText = '空位';
        else if (s.type === 'ai') roleText = 'AI 补位';
        else if (pid === myOnlineId) roleText = (s.name || '我') + '(我)';
        else roleText = s.name || '好友';
      }
      const dots = [0, 1, 2, 3].map((k) => `<span class="ludo-dot${k < done ? ' done' : ''}" style="color:${p.color}"></span>`).join('');
      const card = document.createElement('div');
      card.className = 'ludo-pcard' + (pid === cur && state.phase !== 'over' ? ' active' : '');
      card.innerHTML = `
        <div class="ludo-avatar" style="background:${p.color}">${p.short}</div>
        <span class="ludo-role-tag">${roleText}</span>
        <div class="ludo-dots">${dots}</div>
      `;
      bar.appendChild(card);
    }

    if (state.phase === 'over') {
      $('turn-label').textContent = `${PLAYERS[state.winner].name}获胜！`;
    } else if (mode === 'online' && !onlineStarted) {
      $('turn-label').textContent = '等待好友入座…';
    } else if (state.phase === 'move') {
      $('turn-label').textContent = `${PLAYERS[cur].name} 请选飞机`;
    } else {
      $('turn-label').textContent = `轮到 ${PLAYERS[cur].name} 掷骰`;
    }

    $('btn-roll').disabled = isAnimating || state.phase !== 'roll' || !isHumanTurn(cur);
  }

  function updateOnlineSeatList() {
    const box = $('online-seat-list');
    if (!box) return;
    box.innerHTML = '';
    let openCount = 0;
    for (const pid of state.activeIds) {
      const p = PLAYERS[pid];
      const s = onlineSeats[pid] || { type: 'open' };
      if (s.type === 'open') openCount++;
      const label = s.type === 'open' ? '等待好友…' : (s.type === 'ai' ? '🤖 AI 补位' : (pid === myOnlineId ? `${s.name}(我)` : s.name));
      const div = document.createElement('div');
      div.className = 'seat-chip';
      div.innerHTML = `<span class="seat-chip-dot" style="background:${p.color}"></span><span>${p.short}：${label}</span>`;
      box.appendChild(div);
    }
    const fillBtn = $('btn-online-fill-ai');
    if (fillBtn) {
      fillBtn.classList.toggle('hidden', !(onlineIsHost && !onlineStarted && openCount > 0));
    }
  }

  // ===================== 精绘中国经典飞行棋棋盘 =====================
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function trianglePath(x, y, w, h, cut) {
    ctx.beginPath();
    if (cut === 'tl') {
      ctx.moveTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h);
    } else if (cut === 'tr') {
      ctx.moveTo(x, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h);
    } else if (cut === 'bl') {
      ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h);
    } else {
      ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x, y + h);
    }
    ctx.closePath();
  }

  function drawPlaneSilhouette(cx, cy, size, color, angle) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle || 0);
    ctx.fillStyle = color;
    ctx.beginPath();
    // 简洁锐利喷气机剪影（默认机头朝右 +X）
    ctx.moveTo(size * 0.92, 0);
    ctx.lineTo(size * 0.2, -size * 0.24);
    ctx.lineTo(-size * 0.12, -size * 0.85);
    ctx.lineTo(-size * 0.38, -size * 0.85);
    ctx.lineTo(-size * 0.18, -size * 0.22);
    ctx.lineTo(-size * 0.68, -size * 0.16);
    ctx.lineTo(-size * 0.86, -size * 0.44);
    ctx.lineTo(-size * 0.96, -size * 0.44);
    ctx.lineTo(-size * 0.82, 0);
    ctx.lineTo(-size * 0.96, size * 0.44);
    ctx.lineTo(-size * 0.86, size * 0.44);
    ctx.lineTo(-size * 0.68, size * 0.16);
    ctx.lineTo(-size * 0.18, size * 0.22);
    ctx.lineTo(-size * 0.38, size * 0.85);
    ctx.lineTo(-size * 0.12, size * 0.85);
    ctx.lineTo(size * 0.2, size * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawTurnArrow(cx, cy, cell, pid) {
    ctx.save();
    ctx.translate(cx, cy);
    // 0绿朝右, 1红朝下, 2黄朝左, 3蓝朝上
    const rot = [0, Math.PI / 2, Math.PI, -Math.PI / 2][pid];
    ctx.rotate(rot);
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, cell * 0.085);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const s = cell * 0.24;
    ctx.beginPath();
    ctx.moveTo(-s * 0.8, s * 0.7);
    ctx.lineTo(-s * 0.8, 0);
    ctx.lineTo(s * 0.65, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 1.0, 0);
    ctx.lineTo(s * 0.3, -s * 0.55);
    ctx.lineTo(s * 0.3, s * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawCellGloss(x, y, w, h, cut, fill, dark) {
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, fill);
    grad.addColorStop(1, dark);
    ctx.fillStyle = grad;
    if (cut) {
      trianglePath(x, y, w, h, cut);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      roundRect(x, y, w, h, Math.max(3, w * 0.16));
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.26)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function resizeAndDraw() {
    const wrap = canvas.parentElement;
    const availW = wrap.clientWidth ? wrap.clientWidth - 16 : 540;
    const availH = Math.max(320, window.innerHeight - 310);
    const size = Math.min(availW, availH, 560);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBoard(size);
  }

  function drawBoard(size) {
    const bt = BOARD_THEMES[theme] || BOARD_THEMES.night;
    const pad = Math.round(size * 0.025);
    const inner = size - pad * 2;
    const cell = inner / 15;
    const gap = Math.max(1.5, cell * 0.06);

    // 棋盘底板
    const bgGrad = ctx.createRadialGradient(size / 2, size / 2, inner * 0.08, size / 2, size / 2, inner * 0.72);
    bgGrad.addColorStop(0, bt.bg);
    bgGrad.addColorStop(1, bt.bg2);
    ctx.fillStyle = bgGrad;
    roundRect(0, 0, size, size, 16);
    ctx.fill();

    // 1. 先绘制 4 条半透明超级飞跃航线（含双箭头 >>）
    for (const br of BRIDGES) {
      const p = PLAYERS[br.pid];
      const x1 = pad + (br.from[1] + 0.5) * cell;
      const y1 = pad + (br.from[0] + 0.5) * cell;
      const x2 = pad + (br.to[1] + 0.5) * cell;
      const y2 = pad + (br.to[0] + 0.5) * cell;
      const thick = cell * 0.52;

      ctx.save();
      ctx.fillStyle = bt.bridge;
      ctx.strokeStyle = bt.bridgeBorder;
      ctx.lineWidth = 1.2;
      if (br.axis === 'h') {
        const bx = Math.min(x1, x2), bw = Math.abs(x2 - x1);
        ctx.fillRect(bx, y1 - thick / 2, bw, thick);
        ctx.strokeRect(bx, y1 - thick / 2, bw, thick);
      } else {
        const by = Math.min(y1, y2), bh = Math.abs(y2 - y1);
        ctx.fillRect(x1 - thick / 2, by, thick, bh);
        ctx.strokeRect(x1 - thick / 2, by, thick, bh);
      }
      // 绘制航线上的双箭头
      ctx.fillStyle = p.color;
      ctx.font = `900 ${Math.round(cell * 0.36)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const chev = br.axis === 'h' ? (br.dir > 0 ? '»»' : '««') : (br.dir > 0 ? '︾' : '︽');
      for (const frac of [0.27, 0.73]) {
        const ax = x1 + (x2 - x1) * frac;
        const ay = y1 + (y2 - y1) * frac;
        ctx.fillText(chev, ax, ay);
      }
      ctx.restore();
    }

    // 2. 绘制 4 个圆角停机坪（内含 4 个圆垫）
    for (const hb of HANGAR_BOXES) {
      const p = PLAYERS[hb.pid];
      const hx = pad + hb.c * cell;
      const hy = pad + hb.r * cell;
      const hs = hb.size * cell;
      const active = state.activeIds.includes(hb.pid);

      ctx.save();
      ctx.globalAlpha = active ? 1 : 0.38;
      const grad = ctx.createLinearGradient(hx, hy, hx, hy + hs);
      grad.addColorStop(0, p.color);
      grad.addColorStop(1, p.dark);
      ctx.fillStyle = grad;
      roundRect(hx, hy, hs, hs, cell * 0.36);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      for (let i = 0; i < 4; i++) {
        const [sr, sc] = hangarSlotCoord(hb.pid, i);
        ctx.beginPath();
        ctx.arc(pad + sc * cell, pad + sr * cell, cell * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. 绘制 4 个起飞三角格（带小飞机图标）
    for (const lp of LAUNCH_PADS) {
      const p = PLAYERS[lp.pid];
      const x = pad + lp.c * cell + gap;
      const y = pad + lp.r * cell + gap;
      const w = cell - gap * 2;
      drawCellGloss(x, y, w, w, lp.cut, p.color, p.dark);
      const [cy, cx] = posToVisualRC(lp.pid, 0, 0);
      drawPlaneSilhouette(pad + cx * cell, pad + cy * cell, cell * 0.24, 'rgba(255,255,255,0.85)', lp.angle);
    }

    // 4. 绘制 52 格四色循环外圈航道（含斜切三角拐角与 4 个回家转弯箭头）
    for (let i = 0; i < TRACK_LEN; i++) {
      const [r, c] = TRACK_COORDS[i];
      const p = PLAYERS[i % 4];
      const x = pad + c * cell + gap;
      const y = pad + r * cell + gap;
      const w = cell - gap * 2;
      drawCellGloss(x, y, w, w, CORNER_CUT[i] || null, p.color, p.dark);
      if (i % 13 === 0) {
        drawTurnArrow(pad + (c + 0.5) * cell, pad + (r + 0.5) * cell, cell, i / 13);
      }
    }

    // 5. 绘制 4 条彩色终点跑道（第 3 格带醒目白色圆点标识航线交叉点）
    for (let pid = 0; pid < 4; pid++) {
      const p = PLAYERS[pid];
      HOME_COORDS[pid].forEach(([r, c], idx) => {
        const x = pad + c * cell + gap;
        const y = pad + r * cell + gap;
        const w = cell - gap * 2;
        drawCellGloss(x, y, w, w, null, p.color, p.dark);
        if (idx === 2) {
          ctx.beginPath();
          ctx.arc(pad + (c + 0.5) * cell, pad + (r + 0.5) * cell, cell * 0.29, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = p.dark;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      });
    }

    // 6. 绘制中心四色三角拼接终点（3×3）
    const xL = pad + 6 * cell + gap, xR = pad + 9 * cell - gap;
    const yT = pad + 6 * cell + gap, yB = pad + 9 * cell - gap;
    const cx0 = pad + 7.5 * cell, cy0 = pad + 7.5 * cell;
    const tris = [
      { pts: [[xL, yT], [cx0, cy0], [xL, yB]], p: PLAYERS[0] }, // 绿左
      { pts: [[xL, yT], [xR, yT], [cx0, cy0]], p: PLAYERS[1] }, // 红上
      { pts: [[xR, yT], [xR, yB], [cx0, cy0]], p: PLAYERS[2] }, // 黄右
      { pts: [[xL, yB], [cx0, cy0], [xR, yB]], p: PLAYERS[3] }, // 蓝下
    ];
    for (const tr of tris) {
      ctx.beginPath();
      ctx.moveTo(tr.pts[0][0], tr.pts[0][1]);
      ctx.lineTo(tr.pts[1][0], tr.pts[1][1]);
      ctx.lineTo(tr.pts[2][0], tr.pts[2][1]);
      ctx.closePath();
      ctx.fillStyle = tr.p.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(xL, yT, xR - xL, yB - yT);

    // 7. 统计叠子并绘制所有飞机棋子
    const cur = currentPlayerId(state);
    const movable = (state.phase === 'move' && state.lastRoll && !isAnimating)
      ? getMovablePlanes(state, cur, state.lastRoll)
      : [];
    const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 180);

    // 按落点分组以便显示叠子角标
    const stackMap = new Map();
    for (const pid of state.activeIds) {
      for (let i = 0; i < 4; i++) {
        if (animPlane && animPlane.pid === pid && animPlane.planeIdx === i) continue;
        const pos = state.planes[pid][i];
        if (pos >= 0 && pos < FINISH_POS) {
          const key = pos <= 50 ? ('G' + toGlobalTrack(pid, pos)) : ('H' + pid + '_' + pos);
          if (!stackMap.has(key)) stackMap.set(key, []);
          stackMap.get(key).push({ pid, i });
        }
      }
    }

    function drawToken(pid, i, vr, vc, canPick, stackCount, heading, spinScale) {
      const p = PLAYERS[pid];
      const cx = pad + vc * cell;
      const cy = pad + vr * cell;
      const rad = cell * (canPick ? (0.41 + pulse * 0.05) : 0.38) * (spinScale || 1);

      if (canPick) {
        ctx.beginPath();
        ctx.arc(cx, cy, rad + cell * (0.12 + pulse * 0.08), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(250, 204, 21, ${0.55 + pulse * 0.45})`;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.42)';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.strokeStyle = canPick ? '#facc15' : p.dark;
      ctx.lineWidth = canPick ? 3 : 2.2;
      ctx.stroke();

      drawPlaneSilhouette(cx, cy, rad * 0.74, p.color, heading !== undefined ? heading : -Math.PI / 2);

      if (stackCount > 1) {
        const bx = cx + rad * 0.72, by = cy - rad * 0.72;
        ctx.beginPath();
        ctx.arc(bx, by, cell * 0.19, 0, Math.PI * 2);
        ctx.fillStyle = '#111827';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#fde047';
        ctx.font = `800 ${Math.round(cell * 0.22)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('×' + stackCount, bx, by + 0.5);
      }
    }

    for (const pid of state.activeIds) {
      for (let i = 0; i < 4; i++) {
        if (animPlane && animPlane.pid === pid && animPlane.planeIdx === i) continue;
        if (crashAnims.some((ca) => ca.pid === pid && ca.planeIdx === i)) continue;
        const pos = state.planes[pid][i];
        const canPick = pid === cur && state.phase === 'move' && movable.includes(i) && isHumanTurn(pid);
        let [vr, vc] = posToVisualRC(pid, pos, i);
        let stackCount = 1;
        if (pos >= 0 && pos < FINISH_POS) {
          const key = pos <= 50 ? ('G' + toGlobalTrack(pid, pos)) : ('H' + pid + '_' + pos);
          const grp = stackMap.get(key) || [];
          stackCount = grp.length;
          if (grp.length > 1 && grp[grp.length - 1].i !== i) stackCount = 1;
        }
        drawToken(pid, i, vr, vc, canPick, stackCount, getPlaneHeading(pid, pos));
      }
    }

    // 被击落旋转坠回停机坪的敌机
    const now = performance.now();
    for (let k = crashAnims.length - 1; k >= 0; k--) {
      const ca = crashAnims[k];
      const t = Math.min(1, (now - ca.start) / ca.dur);
      if (t >= 1) { crashAnims.splice(k, 1); continue; }
      const ease = 1 - Math.pow(1 - t, 2);
      const r = ca.r0 + (ca.r1 - ca.r0) * ease - Math.sin(t * Math.PI) * 1.1;
      const c = ca.c0 + (ca.c1 - ca.c0) * ease;
      const spinAngle = t * Math.PI * 6;
      drawToken(ca.pid, ca.planeIdx, r, c, false, 1, spinAngle, 1 - 0.15 * Math.sin(t * Math.PI));
    }

    // 动画中飞行的飞机置顶绘制（带实时航向角）
    if (animPlane) {
      drawToken(animPlane.pid, animPlane.planeIdx, animPlane.r, animPlane.c, true, 1, animPlane.angle);
    }

    if (vfx) vfx.updateAndDraw(ctx);
  }

  function startPulseLoop() {
    if (pulseRaf) return;
    const tick = () => {
      pulseRaf = null;
      const needPulse = state.phase === 'move' && !isAnimating && isHumanTurn(currentPlayerId(state));
      const needFx = crashAnims.length > 0 || (vfx && vfx.hasActive());
      if (needPulse || needFx) {
        resizeAndDraw();
        pulseRaf = requestAnimationFrame(tick);
      }
    };
    pulseRaf = requestAnimationFrame(tick);
  }

  function render() {
    updatePlayersBar();
    if (mode === 'online') updateOnlineSeatList();
    resizeAndDraw();
    if ((state.phase === 'move' && !isAnimating && isHumanTurn(currentPlayerId(state))) || crashAnims.length > 0 || (vfx && vfx.hasActive())) {
      startPulseLoop();
    }
  }

  // ===================== 平滑逐格跳跃 / 超级飞跃尾迹 / 坠机回巢动画 =====================
  function triggerKnockbackVFX(knockedList, prevPlanes) {
    if (!knockedList || !knockedList.length) return;
    if (vfx) vfx.shakeElement(canvas.parentElement, 6);
    for (const k of knockedList) {
      const oldPos = prevPlanes && prevPlanes[k.playerId] ? prevPlanes[k.playerId][k.planeIdx] : -1;
      if (oldPos < 0) continue;
      const [r0, c0] = posToVisualRC(k.playerId, oldPos, k.planeIdx);
      const [r1, c1] = hangarSlotCoord(k.playerId, k.planeIdx);
      const px = visualRCToPx(r0, c0);
      if (vfx) {
        vfx.emitBurst(px.x, px.y, [PLAYERS[k.playerId].color, '#facc15', '#ffffff'], 24, 1.25);
        vfx.emitShockwave(px.x, px.y, '#ef4444', px.cell * 1.6);
      }
      crashAnims.push({ pid: k.playerId, planeIdx: k.planeIdx, r0, c0, r1, c1, start: performance.now(), dur: 460 });
    }
    startPulseLoop();
  }

  function animatePath(pid, planeIdx, prevPos, path, onDone) {
    if (!path || !path.length) { onDone(); return; }
    isAnimating = true;
    const coords = [posToVisualRC(pid, prevPos, planeIdx)];
    for (const step of path) coords.push(posToVisualRC(pid, step.pos, planeIdx));

    let seg = 0;
    let segStart = performance.now();

    function frame(now) {
      const kind = path[seg].kind;
      const dur = kind === 'shortcut' ? 400 : (kind === 'jump' ? 240 : (kind === 'takeoff' ? 220 : 120));
      const t = Math.min(1, (now - segStart) / dur);
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const [r0, c0] = coords[seg];
      const [r1, c1] = coords[seg + 1];
      const arc = (kind === 'shortcut' ? 0.85 : (kind === 'jump' ? 0.48 : 0.18)) * Math.sin(t * Math.PI);
      const curR = r0 + (r1 - r0) * ease - arc;
      const curC = c0 + (c1 - c0) * ease;
      const heading = Math.atan2(r1 - r0, c1 - c0);
      animPlane = { pid, planeIdx, r: curR, c: curC, angle: heading };

      if (vfx && (kind === 'shortcut' || kind === 'takeoff')) {
        const px = visualRCToPx(curR, curC);
        vfx.emitJetTrail(px.x, px.y, PLAYERS[pid].color);
      }

      resizeAndDraw();
      if (t < 1) {
        requestAnimationFrame(frame);
      } else {
        const endPx = visualRCToPx(r1, c1);
        if (kind === 'takeoff' && vfx) {
          vfx.emitBurst(endPx.x, endPx.y, [PLAYERS[pid].color, '#fde047', '#ffffff'], 14, 0.9);
        } else if (kind === 'jump' && vfx) {
          vfx.emitShockwave(endPx.x, endPx.y, PLAYERS[pid].color, endPx.cell * 1.1);
        } else if (kind === 'shortcut' && vfx) {
          vfx.emitBurst(endPx.x, endPx.y, [PLAYERS[pid].color, '#fde047', '#ffffff'], 22, 1.15);
          vfx.emitShockwave(endPx.x, endPx.y, '#fde047', endPx.cell * 1.5);
        }
        playSound(kind === 'shortcut' ? 'hint' : 'select');
        seg++;
        if (seg < path.length) {
          segStart = performance.now();
          requestAnimationFrame(frame);
        } else {
          animPlane = null;
          isAnimating = false;
          onDone();
        }
      }
    }
    requestAnimationFrame(frame);
  }

  // ===================== 掷骰与移动流程 =====================
  function doRoll(forcedRoll, fromRemote) {
    if (state.phase !== 'roll' || isAnimating) return;
    const pid = currentPlayerId(state);
    const finalRoll = forcedRoll || (1 + Math.floor(Math.random() * 6));

    // 骰子滚动动画（300ms）
    isAnimating = true;
    $('btn-roll').disabled = true;
    let ticks = 0;
    clearInterval(diceTimer);
    diceTimer = setInterval(() => {
      ticks++;
      renderDiceFace(1 + Math.floor(Math.random() * 6), true);
      if (ticks >= 6) {
        clearInterval(diceTimer);
        isAnimating = false;
        finishRoll(pid, finalRoll, fromRemote);
      }
    }, 48);
  }

  function finishRoll(pid, roll, fromRemote) {
    state.lastRoll = roll;
    onlineSeq++;
    renderDiceFace(roll, false);
    playSound('select');

    const movable = getMovablePlanes(state, pid, roll);
    if (!movable.length) {
      addLog(`${PLAYERS[pid].name} 掷出 ${roll}，无可走飞机`);
      setCoach(`${PLAYERS[pid].name} 掷出 ${roll}，暂无可飞飞机，轮到下一位。`);
      state.consecutiveSixes = 0;
      state.turnIdx = (state.turnIdx + 1) % state.activeIds.length;
      state.phase = 'roll';
      if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) sendOnlineSync();
      render();
      scheduleAIIfNeeded();
      return;
    }

    state.phase = 'move';
    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) sendOnlineSync();

    // 仅 1 架可动且是人类自己时，自动帮选更流畅? 还是高亮让玩家点（保留点飞机爽感，若只有一个可动点按钮也可）
    setCoach(`${PLAYERS[pid].name} 掷出 ${roll}！${isHumanTurn(pid) ? '点击闪烁的飞机起飞/前进！' : '等待选择飞机…'}`);
    render();

    if ((mode === 'ai' && pid !== state.activeIds[0]) || isOnlineAITurn(pid)) {
      clearTimeout(aiTimer);
      aiTimer = setTimeout(() => {
        const idx = pickAIMove(state, pid, roll);
        if (idx >= 0) doMove(idx, false);
      }, 360);
    }
  }

  function doMove(planeIdx, fromRemote) {
    if (state.phase !== 'move' || isAnimating) return;
    const pid = currentPlayerId(state);
    const roll = state.lastRoll;
    const prevPlanes = state.planes.map((arr) => arr.slice());
    const prevPos = prevPlanes[pid][planeIdx];
    const res = applyMove(state, pid, planeIdx, roll);
    onlineSeq++;

    const animPayload = { pid, planeIdx, prevPos, path: res.path, knocked: res.knocked, prevPlanes, jumped: res.jumped, shortcut: res.shortcut };

    // 联机时立刻广播，让好友同步播放相同飞行动画
    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      sendOnlineSync(animPayload);
    }

    animatePath(pid, planeIdx, prevPos, res.path, () => {
      if (res.knocked.length) {
        playSound('capture');
        showStamp('击落！', 'capture');
        triggerKnockbackVFX(res.knocked, prevPlanes);
      } else if (res.shortcut) {
        playSound('hint');
        showStamp('超级飞跃', 'win');
      } else if (res.jumped) {
        playSound('move');
        showStamp('同色连跳', 'win');
      } else {
        playSound('move');
      }

      let msg = `${PLAYERS[pid].name} 掷 ${roll} 动 ${planeIdx + 1} 号机`;
      if (res.prevPos === -1) msg += '（起飞！）';
      if (res.shortcut) msg += '【超级飞跃+12】';
      else if (res.jumped) msg += '【同色跳+4】';
      if (res.knocked.length) msg += ` 撞回 ${res.knocked.map((k) => PLAYERS[k.playerId].name).join('、')}！`;
      addLog(msg);

      if (res.finished) {
        const iWon = (mode === 'online' ? pid === myOnlineId : (mode === 'ai' ? pid === state.activeIds[0] : true));
        const badgeText = iWon ? '狗运' : '菜逼';
        showStamp(badgeText, iWon ? 'win' : 'check');
        $('gameover-title').textContent = `${badgeText}！（${PLAYERS[pid].name}获胜）`;
        $('gameover-desc').textContent = '四架飞机全部顺利抵达终点！';
        $('gameover-card').classList.add('visible');
        playSound(iWon ? 'win' : 'lose');
        if (iWon && vfx) {
          const sz = parseFloat(canvas.style.width) || 540;
          vfx.emitFireworks(sz, sz);
          startPulseLoop();
        }
        setCoach(`${PLAYERS[pid].name}率先全部抵达终点，拿下胜利！`);
      } else if (roll === 6 && currentPlayerId(state) === pid) {
        setCoach(`${PLAYERS[pid].name} 掷出 6，奖励再掷一次！`);
      } else if (roll === 6 && currentPlayerId(state) !== pid) {
        showStamp('三连6换人', 'check');
        setCoach(`${PLAYERS[pid].name} 连续三次掷 6，轮到 ${PLAYERS[currentPlayerId(state)].name}！`);
      } else {
        setCoach(`轮到 ${PLAYERS[currentPlayerId(state)].name} 掷骰子。`);
      }

      render();
      scheduleAIIfNeeded();
    });
  }

  function scheduleAIIfNeeded() {
    if (state.phase !== 'roll' || isAnimating) return;
    const pid = currentPlayerId(state);
    if ((mode === 'ai' && pid !== state.activeIds[0]) || isOnlineAITurn(pid)) {
      clearTimeout(aiTimer);
      aiTimer = setTimeout(() => doRoll(null, false), 480);
    }
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== undefined && ev.button !== 0) return;
    if (state.phase !== 'move' || isAnimating) return;
    const pid = currentPlayerId(state);
    if (!isHumanTurn(pid)) return;
    const rect = canvas.getBoundingClientRect();
    const size = rect.width;
    const pad = Math.round(size * 0.025);
    const cell = (size - pad * 2) / 15;
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;

    const movable = getMovablePlanes(state, pid, state.lastRoll);
    let best = -1, bestDist = cell * 0.85;
    for (const i of movable) {
      const [vr, vc] = posToVisualRC(pid, state.planes[pid][i], i);
      const d = Math.hypot(x - (pad + vc * cell), y - (pad + vr * cell));
      if (d < bestDist) { bestDist = d; best = i; }
    }
    if (best >= 0) doMove(best, false);
  });

  function resetGame(fromRemote) {
    clearTimeout(aiTimer);
    clearInterval(diceTimer);
    isAnimating = false;
    animPlane = null;
    const cnt = mode === 'online' ? onlinePlayerCount : playerCount;
    state = createState(cnt, { takeoff56 });
    historyLogs = [];
    rebuildLogUI();
    renderDiceFace(6, false);
    $('gameover-card').classList.remove('visible');
    setCoach('经典中国飞行棋！掷到 5 或 6 可起飞，踩同色格跳 4 步，踩飞跃格直飞对岸！');
    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      onlineRound++;
      onlineSeq = 0;
      sendOnlineSync();
    }
    render();
    scheduleAIIfNeeded();
  }

  // ===================== 控件绑定 =====================
  $('btn-roll').addEventListener('click', () => doRoll(null, false));
  $('btn-new').addEventListener('click', () => resetGame(false));
  $('btn-resign').addEventListener('click', () => resetGame(false));
  $('btn-gameover-primary').addEventListener('click', () => resetGame(false));
  $('btn-gameover-close').addEventListener('click', () => $('gameover-card').classList.remove('visible'));

  document.querySelectorAll('#player-count-picker .pill-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#player-count-picker .pill-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      playerCount = Number(btn.dataset.count);
      resetGame(true);
    });
  });

  document.querySelectorAll('#takeoff-rule-picker .pill-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#takeoff-rule-picker .pill-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      takeoff56 = btn.dataset.takeoff === '56';
      resetGame(true);
    });
  });

  document.querySelectorAll('#online-count-picker .pill-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#online-count-picker .pill-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      onlinePlayerCount = Number(btn.dataset.count);
      $('btn-online-create').textContent = `🏠 创建 ${onlinePlayerCount} 人联机房间`;
    });
  });

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      mode = btn.dataset.mode;
      $('card-ai-settings').classList.toggle('hidden', mode === 'online');
      $('card-online-panel').classList.toggle('hidden', mode !== 'online');
      resetGame(true);
    });
  });

  document.querySelectorAll('.theme-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.theme-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      theme = btn.dataset.theme;
      if (root.BoardHubTheme) root.BoardHubTheme.set(theme);
      else document.body.setAttribute('data-theme', theme);
      resizeAndDraw();
    });
  });

  $('btn-sound').addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    if (soundEngine) soundEngine.setEnabled(soundEnabled);
    $('btn-sound').textContent = soundEnabled ? '🔊 音效' : '🔇 静音';
  });
  $('btn-rules').addEventListener('click', () => $('rules-modal').classList.add('open'));
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.remove('open'));
  });

  // ===================== 2~4 人好友联机（防漏步心跳自愈 + AI 补位） =====================
  function initQuickChat() {
    const grid = $('online-quick-chat');
    if (!grid || !root.XiangqiOnline || !root.XiangqiOnline.QUICK_PHRASES) return;
    grid.innerHTML = '';
    root.XiangqiOnline.QUICK_PHRASES.forEach((phrase) => {
      const b = document.createElement('button');
      b.className = 'chat-chip';
      b.textContent = phrase;
      b.addEventListener('click', () => {
        if (!onlineClient || !onlineConnected) return;
        onlineClient.send('chat', { name: getMyNickname(), text: phrase });
        playSound('select');
        setCoach(`💬 你：「${phrase}」`);
      });
      grid.appendChild(b);
    });
  }
  initQuickChat();

  function setLudoPill(text, cls) {
    const pill = $('online-status-pill');
    if (!pill) return;
    pill.textContent = text;
    pill.className = 'online-status-pill ' + (cls || 'waiting');
  }

  function sendOnlineSync(lastAnim) {
    if (!onlineClient || !onlineConnected) return;
    onlineClient.send('sync', {
      round: onlineRound,
      seq: onlineSeq,
      started: onlineStarted,
      seats: onlineSeats,
      state,
      logs: historyLogs.slice(-30),
      lastAnim: lastAnim || null,
    });
  }

  function countFilledSeats() {
    return state.activeIds.filter((pid) => onlineSeats[pid] && onlineSeats[pid].type !== 'open').length;
  }

  function checkHostMigration() {
    if (mode !== 'online' || !onlineClient) return;
    const firstHumanPid = state.activeIds.find((pid) => onlineSeats[pid] && onlineSeats[pid].type === 'human');
    if (firstHumanPid !== undefined && onlineSeats[firstHumanPid].peerId === onlineClient.peerId) {
      onlineIsHost = true;
    }
  }

  function applyOnlineSync(msg) {
    if (!msg || !msg.state) return;
    const r = msg.round || 1, sq = msg.seq || 0;
    const prevStarted = onlineStarted;
    if (r < onlineRound || (r === onlineRound && sq < onlineSeq && prevStarted)) return;
    const isNewStep = sq > onlineSeq;
    onlineRound = r;
    onlineSeq = sq;
    state = msg.state;
    onlinePlayerCount = state.playerCount;
    if (msg.seats) {
      onlineSeats = msg.seats;
      if (onlineClient) {
        const myPid = state.activeIds.find((pid) => onlineSeats[pid] && onlineSeats[pid].peerId === onlineClient.peerId);
        if (myPid !== undefined) myOnlineId = myPid;
      }
      checkHostMigration();
    }
    onlineStarted = !!msg.started;
    if (state.lastRoll) renderDiceFace(state.lastRoll, false);
    if (Array.isArray(msg.logs)) {
      historyLogs = msg.logs.slice();
      rebuildLogUI();
    }

    const finalizeUI = () => {
      const filled = countFilledSeats();
      if (onlineStarted) {
        setLudoPill(`🟢 联机对弈中 (${filled}/${state.playerCount})`, 'ready');
        if (!prevStarted) { showStamp('全员开飞', 'win'); playSound('hint'); }
      } else {
        setLudoPill(`🟡 等待好友 (${filled}/${state.playerCount})`, 'waiting');
      }

      if (state.phase === 'over' && state.winner !== null) {
        const iWon = state.winner === myOnlineId;
        const badgeText = iWon ? '狗运' : '菜逼';
        showStamp(badgeText, iWon ? 'win' : 'check');
        $('gameover-title').textContent = `${badgeText}！（${PLAYERS[state.winner].name}获胜）`;
        $('gameover-desc').textContent = '四架飞机全部顺利抵达终点！';
        $('gameover-card').classList.add('visible');
        playSound(iWon ? 'win' : 'lose');
        if (iWon && vfx) {
          const sz = parseFloat(canvas.style.width) || 540;
          vfx.emitFireworks(sz, sz);
          startPulseLoop();
        }
      } else {
        $('gameover-card').classList.remove('visible');
        if (onlineStarted) {
          const cur = currentPlayerId(state);
          setCoach(cur === myOnlineId ? (state.phase === 'roll' ? '轮到你掷骰子！' : '请点击闪烁飞机移动！') : `等待 ${PLAYERS[cur].name} 操作…`);
        }
      }
      render();
      scheduleAIIfNeeded();
    };

    // 远端同步播放逐格跳/超级飞跃/击落坠机动画！
    if (isNewStep && msg.lastAnim && msg.lastAnim.path && msg.lastAnim.path.length && !isAnimating) {
      const la = msg.lastAnim;
      animatePath(la.pid, la.planeIdx, la.prevPos, la.path, () => {
        if (la.knocked && la.knocked.length) {
          playSound('capture');
          showStamp('击落！', 'capture');
          triggerKnockbackVFX(la.knocked, la.prevPlanes);
        } else if (la.shortcut) {
          playSound('hint');
          showStamp('超级飞跃', 'win');
        } else if (la.jumped) {
          playSound('move');
          showStamp('同色连跳', 'win');
        } else {
          playSound('move');
        }
        finalizeUI();
      });
    } else {
      finalizeUI();
    }
  }

  function copyTextFallback(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
    return ok;
  }

  function joinOnline(code, isHost, sv, hasExplicitSv) {
    if (!root.XiangqiOnline || !root.XiangqiOnline.XiangqiOnlineClient) { setCoach('联机模块未加载。'); return; }
    onlineRoomCode = code;
    onlineIsHost = isHost;
    onlineStarted = false;
    onlineRound = 1;
    onlineSeq = 0;
    onlineGuestTriedServers = new Set();
    clearInterval(onlineHbTimer);
    clearInterval(onlineHelloTimer);

    state = createState(onlinePlayerCount, { takeoff56 });
    onlineSeats = {};
    for (const pid of state.activeIds) onlineSeats[pid] = { type: 'open', peerId: '', name: '' };

    $('online-lobby').classList.add('hidden');
    $('online-room-box').classList.remove('hidden');
    $('online-code-display').textContent = code;
    setLudoPill('🟡 连接中…', 'waiting');

    if (onlineClient && onlineClient.disconnect) onlineClient.disconnect(true);
    onlineClient = new root.XiangqiOnline.XiangqiOnlineClient({
      topicPrefix: 'chuhan-ludo-v1/room/',
      onStatusChange: (st) => {
        onlineConnected = st === 'connected';
        $('nav-online-dot').classList.toggle('hidden', !onlineConnected);
        if (!onlineConnected) {
          setLudoPill(st === 'reconnecting' ? '🟡 重连中…' : '🟡 连接中…', 'waiting');
          render();
          return;
        }
        if (isHost) {
          myOnlineId = state.activeIds[0];
          onlineSeats[myOnlineId] = { type: 'human', peerId: onlineClient.peerId, name: getMyNickname() };
          setLudoPill(`🟡 等待好友 (${countFilledSeats()}/${state.playerCount})`, 'waiting');
        } else {
          setLudoPill('🟡 正在入座…', 'waiting');
          const sendHello = () => {
            if (onlineClient && onlineConnected && myOnlineId < 0) {
              onlineClient.send('hello', { name: getMyNickname() });
            }
          };
          sendHello();
          let retries = 0;
          clearInterval(onlineHelloTimer);
          onlineHelloTimer = setInterval(() => {
            if (!onlineClient || myOnlineId >= 0) { clearInterval(onlineHelloTimer); return; }
            retries++;
            if (!hasExplicitSv && retries >= 2 && root.XiangqiOnline.RELAY_SERVERS) {
              onlineGuestTriedServers.add(onlineClient.serverIndex);
              let nextSv = -1;
              for (let s = 0; s < root.XiangqiOnline.RELAY_SERVERS.length; s++) {
                if (!onlineGuestTriedServers.has(s)) { nextSv = s; break; }
              }
              if (nextSv >= 0) { retries = 0; onlineClient.connectRoom(code, 'guest', nextSv, false); return; }
            }
            sendHello();
          }, 1800);
        }
        clearInterval(onlineHbTimer);
        onlineHbTimer = setInterval(() => {
          if (onlineClient && onlineConnected) onlineClient.send('hb', { round: onlineRound, seq: onlineSeq });
        }, 3000);
        render();
      },
      onMessage: (msg) => {
        if (!msg) return;
        if (msg.type === 'hello' && isHost) {
          let seatPid = state.activeIds.find((pid) => onlineSeats[pid] && onlineSeats[pid].peerId === msg.senderId);
          if (seatPid === undefined) {
            seatPid = state.activeIds.find((pid) => onlineSeats[pid] && onlineSeats[pid].type === 'open');
            if (seatPid !== undefined) {
              onlineSeats[seatPid] = { type: 'human', peerId: msg.senderId, name: msg.name || '好友' };
              showStamp('好友进房', 'win');
              playSound('hint');
            }
          }
          if (countFilledSeats() >= state.playerCount) {
            onlineStarted = true;
            setCoach(`🎉 全员到齐！轮到 ${PLAYERS[currentPlayerId(state)].name} 掷骰子！`);
          } else {
            setCoach(`🎉 「${msg.name || '好友'}」已入座！等待其他好友，或点「AI 补位开局」。`);
          }
          onlineSeq++;
          sendOnlineSync();
          setLudoPill(onlineStarted ? `🟢 联机对弈中 (${countFilledSeats()}/${state.playerCount})` : `🟡 等待好友 (${countFilledSeats()}/${state.playerCount})`, onlineStarted ? 'ready' : 'waiting');
          render();
        } else if (msg.type === 'sync') {
          clearInterval(onlineHelloTimer);
          applyOnlineSync(msg);
        } else if (msg.type === 'sync_req') {
          if (isHost || onlineSeq > 0) sendOnlineSync();
        } else if (msg.type === 'hb') {
          const r = msg.round || 1, sq = msg.seq || 0;
          if (r > onlineRound || (r === onlineRound && sq > onlineSeq)) onlineClient.send('sync_req', {});
          else if (r < onlineRound || (r === onlineRound && sq < onlineSeq)) sendOnlineSync();
        } else if (msg.type === 'chat' && msg.text) {
          playSound('select');
          setCoach(`💬 ${msg.name || '好友'}：「${msg.text}」`);
        } else if (msg.type === 'leave') {
          showStamp('有人退出', 'check');
          playSound('lose');
          setCoach(`⚠️ ${msg.name || '好友'} 已退出房间。`);
          for (const pid of state.activeIds) {
            if (onlineSeats[pid] && onlineSeats[pid].peerId === msg.senderId) {
              onlineSeats[pid] = { type: onlineStarted ? 'ai' : 'open', peerId: '', name: onlineStarted ? 'AI' : '' };
            }
          }
          checkHostMigration();
          if (onlineIsHost) {
            onlineSeq++;
            sendOnlineSync();
            render();
            scheduleAIIfNeeded();
          } else {
            render();
          }
        }
      },
    });
    onlineClient.connectRoom(code, isHost ? 'host' : 'guest', sv || 0, !!hasExplicitSv);
    render();
  }

  $('btn-online-fill-ai').addEventListener('click', () => {
    if (!onlineIsHost || onlineStarted) return;
    for (const pid of state.activeIds) {
      if (onlineSeats[pid] && onlineSeats[pid].type === 'open') {
        onlineSeats[pid] = { type: 'ai', peerId: '', name: 'AI' };
      }
    }
    onlineStarted = true;
    onlineSeq++;
    showStamp('全员开飞', 'win');
    playSound('hint');
    setCoach('🤖 已用 AI 补齐空位，游戏开始！轮到蓝方掷骰子。');
    sendOnlineSync();
    setLudoPill(`🟢 联机对弈中 (${state.playerCount}/${state.playerCount})`, 'ready');
    render();
    scheduleAIIfNeeded();
  });

  $('btn-online-create').addEventListener('click', () => {
    const code = root.XiangqiOnline && root.XiangqiOnline.generateRoomCode ? root.XiangqiOnline.generateRoomCode() : Math.random().toString(36).slice(2, 8).toUpperCase();
    joinOnline(code, true, 0, false);
  });
  $('btn-online-join').addEventListener('click', () => {
    const code = ($('online-room-input').value || '').trim().toUpperCase();
    if (code.length < 4) { setCoach('请输入有效房间号。'); return; }
    joinOnline(code, false, 0, false);
  });
  $('btn-online-copy').addEventListener('click', () => {
    if (!onlineRoomCode) return;
    const sv = onlineClient ? onlineClient.serverIndex : 0;
    const url = location.href.split('?')[0] + '?room=' + encodeURIComponent(onlineRoomCode) + '&sv=' + sv;
    const done = (ok) => {
      if (ok) setCoach('邀请链接已复制（最多支持 ' + onlinePlayerCount + ' 人同玩）：' + url);
      else window.prompt('请手动复制邀请链接：', url);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => done(true)).catch(() => done(copyTextFallback(url)));
    } else {
      done(copyTextFallback(url));
    }
  });
  $('btn-online-leave').addEventListener('click', () => {
    clearInterval(onlineHbTimer);
    clearInterval(onlineHelloTimer);
    if (onlineClient) {
      if (onlineConnected && onlineClient.send) onlineClient.send('leave', { name: getMyNickname() });
      if (onlineClient.disconnect) onlineClient.disconnect();
    }
    onlineClient = null;
    onlineRoomCode = null;
    onlineConnected = false;
    onlineStarted = false;
    myOnlineId = -1;
    $('online-room-box').classList.add('hidden');
    $('online-lobby').classList.remove('hidden');
    $('nav-online-dot').classList.add('hidden');
    render();
  });

  const urlParams = new URLSearchParams(location.search);
  const urlRoom = urlParams.get('room');
  if (urlRoom) {
    const svRaw = urlParams.get('sv');
    const hasSv = svRaw !== null && svRaw !== '';
    document.querySelector('.mode-tab[data-mode="online"]').click();
    joinOnline(urlRoom.trim().toUpperCase(), false, hasSv ? Number(svRaw) : 0, hasSv);
  }

  window.addEventListener('resize', resizeAndDraw);
  renderDiceFace(6, false);
  render();
})(typeof window !== 'undefined' ? window : globalThis);
