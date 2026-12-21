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
  let theme = root.BoardHubTheme ? root.BoardHubTheme.get('wood') : 'wood';
  document.body.setAttribute('data-theme', theme);
  document.querySelectorAll('.theme-btn').forEach((b) => b.classList.toggle('active', b.dataset.theme === theme));
  let aiLevel = 2;
  let cannonCanEatDark = false;
  let selectedIdx = -1;
  let legalMoves = [];
  let lastAction = null;
  let hintAction = null;
  let soundEnabled = true;
  let aiTimer = null;
  let flipAnim = null; // { idx, piece, start, dur }
  let moveAnim = null; // { from, to, piece, isCannonArc, start, dur }
  let vfxRaf = null;
  const vfx = root.BoardVFX ? new root.BoardVFX() : null;

  const soundEngine = root.XiangqiSound ? new root.XiangqiSound() : null;
  let onlineClient = null;
  let onlineRoomCode = null;
  let onlineConnected = false;
  let onlinePeerConnected = false;
  let onlineIsHost = true;
  let onlineRole = ''; // 'host' | 'guest' | 'spectator'
  let onlineHostName = '房主';
  let onlineGuestName = '好友';
  let onlineGuestId = '';
  let onlineRound = 1;
  let onlineHbTimer = null;
  let onlineHelloTimer = null;
  let onlineGuestTriedServers = new Set();
  let myOnlineTurn = 0;

  function getMyNickname() {
    const v = ($('online-nickname') && $('online-nickname').value || '').trim();
    return v || (onlineIsHost ? '房主' : '好友');
  }

  function playSound(type) {
    if (!soundEnabled || !soundEngine) return;
    if (type === 'select') soundEngine.playSelect();
    else if (type === 'move') soundEngine.playMove();
    else if (type === 'capture') soundEngine.playCapture();
    else if (type === 'check') soundEngine.playCheck();
    else if (type === 'hint') soundEngine.playHint();
    else if (type === 'win') soundEngine.playWin();
    else if (type === 'lose') soundEngine.playLose();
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

  function updateStrips() {
    const myTurnIdx = mode === 'online' ? myOnlineTurn : 0;
    const oppTurnIdx = 1 - myTurnIdx;
    const cBottom = state.playerColors[myTurnIdx];
    const cTop = state.playerColors[oppTurnIdx];
    const labelColor = (c) => (c === RED ? '红' : (c === BLACK ? '黑' : '？'));
    const clsColor = (c) => (c === RED ? 'red' : 'black');

    $('badge-bottom').textContent = labelColor(cBottom);
    $('badge-bottom').className = 'player-badge ' + clsColor(cBottom);
    $('badge-top').textContent = labelColor(cTop);
    $('badge-top').className = 'player-badge ' + clsColor(cTop);

    if (mode === 'ai') {
      $('name-bottom').textContent = cBottom ? `你（执${labelColor(cBottom)}）` : '你（先手翻子定色）';
      $('name-top').textContent = cTop ? `AI · ${aiLevel === 1 ? '闲弈' : (aiLevel === 2 ? '茶馆' : '名手')}（执${labelColor(cTop)}）` : 'AI · 等待定色';
    } else if (mode === 'online') {
      const meTag = myTurnIdx === 0 ? '先手' : '后手';
      const oppTag = oppTurnIdx === 0 ? '先手' : '后手';
      if (onlineRole === 'spectator') {
        $('name-bottom').textContent = `${onlineHostName}（先手${cBottom ? '·执' + labelColor(cBottom) : ''}）`;
        $('name-top').textContent = `${onlineGuestName}（后手${cTop ? '·执' + labelColor(cTop) : ''}）`;
      } else {
        const oppName = onlineIsHost ? (onlinePeerConnected ? onlineGuestName : '等待好友…') : onlineHostName;
        $('name-bottom').textContent = cBottom ? `${getMyNickname()}（我·${meTag}·执${labelColor(cBottom)}）` : `${getMyNickname()}（我·${meTag}）`;
        $('name-top').textContent = `${oppName}（${oppTag}${cTop ? '·执' + labelColor(cTop) : ''}）`;
      }
    } else {
      $('name-bottom').textContent = cBottom ? `玩家一（执${labelColor(cBottom)}）` : '玩家一（先手）';
      $('name-top').textContent = cTop ? `玩家二（执${labelColor(cTop)}）` : '玩家二（后手）';
    }

    $('count-bottom').textContent = cBottom ? `存活：${countPieces(state, cBottom)} 子` : '未定色';
    $('count-top').textContent = cTop ? `存活：${countPieces(state, cTop)} 子` : '未定色';

    const myActive = state.turn === myTurnIdx;
    $('strip-bottom').classList.toggle('active-turn', myActive);
    $('strip-top').classList.toggle('active-turn', !myActive);
    $('turn-bottom').textContent = myActive ? '请操作' : '等待';
    $('turn-top').textContent = !myActive ? '请操作' : '等待';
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

  function startVisualLoop() {
    if (vfxRaf) return;
    const step = () => {
      vfxRaf = null;
      const now = performance.now();
      if (flipAnim && now - flipAnim.start >= flipAnim.dur) flipAnim = null;
      if (moveAnim && now - moveAnim.start >= moveAnim.dur) moveAnim = null;
      resizeAndDraw();
      if (flipAnim || moveAnim || (vfx && vfx.hasActive())) {
        vfxRaf = requestAnimationFrame(step);
      }
    };
    vfxRaf = requestAnimationFrame(step);
  }

  function drawPieceDisc(p, cx, cy, radius, t, showBack, scaleX, lifted) {
    ctx.save();
    ctx.translate(cx, cy + (lifted ? -4 : 0));
    if (scaleX !== undefined && scaleX !== 1) ctx.scale(Math.max(0.04, scaleX), 1);

    // 柔和实木阴影
    ctx.save();
    ctx.shadowColor = lifted ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.32)';
    ctx.shadowBlur = lifted ? 10 : 5;
    ctx.shadowOffsetY = lifted ? 6 : 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    if (showBack) {
      const g = ctx.createRadialGradient(-radius * 0.3, -radius * 0.3, radius * 0.1, 0, 0, radius);
      g.addColorStop(0, '#a64733');
      g.addColorStop(0.7, t.back);
      g.addColorStop(1, '#3d150e');
      ctx.fillStyle = g;
    } else {
      const g = ctx.createRadialGradient(-radius * 0.3, -radius * 0.32, radius * 0.08, 0, 0, radius);
      g.addColorStop(0, '#fff9ec');
      g.addColorStop(0.68, '#f3dfb8');
      g.addColorStop(1, '#cfa974');
      ctx.fillStyle = g;
    }
    ctx.fill();
    ctx.restore();

    if (showBack) {
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = t.backEdge;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.74, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 224, 160, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 228, 172, 0.55)';
      ctx.font = `700 ${Math.round(radius * 0.76)}px "KaiTi", "STKaiti", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('弈', 0, 1);
    } else {
      const col = p.side === RED ? '#b42318' : '#1d1c1a';
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#916c3e';
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.82, 0, Math.PI * 2);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.font = `700 ${Math.round(radius * 1.04)}px "KaiTi", "STKaiti", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.name, 0, 1.5);
    }
    ctx.restore();
  }

  function drawBoard(w, h) {
    const t = THEMES[theme] || THEMES.wood;
    const { cell, ox, oy } = getMetrics(w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = t.bg;
    ctx.fillRect(0, 0, w, h);

    // 外框纹理
    ctx.strokeStyle = t.line;
    ctx.lineWidth = 3;
    ctx.strokeRect(ox - 4, oy - 4, cell * COLS + 8, cell * ROWS + 8);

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
      ctx.fillStyle = 'rgba(247, 219, 89, 0.36)';
      for (const idx of [lastAction.from, lastAction.to]) {
        ctx.fillRect(ox + idxToC(idx) * cell, oy + idxToR(idx) * cell, cell, cell);
      }
    }

    if (selectedIdx >= 0) {
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 3;
      ctx.strokeRect(ox + idxToC(selectedIdx) * cell + 2, oy + idxToR(selectedIdx) * cell + 2, cell - 4, cell - 4);
    }

    if (hintAction) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.95)';
      ctx.lineWidth = 3.5;
      ctx.strokeRect(ox + idxToC(hintAction.from) * cell + 3, oy + idxToR(hintAction.from) * cell + 3, cell - 6, cell - 6);
      if (hintAction.to !== hintAction.from) {
        ctx.strokeRect(ox + idxToC(hintAction.to) * cell + 3, oy + idxToR(hintAction.to) * cell + 3, cell - 6, cell - 6);
      }
    }

    const radius = cell * 0.41;
    const now = performance.now();
    for (let i = 0; i < SIZE; i++) {
      const p = state.board[i];
      if (!p) continue;
      if (moveAnim && i === moveAnim.to) continue;
      const cx = ox + (idxToC(i) + 0.5) * cell;
      const cy = oy + (idxToR(i) + 0.5) * cell;

      if (flipAnim && i === flipAnim.idx) {
        const prog = Math.min(1, (now - flipAnim.start) / flipAnim.dur);
        const angle = prog * Math.PI;
        const scaleX = Math.abs(Math.cos(angle));
        const showBack = prog < 0.5;
        const lift = Math.sin(prog * Math.PI) * 10;
        drawPieceDisc(p, cx, cy - lift, radius, t, showBack, scaleX, true);
        continue;
      }

      drawPieceDisc(p, cx, cy, radius, t, !p.revealed, 1, i === selectedIdx);
    }

    // 滑行/炮飞动画中的棋子置顶绘制
    if (moveAnim) {
      const prog = Math.min(1, (now - moveAnim.start) / moveAnim.dur);
      const ease = 1 - Math.pow(1 - prog, 3);
      const x0 = ox + (idxToC(moveAnim.from) + 0.5) * cell;
      const y0 = oy + (idxToR(moveAnim.from) + 0.5) * cell;
      const x1 = ox + (idxToC(moveAnim.to) + 0.5) * cell;
      const y1 = oy + (idxToR(moveAnim.to) + 0.5) * cell;
      const arc = (moveAnim.isCannonArc ? cell * 0.85 : cell * 0.16) * Math.sin(prog * Math.PI);
      drawPieceDisc(moveAnim.piece, x0 + (x1 - x0) * ease, y0 + (y1 - y0) * ease - arc, radius, t, false, 1, true);
    }

    for (const m of legalMoves) {
      const cx = ox + (idxToC(m.to) + 0.5) * cell;
      const cy = oy + (idxToR(m.to) + 0.5) * cell;
      ctx.beginPath();
      if (m.type === 'capture') {
        ctx.strokeStyle = 'rgba(235, 56, 42, 0.92)';
        ctx.lineWidth = 3.2;
        ctx.arc(cx, cy, radius * 1.07, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(52, 211, 153, 0.78)';
        ctx.arc(cx, cy, cell * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (vfx) vfx.updateAndDraw(ctx);
  }

  function render() {
    updateStrips();
    updateMoveList();
    resizeAndDraw();
  }

  function cellCenterPx(idx) {
    const w = parseFloat(canvas.style.width) || canvas.clientWidth || 560;
    const h = parseFloat(canvas.style.height) || canvas.clientHeight || 308;
    const { cell, ox, oy } = getMetrics(w, h);
    return { x: ox + (idxToC(idx) + 0.5) * cell, y: oy + (idxToR(idx) + 0.5) * cell, cell, w, h };
  }

  function showEndResult(res) {
    const isSpec = mode === 'online' && onlineRole === 'spectator';
    const iWon = isSpec ? true : (mode === 'online' ? res.winner === myOnlineTurn : res.winner === 0);
    const isDraw = res.winner === -1;
    const title = isDraw ? '平局和棋' : (isSpec ? '对局结束' : (iWon ? '狗运！' : '菜逼！'));
    showStamp(isDraw ? '和棋' : (isSpec ? '终局' : (iWon ? '狗运' : '菜逼')), isDraw ? 'capture' : (iWon ? 'win' : 'check'));
    $('gameover-title').textContent = title;
    $('gameover-desc').textContent = res.text;
    $('gameover-card').classList.add('visible');
    playSound(isDraw ? 'hint' : (iWon ? 'win' : 'lose'));
    if (!isDraw && iWon && vfx) {
      const w = parseFloat(canvas.style.width) || 560;
      const h = parseFloat(canvas.style.height) || 308;
      vfx.emitFireworks(w, h);
      startVisualLoop();
    }
    setCoach(res.text);
  }

  function executeAction(action, fromRemote) {
    const prev = state;
    if (!action || !prev.board[action.from]) return false;
    const text = formatAction(prev, action);
    const movingPiece = prev.board[action.from];
    const { state: next, captured } = applyAction(prev, action);
    state = next;
    history.push({ state: prev, text });
    lastAction = action;
    selectedIdx = -1;
    legalMoves = [];
    hintAction = null;

    const pt = cellCenterPx(action.to);
    if (action.type === 'flip') {
      playSound('select');
      flipAnim = { idx: action.from, piece: state.board[action.from], start: performance.now(), dur: 250 };
      if (vfx) vfx.emitBurst(pt.x, pt.y, ['#fde047', '#fff8d6'], 12, 0.75);
    } else if (action.type === 'capture') {
      playSound('capture');
      const dist = Math.abs(idxToR(action.to) - idxToR(action.from)) + Math.abs(idxToC(action.to) - idxToC(action.from));
      moveAnim = { from: action.from, to: action.to, piece: movingPiece, isCannonArc: dist > 1, start: performance.now(), dur: dist > 1 ? 260 : 175 };
      if (vfx) {
        vfx.emitBurst(pt.x, pt.y, ['#ef4444', '#facc15', '#ffffff'], 24, 1.1);
        vfx.emitShockwave(pt.x, pt.y, '#f59e0b', pt.cell * 0.85);
        vfx.shakeElement(canvas.parentElement, 5);
      }
    } else {
      playSound('move');
      moveAnim = { from: action.from, to: action.to, piece: movingPiece, isCannonArc: false, start: performance.now(), dur: 165 };
    }

    const res = getGameResult(state);
    if (res.over) {
      showEndResult(res);
    } else if (captured) {
      const turnText = mode === 'online' ? (onlineRole === 'spectator' ? '观战中…' : (state.turn === myOnlineTurn ? '轮到你操作！' : '等待好友操作…')) : `轮到${state.turn === 0 ? '先手方' : '后手方'}。`;
      setCoach(`吃掉了 ${captured.name}！${turnText}`);
    } else {
      const turnText = mode === 'online' ? (onlineRole === 'spectator' ? '观战中…' : (state.turn === myOnlineTurn ? '轮到你操作！' : '等待好友操作…')) : `轮到${state.turn === 0 ? '先手方' : '后手方'}操作。`;
      setCoach(turnText);
    }

    render();
    startVisualLoop();

    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      onlineClient.send('action', {
        round: onlineRound,
        ply: history.length,
        action,
        state,
        logs: history.map((h) => h.text),
      });
    }

    if (mode === 'ai' && !res.over && state.turn === 1) {
      clearTimeout(aiTimer);
      aiTimer = setTimeout(() => {
        const aiAct = findBestAction(state, aiLevel);
        if (aiAct) executeAction(aiAct, false);
      }, 360);
    }
    return true;
  }

  function handleCanvasClick(ev) {
    if (getGameResult(state).over) return;
    if (mode === 'ai' && state.turn === 1) return;
    if (mode === 'online' && (!onlineConnected || onlineRole === 'spectator' || state.turn !== myOnlineTurn)) return;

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

  function resetGame(fromRemote) {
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
    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      onlineRound++;
      sendFullSync();
    }
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== undefined && ev.button !== 0) return;
    handleCanvasClick(ev);
  });
  window.addEventListener('resize', resizeAndDraw);

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      mode = btn.dataset.mode;
      $('card-ai-settings').classList.toggle('hidden', mode !== 'ai');
      $('card-online-panel').classList.toggle('hidden', mode !== 'online');
      $('card-pvp-panel').classList.toggle('hidden', mode !== 'pvp');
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
    if (soundEngine) soundEngine.setEnabled(soundEnabled);
    $('btn-sound').textContent = soundEnabled ? '🔊 音效' : '🔇 静音';
  });
  $('btn-rules').addEventListener('click', () => $('rules-modal').classList.add('open'));
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.remove('open'));
  });
  $('btn-new').addEventListener('click', () => resetGame(false));
  $('btn-gameover-primary').addEventListener('click', () => resetGame(false));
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
    if (mode === 'online' && onlineClient && onlineConnected) {
      onlineClient.send('resign', { round: onlineRound, loserTurn: myOnlineTurn });
    }
    showStamp('菜逼', 'check');
    $('gameover-title').textContent = '菜逼！';
    $('gameover-desc').textContent = '你主动认输了，再来一局找回场子！';
    $('gameover-card').classList.add('visible');
    playSound('lose');
  });

  // 快捷喊话按钮初始化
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

  function setStatusPill(text, cls) {
    const pill = $('online-status-pill');
    if (!pill) return;
    pill.textContent = text;
    pill.className = 'online-status-pill ' + (cls || 'waiting');
  }

  function sendFullSync() {
    if (!onlineClient || !onlineConnected) return;
    onlineClient.send('sync', {
      round: onlineRound,
      ply: history.length,
      hostName: onlineHostName,
      guestId: onlineGuestId,
      guestName: onlineGuestName,
      state,
      logs: history.map((h) => h.text),
      lastAction,
    });
  }

  function applyFullSync(msg) {
    if (!msg || !msg.state) return;
    if (msg.hostName) onlineHostName = msg.hostName;
    if (msg.guestName) onlineGuestName = msg.guestName;
    if (msg.guestId) onlineGuestId = msg.guestId;
    if (!onlineIsHost && onlineClient) {
      if (onlineGuestId && onlineGuestId !== onlineClient.peerId) {
        onlineRole = 'spectator';
        setStatusPill('👁️ 观战席', 'ready');
      } else {
        onlineRole = 'guest';
      }
    }
    const incomingRound = msg.round || 1;
    const incomingPly = msg.ply || 0;
    if (incomingRound < onlineRound) return;
    if (incomingRound === onlineRound && incomingPly < history.length) return;
    onlineRound = incomingRound;
    state = cloneState(msg.state);
    const logs = Array.isArray(msg.logs) ? msg.logs : [];
    history = logs.map((t) => ({ state: null, text: t }));
    lastAction = msg.lastAction || null;
    selectedIdx = -1;
    legalMoves = [];
    hintAction = null;
    $('gameover-card').classList.remove('visible');
    const res = getGameResult(state);
    if (res.over) showEndResult(res);
    else if (onlineRole === 'spectator') setCoach('👁️ 房间已有 2 位棋手，你已自动进入观战席。');
    else setCoach(state.turn === myOnlineTurn ? '轮到你操作！点击翻子或走子。' : '等待好友操作…');
    render();
  }

  // 好友联机完整接入（建房 / 加入 / 观战席 / 昵称同步 / 防漏步心跳自愈 / 多节点容错）
  function joinOnlineRoom(code, isHost, sv, hasExplicitSv) {
    if (!root.XiangqiOnline || !root.XiangqiOnline.XiangqiOnlineClient) { setCoach('联机模块未加载。'); return; }
    onlineRoomCode = code;
    onlineIsHost = isHost;
    onlineRole = isHost ? 'host' : 'guest';
    onlineHostName = isHost ? getMyNickname() : '房主';
    onlineGuestName = isHost ? '好友' : getMyNickname();
    onlineGuestId = '';
    myOnlineTurn = isHost ? 0 : 1;
    onlinePeerConnected = false;
    onlineRound = 1;
    onlineGuestTriedServers = new Set();
    clearInterval(onlineHbTimer);
    clearInterval(onlineHelloTimer);

    $('online-lobby').classList.add('hidden');
    $('online-room-box').classList.remove('hidden');
    $('online-code-display').textContent = code;
    setStatusPill('🟡 连接中…', 'waiting');

    if (onlineClient && onlineClient.disconnect) onlineClient.disconnect(true);
    onlineClient = new root.XiangqiOnline.XiangqiOnlineClient({
      topicPrefix: 'chuhan-darkchess-v1/room/',
      onStatusChange: (st) => {
        onlineConnected = st === 'connected';
        $('nav-online-dot').classList.toggle('hidden', !onlineConnected);
        if (!onlineConnected) {
          setStatusPill(st === 'reconnecting' ? '🟡 重连中…' : '🟡 连接中…', 'waiting');
          return;
        }

        if (isHost) {
          setStatusPill(onlinePeerConnected ? '🟢 好友已进房' : '🟡 等待好友加入', onlinePeerConnected ? 'ready' : 'waiting');
        } else {
          setStatusPill(onlinePeerConnected ? '🟢 好友已就绪' : '🟡 正在握手…', onlinePeerConnected ? 'ready' : 'waiting');
          const sendHello = () => {
            if (onlineClient && onlineConnected && !onlinePeerConnected) {
              onlineClient.send('hello', { round: onlineRound, ply: history.length, name: getMyNickname() });
            }
          };
          sendHello();
          let retries = 0;
          clearInterval(onlineHelloTimer);
          onlineHelloTimer = setInterval(() => {
            if (!onlineClient || onlinePeerConnected) {
              clearInterval(onlineHelloTimer);
              return;
            }
            retries++;
            if (!hasExplicitSv && retries >= 2 && root.XiangqiOnline.RELAY_SERVERS) {
              onlineGuestTriedServers.add(onlineClient.serverIndex);
              let nextSv = -1;
              for (let s = 0; s < root.XiangqiOnline.RELAY_SERVERS.length; s++) {
                if (!onlineGuestTriedServers.has(s)) { nextSv = s; break; }
              }
              if (nextSv >= 0) {
                retries = 0;
                onlineClient.connectRoom(code, 'guest', nextSv, false);
                return;
              }
            }
            sendHello();
          }, 1800);
        }

        // 每 3 秒心跳 + 步数核对，彻底杜绝手机切后台或丢包卡死
        clearInterval(onlineHbTimer);
        onlineHbTimer = setInterval(() => {
          if (onlineClient && onlineConnected) {
            onlineClient.send('hb', { round: onlineRound, ply: history.length });
          }
        }, 3000);
      },
      onMessage: (msg) => {
        if (!msg) return;
        if (msg.type === 'hello' && isHost) {
          const isNewGuest = !onlineGuestId;
          if (!onlineGuestId || onlineGuestId === msg.senderId) {
            onlineGuestId = msg.senderId;
            onlineGuestName = msg.name || '好友';
            onlinePeerConnected = true;
            setStatusPill('🟢 好友已进房', 'ready');
            if (isNewGuest) {
              showStamp('好友进房', 'win');
              playSound('hint');
              setCoach(`🎉 「${onlineGuestName}」已进房！棋盘已同步，` + (state.turn === myOnlineTurn ? '轮到你操作！' : '等待对方操作…'));
            }
          }
          sendFullSync();
          render();
        } else if (msg.type === 'sync') {
          const firstSync = !onlinePeerConnected;
          onlinePeerConnected = true;
          clearInterval(onlineHelloTimer);
          setStatusPill(onlineRole === 'spectator' ? '👁️ 观战席' : '🟢 好友已就绪', 'ready');
          if (firstSync) {
            showStamp(onlineRole === 'spectator' ? '观战中' : '已入座', 'win');
            playSound('hint');
          }
          applyFullSync(msg);
        } else if (msg.type === 'sync_req') {
          onlinePeerConnected = true;
          sendFullSync();
        } else if (msg.type === 'hb') {
          if (!onlinePeerConnected) {
            onlinePeerConnected = true;
            clearInterval(onlineHelloTimer);
            setStatusPill('🟢 好友已就绪', 'ready');
            render();
          }
          const mRound = msg.round || 1;
          const mPly = msg.ply || 0;
          if (mRound > onlineRound || (mRound === onlineRound && mPly > history.length)) {
            onlineClient.send('sync_req', {});
          } else if (mRound < onlineRound || (mRound === onlineRound && mPly < history.length)) {
            sendFullSync();
          }
        } else if (msg.type === 'action') {
          onlinePeerConnected = true;
          clearInterval(onlineHelloTimer);
          setStatusPill('🟢 联机对弈中', 'ready');
          const mRound = msg.round || 1;
          const mPly = msg.ply || 0;
          if (mRound === onlineRound && mPly === history.length + 1 && msg.action && state.board[msg.action.from]) {
            executeAction(msg.action, true);
          } else if (msg.state && (mRound > onlineRound || (mRound === onlineRound && mPly > history.length))) {
            // 漏步或重连后直接全量自愈，绝不卡死
            applyFullSync({ round: mRound, ply: mPly, state: msg.state, logs: msg.logs, lastAction: msg.action });
            playSound('move');
          } else if (mRound > onlineRound || (mRound === onlineRound && mPly > history.length)) {
            onlineClient.send('sync_req', {});
          }
        } else if (msg.type === 'resign') {
          showStamp('狗运', 'win');
          $('gameover-title').textContent = '狗运！';
          $('gameover-desc').textContent = '对手直接投子认输，轻松拿下！';
          $('gameover-card').classList.add('visible');
          playSound('win');
          setCoach('🎉 对手已认输！');
        } else if (msg.type === 'chat' && msg.text) {
          playSound('select');
          setCoach(`💬 ${msg.name || '好友'}：「${msg.text}」`);
        } else if (msg.type === 'leave') {
          if (onlineGuestId && msg.senderId && msg.senderId !== onlineGuestId && isHost) return;
          onlinePeerConnected = false;
          setStatusPill('🔴 好友已退出', 'warn');
          showStamp('对手退出', 'check');
          playSound('lose');
          setCoach(`⚠️ ${msg.name || '好友'} 已退出房间。`);
          render();
        }
      },
    });
    onlineClient.connectRoom(code, isHost ? 'host' : 'guest', sv || 0, !!hasExplicitSv);
    render();
  }

  $('btn-online-create').addEventListener('click', () => {
    const code = root.XiangqiOnline && root.XiangqiOnline.generateRoomCode
      ? root.XiangqiOnline.generateRoomCode()
      : Math.random().toString(36).slice(2, 8).toUpperCase();
    joinOnlineRoom(code, true, 0, false);
  });

  $('btn-online-join').addEventListener('click', () => {
    const code = ($('online-room-input').value || '').trim().toUpperCase();
    if (code.length < 4) { setCoach('请输入有效的房间号。'); return; }
    joinOnlineRoom(code, false, 0, false);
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
    const sv = onlineClient ? onlineClient.serverIndex : 0;
    const url = location.href.split('?')[0] + '?room=' + encodeURIComponent(onlineRoomCode) + '&sv=' + sv;
    const done = (ok) => {
      if (ok) {
        setCoach('邀请链接已复制（含节点加速）：' + url);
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
    clearInterval(onlineHbTimer);
    clearInterval(onlineHelloTimer);
    if (onlineClient) {
      if (onlineConnected && onlineClient.send) onlineClient.send('leave', { name: getMyNickname() });
      if (onlineClient.disconnect) onlineClient.disconnect();
    }
    onlineClient = null;
    onlineRoomCode = null;
    onlineConnected = false;
    onlinePeerConnected = false;
    $('online-room-box').classList.add('hidden');
    $('online-lobby').classList.remove('hidden');
    $('nav-online-dot').classList.add('hidden');
    render();
  });

  // URL 带 ?room=XXXXXX 时自动切换到联机模式并进房
  const urlParams = new URLSearchParams(location.search);
  const urlRoom = urlParams.get('room');
  if (urlRoom) {
    const svRaw = urlParams.get('sv');
    const hasSv = svRaw !== null && svRaw !== '';
    const tab = document.querySelector('.mode-tab[data-mode="online"]');
    if (tab) tab.click();
    joinOnlineRoom(urlRoom.trim().toUpperCase(), false, hasSv ? Number(svRaw) : 0, hasSv);
  }

  render();
})(typeof window !== 'undefined' ? window : globalThis);
