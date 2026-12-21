/**
 * 弈境棋院 · 暗棋（翻翻棋 / 半盘象棋）完整引擎与界面
 * 4×8 共 32 格，翻子定色、兵吃帅、帅不吃兵、炮隔山打牛（可选吃暗子）。
 * 兼容浏览器与 Node.js（供自动化测试 require）。
 */
(function (root) {
  'use strict';

  const ROWS = 4;
  const COLS = 8;
  const SIZE = ROWS * COLS; // 32
  const RED = 1;
  const BLACK = -1;

  // rank: 7 帅/将, 6 仕/士, 5 相/象, 4 车, 3 马, 2 炮, 1 兵/卒
  const PIECE_DEFS = [
    { rank: 7, count: 1, rName: '帅', bName: '将', val: 100 },
    { rank: 6, count: 2, rName: '仕', bName: '士', val: 65 },
    { rank: 5, count: 2, rName: '相', bName: '象', val: 45 },
    { rank: 4, count: 2, rName: '车', bName: '车', val: 35 },
    { rank: 3, count: 2, rName: '马', bName: '马', val: 25 },
    { rank: 2, count: 2, rName: '炮', bName: '炮', val: 50 },
    { rank: 1, count: 5, rName: '兵', bName: '卒', val: 18 },
  ];

  const VAL_BY_RANK = { 7: 100, 6: 65, 5: 45, 4: 35, 3: 25, 2: 50, 1: 18 };

  function rcToIdx(r, c) { return r * COLS + c; }
  function idxToR(idx) { return Math.floor(idx / COLS); }
  function idxToC(idx) { return idx % COLS; }
  function inBounds(r, c) { return r >= 0 && r < ROWS && c >= 0 && c < COLS; }

  function buildDeck() {
    const deck = [];
    for (const side of [RED, BLACK]) {
      for (const d of PIECE_DEFS) {
        for (let i = 0; i < d.count; i++) {
          deck.push({
            side,
            rank: d.rank,
            name: side === RED ? d.rName : d.bName,
            revealed: false,
          });
        }
      }
    }
    return deck;
  }

  function shuffle(arr, rng) {
    const rand = rng || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function createInitialState(rng) {
    const deck = shuffle(buildDeck(), rng);
    return {
      board: deck, // 32 elements: null | { side, rank, name, revealed }
      turn: 0,     // 0=玩家1(先手), 1=玩家2
      playerColors: [0, 0], // [玩家1颜色, 玩家2颜色]，首翻定色
      cannonCanEatDark: false,
      noCapturePlies: 0,
    };
  }

  function cloneState(s) {
    return {
      board: s.board.map((p) => (p ? { side: p.side, rank: p.rank, name: p.name, revealed: p.revealed } : null)),
      turn: s.turn,
      playerColors: [s.playerColors[0], s.playerColors[1]],
      cannonCanEatDark: s.cannonCanEatDark,
      noCapturePlies: s.noCapturePlies,
    };
  }

  function canCapture(attacker, defender) {
    if (!attacker || !defender || !attacker.revealed) return false;
    if (attacker.side === defender.side) return false;
    if (attacker.rank === 2) return true; // 炮隔子吃子不受大小限制
    if (attacker.rank === 1 && defender.rank === 7) return true; // 兵吃帅
    if (attacker.rank === 7 && defender.rank === 1) return false; // 帅不吃兵
    return attacker.rank >= defender.rank;
  }

  function getLegalMovesFrom(s, from) {
    const p = s.board[from];
    const myColor = s.playerColors[s.turn];
    if (!p || !p.revealed || p.side !== myColor) return [];
    const r = idxToR(from), c = idxToC(from);
    const moves = [];
    const dirs = [[-1,0],[1,0],[0,-1],[0,1]];

    for (const [dr, dc] of dirs) {
      const nr = r + dr, nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const to = rcToIdx(nr, nc);
      const t = s.board[to];
      if (!t) {
        moves.push({ type: 'move', from, to });
      } else if (p.rank !== 2 && t.revealed && canCapture(p, t)) {
        moves.push({ type: 'capture', from, to });
      }
    }

    // 炮隔山打牛
    if (p.rank === 2) {
      for (const [dr, dc] of dirs) {
        let nr = r + dr, nc = c + dc;
        let jumped = false;
        while (inBounds(nr, nc)) {
          const to = rcToIdx(nr, nc);
          const t = s.board[to];
          if (!jumped) {
            if (t) jumped = true;
          } else if (t) {
            if (t.revealed && t.side !== p.side) {
              moves.push({ type: 'capture', from, to });
            } else if (!t.revealed && s.cannonCanEatDark) {
              moves.push({ type: 'capture', from, to, eatDark: true });
            }
            break;
          }
          nr += dr; nc += dc;
        }
      }
    }
    return moves;
  }

  function getAllLegalActions(s) {
    const actions = [];
    const myColor = s.playerColors[s.turn];
    for (let i = 0; i < SIZE; i++) {
      const p = s.board[i];
      if (!p) continue;
      if (!p.revealed) {
        actions.push({ type: 'flip', from: i, to: i });
      } else if (myColor !== 0 && p.side === myColor) {
        const ms = getLegalMovesFrom(s, i);
        for (const m of ms) actions.push(m);
      }
    }
    return actions;
  }

  function applyAction(s, action) {
    const next = cloneState(s);
    let capturedPiece = null;
    if (action.type === 'flip') {
      const p = next.board[action.from];
      p.revealed = true;
      if (next.playerColors[0] === 0) {
        next.playerColors[next.turn] = p.side;
        next.playerColors[1 - next.turn] = -p.side;
      }
      next.noCapturePlies = 0;
    } else if (action.type === 'move') {
      next.board[action.to] = next.board[action.from];
      next.board[action.from] = null;
      next.noCapturePlies++;
    } else if (action.type === 'capture') {
      capturedPiece = next.board[action.to];
      capturedPiece.revealed = true;
      next.board[action.to] = next.board[action.from];
      next.board[action.from] = null;
      next.noCapturePlies = 0;
    }
    next.turn = 1 - next.turn;
    return { state: next, captured: capturedPiece };
  }

  function countPieces(s, side) {
    let n = 0;
    for (let i = 0; i < SIZE; i++) {
      if (s.board[i] && s.board[i].side === side) n++;
    }
    return n;
  }

  function getGameResult(s) {
    if (s.playerColors[0] !== 0) {
      const c0 = countPieces(s, s.playerColors[0]);
      const c1 = countPieces(s, s.playerColors[1]);
      if (c0 === 0) return { over: true, winner: 1, text: '对手已吃光你的全部棋子！' };
      if (c1 === 0) return { over: true, winner: 0, text: '对方已无棋子，恭喜获胜！' };
    }
    const actions = getAllLegalActions(s);
    if (actions.length === 0) {
      return { over: true, winner: 1 - s.turn, text: '无子可走/无子可翻，判负！' };
    }
    if (s.noCapturePlies >= 60) {
      return { over: true, winner: -1, text: '连续 60 步未翻子也未吃子，判和！' };
    }
    return { over: false, winner: null, text: '' };
  }

  function findBestAction(s, level) {
    const actions = getAllLegalActions(s);
    if (!actions.length) return null;
    if (s.playerColors[0] === 0) {
      return actions[Math.floor(Math.random() * actions.length)];
    }

    const scored = actions.map((a) => {
      let score = 0;
      if (a.type === 'capture') {
        const atk = s.board[a.from];
        const def = s.board[a.to];
        if (def.revealed) {
          score += 120 + VAL_BY_RANK[def.rank] * 2;
          if (atk.rank === 1 && def.rank === 7) score += 100;
        } else {
          score += 45;
        }
      } else if (a.type === 'flip') {
        score += 35 + Math.random() * 12;
      } else if (a.type === 'move') {
        // 尽量接近可吃目标或避开被吃
        score += 10 + Math.random() * 8;
        const atk = s.board[a.from];
        const dirs = [[-1,0],[1,0],[0,-1],[0,1]];
        const r = idxToR(a.to), c = idxToC(a.to);
        for (const [dr, dc] of dirs) {
          const nr = r + dr, nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const adj = s.board[rcToIdx(nr, nc)];
          if (adj && adj.revealed && adj.side !== atk.side) {
            if (canCapture(atk, adj)) score += 15;
            if (canCapture(adj, atk)) score -= VAL_BY_RANK[atk.rank] * 1.4;
          }
        }
      }
      if (level === 1) score += Math.random() * 40;
      else if (level === 2) score += Math.random() * 15;
      return { action: a, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored[0].action;
  }

  function formatAction(s, a) {
    const colLabel = (i) => String.fromCharCode(65 + idxToC(i)) + (ROWS - idxToR(i));
    if (a.type === 'flip') {
      const p = s.board[a.from];
      return `翻开 ${colLabel(a.from)}（${p.name}）`;
    }
    const p = s.board[a.from];
    if (a.type === 'capture') {
      const t = s.board[a.to];
      return `${p.name} ${colLabel(a.from)}×${t.revealed ? t.name : '暗'}${colLabel(a.to)}`;
    }
    return `${p.name} ${colLabel(a.from)}→${colLabel(a.to)}`;
  }

  const DarkChessEngine = {
    ROWS, COLS, SIZE, RED, BLACK,
    rcToIdx, idxToR, idxToC,
    createInitialState, cloneState,
    canCapture, getLegalMovesFrom, getAllLegalActions,
    applyAction, countPieces, getGameResult, findBestAction, formatAction,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = DarkChessEngine;
    return;
  }

  root.DarkChessEngine = DarkChessEngine;
  if (typeof document === 'undefined') return;

  // ===================== 浏览器 UI =====================
  const THEMES = {
    wood: { bg: '#d9b583', cellA: '#e7c99e', cellB: '#dfb986', line: '#7a5230', back: '#7b3123', backEdge: '#c89b5a' },
    ink:  { bg: '#ece7dd', cellA: '#f5f1e8', cellB: '#e6dfd3', line: '#5f5a52', back: '#47505a', backEdge: '#a99f91' },
    night:{ bg: '#2b3138', cellA: '#353d46', cellB: '#2f363f', line: '#6e7b88', back: '#503028', backEdge: '#9b7b56' },
  };
  const DIFF_DESC = {
    1: '入门闲弈：随机性较高，适合轻松体验翻子乐趣。',
    2: '茶馆棋友：优先吃大子、适时避开危险，均衡耐玩。',
    3: '名手挑战：更注重保子与精准吃子，需步步留意炮位。',
  };

  const $ = (id) => document.getElementById(id);
  const canvas = $('board-canvas');
  const ctx = canvas.getContext('2d');

  let state = createInitialState();
  let history = []; // [{ state, text }]
  let mode = 'ai';
  let theme = 'wood';
  let aiLevel = 2;
  let cannonCanEatDark = false;
  let selectedIdx = -1;
  let legalMoves = [];
  let lastAction = null;
  let hintAction = null;
  let soundEnabled = true;
  let aiTimer = null;

  let onlineClient = null;
  let onlineRoomCode = null;
  let onlineConnected = false;
  let myOnlineTurn = 0;

  function playSound(type) {
    if (!soundEnabled) return;
    if (root.XiangqiSound && typeof root.XiangqiSound.play === 'function') root.XiangqiSound.play(type);
  }

  function showStamp(text) {
    const el = $('stamp-badge');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  function setCoach(text) {
    const el = $('coach-text');
    if (el) el.textContent = text;
  }

  function updateStrips() {
    const c0 = state.playerColors[0];
    const c1 = state.playerColors[1];
    const labelColor = (c) => (c === RED ? '红' : (c === BLACK ? '黑' : '？'));
    const clsColor = (c) => (c === RED ? 'red' : 'black');

    $('badge-bottom').textContent = labelColor(c0);
    $('badge-bottom').className = 'player-badge ' + clsColor(c0);
    $('badge-top').textContent = labelColor(c1);
    $('badge-top').className = 'player-badge ' + clsColor(c1);

    $('name-bottom').textContent = mode === 'ai' ? (c0 ? `你（执${labelColor(c0)}）` : '你（先手翻子定色）') : (c0 ? `玩家一（执${labelColor(c0)}）` : '玩家一（先手）');
    $('name-top').textContent = mode === 'ai'
      ? (c1 ? `AI · ${aiLevel === 1 ? '闲弈' : (aiLevel === 2 ? '茶馆' : '名手')}（执${labelColor(c1)}）` : 'AI · 等待定色')
      : (c1 ? `玩家二（执${labelColor(c1)}）` : '玩家二（后手）');

    $('count-bottom').textContent = c0 ? `存活：${countPieces(state, c0)} 子` : '未定色';
    $('count-top').textContent = c1 ? `存活：${countPieces(state, c1)} 子` : '未定色';

    $('strip-bottom').classList.toggle('active-turn', state.turn === 0);
    $('strip-top').classList.toggle('active-turn', state.turn === 1);
    $('turn-bottom').textContent = state.turn === 0 ? '请操作' : '等待';
    $('turn-top').textContent = state.turn === 1 ? '请操作' : '等待';
  }

  function updateMoveList() {
    const list = $('move-list');
    list.innerHTML = '';
    for (let i = 0; i < history.length; i++) {
      const row = document.createElement('div');
      row.className = 'move-row';
      row.innerHTML = `<span class="move-num">${i + 1}.</span><span class="move-item" style="grid-column:2 / span 2;">${history[i].text}</span>`;
      list.appendChild(row);
    }
    list.scrollTop = list.scrollHeight;
    $('move-count-label').textContent = `共 ${history.length} 步`;
    $('btn-undo').disabled = history.length === 0 || mode === 'online';
  }

  function resizeAndDraw() {
    const wrap = canvas.parentElement;
    const w = Math.min(wrap.clientWidth || 560, 640);
    const h = Math.round(w * (ROWS / COLS) + 28);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBoard(w, h);
  }

  function getMetrics(w, h) {
    const padX = 24, padY = 20;
    const cell = Math.min((w - padX * 2) / COLS, (h - padY * 2) / ROWS);
    const ox = (w - cell * COLS) / 2;
    const oy = (h - cell * ROWS) / 2;
    return { cell, ox, oy };
  }

  function drawBoard(w, h) {
    const t = THEMES[theme] || THEMES.wood;
    const { cell, ox, oy } = getMetrics(w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = t.bg;
    ctx.fillRect(0, 0, w, h);

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? t.cellA : t.cellB;
        ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
        ctx.strokeStyle = t.line;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(ox + c * cell, oy + r * cell, cell, cell);
      }
    }

    if (lastAction) {
      ctx.fillStyle = 'rgba(247, 219, 89, 0.35)';
      for (const idx of [lastAction.from, lastAction.to]) {
        ctx.fillRect(ox + idxToC(idx) * cell, oy + idxToR(idx) * cell, cell, cell);
      }
    }

    if (selectedIdx >= 0) {
      ctx.strokeStyle = '#2d8a4e';
      ctx.lineWidth = 3;
      ctx.strokeRect(ox + idxToC(selectedIdx) * cell + 2, oy + idxToR(selectedIdx) * cell + 2, cell - 4, cell - 4);
    }

    if (hintAction) {
      ctx.strokeStyle = 'rgba(218,165,32,0.95)';
      ctx.lineWidth = 3.5;
      ctx.strokeRect(ox + idxToC(hintAction.from) * cell + 3, oy + idxToR(hintAction.from) * cell + 3, cell - 6, cell - 6);
      if (hintAction.to !== hintAction.from) {
        ctx.strokeRect(ox + idxToC(hintAction.to) * cell + 3, oy + idxToR(hintAction.to) * cell + 3, cell - 6, cell - 6);
      }
    }

    const radius = cell * 0.4;
    for (let i = 0; i < SIZE; i++) {
      const p = state.board[i];
      if (!p) continue;
      const cx = ox + (idxToC(i) + 0.5) * cell;
      const cy = oy + (idxToR(i) + 0.5) * cell;

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      if (!p.revealed) {
        ctx.fillStyle = t.back;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = t.backEdge;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 0.72, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else {
        ctx.fillStyle = '#f8e9cb';
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = p.side === RED ? '#a82b1e' : '#25211e';
        ctx.stroke();
        ctx.fillStyle = p.side === RED ? '#b22a1c' : '#1f1d1a';
        ctx.font = `700 ${Math.round(cell * 0.42)}px "KaiTi", "STKaiti", serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.name, cx, cy + 1);
      }
    }

    for (const m of legalMoves) {
      const cx = ox + (idxToC(m.to) + 0.5) * cell;
      const cy = oy + (idxToR(m.to) + 0.5) * cell;
      ctx.beginPath();
      if (m.type === 'capture') {
        ctx.strokeStyle = 'rgba(210, 48, 36, 0.9)';
        ctx.lineWidth = 3;
        ctx.arc(cx, cy, radius * 1.05, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(45, 138, 78, 0.7)';
        ctx.arc(cx, cy, cell * 0.13, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function render() {
    updateStrips();
    updateMoveList();
    resizeAndDraw();
  }

  function executeAction(action, fromRemote) {
    const prev = state;
    const text = formatAction(prev, action);
    const { state: next, captured } = applyAction(prev, action);
    state = next;
    history.push({ state: prev, text });
    lastAction = action;
    selectedIdx = -1;
    legalMoves = [];
    hintAction = null;

    if (action.type === 'capture') playSound('capture');
    else if (action.type === 'flip') playSound('select');
    else playSound('move');

    const res = getGameResult(state);
    if (res.over) {
      const iWon = (mode === 'online' ? res.winner === myOnlineTurn : res.winner === 0);
      const isDraw = res.winner === -1;
      const title = isDraw ? '平局和棋' : (iWon ? '狗运！' : '菜逼！');
      showStamp(isDraw ? '和棋' : (iWon ? '狗运' : '菜逼'));
      $('gameover-title').textContent = title;
      $('gameover-desc').textContent = res.text;
      $('gameover-card').classList.add('visible');
      playSound(isDraw ? 'hint' : (iWon ? 'win' : 'lose'));
      setCoach(res.text);
    } else if (captured) {
      setCoach(`吃掉了 ${captured.name}！轮到${state.turn === 0 ? '先手方' : '后手方'}。`);
    } else {
      setCoach(`轮到${state.turn === 0 ? '先手方' : '后手方'}操作。`);
    }

    render();

    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      onlineClient.send({ type: 'action', action });
    }

    if (mode === 'ai' && !res.over && state.turn === 1) {
      clearTimeout(aiTimer);
      aiTimer = setTimeout(() => {
        const aiAct = findBestAction(state, aiLevel);
        if (aiAct) executeAction(aiAct, false);
      }, 360);
    }
  }

  function handleCanvasClick(ev) {
    if (getGameResult(state).over) return;
    if (mode === 'ai' && state.turn === 1) return;
    if (mode === 'online' && (!onlineConnected || state.turn !== myOnlineTurn)) return;

    const rect = canvas.getBoundingClientRect();
    const { cell, ox, oy } = getMetrics(rect.width, rect.height);
    const c = Math.floor((ev.clientX - rect.left - ox) / cell);
    const r = Math.floor((ev.clientY - rect.top - oy) / cell);
    if (!inBounds(r, c)) return;
    const idx = rcToIdx(r, c);

    // 如果已选中己方明子，尝试走子或吃子
    if (selectedIdx >= 0) {
      const hit = legalMoves.find((m) => m.to === idx);
      if (hit) {
        executeAction(hit, false);
        return;
      }
    }

    const p = state.board[idx];
    if (!p) {
      selectedIdx = -1;
      legalMoves = [];
      resizeAndDraw();
      return;
    }

    if (!p.revealed) {
      executeAction({ type: 'flip', from: idx, to: idx }, false);
      return;
    }

    const myColor = state.playerColors[state.turn];
    if (p.side === myColor) {
      selectedIdx = idx;
      legalMoves = getLegalMovesFrom(state, idx);
      playSound('select');
      resizeAndDraw();
    }
  }

  function resetGame() {
    clearTimeout(aiTimer);
    state = createInitialState();
    state.cannonCanEatDark = cannonCanEatDark;
    history = [];
    selectedIdx = -1;
    legalMoves = [];
    lastAction = null;
    hintAction = null;
    $('gameover-card').classList.remove('visible');
    setCoach('开局全盘盖着！点击任意暗子翻开，第一枚翻出的颜色即为你的阵营。');
    render();
  }

  canvas.addEventListener('click', handleCanvasClick);
  window.addEventListener('resize', resizeAndDraw);

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      mode = btn.dataset.mode;
      $('card-ai-settings').classList.toggle('hidden', mode !== 'ai');
      $('card-online-panel').classList.toggle('hidden', mode !== 'online');
      $('card-pvp-panel').classList.toggle('hidden', mode !== 'pvp');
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

  document.querySelectorAll('#diff-grid .diff-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#diff-grid .diff-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      aiLevel = Number(btn.dataset.level);
      $('diff-desc').textContent = DIFF_DESC[aiLevel];
    });
  });
  $('diff-desc').textContent = DIFF_DESC[aiLevel];

  document.querySelectorAll('#cannon-dark-picker .pill-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#cannon-dark-picker .pill-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      cannonCanEatDark = btn.dataset.val === '1';
      state.cannonCanEatDark = cannonCanEatDark;
    });
  });

  $('btn-sound').addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    $('btn-sound').textContent = soundEnabled ? '🔊 音效' : '🔇 静音';
  });
  $('btn-rules').addEventListener('click', () => $('rules-modal').classList.add('open'));
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.remove('open'));
  });
  $('btn-new').addEventListener('click', resetGame);
  $('btn-gameover-primary').addEventListener('click', resetGame);
  $('btn-gameover-close').addEventListener('click', () => $('gameover-card').classList.remove('visible'));

  $('btn-hint').addEventListener('click', () => {
    if (mode === 'online') { setCoach('联机模式已禁用军师支招。'); return; }
    const a = findBestAction(state, 2);
    if (!a) return;
    hintAction = a;
    playSound('hint');
    setCoach('推荐操作：' + formatAction(state, a));
    resizeAndDraw();
  });

  $('btn-undo').addEventListener('click', () => {
    if (mode === 'online' || !history.length) return;
    const steps = (mode === 'ai' && history.length >= 2 && state.turn === 0) ? 2 : 1;
    let entry = null;
    for (let i = 0; i < steps && history.length; i++) entry = history.pop();
    if (entry) state = entry.state;
    selectedIdx = -1;
    legalMoves = [];
    hintAction = null;
    $('gameover-card').classList.remove('visible');
    render();
  });

  $('btn-resign').addEventListener('click', () => {
    if (getGameResult(state).over) return;
    showStamp('认输');
    $('gameover-title').textContent = '认输';
    $('gameover-desc').textContent = '已主动认输，再来一局试试手气！';
    $('gameover-card').classList.add('visible');
    playSound('lose');
  });

  // 好友联机完整接入（建房 / 加入 / 复制邀请链接 / URL 自动进房）
  function joinOnlineRoom(code, isHost) {
    if (!root.XiangqiOnline || !root.XiangqiOnline.XiangqiOnlineClient) { setCoach('联机模块未加载。'); return; }
    onlineRoomCode = code;
    myOnlineTurn = isHost ? 0 : 1;
    $('online-lobby').classList.add('hidden');
    $('online-room-box').classList.remove('hidden');
    $('online-code-display').textContent = code;
    $('online-status-pill').textContent = '连接中…';
    if (onlineClient && onlineClient.disconnect) onlineClient.disconnect(true);
    onlineClient = new root.XiangqiOnline.XiangqiOnlineClient({
      onStatusChange: (st) => {
        onlineConnected = st === 'connected';
        $('online-status-pill').textContent = onlineConnected ? (isHost ? '已建房，等好友…' : '已连线，握手…') : (st === 'reconnecting' ? '重连中…' : '连接中…');
        $('online-status-pill').className = 'online-status-pill ' + (onlineConnected ? 'connected' : 'waiting');
        $('nav-online-dot').classList.toggle('hidden', !onlineConnected);
        if (onlineConnected && !isHost) {
          onlineClient.send({ type: 'hello' });
        }
      },
      onMessage: (msg) => {
        if (!msg) return;
        if (msg.type === 'hello' && isHost) {
          onlineClient.send({ type: 'init', board: state });
          $('online-status-pill').textContent = '好友已进房！';
          showStamp('好友进房');
          setCoach('🎉 好友已进房，棋盘已同步，先手请翻子！');
        } else if (msg.type === 'init' && msg.board) {
          state = cloneState(msg.board);
          $('online-status-pill').textContent = '好友已就绪！';
          showStamp('已入座');
          setCoach('🎉 已连线房主，棋盘已同步！等待先手翻子。');
          render();
        } else if (msg.type === 'leave') {
          $('online-status-pill').textContent = '好友已退出';
          showStamp('对手退出');
          setCoach('⚠️ 好友已退出房间。');
        } else if (msg.type === 'action' && msg.action) {
          executeAction(msg.action, true);
        }
      },
    });
    onlineClient.connectRoom(code, isHost ? 'host' : 'guest');
  }

  $('btn-online-create').addEventListener('click', () => {
    const code = root.XiangqiOnline && root.XiangqiOnline.generateRoomCode
      ? root.XiangqiOnline.generateRoomCode()
      : Math.random().toString(36).slice(2, 8).toUpperCase();
    joinOnlineRoom(code, true);
  });

  $('btn-online-join').addEventListener('click', () => {
    const code = ($('online-room-input').value || '').trim().toUpperCase();
    if (code.length < 4) { setCoach('请输入有效的房间号。'); return; }
    joinOnlineRoom(code, false);
  });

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

  $('btn-online-copy').addEventListener('click', () => {
    if (!onlineRoomCode) {
      setCoach('当前没有房间号，请先创建或加入房间。');
      return;
    }
    const url = location.href.split('?')[0] + '?room=' + encodeURIComponent(onlineRoomCode);
    const done = (ok) => {
      if (ok) {
        setCoach('邀请链接已复制：' + url);
      } else {
        setCoach('自动复制失败，请手动复制：' + url);
        window.prompt('请手动复制邀请链接：', url);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => done(true)).catch(() => done(copyTextFallback(url)));
    } else {
      done(copyTextFallback(url));
    }
  });

  $('btn-online-leave').addEventListener('click', () => {
    if (onlineClient) {
      if (onlineConnected && onlineClient.send) onlineClient.send({ type: 'leave' });
      if (onlineClient.disconnect) onlineClient.disconnect();
    }
    onlineClient = null;
    onlineRoomCode = null;
    onlineConnected = false;
    $('online-room-box').classList.add('hidden');
    $('online-lobby').classList.remove('hidden');
    $('nav-online-dot').classList.add('hidden');
  });

  // URL 带 ?room=XXXXXX 时自动切换到联机模式并进房
  const urlRoom = new URLSearchParams(location.search).get('room');
  if (urlRoom) {
    const tab = document.querySelector('.mode-tab[data-mode="online"]');
    if (tab) tab.click();
    joinOnlineRoom(urlRoom.trim().toUpperCase(), false);
  }

  render();
})(typeof window !== 'undefined' ? window : globalThis);
