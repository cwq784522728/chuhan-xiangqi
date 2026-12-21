/**
 * 弈境棋院 · 国际象棋完整引擎与界面 (ChessEngine + UI)
 * 支持：完整规则（王车易位、过路兵、兵升变、将杀、逼和、三次重复、50回合和棋、子力不足和棋）、
 *       三档 AI（Alpha-Beta + 子力位置评估）、三套主题、音效、好友联机、军师支招、翻转棋盘。
 * 兼容浏览器与 Node.js（供自动化测试 require）。
 */
(function (root) {
  'use strict';

  // 棋子编码：正数白方，负数黑方
  const EMPTY = 0;
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
  const WHITE = 1, BLACK = -1;

  const CASTLE_WK = 1, CASTLE_WQ = 2, CASTLE_BK = 4, CASTLE_BQ = 8;

  const PIECE_VALUES = [0, 100, 320, 330, 500, 900, 20000];
  const PIECE_LETTERS = ['', 'P', 'N', 'B', 'R', 'Q', 'K'];
  const LETTER_TO_TYPE = { P: 1, N: 2, B: 3, R: 4, Q: 5, K: 6 };
  const FILES = 'abcdefgh';

  // 统一使用实心字形，由 fillStyle/strokeStyle 区分黑白方，避免系统字体混杂空心/Emoji
  const GLYPHS = {
    [P]: '♟', [N]: '♞', [B]: '♝', [R]: '♜', [Q]: '♛', [K]: '♚',
    [-P]: '♟', [-N]: '♞', [-B]: '♝', [-R]: '♜', [-Q]: '♛', [-K]: '♚',
  };

  // 子力位置表（白方视角：索引 0 为 a8，索引 63 为 h1）
  const PST_P = [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
     5,  5, 10, 25, 25, 10,  5,  5,
     0,  0,  0, 20, 20,  0,  0,  0,
     5, -5,-10,  0,  0,-10, -5,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0,
  ];
  const PST_N = [
   -50,-40,-30,-30,-30,-30,-40,-50,
   -40,-20,  0,  0,  0,  0,-20,-40,
   -30,  0, 10, 15, 15, 10,  0,-30,
   -30,  5, 15, 20, 20, 15,  5,-30,
   -30,  0, 15, 20, 20, 15,  0,-30,
   -30,  5, 10, 15, 15, 10,  5,-30,
   -40,-20,  0,  5,  5,  0,-20,-40,
   -50,-40,-30,-30,-30,-30,-40,-50,
  ];
  const PST_B = [
   -20,-10,-10,-10,-10,-10,-10,-20,
   -10,  0,  0,  0,  0,  0,  0,-10,
   -10,  0,  5, 10, 10,  5,  0,-10,
   -10,  5,  5, 10, 10,  5,  5,-10,
   -10,  0, 10, 10, 10, 10,  0,-10,
   -10, 10, 10, 10, 10, 10, 10,-10,
   -10,  5,  0,  0,  0,  0,  5,-10,
   -20,-10,-10,-10,-10,-10,-10,-20,
  ];
  const PST_R = [
     0,  0,  0,  0,  0,  0,  0,  0,
     5, 10, 10, 10, 10, 10, 10,  5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
     0,  0,  0,  5,  5,  0,  0,  0,
  ];
  const PST_Q = [
   -20,-10,-10, -5, -5,-10,-10,-20,
   -10,  0,  0,  0,  0,  0,  0,-10,
   -10,  0,  5,  5,  5,  5,  0,-10,
    -5,  0,  5,  5,  5,  5,  0, -5,
     0,  0,  5,  5,  5,  5,  0, -5,
   -10,  5,  5,  5,  5,  5,  0,-10,
   -10,  0,  5,  0,  0,  0,  0,-10,
   -20,-10,-10, -5, -5,-10,-10,-20,
  ];
  const PST_K = [
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -20,-30,-30,-40,-40,-30,-30,-20,
   -10,-20,-20,-20,-20,-20,-20,-10,
    20, 20,  0,  0,  0,  0, 20, 20,
    20, 30, 10,  0,  0, 10, 30, 20,
  ];
  const PST = [null, PST_P, PST_N, PST_B, PST_R, PST_Q, PST_K];

  function rcToSq(r, c) { return r * 8 + c; }
  function sqToR(sq) { return sq >> 3; }
  function sqToC(sq) { return sq & 7; }
  function inBounds(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
  function sqName(sq) { return FILES[sqToC(sq)] + (8 - sqToR(sq)); }

  function createInitialState() {
    const board = new Int8Array(64);
    const back = [R, N, B, Q, K, B, N, R];
    for (let c = 0; c < 8; c++) {
      board[c] = -back[c];
      board[8 + c] = -P;
      board[48 + c] = P;
      board[56 + c] = back[c];
    }
    const state = {
      board,
      side: WHITE,
      castling: CASTLE_WK | CASTLE_WQ | CASTLE_BK | CASTLE_BQ,
      ep: -1,
      halfmove: 0,
      fullmove: 1,
      capturedByWhite: [],
      capturedByBlack: [],
      positionCounts: {},
    };
    const key = positionKey(state);
    state.positionCounts[key] = 1;
    return state;
  }

  function cloneState(s) {
    return {
      board: new Int8Array(s.board),
      side: s.side,
      castling: s.castling,
      ep: s.ep,
      halfmove: s.halfmove,
      fullmove: s.fullmove,
      capturedByWhite: s.capturedByWhite.slice(),
      capturedByBlack: s.capturedByBlack.slice(),
      positionCounts: Object.assign({}, s.positionCounts),
    };
  }

  function positionKey(s) {
    return Array.from(s.board).join(',') + '|' + s.side + '|' + s.castling + '|' + s.ep;
  }

  function findKing(s, side) {
    const target = side * K;
    for (let i = 0; i < 64; i++) {
      if (s.board[i] === target) return i;
    }
    return -1;
  }

  function isSquareAttacked(s, sq, bySide) {
    const r = sqToR(sq), c = sqToC(sq);
    const board = s.board;

    // 兵攻击
    const pawnRow = r + (bySide === WHITE ? 1 : -1);
    if (pawnRow >= 0 && pawnRow < 8) {
      if (c > 0 && board[rcToSq(pawnRow, c - 1)] === bySide * P) return true;
      if (c < 7 && board[rcToSq(pawnRow, c + 1)] === bySide * P) return true;
    }

    // 马攻击
    const knightDirs = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
    for (const [dr, dc] of knightDirs) {
      const nr = r + dr, nc = c + dc;
      if (inBounds(nr, nc) && board[rcToSq(nr, nc)] === bySide * N) return true;
    }

    // 王攻击
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nr = r + dr, nc = c + dc;
        if (inBounds(nr, nc) && board[rcToSq(nr, nc)] === bySide * K) return true;
      }
    }

    // 斜线（象/后）
    const diagDirs = [[-1,-1],[-1,1],[1,-1],[1,1]];
    for (const [dr, dc] of diagDirs) {
      let nr = r + dr, nc = c + dc;
      while (inBounds(nr, nc)) {
        const p = board[rcToSq(nr, nc)];
        if (p !== EMPTY) {
          if (p === bySide * B || p === bySide * Q) return true;
          break;
        }
        nr += dr; nc += dc;
      }
    }

    // 直线（车/后）
    const lineDirs = [[-1,0],[1,0],[0,-1],[0,1]];
    for (const [dr, dc] of lineDirs) {
      let nr = r + dr, nc = c + dc;
      while (inBounds(nr, nc)) {
        const p = board[rcToSq(nr, nc)];
        if (p !== EMPTY) {
          if (p === bySide * R || p === bySide * Q) return true;
          break;
        }
        nr += dr; nc += dc;
      }
    }

    return false;
  }

  function isInCheck(s, side) {
    const kSq = findKing(s, side);
    if (kSq < 0) return false;
    return isSquareAttacked(s, kSq, -side);
  }

  function generatePseudoMoves(s) {
    const moves = [];
    const side = s.side;
    const board = s.board;

    for (let sq = 0; sq < 64; sq++) {
      const piece = board[sq];
      if (piece === EMPTY || Math.sign(piece) !== side) continue;
      const type = Math.abs(piece);
      const r = sqToR(sq), c = sqToC(sq);

      if (type === P) {
        const dir = side === WHITE ? -1 : 1;
        const startRow = side === WHITE ? 6 : 1;
        const promoRow = side === WHITE ? 0 : 7;

        // 前进一格
        const nr1 = r + dir;
        if (inBounds(nr1, c) && board[rcToSq(nr1, c)] === EMPTY) {
          const to = rcToSq(nr1, c);
          if (nr1 === promoRow) {
            for (const pr of [Q, R, B, N]) moves.push({ from: sq, to, promo: pr });
          } else {
            moves.push({ from: sq, to });
            // 初始前进两格
            const nr2 = r + dir * 2;
            if (r === startRow && board[rcToSq(nr2, c)] === EMPTY) {
              moves.push({ from: sq, to: rcToSq(nr2, c), doublePawn: true });
            }
          }
        }
        // 斜吃 & 过路兵
        for (const dc of [-1, 1]) {
          const nc = c + dc;
          if (!inBounds(nr1, nc)) continue;
          const to = rcToSq(nr1, nc);
          const target = board[to];
          if (target !== EMPTY && Math.sign(target) === -side) {
            if (nr1 === promoRow) {
              for (const pr of [Q, R, B, N]) moves.push({ from: sq, to, promo: pr, capture: target });
            } else {
              moves.push({ from: sq, to, capture: target });
            }
          } else if (to === s.ep) {
            moves.push({ from: sq, to, enPassant: true, capture: -side * P });
          }
        }
      } else if (type === N) {
        const dirs = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
        for (const [dr, dc] of dirs) {
          const nr = r + dr, nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const to = rcToSq(nr, nc);
          const t = board[to];
          if (t === EMPTY || Math.sign(t) === -side) {
            moves.push({ from: sq, to, capture: t || 0 });
          }
        }
      } else if (type === B || type === R || type === Q) {
        const dirs = [];
        if (type === B || type === Q) dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
        if (type === R || type === Q) dirs.push([-1,0],[1,0],[0,-1],[0,1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr, nc = c + dc;
          while (inBounds(nr, nc)) {
            const to = rcToSq(nr, nc);
            const t = board[to];
            if (t === EMPTY) {
              moves.push({ from: sq, to });
            } else {
              if (Math.sign(t) === -side) moves.push({ from: sq, to, capture: t });
              break;
            }
            nr += dr; nc += dc;
          }
        }
      } else if (type === K) {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            const nr = r + dr, nc = c + dc;
            if (!inBounds(nr, nc)) continue;
            const to = rcToSq(nr, nc);
            const t = board[to];
            if (t === EMPTY || Math.sign(t) === -side) {
              moves.push({ from: sq, to, capture: t || 0 });
            }
          }
        }
        // 王车易位
        if (side === WHITE && sq === 60 && !isSquareAttacked(s, 60, BLACK)) {
          if ((s.castling & CASTLE_WK) && board[61] === EMPTY && board[62] === EMPTY && board[63] === R &&
              !isSquareAttacked(s, 61, BLACK) && !isSquareAttacked(s, 62, BLACK)) {
            moves.push({ from: 60, to: 62, castle: 'K' });
          }
          if ((s.castling & CASTLE_WQ) && board[59] === EMPTY && board[58] === EMPTY && board[57] === EMPTY && board[56] === R &&
              !isSquareAttacked(s, 59, BLACK) && !isSquareAttacked(s, 58, BLACK)) {
            moves.push({ from: 60, to: 58, castle: 'Q' });
          }
        } else if (side === BLACK && sq === 4 && !isSquareAttacked(s, 4, WHITE)) {
          if ((s.castling & CASTLE_BK) && board[5] === EMPTY && board[6] === EMPTY && board[7] === -R &&
              !isSquareAttacked(s, 5, WHITE) && !isSquareAttacked(s, 6, WHITE)) {
            moves.push({ from: 4, to: 6, castle: 'k' });
          }
          if ((s.castling & CASTLE_BQ) && board[3] === EMPTY && board[2] === EMPTY && board[1] === EMPTY && board[0] === -R &&
              !isSquareAttacked(s, 3, WHITE) && !isSquareAttacked(s, 2, WHITE)) {
            moves.push({ from: 4, to: 2, castle: 'q' });
          }
        }
      }
    }
    return moves;
  }

  function applyMoveRaw(s, m) {
    const piece = s.board[m.from];
    const side = s.side;
    s.board[m.from] = EMPTY;

    if (m.enPassant) {
      const capSq = m.to + (side === WHITE ? 8 : -8);
      s.board[capSq] = EMPTY;
    }

    s.board[m.to] = m.promo ? side * m.promo : piece;

    if (m.castle === 'K') { s.board[63] = EMPTY; s.board[61] = R; }
    else if (m.castle === 'Q') { s.board[56] = EMPTY; s.board[59] = R; }
    else if (m.castle === 'k') { s.board[7] = EMPTY; s.board[5] = -R; }
    else if (m.castle === 'q') { s.board[0] = EMPTY; s.board[3] = -R; }

    // 更新易位权
    if (m.from === 60 || m.to === 60) s.castling &= ~(CASTLE_WK | CASTLE_WQ);
    if (m.from === 4 || m.to === 4) s.castling &= ~(CASTLE_BK | CASTLE_BQ);
    if (m.from === 63 || m.to === 63) s.castling &= ~CASTLE_WK;
    if (m.from === 56 || m.to === 56) s.castling &= ~CASTLE_WQ;
    if (m.from === 7 || m.to === 7) s.castling &= ~CASTLE_BK;
    if (m.from === 0 || m.to === 0) s.castling &= ~CASTLE_BQ;

    // 过路兵目标格
    s.ep = m.doublePawn ? ((m.from + m.to) >> 1) : -1;

    // 吃子记录
    if (m.capture) {
      if (side === WHITE) s.capturedByWhite.push(Math.abs(m.capture));
      else s.capturedByBlack.push(Math.abs(m.capture));
    }

    // 50 回合计数
    if (Math.abs(piece) === P || m.capture) s.halfmove = 0;
    else s.halfmove++;

    if (side === BLACK) s.fullmove++;
    s.side = -side;
  }

  function generateLegalMoves(s) {
    const pseudo = generatePseudoMoves(s);
    const legal = [];
    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      const next = cloneState(s);
      applyMoveRaw(next, m);
      if (!isInCheck(next, s.side)) {
        legal.push(m);
      }
    }
    return legal;
  }

  function makeMove(s, m) {
    const next = cloneState(s);
    applyMoveRaw(next, m);
    const key = positionKey(next);
    next.positionCounts[key] = (next.positionCounts[key] || 0) + 1;
    return next;
  }

  function isInsufficientMaterial(s) {
    const pieces = [];
    for (let i = 0; i < 64; i++) {
      const p = s.board[i];
      if (p !== EMPTY && Math.abs(p) !== K) pieces.push({ type: Math.abs(p), sq: i, side: Math.sign(p) });
    }
    if (pieces.length === 0) return true;
    if (pieces.length === 1 && (pieces[0].type === B || pieces[0].type === N)) return true;
    if (pieces.length === 2 && pieces[0].type === B && pieces[1].type === B && pieces[0].side !== pieces[1].side) {
      const c0 = (sqToR(pieces[0].sq) + sqToC(pieces[0].sq)) & 1;
      const c1 = (sqToR(pieces[1].sq) + sqToC(pieces[1].sq)) & 1;
      if (c0 === c1) return true;
    }
    return false;
  }

  function getGameResult(s) {
    const legal = generateLegalMoves(s);
    if (legal.length === 0) {
      if (isInCheck(s, s.side)) {
        return { over: true, winner: -s.side, reason: 'checkmate', text: s.side === WHITE ? '黑方将杀白方！' : '白方将杀黑方！' };
      }
      return { over: true, winner: 0, reason: 'stalemate', text: '逼和（无子可动）！' };
    }
    if (s.halfmove >= 100) {
      return { over: true, winner: 0, reason: 'fifty', text: '50 回合无吃子且无动兵，判和！' };
    }
    const key = positionKey(s);
    if ((s.positionCounts[key] || 0) >= 3) {
      return { over: true, winner: 0, reason: 'repetition', text: '三次重复局面，判和！' };
    }
    if (isInsufficientMaterial(s)) {
      return { over: true, winner: 0, reason: 'insufficient', text: '子力不足无法将杀，判和！' };
    }
    return { over: false, winner: null, reason: null, text: '' };
  }

  function toSAN(s, m) {
    if (m.castle === 'K' || m.castle === 'k') return 'O-O';
    if (m.castle === 'Q' || m.castle === 'q') return 'O-O-O';
    const piece = s.board[m.from];
    const type = Math.abs(piece);
    let san = '';
    if (type === P) {
      if (m.capture) san += FILES[sqToC(m.from)] + 'x';
      san += sqName(m.to);
      if (m.promo) san += '=' + PIECE_LETTERS[m.promo];
    } else {
      san += PIECE_LETTERS[type];
      if (m.capture) san += 'x';
      san += sqName(m.to);
    }
    const next = makeMove(s, m);
    const res = getGameResult(next);
    if (res.over && res.reason === 'checkmate') san += '#';
    else if (isInCheck(next, next.side)) san += '+';
    return san;
  }

  function evaluate(s) {
    let score = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = s.board[sq];
      if (p === EMPTY) continue;
      const type = Math.abs(p);
      const val = PIECE_VALUES[type];
      if (p > 0) {
        score += val + PST[type][sq];
      } else {
        const flippedSq = (7 - sqToR(sq)) * 8 + sqToC(sq);
        score -= val + PST[type][flippedSq];
      }
    }
    return score;
  }

  function scoreMoveOrder(m) {
    let s = 0;
    if (m.capture) s += 10 * PIECE_VALUES[Math.abs(m.capture)] + 100;
    if (m.promo) s += PIECE_VALUES[m.promo];
    if (m.castle) s += 60;
    return s;
  }

  function alphabeta(s, depth, alpha, beta, maximizing) {
    if (depth === 0) return evaluate(s);
    const legal = generateLegalMoves(s);
    if (legal.length === 0) {
      if (isInCheck(s, s.side)) {
        return maximizing ? -19000 - depth : 19000 + depth;
      }
      return 0;
    }
    legal.sort((a, b) => scoreMoveOrder(b) - scoreMoveOrder(a));
    if (maximizing) {
      let best = -Infinity;
      for (let i = 0; i < legal.length; i++) {
        const val = alphabeta(makeMove(s, legal[i]), depth - 1, alpha, beta, false);
        if (val > best) best = val;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (let i = 0; i < legal.length; i++) {
        const val = alphabeta(makeMove(s, legal[i]), depth - 1, alpha, beta, true);
        if (val < best) best = val;
        if (best < beta) beta = best;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  function findBestMove(s, level) {
    const legal = generateLegalMoves(s);
    if (legal.length === 0) return null;
    if (legal.length === 1) return legal[0];
    const depth = level === 1 ? 1 : (level === 2 ? 2 : 3);
    const maximizing = s.side === WHITE;
    legal.sort((a, b) => scoreMoveOrder(b) - scoreMoveOrder(a));

    let scored = [];
    for (let i = 0; i < legal.length; i++) {
      const m = legal[i];
      const next = makeMove(s, m);
      const val = alphabeta(next, depth - 1, -Infinity, Infinity, !maximizing);
      scored.push({ move: m, val });
    }
    scored.sort((a, b) => maximizing ? b.val - a.val : a.val - b.val);
    if (level === 1 && scored.length > 2) {
      const top = scored.slice(0, Math.min(3, scored.length));
      return top[Math.floor(Math.random() * top.length)].move;
    }
    return scored[0].move;
  }

  const ChessEngine = {
    EMPTY, P, N, B, R, Q, K, WHITE, BLACK,
    GLYPHS, PIECE_VALUES, PIECE_LETTERS, LETTER_TO_TYPE,
    rcToSq, sqToR, sqToC, sqName,
    createInitialState, cloneState, positionKey,
    isSquareAttacked, isInCheck, generateLegalMoves,
    makeMove, getGameResult, toSAN, evaluate, findBestMove,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ChessEngine;
    return;
  }

  root.ChessEngine = ChessEngine;

  // ===================== 浏览器 UI 逻辑 =====================
  if (typeof document === 'undefined') return;

  const THEMES = {
    wood: { frame: '#59371e', light: '#f1dcb8', dark: '#b58458', border: '#4e2e17', coord: '#f3e1c2', last: 'rgba(247, 211, 72, 0.48)', sel: 'rgba(56, 178, 108, 0.52)' },
    ink:  { frame: '#59534b', light: '#f6f2ea', dark: '#bdb5a7', border: '#46413b', coord: '#f0ebe1', last: 'rgba(202, 152, 62, 0.38)', sel: 'rgba(72, 138, 118, 0.45)' },
    night:{ frame: '#161c28', light: '#68778c', dark: '#364152', border: '#0f141e', coord: '#b8c4d4', last: 'rgba(240, 194, 72, 0.36)', sel: 'rgba(66, 184, 131, 0.44)' },
  };

  const DIFF_DESC = {
    1: '入门新手：搜索深度 1 层，偶有小破绽，适合熟悉规则。',
    2: '俱乐部：搜索深度 2 层，稳健吃子与基础战术，日常闲弈推荐。',
    3: '特级大师：搜索深度 3 层 + 位置评估，进攻犀利需步步为营。',
  };

  const $ = (id) => document.getElementById(id);
  const canvas = $('board-canvas');
  const ctx = canvas.getContext('2d');

  let state = createInitialState();
  let history = []; // [{ state, move, san }]
  let mode = 'ai'; // 'ai' | 'online' | 'pvp'
  let theme = root.BoardHubTheme ? root.BoardHubTheme.get('wood') : 'wood';
  document.body.setAttribute('data-theme', theme);
  document.querySelectorAll('.theme-btn').forEach((b) => b.classList.toggle('active', b.dataset.theme === theme));
  let aiLevel = 2;
  let playerSide = WHITE;
  let flipped = false;
  let selectedSq = -1;
  let legalForSelected = [];
  let lastMove = null;
  let hintMove = null;
  let pendingPromo = null; // { from, to, moves }
  let aiTimer = null;
  let soundEnabled = true;
  let glideAnim = null; // { piece, fromSq, toSq, start, dur }
  let vfxRaf = null;
  const vfx = root.BoardVFX ? new root.BoardVFX() : null;

  const soundEngine = root.XiangqiSound ? new root.XiangqiSound() : null;

  // 联机状态
  let onlineClient = null;
  let onlineRoomCode = null;
  let onlineHostSide = WHITE;
  let myOnlineSide = WHITE;
  let onlineRole = ''; // 'host' | 'guest' | 'spectator'
  let onlineHostName = '房主';
  let onlineGuestName = '好友';
  let onlineGuestId = '';
  let onlinePendingReq = null; // { type: 'undo'|'draw'|'rematch', fromSide, name }
  let onlineConnected = false;
  let onlinePeerConnected = false;
  let onlineRound = 1;
  let onlineHbTimer = null;
  let onlineHelloTimer = null;
  let onlineGuestTriedServers = new Set();

  function getMyOnlineName() {
    const v = ($('online-nickname') && $('online-nickname').value || '').trim();
    return v || (onlineRole === 'host' ? '房主' : '好友');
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

  function updateEvalBar() {
    const row = $('eval-row');
    if (!row) return;
    if (mode === 'online') { row.style.visibility = 'hidden'; return; }
    row.style.visibility = 'visible';
    const score = evaluate(state); // centipawns, +白 -黑
    const pawns = (score / 100).toFixed(1);
    const pct = Math.max(5, Math.min(95, 50 + Math.tanh(score / 600) * 45));
    $('eval-bar-fill').style.width = pct + '%';
    $('eval-score-text').textContent = score > 20 ? `白优 +${pawns}` : (score < -20 ? `黑优 ${pawns}` : '均势 0.0');
  }

  function formatCaptured(list) {
    if (!list.length) return '吃子：无';
    return '吃子：' + list.map((t) => GLYPHS[-t]).join('');
  }

  function updateStrips() {
    const topSide = flipped ? WHITE : BLACK;
    const botSide = -topSide;
    const topBadge = $('badge-top'), botBadge = $('badge-bottom');
    topBadge.textContent = topSide === WHITE ? '白' : '黑';
    topBadge.className = 'player-badge ' + (topSide === WHITE ? 'red' : 'black');
    botBadge.textContent = botSide === WHITE ? '白' : '黑';
    botBadge.className = 'player-badge ' + (botSide === WHITE ? 'red' : 'black');

    if (mode === 'ai') {
      const aiName = aiLevel === 1 ? 'AI · 入门新手' : (aiLevel === 2 ? 'AI · 俱乐部棋手' : 'AI · 特级大师');
      $('name-top').textContent = topSide === playerSide ? '你' : aiName;
      $('name-bottom').textContent = botSide === playerSide ? '你' : aiName;
    } else if (mode === 'pvp') {
      $('name-top').textContent = topSide === WHITE ? '白方（先手）' : '黑方（后手）';
      $('name-bottom').textContent = botSide === WHITE ? '白方（先手）' : '黑方（后手）';
    } else {
      const hostTag = onlineHostSide === WHITE ? '白' : '黑';
      const topIsMe = onlineRole !== 'spectator' && topSide === myOnlineSide;
      const botIsMe = onlineRole !== 'spectator' && botSide === myOnlineSide;
      const nameForSide = (sd) => {
        if (onlineRole === 'spectator') return (sd === onlineHostSide ? onlineHostName : onlineGuestName) + (sd === WHITE ? '（白）' : '（黑）');
        if (sd === myOnlineSide) return `${getMyOnlineName()}（我·执${sd === WHITE ? '白' : '黑'}）`;
        const opp = onlineRole === 'host' ? (onlinePeerConnected ? onlineGuestName : '等待好友…') : onlineHostName;
        return `${opp}（执${sd === WHITE ? '白' : '黑'}）`;
      };
      $('name-top').textContent = topIsMe ? nameForSide(topSide) : nameForSide(topSide);
      $('name-bottom').textContent = botIsMe ? nameForSide(botSide) : nameForSide(botSide);
      void hostTag;
    }

    $('cap-top').textContent = formatCaptured(topSide === WHITE ? state.capturedByWhite : state.capturedByBlack);
    $('cap-bottom').textContent = formatCaptured(botSide === WHITE ? state.capturedByWhite : state.capturedByBlack);

    const topActive = state.side === topSide;
    $('strip-top').classList.toggle('active-turn', topActive);
    $('strip-bottom').classList.toggle('active-turn', !topActive);
    $('turn-top').textContent = topActive ? '行棋中' : '等待';
    $('turn-bottom').textContent = !topActive ? '行棋中' : '等待';
  }

  function updateMoveList() {
    const list = $('move-list');
    list.innerHTML = '';
    for (let i = 0; i < history.length; i += 2) {
      const row = document.createElement('div');
      row.className = 'move-row';
      const num = Math.floor(i / 2) + 1;
      const wSan = history[i] ? history[i].san : '';
      const bSan = history[i + 1] ? history[i + 1].san : '';
      row.innerHTML = `<span class="move-num">${num}.</span><span class="move-item">${wSan}</span><span class="move-item">${bSan}</span>`;
      list.appendChild(row);
    }
    list.scrollTop = list.scrollHeight;
    $('move-count-label').textContent = `共 ${history.length} 步`;
    const undoBtn = $('btn-undo');
    if (undoBtn) undoBtn.disabled = history.length === 0 || (mode === 'online' && onlineRole === 'spectator');
  }

  function showGameOver(title, desc) {
    $('gameover-title').textContent = title;
    $('gameover-desc').textContent = desc;
    $('gameover-card').classList.add('visible');
  }

  function hideGameOver() {
    $('gameover-card').classList.remove('visible');
  }

  function resizeAndDraw() {
    const wrap = canvas.parentElement;
    const size = Math.min(wrap.clientWidth || 520, 600);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBoard(size);
  }

  function sqToScreen(sq, margin, cell) {
    const r = sqToR(sq), c = sqToC(sq);
    const dr = flipped ? 7 - r : r;
    const dc = flipped ? 7 - c : c;
    return { x: margin + dc * cell, y: margin + dr * cell };
  }

  function screenToSq(x, y) {
    const size = parseFloat(canvas.style.width) || canvas.clientWidth;
    const margin = Math.round(size * 0.058);
    const cell = (size - margin * 2) / 8;
    const dc = Math.floor((x - margin) / cell);
    const dr = Math.floor((y - margin) / cell);
    if (dc < 0 || dc > 7 || dr < 0 || dr > 7) return -1;
    const r = flipped ? 7 - dr : dr;
    const c = flipped ? 7 - dc : dc;
    return rcToSq(r, c);
  }

  // ===================== 精品 Staunton 矢量国际象棋棋子绘制 =====================
  function drawStauntonPiece(piece, cx, cy, cell, lifted) {
    const isW = piece > 0;
    const type = Math.abs(piece);
    const s = cell * (lifted ? 0.44 : 0.41);

    ctx.save();
    ctx.translate(cx, cy + (lifted ? -cell * 0.06 : 0));

    // 立体底部阴影
    ctx.save();
    ctx.fillStyle = lifted ? 'rgba(0, 0, 0, 0.34)' : 'rgba(0, 0, 0, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, s * 0.92 + (lifted ? 5 : 1), s * 0.72, s * 0.18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 金属/象牙质感垂直渐变
    const grad = ctx.createLinearGradient(-s * 0.6, -s, s * 0.6, s);
    if (isW) {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.45, '#fbf4e4');
      grad.addColorStop(1, '#d8c39e');
    } else {
      grad.addColorStop(0, '#49505b');
      grad.addColorStop(0.42, '#242930');
      grad.addColorStop(1, '#0e1014');
    }
    const strokeCol = isW ? '#3c2a1b' : '#e6d6b8';
    const accentCol = isW ? '#b68b4c' : '#d4af37';

    ctx.fillStyle = grad;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = Math.max(1.4, cell * 0.026);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    function drawBase() {
      ctx.beginPath();
      ctx.moveTo(-s * 0.68, s * 0.86);
      ctx.quadraticCurveTo(-s * 0.68, s * 0.64, -s * 0.48, s * 0.58);
      ctx.lineTo(s * 0.48, s * 0.58);
      ctx.quadraticCurveTo(s * 0.68, s * 0.64, s * 0.68, s * 0.86);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 装饰金环
      ctx.beginPath();
      ctx.moveTo(-s * 0.56, s * 0.75);
      ctx.lineTo(s * 0.56, s * 0.75);
      ctx.strokeStyle = accentCol;
      ctx.lineWidth = Math.max(1.1, cell * 0.02);
      ctx.stroke();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = Math.max(1.4, cell * 0.026);
    }

    if (type === P) {
      // 兵：弧形颈部 + 圆头
      ctx.beginPath();
      ctx.moveTo(-s * 0.46, s * 0.6);
      ctx.quadraticCurveTo(-s * 0.22, s * 0.12, -s * 0.22, -s * 0.14);
      ctx.lineTo(s * 0.22, -s * 0.14);
      ctx.quadraticCurveTo(s * 0.22, s * 0.12, s * 0.46, s * 0.6);
      ctx.closePath();
      ctx.fill(); ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, -s * 0.34, s * 0.3, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      drawBase();
    } else if (type === R) {
      // 车：城堡箭垛 + 锥形塔身
      ctx.beginPath();
      ctx.moveTo(-s * 0.44, s * 0.6);
      ctx.lineTo(-s * 0.36, -s * 0.32);
      ctx.lineTo(-s * 0.5, -s * 0.42);
      ctx.lineTo(-s * 0.5, -s * 0.78);
      ctx.lineTo(-s * 0.24, -s * 0.78);
      ctx.lineTo(-s * 0.24, -s * 0.58);
      ctx.lineTo(-s * 0.12, -s * 0.58);
      ctx.lineTo(-s * 0.12, -s * 0.78);
      ctx.lineTo(s * 0.12, -s * 0.78);
      ctx.lineTo(s * 0.12, -s * 0.58);
      ctx.lineTo(s * 0.24, -s * 0.58);
      ctx.lineTo(s * 0.24, -s * 0.78);
      ctx.lineTo(s * 0.5, -s * 0.78);
      ctx.lineTo(s * 0.5, -s * 0.42);
      ctx.lineTo(s * 0.36, -s * 0.32);
      ctx.lineTo(s * 0.44, s * 0.6);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      drawBase();
    } else if (type === N) {
      // 马：经典 Staunton 雕塑骏马侧影
      ctx.beginPath();
      ctx.moveTo(-s * 0.46, s * 0.62);
      ctx.quadraticCurveTo(-s * 0.52, s * 0.08, -s * 0.28, -s * 0.24);
      ctx.lineTo(-s * 0.56, -s * 0.14);
      ctx.quadraticCurveTo(-s * 0.66, -s * 0.28, -s * 0.48, -s * 0.48);
      ctx.lineTo(-s * 0.18, -s * 0.72);
      ctx.lineTo(-s * 0.08, -s * 0.92);
      ctx.lineTo(s * 0.08, -s * 0.76);
      ctx.quadraticCurveTo(s * 0.46, -s * 0.68, s * 0.5, -s * 0.18);
      ctx.quadraticCurveTo(s * 0.54, s * 0.28, s * 0.46, s * 0.62);
      ctx.closePath();
      ctx.fill(); ctx.stroke();

      // 眼睛与鬃毛装饰线
      ctx.fillStyle = strokeCol;
      ctx.beginPath();
      ctx.arc(-s * 0.22, -s * 0.46, s * 0.06, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(s * 0.14, -s * 0.54);
      ctx.quadraticCurveTo(s * 0.32, -s * 0.2, s * 0.24, s * 0.36);
      ctx.strokeStyle = accentCol;
      ctx.stroke();
      ctx.strokeStyle = strokeCol;
      ctx.fillStyle = grad;
      drawBase();
    } else if (type === B) {
      // 象：水滴主教冠 + 斜切口 + 顶珠
      ctx.beginPath();
      ctx.moveTo(-s * 0.44, s * 0.6);
      ctx.quadraticCurveTo(-s * 0.34, s * 0.12, -s * 0.36, -s * 0.12);
      ctx.quadraticCurveTo(-s * 0.4, -s * 0.58, 0, -s * 0.78);
      ctx.quadraticCurveTo(s * 0.4, -s * 0.58, s * 0.36, -s * 0.12);
      ctx.quadraticCurveTo(s * 0.34, s * 0.12, s * 0.44, s * 0.6);
      ctx.closePath();
      ctx.fill(); ctx.stroke();

      // 冠顶小珠
      ctx.beginPath();
      ctx.arc(0, -s * 0.86, s * 0.11, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();

      // 经典斜切口
      ctx.beginPath();
      ctx.moveTo(-s * 0.06, -s * 0.52);
      ctx.lineTo(s * 0.22, -s * 0.22);
      ctx.strokeStyle = accentCol;
      ctx.lineWidth = Math.max(1.8, cell * 0.036);
      ctx.stroke();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = Math.max(1.4, cell * 0.026);
      drawBase();
    } else if (type === Q) {
      // 后：五尖皇冠 + 五颗冠珠
      ctx.beginPath();
      ctx.moveTo(-s * 0.46, s * 0.6);
      ctx.lineTo(-s * 0.64, -s * 0.54);
      ctx.lineTo(-s * 0.32, -s * 0.12);
      ctx.lineTo(-s * 0.34, -s * 0.7);
      ctx.lineTo(-s * 0.1, -s * 0.16);
      ctx.lineTo(0, -s * 0.78);
      ctx.lineTo(s * 0.1, -s * 0.16);
      ctx.lineTo(s * 0.34, -s * 0.7);
      ctx.lineTo(s * 0.32, -s * 0.12);
      ctx.lineTo(s * 0.64, -s * 0.54);
      ctx.lineTo(s * 0.46, s * 0.6);
      ctx.closePath();
      ctx.fill(); ctx.stroke();

      const tips = [[-0.64, -0.58], [-0.34, -0.74], [0, -0.82], [0.34, -0.74], [0.64, -0.58]];
      ctx.fillStyle = accentCol;
      for (const [tx, ty] of tips) {
        ctx.beginPath();
        ctx.arc(s * tx, s * ty, s * 0.09, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle = grad;
      drawBase();
    } else if (type === K) {
      // 王：拱形王冠 + 顶部十字架
      ctx.beginPath();
      ctx.moveTo(-s * 0.46, s * 0.6);
      ctx.quadraticCurveTo(-s * 0.64, -s * 0.05, -s * 0.54, -s * 0.34);
      ctx.quadraticCurveTo(-s * 0.42, -s * 0.62, -s * 0.1, -s * 0.42);
      ctx.lineTo(0, -s * 0.56);
      ctx.lineTo(s * 0.1, -s * 0.42);
      ctx.quadraticCurveTo(s * 0.42, -s * 0.62, s * 0.54, -s * 0.34);
      ctx.quadraticCurveTo(s * 0.64, -s * 0.05, s * 0.46, s * 0.6);
      ctx.closePath();
      ctx.fill(); ctx.stroke();

      // 顶部十字架
      ctx.strokeStyle = accentCol;
      ctx.lineWidth = Math.max(2.2, cell * 0.045);
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.54); ctx.lineTo(0, -s * 0.94);
      ctx.moveTo(-s * 0.22, -s * 0.78); ctx.lineTo(s * 0.22, -s * 0.78);
      ctx.stroke();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = Math.max(1.4, cell * 0.026);
      drawBase();
    }

    ctx.restore();
  }

  function startVisualLoop() {
    if (vfxRaf) return;
    const step = () => {
      vfxRaf = null;
      const now = performance.now();
      if (glideAnim && now - glideAnim.start >= glideAnim.dur) {
        glideAnim = null;
      }
      resizeAndDraw();
      if (glideAnim || (vfx && vfx.hasActive())) {
        vfxRaf = requestAnimationFrame(step);
      }
    };
    vfxRaf = requestAnimationFrame(step);
  }

  function drawBoard(size) {
    const t = THEMES[theme] || THEMES.wood;
    const margin = Math.round(size * 0.058);
    const cell = (size - margin * 2) / 8;

    ctx.clearRect(0, 0, size, size);
    // 质感木框/黑曜石边框底板
    ctx.fillStyle = t.frame;
    ctx.fillRect(0, 0, size, size);

    // 棋盘格
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const dr = flipped ? 7 - r : r;
        const dc = flipped ? 7 - c : c;
        ctx.fillStyle = (r + c) % 2 === 0 ? t.light : t.dark;
        ctx.fillRect(margin + dc * cell, margin + dr * cell, cell, cell);
      }
    }

    // 上一步高亮
    if (lastMove) {
      ctx.fillStyle = t.last;
      for (const sq of [lastMove.from, lastMove.to]) {
        const p = sqToScreen(sq, margin, cell);
        ctx.fillRect(p.x, p.y, cell, cell);
      }
    }

    // 选中格高亮 + 金色内框
    if (selectedSq >= 0) {
      const p = sqToScreen(selectedSq, margin, cell);
      ctx.fillStyle = t.sel;
      ctx.fillRect(p.x, p.y, cell, cell);
      ctx.strokeStyle = 'rgba(255, 224, 110, 0.9)';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(p.x + 2, p.y + 2, cell - 4, cell - 4);
    }

    // 将军红光
    if (isInCheck(state, state.side)) {
      const kSq = findKing(state, state.side);
      if (kSq >= 0) {
        const p = sqToScreen(kSq, margin, cell);
        const grad = ctx.createRadialGradient(p.x + cell / 2, p.y + cell / 2, cell * 0.08, p.x + cell / 2, p.y + cell / 2, cell * 0.56);
        grad.addColorStop(0, 'rgba(235, 38, 30, 0.9)');
        grad.addColorStop(1, 'rgba(235, 38, 30, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(p.x, p.y, cell, cell);
      }
    }

    // 内边框
    ctx.strokeStyle = t.border;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(margin, margin, cell * 8, cell * 8);

    // 坐标
    ctx.fillStyle = t.coord;
    ctx.font = `700 ${Math.max(10, Math.round(cell * 0.2))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 8; i++) {
      const fileLabel = FILES[flipped ? 7 - i : i];
      const rankLabel = String(flipped ? i + 1 : 8 - i);
      ctx.fillText(fileLabel, margin + (i + 0.5) * cell, size - margin * 0.46);
      ctx.fillText(rankLabel, margin * 0.46, margin + (i + 0.5) * cell);
    }

    // 矢量 Staunton 棋子
    for (let sq = 0; sq < 64; sq++) {
      const piece = state.board[sq];
      if (piece === EMPTY) continue;
      if (glideAnim && sq === glideAnim.toSq) continue;
      const p = sqToScreen(sq, margin, cell);
      drawStauntonPiece(piece, p.x + cell / 2, p.y + cell / 2, cell, sq === selectedSq);
    }

    // 滑行动画中的棋子置顶绘制
    if (glideAnim) {
      const tProg = Math.min(1, (performance.now() - glideAnim.start) / glideAnim.dur);
      const ease = 1 - Math.pow(1 - tProg, 3);
      const fp = sqToScreen(glideAnim.fromSq, margin, cell);
      const tp = sqToScreen(glideAnim.toSq, margin, cell);
      const cx = fp.x + (tp.x - fp.x) * ease + cell / 2;
      const cy = fp.y + (tp.y - fp.y) * ease + cell / 2 - Math.sin(tProg * Math.PI) * cell * 0.14;
      drawStauntonPiece(glideAnim.piece, cx, cy, cell, true);
    }

    // 合法走法提示点
    for (const m of legalForSelected) {
      const p = sqToScreen(m.to, margin, cell);
      const cx = p.x + cell / 2, cy = p.y + cell / 2;
      if (state.board[m.to] !== EMPTY || m.enPassant) {
        ctx.strokeStyle = 'rgba(235, 76, 52, 0.88)';
        ctx.lineWidth = Math.max(3, cell * 0.085);
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.44, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(42, 168, 96, 0.72)';
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 支招箭头
    if (hintMove) {
      const f = sqToScreen(hintMove.from, margin, cell);
      const to = sqToScreen(hintMove.to, margin, cell);
      const x1 = f.x + cell / 2, y1 = f.y + cell / 2;
      const x2 = to.x + cell / 2, y2 = to.y + cell / 2;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      ctx.strokeStyle = 'rgba(242, 192, 48, 0.94)';
      ctx.fillStyle = 'rgba(242, 192, 48, 0.94)';
      ctx.lineWidth = Math.max(5, cell * 0.12);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2 - Math.cos(angle) * cell * 0.18, y2 - Math.sin(angle) * cell * 0.18);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(angle - 0.5) * cell * 0.3, y2 - Math.sin(angle - 0.5) * cell * 0.3);
      ctx.lineTo(x2 - Math.cos(angle + 0.5) * cell * 0.3, y2 - Math.sin(angle + 0.5) * cell * 0.3);
      ctx.closePath();
      ctx.fill();
    }

    // 粒子与冲击波特效层
    if (vfx) vfx.updateAndDraw(ctx);
  }

  function render() {
    updateStrips();
    updateMoveList();
    updateEvalBar();
    resizeAndDraw();
  }

  function sqCenterPx(sq) {
    const size = parseFloat(canvas.style.width) || canvas.clientWidth || 520;
    const margin = Math.round(size * 0.058);
    const cell = (size - margin * 2) / 8;
    const p = sqToScreen(sq, margin, cell);
    return { x: p.x + cell / 2, y: p.y + cell / 2, cell, size };
  }

  function executeMove(m, fromRemote) {
    const san = toSAN(state, m);
    const prevState = state;
    const movedPiece = m.promo ? prevState.side * m.promo : prevState.board[m.from];
    state = makeMove(state, m);
    history.push({ state: prevState, move: m, san });
    lastMove = m;
    selectedSq = -1;
    legalForSelected = [];
    hintMove = null;

    // 滑行动画 + 粒子特效
    glideAnim = { piece: movedPiece, fromSq: m.from, toSq: m.to, start: performance.now(), dur: 175 };
    const pt = sqCenterPx(m.to);
    if (m.capture) {
      playSound('capture');
      if (vfx) {
        vfx.emitBurst(pt.x, pt.y, ['#facc15', '#fb923c', '#ffffff'], 24, 1.1);
        vfx.emitShockwave(pt.x, pt.y, '#f59e0b', pt.cell * 0.9);
        vfx.shakeElement(canvas.parentElement, 4);
      }
    } else if (m.promo) {
      playSound('hint');
      if (vfx) {
        vfx.emitBurst(pt.x, pt.y, ['#fde047', '#38bdf8', '#ffffff'], 28, 1.2);
        vfx.emitShockwave(pt.x, pt.y, '#fde047', pt.cell);
      }
    } else {
      playSound('move');
    }

    const res = getGameResult(state);
    if (res.over) {
      if (res.winner === 0) {
        showStamp('和棋', 'capture');
        showGameOver('平局和棋', res.text);
      } else {
        const mySideNow = mode === 'online' ? myOnlineSide : (mode === 'ai' ? playerSide : res.winner);
        const iWon = (mode === 'online' && onlineRole === 'spectator') ? true : (res.winner === mySideNow);
        const badge = (mode === 'pvp' || onlineRole === 'spectator') ? '将杀' : (iWon ? '狗运' : '菜逼');
        const winText = (mode === 'pvp' || onlineRole === 'spectator')
          ? (res.winner === WHITE ? '白方获胜' : '黑方获胜')
          : `${badge}！（${res.winner === WHITE ? '白方' : '黑方'}将杀）`;
        showStamp(badge, iWon ? 'win' : 'check');
        showGameOver(winText, res.text);
        playSound(iWon ? 'win' : 'lose');
        if (iWon && vfx) vfx.emitFireworks(pt.size, pt.size);
        if (vfx) vfx.shakeElement(canvas.parentElement, 6);
      }
      setCoach(res.text);
    } else if (isInCheck(state, state.side)) {
      showStamp('将军！', 'check');
      playSound('check');
      const kSq = findKing(state, state.side);
      if (kSq >= 0 && vfx) {
        const kp = sqCenterPx(kSq);
        vfx.emitShockwave(kp.x, kp.y, '#ef4444', kp.cell * 0.95);
        vfx.emitBurst(kp.x, kp.y, ['#ef4444', '#facc15'], 16, 0.9);
      }
      setCoach((state.side === WHITE ? '白方' : '黑方') + '被将军！');
    } else {
      setCoach((state.side === WHITE ? '白方' : '黑方') + '行棋');
    }

    render();
    startVisualLoop();

    if (mode === 'online' && !fromRemote && onlineClient && onlineConnected) {
      onlineClient.send('move', {
        round: onlineRound,
        ply: history.length,
        from: m.from,
        to: m.to,
        promo: m.promo || 0,
      });
    }

    if (mode === 'ai' && !res.over && state.side !== playerSide) {
      clearTimeout(aiTimer);
      setCoach('🤖 AI 正在思考…');
      aiTimer = setTimeout(() => {
        const aiMove = findBestMove(state, aiLevel);
        if (aiMove) executeMove(aiMove, false);
      }, 260);
    }
  }

  function handleCanvasClick(ev) {
    const res = getGameResult(state);
    if (res.over) return;
    if (mode === 'ai' && state.side !== playerSide) return;
    if (mode === 'online' && (!onlineConnected || onlineRole === 'spectator' || state.side !== myOnlineSide)) return;

    const rect = canvas.getBoundingClientRect();
    const sq = screenToSq(ev.clientX - rect.left, ev.clientY - rect.top);
    if (sq < 0) return;

    if (selectedSq >= 0) {
      const candidates = legalForSelected.filter((m) => m.to === sq);
      if (candidates.length === 1) {
        executeMove(candidates[0], false);
        return;
      } else if (candidates.length > 1) {
        // 升变选择
        pendingPromo = candidates;
        const modal = $('promo-modal');
        const btns = modal.querySelectorAll('.promo-btn');
        btns.forEach((btn) => {
          const t = LETTER_TO_TYPE[btn.dataset.promo];
          btn.querySelector('.promo-glyph').textContent = GLYPHS[state.side * t];
        });
        modal.classList.add('open');
        return;
      }
    }

    const piece = state.board[sq];
    if (piece !== EMPTY && Math.sign(piece) === state.side) {
      selectedSq = sq;
      legalForSelected = generateLegalMoves(state).filter((m) => m.from === sq);
      playSound('select');
      resizeAndDraw();
    } else {
      selectedSq = -1;
      legalForSelected = [];
      resizeAndDraw();
    }
  }

  function resetGame(keepFlip) {
    clearTimeout(aiTimer);
    state = createInitialState();
    history = [];
    selectedSq = -1;
    legalForSelected = [];
    lastMove = null;
    hintMove = null;
    hideGameOver();
    if (!keepFlip) flipped = (mode === 'ai' && playerSide === BLACK) || (mode === 'online' && myOnlineSide === BLACK);
    setCoach('白方先行！点击己方棋子即可高亮所有合法走法。');
    render();
    if (mode === 'ai' && playerSide === BLACK) {
      aiTimer = setTimeout(() => {
        const m = findBestMove(state, aiLevel);
        if (m) executeMove(m, false);
      }, 300);
    }
  }

  // ===== 事件绑定（pointerdown 实现手机零延迟触控） =====
  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== undefined && ev.button !== 0) return;
    handleCanvasClick(ev);
  });
  window.addEventListener('resize', resizeAndDraw);

  // 升变选择
  document.querySelectorAll('#promo-grid .promo-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!pendingPromo) return;
      const t = LETTER_TO_TYPE[btn.dataset.promo];
      const chosen = pendingPromo.find((m) => m.promo === t) || pendingPromo[0];
      pendingPromo = null;
      $('promo-modal').classList.remove('open');
      executeMove(chosen, false);
    });
  });

  // 模式切换
  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      mode = btn.dataset.mode;
      $('card-ai-settings').classList.toggle('hidden', mode !== 'ai');
      $('card-online-panel').classList.toggle('hidden', mode !== 'online');
      $('card-pvp-panel').classList.toggle('hidden', mode !== 'pvp');
      resetGame(false);
    });
  });

  // 主题切换（跨六棋自动记忆互通）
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

  // 难度与执子
  document.querySelectorAll('#diff-grid .diff-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#diff-grid .diff-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      aiLevel = Number(btn.dataset.level);
      $('diff-desc').textContent = DIFF_DESC[aiLevel];
      if (mode === 'ai') resetGame(false);
    });
  });
  $('diff-desc').textContent = DIFF_DESC[aiLevel];

  document.querySelectorAll('#side-picker .pill-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#side-picker .pill-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      playerSide = Number(btn.dataset.side);
      resetGame(false);
    });
  });

  // 操作按钮
  $('btn-sound').addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    if (soundEngine) soundEngine.setEnabled(soundEnabled);
    $('btn-sound').textContent = soundEnabled ? '🔊 音效' : '🔇 静音';
  });
  $('btn-rules').addEventListener('click', () => $('rules-modal').classList.add('open'));
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.remove('open'));
  });
  $('btn-flip').addEventListener('click', () => { flipped = !flipped; render(); });
  $('btn-new').addEventListener('click', () => {
    if (mode === 'online' && onlineClient && onlineConnected && onlineRole !== 'spectator') {
      onlineClient.send('rematch_req', { fromSide: myOnlineSide, name: getMyOnlineName() });
      setCoach('已邀请好友换先再来一局，等待对方回应…');
      return;
    }
    resetGame(false);
  });
  $('btn-gameover-primary').addEventListener('click', () => {
    if (mode === 'online' && onlineClient && onlineConnected && onlineRole !== 'spectator') {
      onlineClient.send('rematch_req', { fromSide: myOnlineSide, name: getMyOnlineName() });
      hideGameOver();
      setCoach('已邀请好友换先再来一局，等待对方回应…');
      return;
    }
    resetGame(false);
  });
  $('btn-gameover-close').addEventListener('click', hideGameOver);

  $('btn-hint').addEventListener('click', () => {
    if (mode === 'online') { setCoach('联机模式已禁用军师支招，保证公平对弈。'); return; }
    if (getGameResult(state).over) return;
    const m = findBestMove(state, 2);
    if (!m) return;
    hintMove = m;
    playSound('hint');
    setCoach('推荐走法：' + toSAN(state, m) + '（已用金色箭头标出）');
    resizeAndDraw();
  });

  $('btn-undo').addEventListener('click', () => {
    if (mode === 'online') {
      if (onlineClient && onlineConnected && onlineRole !== 'spectator' && history.length) {
        onlineClient.send('undo_req', { fromSide: myOnlineSide, name: getMyOnlineName() });
        setCoach('已向好友发出悔棋请求，等待对方同意…');
      }
      return;
    }
    if (!history.length) return;
    const steps = (mode === 'ai' && history.length >= 2 && state.side === playerSide) ? 2 : 1;
    let entry = null;
    for (let i = 0; i < steps && history.length; i++) entry = history.pop();
    if (entry) state = entry.state;
    lastMove = history.length ? history[history.length - 1].move : null;
    selectedSq = -1;
    legalForSelected = [];
    hintMove = null;
    hideGameOver();
    render();
  });

  $('btn-draw').addEventListener('click', () => {
    if (getGameResult(state).over) return;
    if (mode === 'online') {
      if (onlineClient && onlineConnected && onlineRole !== 'spectator') {
        onlineClient.send('draw_req', { fromSide: myOnlineSide, name: getMyOnlineName() });
        setCoach('已向好友提议和棋，等待对方回应…');
      }
      return;
    }
    showStamp('和棋', 'capture');
    showGameOver('协议和棋', '双方握手言和。');
    setCoach('本局协议和棋。');
  });

  $('btn-resign').addEventListener('click', () => {
    if (getGameResult(state).over) return;
    if (mode === 'online') {
      if (onlineRole === 'spectator' || !onlineClient || !onlineConnected) return;
      onlineClient.send('resign', { loserSide: myOnlineSide, name: getMyOnlineName() });
      showStamp('菜逼', 'check');
      showGameOver('菜逼！（认输）', '你主动投子认输，再来一局找回场子！');
      playSound('lose');
      return;
    }
    const loser = mode === 'ai' ? playerSide : state.side;
    const winnerText = loser === WHITE ? '黑方获胜' : '白方获胜';
    showStamp(mode === 'ai' ? '菜逼' : '认输', 'check');
    showGameOver(mode === 'ai' ? '菜逼！（认输）' : winnerText, (loser === WHITE ? '白方' : '黑方') + '主动认输。');
    playSound('lose');
  });

  // ===== 好友联机完整接入（快捷喊话 / 协商悔棋提和换先 / 观战席 / 防漏步心跳自愈） =====
  function initChessQuickChat() {
    const grid = $('online-quick-chat');
    if (!grid || !root.XiangqiOnline || !root.XiangqiOnline.QUICK_PHRASES) return;
    grid.innerHTML = '';
    root.XiangqiOnline.QUICK_PHRASES.forEach((phrase) => {
      const b = document.createElement('button');
      b.className = 'chat-chip';
      b.textContent = phrase;
      b.addEventListener('click', () => {
        if (!onlineClient || !onlineConnected) return;
        onlineClient.send('chat', { name: getMyOnlineName(), text: phrase });
        playSound('select');
        setCoach(`💬 你：「${phrase}」`);
      });
      grid.appendChild(b);
    });
  }
  initChessQuickChat();

  function showOnlineReq(type, fromSide, text) {
    onlinePendingReq = { type, fromSide };
    $('online-req-text').textContent = text;
    $('online-req-bar').classList.remove('hidden');
    playSound('hint');
  }
  function hideOnlineReq() {
    onlinePendingReq = null;
    $('online-req-bar').classList.add('hidden');
  }

  function respondOnlineReq(accept) {
    const req = onlinePendingReq;
    if (!req || !onlineClient || !onlineConnected) return;
    hideOnlineReq();
    onlineClient.send(req.type + '_resp', { accept, name: getMyOnlineName() });
    if (!accept) { setCoach('已拒绝请求，继续对弈。'); return; }
    if (req.type === 'undo') {
      const back = (state.side === req.fromSide && history.length >= 2) ? 2 : 1;
      for (let i = 0; i < back && history.length; i++) {
        const entry = history.pop();
        if (entry) state = entry.state;
      }
      lastMove = history.length ? history[history.length - 1].move : null;
      selectedSq = -1; legalForSelected = [];
      hideGameOver();
      render();
      if (onlineRole === 'host') sendChessSync();
      setCoach('已同意悔棋，棋局已回退。');
    } else if (req.type === 'draw') {
      showStamp('和棋', 'capture');
      showGameOver('协议和棋', '双方握手言和！');
      setCoach('双方协议和棋。');
    } else if (req.type === 'rematch') {
      onlineHostSide = -onlineHostSide;
      myOnlineSide = onlineRole === 'host' ? onlineHostSide : -onlineHostSide;
      onlineRound++;
      resetGame(false);
      if (onlineRole === 'host') sendChessSync();
      showStamp('换先开战', 'win');
      setCoach('已换先开启新一局！');
    }
  }
  $('btn-req-accept').addEventListener('click', () => respondOnlineReq(true));
  $('btn-req-reject').addEventListener('click', () => respondOnlineReq(false));

  function sendChessSync() {
    if (!onlineClient || !onlineConnected) return;
    onlineClient.send('sync', {
      round: onlineRound,
      hostSide: onlineHostSide,
      hostName: onlineHostName,
      guestId: onlineGuestId,
      guestName: onlineGuestName,
      moves: history.map((h) => ({ from: h.move.from, to: h.move.to, promo: h.move.promo || 0 })),
    });
  }

  document.querySelectorAll('#online-host-side .pill-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#online-host-side .pill-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      onlineHostSide = Number(btn.dataset.side);
    });
  });

  function setupOnlineRoom(roomCode, isHost, sv, hasExplicitSv) {
    if (!root.XiangqiOnline || !root.XiangqiOnline.XiangqiOnlineClient) {
      setCoach('联机模块未加载，请检查 src/online.js。');
      return;
    }
    onlineRoomCode = roomCode;
    onlineRole = isHost ? 'host' : 'guest';
    onlineHostName = isHost ? getMyOnlineName() : '房主';
    onlineGuestName = isHost ? '好友' : getMyOnlineName();
    onlineGuestId = '';
    myOnlineSide = isHost ? onlineHostSide : -onlineHostSide;
    onlinePeerConnected = false;
    onlineRound = 1;
    onlineGuestTriedServers = new Set();
    hideOnlineReq();
    clearInterval(onlineHbTimer);
    clearInterval(onlineHelloTimer);
    $('online-lobby').classList.add('hidden');
    $('online-room-box').classList.remove('hidden');
    $('online-code-display').textContent = roomCode;
    $('online-status-pill').textContent = '🟡 连接中…';
    $('online-status-pill').className = 'online-status-pill waiting';

    if (onlineClient && onlineClient.disconnect) onlineClient.disconnect(true);
    const replayMoves = (moves) => {
      state = createInitialState();
      history = [];
      lastMove = null;
      for (const mv of moves) {
        const legal = generateLegalMoves(state);
        const found = legal.find((x) => x.from === mv.from && x.to === mv.to && (x.promo || 0) === (mv.promo || 0));
        if (!found) break;
        const san = toSAN(state, found);
        const prev = state;
        state = makeMove(state, found);
        history.push({ state: prev, move: found, san });
        lastMove = found;
      }
      render();
    };
    onlineClient = new root.XiangqiOnline.XiangqiOnlineClient({
      topicPrefix: 'chuhan-chess-v1/room/',
      onStatusChange: (st) => {
        onlineConnected = st === 'connected';
        $('nav-online-dot').classList.toggle('hidden', !onlineConnected);
        if (!onlineConnected) {
          $('online-status-pill').textContent = st === 'reconnecting' ? '🟡 重连中…' : '🟡 连接中…';
          $('online-status-pill').className = 'online-status-pill waiting';
          return;
        }
        if (isHost) {
          $('online-status-pill').textContent = onlinePeerConnected ? '🟢 好友已进房' : '🟡 等待好友加入';
          $('online-status-pill').className = 'online-status-pill ' + (onlinePeerConnected ? 'ready' : 'waiting');
        } else {
          $('online-status-pill').textContent = onlinePeerConnected ? (onlineRole === 'spectator' ? '👁️ 观战中' : '🟢 好友已就绪') : '🟡 正在握手…';
          $('online-status-pill').className = 'online-status-pill ' + (onlinePeerConnected ? 'ready' : 'waiting');
          const sendHello = () => {
            if (onlineClient && onlineConnected && !onlinePeerConnected) {
              onlineClient.send('hello', { name: getMyOnlineName() });
            }
          };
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
              if (nextSv >= 0) { retries = 0; onlineClient.connectRoom(roomCode, 'guest', nextSv, false); return; }
            }
            sendHello();
          }, 1800);
        }
        clearInterval(onlineHbTimer);
        onlineHbTimer = setInterval(() => {
          if (onlineClient && onlineConnected) onlineClient.send('hb', { round: onlineRound, ply: history.length });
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
            $('online-status-pill').textContent = '🟢 好友已进房';
            $('online-status-pill').className = 'online-status-pill ready';
            if (isNewGuest) {
              showStamp('好友进房', 'win');
              playSound('hint');
              setCoach(`🎉 「${onlineGuestName}」已入座，开局对弈！`);
            }
          }
          sendChessSync();
          render();
        } else if (msg.type === 'sync' && Array.isArray(msg.moves)) {
          const first = !onlinePeerConnected;
          onlinePeerConnected = true;
          clearInterval(onlineHelloTimer);
          if (msg.hostName) onlineHostName = msg.hostName;
          if (msg.guestName) onlineGuestName = msg.guestName;
          if (msg.guestId) onlineGuestId = msg.guestId;
          if (msg.hostSide) onlineHostSide = msg.hostSide;
          if (!isHost) {
            if (onlineGuestId && onlineGuestId !== onlineClient.peerId) {
              onlineRole = 'spectator';
              $('online-status-pill').textContent = '👁️ 观战席';
              $('online-status-pill').className = 'online-status-pill ready';
              if (first) setCoach('👁️ 房间已有 2 位棋手，你已自动进入观战席。');
            } else {
              onlineRole = 'guest';
              myOnlineSide = -onlineHostSide;
              flipped = (myOnlineSide === BLACK);
              $('online-status-pill').textContent = '🟢 联机对弈中';
              $('online-status-pill').className = 'online-status-pill ready';
              if (first) { showStamp('已入座', 'win'); playSound('hint'); }
            }
          }
          if ((msg.round || 1) > onlineRound || msg.moves.length !== history.length) {
            onlineRound = msg.round || 1;
            hideGameOver();
            replayMoves(msg.moves);
          } else {
            render();
          }
        } else if (msg.type === 'sync_req') {
          if (isHost || history.length > 0) sendChessSync();
        } else if (msg.type === 'hb') {
          if (!onlinePeerConnected) { onlinePeerConnected = true; clearInterval(onlineHelloTimer); }
          if ((msg.round || 1) > onlineRound || ((msg.round || 1) === onlineRound && (msg.ply || 0) > history.length)) onlineClient.send('sync_req', {});
          else if ((msg.round || 1) < onlineRound || ((msg.round || 1) === onlineRound && (msg.ply || 0) < history.length)) sendChessSync();
        } else if (msg.type === 'move') {
          if (msg.ply && msg.ply <= history.length && (msg.round || 1) === onlineRound) return;
          const legal = generateLegalMoves(state);
          const m = legal.find((x) => x.from === msg.from && x.to === msg.to && (x.promo || 0) === (msg.promo || 0));
          if (m) executeMove(m, true);
          else onlineClient.send('sync_req', {});
        } else if (msg.type === 'undo_req' && onlineRole !== 'spectator') {
          showOnlineReq('undo', msg.fromSide, `「${msg.name || '好友'}」请求悔棋，是否同意？`);
        } else if (msg.type === 'draw_req' && onlineRole !== 'spectator') {
          showOnlineReq('draw', msg.fromSide, `「${msg.name || '好友'}」提议和棋，是否同意？`);
        } else if (msg.type === 'rematch_req' && onlineRole !== 'spectator') {
          showOnlineReq('rematch', msg.fromSide, `「${msg.name || '好友'}」邀请换先再来一局！`);
        } else if (msg.type === 'undo_resp') {
          if (msg.accept) {
            const back = (state.side === myOnlineSide && history.length >= 2) ? 2 : 1;
            for (let i = 0; i < back && history.length; i++) {
              const entry = history.pop();
              if (entry) state = entry.state;
            }
            lastMove = history.length ? history[history.length - 1].move : null;
            hideGameOver(); render();
            setCoach('好友已同意悔棋！');
          } else setCoach('好友拒绝了悔棋请求。');
        } else if (msg.type === 'draw_resp') {
          if (msg.accept) {
            showStamp('和棋', 'capture');
            showGameOver('协议和棋', '双方握手言和！');
          } else setCoach('好友拒绝和棋，继续战斗！');
        } else if (msg.type === 'rematch_resp') {
          if (msg.accept) {
            onlineHostSide = -onlineHostSide;
            myOnlineSide = onlineRole === 'host' ? onlineHostSide : -onlineHostSide;
            onlineRound++;
            resetGame(false);
            showStamp('换先开战', 'win');
            setCoach('好友同意换先再来一局！');
          } else setCoach('好友暂未接受重开邀请。');
        } else if (msg.type === 'resign') {
          const iWon = onlineRole !== 'spectator';
          showStamp(iWon ? '狗运' : '终局', 'win');
          showGameOver(iWon ? '狗运！（对手认输）' : '对手认输', `「${msg.name || '好友'}」投子认输！`);
          playSound('win');
          if (iWon && vfx) {
            const sz = parseFloat(canvas.style.width) || 520;
            vfx.emitFireworks(sz, sz);
            startVisualLoop();
          }
        } else if (msg.type === 'chat' && msg.text) {
          playSound('select');
          setCoach(`💬 ${msg.name || '好友'}：「${msg.text}」`);
        } else if (msg.type === 'leave') {
          onlinePeerConnected = false;
          $('online-status-pill').textContent = '🔴 好友已退出';
          $('online-status-pill').className = 'online-status-pill warn';
          showStamp('对手退出', 'check');
          setCoach(`⚠️ ${msg.name || '好友'} 已退出房间。`);
        }
      },
    });
    onlineClient.connectRoom(roomCode, isHost ? 'host' : 'guest', sv || 0, !!hasExplicitSv);
    resetGame(false);
  }

  $('btn-online-create').addEventListener('click', () => {
    const code = root.XiangqiOnline && root.XiangqiOnline.generateRoomCode
      ? root.XiangqiOnline.generateRoomCode()
      : Math.random().toString(36).slice(2, 8).toUpperCase();
    setupOnlineRoom(code, true, 0, false);
  });
  $('btn-online-join').addEventListener('click', () => {
    const code = ($('online-room-input').value || '').trim().toUpperCase();
    if (code.length < 4) { setCoach('请输入有效的房间号。'); return; }
    setupOnlineRoom(code, false, 0, false);
  });
  $('btn-online-leave').addEventListener('click', () => {
    clearInterval(onlineHbTimer);
    clearInterval(onlineHelloTimer);
    if (onlineClient) {
      if (onlineConnected && onlineClient.send) onlineClient.send('leave', { name: getMyOnlineName() });
      if (onlineClient.disconnect) onlineClient.disconnect();
    }
    onlineClient = null;
    onlineConnected = false;
    onlinePeerConnected = false;
    $('online-room-box').classList.add('hidden');
    $('online-lobby').classList.remove('hidden');
    $('nav-online-dot').classList.add('hidden');
  });
  $('btn-online-copy').addEventListener('click', () => {
    if (!onlineRoomCode) return;
    const sv = onlineClient ? onlineClient.serverIndex : 0;
    const url = location.href.split('?')[0] + '?room=' + encodeURIComponent(onlineRoomCode) + '&sv=' + sv;
    const copyFallback = () => {
      const ta = document.createElement('textarea');
      ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
      document.body.removeChild(ta);
      if (ok) setCoach('邀请链接已复制：' + url);
      else window.prompt('请手动复制邀请链接：', url);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => setCoach('邀请链接已复制：' + url)).catch(copyFallback);
    } else {
      copyFallback();
    }
  });

  const urlParams = new URLSearchParams(location.search);
  const urlRoom = urlParams.get('room');
  if (urlRoom) {
    const svRaw = urlParams.get('sv');
    const hasSv = svRaw !== null && svRaw !== '';
    document.querySelector('.mode-tab[data-mode="online"]').click();
    setupOnlineRoom(urlRoom.trim().toUpperCase(), false, hasSv ? Number(svRaw) : 0, hasSv);
  }

  // 初始化渲染
  render();
})(typeof window !== 'undefined' ? window : globalThis);
