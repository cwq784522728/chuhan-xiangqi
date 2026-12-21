/**
 * 弈境棋院 · 经典飞行棋引擎与界面 (LudoEngine + UI)
 * 支持：2 / 3 / 4 人对局、AI 自动补位、同屏多人、好友联机、三套主题与音效。
 * 兼容浏览器与 Node.js。
 */
(function (root) {
  'use strict';

  const TRACK_LEN = 52;
  const HOME_LEN = 5;
  const FINISH_POS = 56; // -1 停机坪, 0..50 外圈相对步数, 51..55 彩色跑道, 56 终点

  const PLAYERS = [
    { id: 0, name: '红方', color: '#d9483b', light: '#f8d2ce', startOffset: 0 },
    { id: 1, name: '黄方', color: '#d99b1e', light: '#faecc6', startOffset: 13 },
    { id: 2, name: '蓝方', color: '#2b6cb0', light: '#cde2f7', startOffset: 26 },
    { id: 3, name: '绿方', color: '#2f855a', light: '#cdebd9', startOffset: 39 },
  ];

  function createState(playerCount) {
    const count = Math.max(2, Math.min(4, playerCount || 4));
    const activeIds = count === 2 ? [0, 2] : (count === 3 ? [0, 1, 2] : [0, 1, 2, 3]);
    const planes = [
      [-1, -1, -1, -1],
      [-1, -1, -1, -1],
      [-1, -1, -1, -1],
      [-1, -1, -1, -1],
    ];
    return {
      playerCount: count,
      activeIds,
      turnIdx: 0, // activeIds 的下标
      planes,
      lastRoll: null,
      phase: 'roll', // 'roll' | 'move' | 'over'
      winner: null,
    };
  }

  function currentPlayerId(s) {
    return s.activeIds[s.turnIdx];
  }

  function toGlobalTrack(playerId, relPos) {
    if (relPos < 0 || relPos > 50) return -1;
    return (PLAYERS[playerId].startOffset + relPos) % TRACK_LEN;
  }

  function getMovablePlanes(s, playerId, roll) {
    const res = [];
    const list = s.planes[playerId];
    for (let i = 0; i < 4; i++) {
      const pos = list[i];
      if (pos === FINISH_POS) continue;
      if (pos === -1) {
        if (roll === 6) res.push(i);
      } else {
        res.push(i);
      }
    }
    return res;
  }

  function computeNextPos(pos, roll) {
    if (pos === -1) return roll === 6 ? 0 : -1;
    let np = pos + roll;
    if (np > FINISH_POS) np = FINISH_POS - (np - FINISH_POS); // 超出弹回
    return np;
  }

  function applyMove(s, playerId, planeIdx, roll) {
    const prevPos = s.planes[playerId][planeIdx];
    const nextPos = computeNextPos(prevPos, roll);
    s.planes[playerId][planeIdx] = nextPos;

    let knocked = [];
    if (nextPos >= 0 && nextPos <= 50) {
      const g = toGlobalTrack(playerId, nextPos);
      for (const oid of s.activeIds) {
        if (oid === playerId) continue;
        for (let j = 0; j < 4; j++) {
          if (toGlobalTrack(oid, s.planes[oid][j]) === g) {
            s.planes[oid][j] = -1;
            knocked.push({ playerId: oid, planeIdx: j });
          }
        }
      }
    }

    const finished = s.planes[playerId].every((p) => p === FINISH_POS);
    if (finished) {
      s.phase = 'over';
      s.winner = playerId;
    } else if (roll === 6) {
      s.phase = 'roll'; // 奖励再掷一次
    } else {
      s.turnIdx = (s.turnIdx + 1) % s.activeIds.length;
      s.phase = 'roll';
    }
    return { prevPos, nextPos, knocked, finished };
  }

  function pickAIMove(s, playerId, roll) {
    const movable = getMovablePlanes(s, playerId, roll);
    if (!movable.length) return -1;
    let bestIdx = movable[0];
    let bestScore = -999;
    for (const i of movable) {
      const pos = s.planes[playerId][i];
      const np = computeNextPos(pos, roll);
      let sc = np;
      if (pos === -1 && roll === 6) sc += 50; // 优先起飞
      if (np === FINISH_POS) sc += 100;       // 优先抵达终点
      if (np >= 0 && np <= 50) {
        const g = toGlobalTrack(playerId, np);
        for (const oid of s.activeIds) {
          if (oid === playerId) continue;
          for (let j = 0; j < 4; j++) {
            if (toGlobalTrack(oid, s.planes[oid][j]) === g) sc += 80; // 优先撞子
          }
        }
      }
      if (sc > bestScore) { bestScore = sc; bestIdx = i; }
    }
    return bestIdx;
  }

  const LudoEngine = {
    TRACK_LEN, HOME_LEN, FINISH_POS, PLAYERS,
    createState, currentPlayerId, toGlobalTrack,
    getMovablePlanes, computeNextPos, applyMove, pickAIMove,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = LudoEngine;
    return;
  }

  root.LudoEngine = LudoEngine;
  if (typeof document === 'undefined') return;

  // ===================== 15×15 经典十字航道坐标 =====================
  const TRACK_COORDS = [
    // 0..12 红起点->黄入口
    [6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],
    // 13..25 黄起点->蓝入口
    [1,8],[2,8],[3,8],[4,8],[5,8],[6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],[8,14],
    // 26..38 蓝起点->绿入口
    [8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],[14,8],[14,7],[14,6],
    // 39..51 绿起点->红入口
    [13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],[7,0],[6,0],
  ];

  const HOME_COORDS = [
    [[7,1],[7,2],[7,3],[7,4],[7,5]],     // 红
    [[1,7],[2,7],[3,7],[4,7],[5,7]],     // 黄
    [[7,13],[7,12],[7,11],[7,10],[7,9]], // 蓝
    [[13,7],[12,7],[11,7],[10,7],[9,7]], // 绿
  ];

  const HANGAR_COORDS = [
    [[1.5,1.5],[1.5,3.5],[3.5,1.5],[3.5,3.5]],       // 红
    [[1.5,10.5],[1.5,12.5],[3.5,10.5],[3.5,12.5]],   // 黄
    [[10.5,10.5],[10.5,12.5],[12.5,10.5],[12.5,12.5]],// 蓝
    [[10.5,1.5],[10.5,3.5],[12.5,1.5],[12.5,3.5]],   // 绿
  ];

  const THEMES = {
    wood: { bg: '#e8cfa9', cell: '#f7ebd4', line: '#9c7349' },
    ink:  { bg: '#e6e0d5', cell: '#f7f4ee', line: '#7a746b' },
    night:{ bg: '#262d35', cell: '#343d47', line: '#5d6a78' },
  };

  const $ = (id) => document.getElementById(id);
  const canvas = $('board-canvas');
  const ctx = canvas.getContext('2d');

  let playerCount = 4;
  let state = createState(playerCount);
  let mode = 'ai'; // 'ai' | 'online' | 'pvp'
  let theme = 'wood';
  let soundEnabled = true;
  let historyLogs = [];
  let aiTimer = null;
  const soundEngine = root.XiangqiSound ? new root.XiangqiSound() : null;
  let onlineClient = null;
  let onlineRoomCode = null;
  let onlineConnected = false;
  let onlinePeerConnected = false;
  let onlineRound = 1;
  let onlineSeq = 0;
  let onlineHbTimer = null;
  let onlineHelloTimer = null;
  let onlineGuestTriedServers = new Set();
  let myOnlineId = 0;

  function playSound(t) {
    if (!soundEnabled || !soundEngine) return;
    if (t === 'select') soundEngine.playSelect();
    else if (t === 'move') soundEngine.playMove();
    else if (t === 'capture') soundEngine.playCapture();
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
  function setCoach(text) { $('coach-text').textContent = text; }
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

  function isHumanTurn(pid) {
    if (mode === 'pvp') return true;
    if (mode === 'online') return onlineConnected && pid === myOnlineId;
    return pid === state.activeIds[0];
  }

  function planeGridCoord(pid, planeIdx) {
    const pos = state.planes[pid][planeIdx];
    if (pos === -1) return HANGAR_COORDS[pid][planeIdx];
    if (pos === FINISH_POS) return [7 + (pid === 1 ? -0.45 : pid === 3 ? 0.45 : 0), 7 + (pid === 0 ? -0.45 : pid === 2 ? 0.45 : 0)];
    if (pos <= 50) return TRACK_COORDS[toGlobalTrack(pid, pos)];
    return HOME_COORDS[pid][pos - 51];
  }

  function updatePlayersBar() {
    const bar = $('players-bar');
    bar.innerHTML = '';
    const cur = currentPlayerId(state);
    for (const pid of state.activeIds) {
      const p = PLAYERS[pid];
      const done = state.planes[pid].filter((x) => x === FINISH_POS).length;
      const role = mode === 'ai' ? (pid === state.activeIds[0] ? '我' : 'AI') : (mode === 'online' ? (pid === myOnlineId ? '我' : '好友') : '玩家');
      const div = document.createElement('div');
      div.className = 'ludo-pcard' + (pid === cur && state.phase !== 'over' ? ' active' : '');
      div.innerHTML = `<span><span class="ludo-pdot" style="background:${p.color}"></span>${p.name}（${role}）</span><strong>${done}/4</strong>`;
      bar.appendChild(div);
    }
    $('turn-label').textContent = state.phase === 'over' ? '已结束' : `${PLAYERS[cur].name}回合`;
    $('btn-roll').disabled = state.phase !== 'roll' || !isHumanTurn(cur);
  }

  function resizeAndDraw() {
    const wrap = canvas.parentElement;
    const size = Math.min(wrap.clientWidth || 540, 600);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBoard(size);
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawBoard(size) {
    const t = THEMES[theme] || THEMES.wood;
    const cell = size / 15;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = t.bg;
    ctx.fillRect(0, 0, size, size);

    // 四个圆角停机坪 + 内白底 + 停机位圆垫
    const zones = [[0,0,0],[0,9,1],[9,9,2],[9,0,3]];
    for (const [r, c, pid] of zones) {
      const p = PLAYERS[pid];
      const zx = c * cell + 3, zy = r * cell + 3, zw = 6 * cell - 6, zh = 6 * cell - 6;
      ctx.fillStyle = p.color;
      roundRect(zx, zy, zw, zh, cell * 0.45);
      ctx.fill();
      ctx.fillStyle = '#fffdf8';
      roundRect(zx + cell * 0.55, zy + cell * 0.55, zw - cell * 1.1, zh - cell * 1.1, cell * 0.35);
      ctx.fill();
      ctx.fillStyle = p.light;
      for (const [hr, hc] of HANGAR_COORDS[pid]) {
        ctx.beginPath();
        ctx.arc((hc + 0.5) * cell, (hr + 0.5) * cell, cell * 0.52, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.fillStyle = p.color;
      ctx.font = `700 ${Math.round(cell * 0.36)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.name, (c + 3) * cell, (r + 5.72) * cell);
    }

    // 外圈航道（圆角格 + 起点星标）
    for (let i = 0; i < TRACK_LEN; i++) {
      const [r, c] = TRACK_COORDS[i];
      const startOwner = PLAYERS.find((p) => p.startOffset === i);
      ctx.fillStyle = startOwner ? startOwner.color : t.cell;
      roundRect(c * cell + 1.5, r * cell + 1.5, cell - 3, cell - 3, cell * 0.18);
      ctx.fill();
      ctx.strokeStyle = startOwner ? '#fffdf8' : t.line;
      ctx.lineWidth = 1;
      ctx.stroke();
      if (startOwner) {
        ctx.fillStyle = '#fffdf8';
        ctx.font = `700 ${Math.round(cell * 0.46)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('★', (c + 0.5) * cell, (r + 0.52) * cell);
      }
    }

    // 彩色回家跑道
    for (let pid = 0; pid < 4; pid++) {
      const p = PLAYERS[pid];
      for (const [r, c] of HOME_COORDS[pid]) {
        ctx.fillStyle = p.color;
        roundRect(c * cell + 1.5, r * cell + 1.5, cell - 3, cell - 3, cell * 0.18);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.65)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 四色三角拼接中心终点
    const cx0 = 7.5 * cell, cy0 = 7.5 * cell;
    const xL = 6 * cell, xR = 9 * cell, yT = 6 * cell, yB = 9 * cell;
    const tris = [
      { pts: [[xL, yT], [cx0, cy0], [xL, yB]], color: PLAYERS[0].color }, // 红左
      { pts: [[xL, yT], [xR, yT], [cx0, cy0]], color: PLAYERS[1].color }, // 黄上
      { pts: [[xR, yT], [xR, yB], [cx0, cy0]], color: PLAYERS[2].color }, // 蓝右
      { pts: [[xL, yB], [cx0, cy0], [xR, yB]], color: PLAYERS[3].color }, // 绿下
    ];
    for (const tr of tris) {
      ctx.beginPath();
      ctx.moveTo(tr.pts[0][0], tr.pts[0][1]);
      ctx.lineTo(tr.pts[1][0], tr.pts[1][1]);
      ctx.lineTo(tr.pts[2][0], tr.pts[2][1]);
      ctx.closePath();
      ctx.fillStyle = tr.color;
      ctx.fill();
      ctx.strokeStyle = '#fffdf8';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx0, cy0, cell * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = '#fffdf8';
    ctx.fill();
    ctx.fillStyle = '#3a2a1c';
    ctx.font = `700 ${Math.round(cell * 0.34)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('终点', cx0, cy0 + 1);

    // 绘制飞机棋子（带阴影、编号与高亮光环）
    const cur = currentPlayerId(state);
    const movable = (state.phase === 'move' && state.lastRoll) ? getMovablePlanes(state, cur, state.lastRoll) : [];
    for (const pid of state.activeIds) {
      const p = PLAYERS[pid];
      for (let i = 0; i < 4; i++) {
        const [r, c] = planeGridCoord(pid, i);
        const cx = (c + 0.5) * cell;
        const cy = (r + 0.5) * cell;
        const rad = cell * 0.36;
        const canPick = pid === cur && state.phase === 'move' && movable.includes(i);

        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.28)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, canPick ? rad * 1.16 : rad, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.restore();

        ctx.lineWidth = canPick ? 3.5 : 2;
        ctx.strokeStyle = canPick ? '#ffe047' : '#fffdf8';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, rad * 0.72, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#fff';
        ctx.font = `700 ${Math.round(cell * 0.34)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✈', cx, cy + 1);
      }
    }
  }

  function render() {
    updatePlayersBar();
    resizeAndDraw();
  }

  function doRoll(forcedRoll, fromRemote) {
    if (state.phase !== 'roll') return;
    const pid = currentPlayerId(state);
    const roll = forcedRoll || (1 + Math.floor(Math.random() * 6));
    state.lastRoll = roll;
    onlineSeq++;
    $('dice-face').textContent = String(roll);
    playSound('select');

    const movable = getMovablePlanes(state, pid, roll);
    if (!movable.length) {
      addLog(`${PLAYERS[pid].name} 掷出 ${roll}，无可走飞机`);
      setCoach(`${PLAYERS[pid].name} 掷出 ${roll}，暂无可飞飞机，自动轮到下一位。`);
      state.turnIdx = (state.turnIdx + 1) % state.activeIds.length;
      state.phase = 'roll';
      if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
        onlineClient.send('sync', { round: onlineRound, seq: onlineSeq, state, logs: historyLogs.slice(-30) });
      }
      render();
      scheduleAIIfNeeded();
      return;
    }

    state.phase = 'move';
    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      onlineClient.send('sync', { round: onlineRound, seq: onlineSeq, state, logs: historyLogs.slice(-30) });
    }
    setCoach(`${PLAYERS[pid].name} 掷出 ${roll}！${isHumanTurn(pid) ? '请点击高亮的飞机移动。' : '等待对方选择飞机…'}`);
    render();

    if (!isHumanTurn(pid) && mode === 'ai') {
      clearTimeout(aiTimer);
      aiTimer = setTimeout(() => {
        const idx = pickAIMove(state, pid, roll);
        if (idx >= 0) doMove(idx, false);
      }, 420);
    }
  }

  function doMove(planeIdx, fromRemote) {
    if (state.phase !== 'move') return;
    const pid = currentPlayerId(state);
    const roll = state.lastRoll;
    const res = applyMove(state, pid, planeIdx, roll);
    onlineSeq++;
    playSound(res.knocked.length ? 'capture' : 'move');

    let msg = `${PLAYERS[pid].name} 掷 ${roll} 移动 ${planeIdx + 1} 号机`;
    if (res.prevPos === -1) msg += '（起飞！）';
    if (res.knocked.length) msg += `，撞回 ${res.knocked.map((k) => PLAYERS[k.playerId].name).join('、')}！`;
    addLog(msg);

    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      onlineClient.send('sync', { round: onlineRound, seq: onlineSeq, state, logs: historyLogs.slice(-30) });
    }

    if (res.finished) {
      const iWon = (mode === 'online' ? pid === myOnlineId : pid === state.activeIds[0]);
      const badgeText = iWon ? '狗运' : '菜逼';
      showStamp(badgeText, iWon ? 'win' : 'check');
      $('gameover-title').textContent = `${badgeText}！（${PLAYERS[pid].name}获胜）`;
      $('gameover-desc').textContent = '四架飞机全部顺利抵达终点！';
      $('gameover-card').classList.add('visible');
      playSound(iWon ? 'win' : 'lose');
      setCoach(`${PLAYERS[pid].name}率先全部到终点，赢得胜利！`);
    } else if (roll === 6) {
      setCoach(`${PLAYERS[pid].name} 掷出 6，奖励再掷一次！`);
    } else {
      setCoach(`轮到 ${PLAYERS[currentPlayerId(state)].name} 掷骰子。`);
    }

    render();
    scheduleAIIfNeeded();
  }

  function scheduleAIIfNeeded() {
    if (mode !== 'ai' || state.phase !== 'roll') return;
    const pid = currentPlayerId(state);
    if (!isHumanTurn(pid)) {
      clearTimeout(aiTimer);
      aiTimer = setTimeout(() => doRoll(null, false), 520);
    }
  }

  canvas.addEventListener('click', (ev) => {
    if (state.phase !== 'move') return;
    const pid = currentPlayerId(state);
    if (!isHumanTurn(pid)) return;
    const rect = canvas.getBoundingClientRect();
    const cell = rect.width / 15;
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const movable = getMovablePlanes(state, pid, state.lastRoll);
    for (const i of movable) {
      const [r, c] = planeGridCoord(pid, i);
      const cx = (c + 0.5) * cell, cy = (r + 0.5) * cell;
      if (Math.hypot(x - cx, y - cy) <= cell * 0.55) {
        doMove(i, false);
        return;
      }
    }
  });

  function resetGame(fromRemote) {
    clearTimeout(aiTimer);
    state = createState(mode === 'online' ? 2 : playerCount);
    historyLogs = [];
    $('move-list').innerHTML = '';
    $('move-count-label').textContent = '共 0 步';
    $('dice-face').textContent = '🎲';
    $('gameover-card').classList.remove('visible');
    setCoach('点击「掷骰子」开始！掷到 6 可起飞并奖励再掷一次。');
    render();
    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      onlineRound++;
      onlineSeq = 0;
      onlineClient.send('sync', { round: onlineRound, seq: onlineSeq, state, logs: [] });
    }
  }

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
      resetGame();
    });
  });

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      mode = btn.dataset.mode;
      $('card-ai-settings').classList.toggle('hidden', mode === 'online');
      $('card-online-panel').classList.toggle('hidden', mode !== 'online');
      resetGame();
    });
  });

  document.querySelectorAll('.theme-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.theme-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      theme = btn.dataset.theme;
      document.body.setAttribute('data-theme', theme);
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

  // 联机（含复制兜底与 URL 自动进房）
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

  function setLudoPill(text, cls) {
    const pill = $('online-status-pill');
    if (!pill) return;
    pill.textContent = text;
    pill.className = 'online-status-pill ' + (cls || 'waiting');
  }

  function applyLudoSync(msg) {
    if (!msg || !msg.state) return;
    const r = msg.round || 1, sq = msg.seq || 0;
    if (r < onlineRound || (r === onlineRound && sq < onlineSeq)) return;
    onlineRound = r;
    onlineSeq = sq;
    state = msg.state;
    $('dice-face').textContent = state.lastRoll ? String(state.lastRoll) : '🎲';
    if (Array.isArray(msg.logs)) {
      historyLogs = msg.logs.slice();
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
    if (state.phase === 'over' && state.winner !== null) {
      const iWon = state.winner === myOnlineId;
      const badgeText = iWon ? '狗运' : '菜逼';
      showStamp(badgeText, iWon ? 'win' : 'check');
      $('gameover-title').textContent = `${badgeText}！（${PLAYERS[state.winner].name}获胜）`;
      $('gameover-desc').textContent = '四架飞机全部顺利抵达终点！';
      $('gameover-card').classList.add('visible');
      playSound(iWon ? 'win' : 'lose');
    } else {
      $('gameover-card').classList.remove('visible');
      const cur = currentPlayerId(state);
      setCoach(cur === myOnlineId ? (state.phase === 'roll' ? '轮到你掷骰子！' : '请选择高亮飞机移动！') : `等待 ${PLAYERS[cur].name} 操作…`);
    }
    render();
  }

  function joinOnline(code, isHost, sv, hasExplicitSv) {
    if (!root.XiangqiOnline || !root.XiangqiOnline.XiangqiOnlineClient) { setCoach('联机模块未加载。'); return; }
    onlineRoomCode = code;
    myOnlineId = isHost ? 0 : 2;
    onlinePeerConnected = false;
    onlineRound = 1;
    onlineSeq = 0;
    onlineGuestTriedServers = new Set();
    clearInterval(onlineHbTimer);
    clearInterval(onlineHelloTimer);
    state = createState(2);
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
          setLudoPill(onlinePeerConnected ? '🟢 好友已进房' : '🟡 等待好友加入', onlinePeerConnected ? 'ready' : 'waiting');
        } else {
          setLudoPill(onlinePeerConnected ? '🟢 好友已就绪' : '🟡 正在握手…', onlinePeerConnected ? 'ready' : 'waiting');
          const sendHello = () => { if (onlineClient && onlineConnected && !onlinePeerConnected) onlineClient.send('hello', {}); };
          sendHello();
          let retries = 0;
          clearInterval(onlineHelloTimer);
          onlineHelloTimer = setInterval(() => {
            if (!onlineClient || onlinePeerConnected) { clearInterval(onlineHelloTimer); return; }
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
        if (msg.type === 'hello') {
          const first = !onlinePeerConnected;
          onlinePeerConnected = true;
          clearInterval(onlineHelloTimer);
          setLudoPill('🟢 好友已进房', 'ready');
          if (first) { showStamp('好友进房', 'win'); playSound('hint'); }
          if (isHost) onlineClient.send('sync', { round: onlineRound, seq: onlineSeq, state, logs: historyLogs.slice(-30) });
          setCoach('🎉 好友已进房！轮到红方（房主）掷骰子。');
          render();
        } else if (msg.type === 'sync') {
          const first = !onlinePeerConnected;
          onlinePeerConnected = true;
          clearInterval(onlineHelloTimer);
          setLudoPill('🟢 联机对弈中', 'ready');
          if (first) { showStamp('已入座', 'win'); playSound('hint'); }
          else playSound('move');
          applyLudoSync(msg);
        } else if (msg.type === 'sync_req') {
          onlinePeerConnected = true;
          onlineClient.send('sync', { round: onlineRound, seq: onlineSeq, state, logs: historyLogs.slice(-30) });
        } else if (msg.type === 'hb') {
          if (!onlinePeerConnected) { onlinePeerConnected = true; clearInterval(onlineHelloTimer); setLudoPill('🟢 好友已就绪', 'ready'); }
          const r = msg.round || 1, sq = msg.seq || 0;
          if (r > onlineRound || (r === onlineRound && sq > onlineSeq)) onlineClient.send('sync_req', {});
          else if (r < onlineRound || (r === onlineRound && sq < onlineSeq)) onlineClient.send('sync', { round: onlineRound, seq: onlineSeq, state, logs: historyLogs.slice(-30) });
        } else if (msg.type === 'leave') {
          onlinePeerConnected = false;
          setLudoPill('🔴 好友已退出', 'warn');
          showStamp('对手退出', 'check');
          playSound('lose');
          setCoach('⚠️ 好友已退出房间。');
        }
      },
    });
    onlineClient.connectRoom(code, isHost ? 'host' : 'guest', sv || 0, !!hasExplicitSv);
    render();
  }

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
      if (ok) setCoach('邀请链接已复制（含节点加速）：' + url);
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
      if (onlineConnected && onlineClient.send) onlineClient.send('leave');
      if (onlineClient.disconnect) onlineClient.disconnect();
    }
    onlineClient = null;
    onlineRoomCode = null;
    onlineConnected = false;
    onlinePeerConnected = false;
    $('online-room-box').classList.add('hidden');
    $('online-lobby').classList.remove('hidden');
    $('nav-online-dot').classList.add('hidden');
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
  render();
})(typeof window !== 'undefined' ? window : globalThis);
