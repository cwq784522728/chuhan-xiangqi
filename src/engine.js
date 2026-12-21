/**
 * 中国象棋核心规则引擎 (Xiangqi Core Engine)
 * -------------------------------------------------
 * 兼容：浏览器直接打开 (file:// / http://)、Web Worker (通过工厂函数序列化)、Node.js (CommonJS)
 * 坐标系：9列 x 10行，index = row * 9 + col
 *   - row 0..4: 黑方半场（九宫 row 0..2, col 3..5）
 *   - row 5..9: 红方半场（九宫 row 7..9, col 3..5）
 * 棋子编码：
 *   0 = 空
 *   红方 (side = +1): 1=帥, 2=仕, 3=相, 4=傌, 5=俥, 6=炮, 7=兵
 *   黑方 (side = -1): -1=將, -2=士, -3=象, -4=馬, -5=車, -6=砲, -7=卒
 */
(function (root) {
  'use strict';

  function createXiangqiEngine() {
    const ROWS = 10;
    const COLS = 9;
    const BOARD_SIZE = 90;

    const RED = 1;
    const BLACK = -1;

    const EMPTY = 0;
    const KING = 1;
    const ADVISOR = 2;
    const ELEPHANT = 3;
    const HORSE = 4;
    const CHARIOT = 5;
    const CANNON = 6;
    const PAWN = 7;

    const R_KING = 1, R_ADVISOR = 2, R_ELEPHANT = 3, R_HORSE = 4, R_CHARIOT = 5, R_CANNON = 6, R_PAWN = 7;
    const B_KING = -1, B_ADVISOR = -2, B_ELEPHANT = -3, B_HORSE = -4, B_CHARIOT = -5, B_CANNON = -6, B_PAWN = -7;

    const INITIAL_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';

    const PIECE_CHARS = {
      [R_KING]: '帥', [R_ADVISOR]: '仕', [R_ELEPHANT]: '相', [R_HORSE]: '傌', [R_CHARIOT]: '俥', [R_CANNON]: '炮', [R_PAWN]: '兵',
      [B_KING]: '將', [B_ADVISOR]: '士', [B_ELEPHANT]: '象', [B_HORSE]: '馬', [B_CHARIOT]: '車', [B_CANNON]: '砲', [B_PAWN]: '卒',
    };

    // 记谱用简体通用名
    const NOTATION_PIECE_NAMES = {
      [R_KING]: '帅', [R_ADVISOR]: '仕', [R_ELEPHANT]: '相', [R_HORSE]: '马', [R_CHARIOT]: '车', [R_CANNON]: '炮', [R_PAWN]: '兵',
      [B_KING]: '将', [B_ADVISOR]: '士', [B_ELEPHANT]: '象', [B_HORSE]: '马', [B_CHARIOT]: '车', [B_CANNON]: '炮', [B_PAWN]: '卒',
    };

    const FEN_TO_PIECE = {
      'K': R_KING, 'A': R_ADVISOR, 'B': R_ELEPHANT, 'E': R_ELEPHANT, 'N': R_HORSE, 'H': R_HORSE, 'R': R_CHARIOT, 'C': R_CANNON, 'P': R_PAWN,
      'k': B_KING, 'a': B_ADVISOR, 'b': B_ELEPHANT, 'e': B_ELEPHANT, 'n': B_HORSE, 'h': B_HORSE, 'r': B_CHARIOT, 'c': B_CANNON, 'p': B_PAWN,
    };

    const PIECE_TO_FEN = {
      [R_KING]: 'K', [R_ADVISOR]: 'A', [R_ELEPHANT]: 'B', [R_HORSE]: 'N', [R_CHARIOT]: 'R', [R_CANNON]: 'C', [R_PAWN]: 'P',
      [B_KING]: 'k', [B_ADVISOR]: 'a', [B_ELEPHANT]: 'b', [B_HORSE]: 'n', [B_CHARIOT]: 'r', [B_CANNON]: 'c', [B_PAWN]: 'p',
    };

    const RED_NUMS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    const BLACK_NUMS = ['', '１', '２', '３', '４', '５', '６', '７', '８', '９'];
    const BLACK_ASCII_NUMS = ['', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

    // --- 确定性 Zobrist 哈希表（双 32 位无符号整型，主线程与 Worker 保持完全一致） ---
    function createPRNG(seed) {
      let s = seed >>> 0;
      return function nextU32() {
        s ^= s << 13; s >>>= 0;
        s ^= s >>> 17; s >>>= 0;
        s ^= s << 5; s >>>= 0;
        return s;
      };
    }

    const rng = createPRNG(0x5849414E); // 'XIAN'
    const ZOBRIST_LO = new Array(15);
    const ZOBRIST_HI = new Array(15);
    for (let p = 0; p < 15; p++) {
      ZOBRIST_LO[p] = new Uint32Array(BOARD_SIZE);
      ZOBRIST_HI[p] = new Uint32Array(BOARD_SIZE);
      for (let sq = 0; sq < BOARD_SIZE; sq++) {
        ZOBRIST_LO[p][sq] = rng();
        ZOBRIST_HI[p][sq] = rng();
      }
    }
    const ZOBRIST_SIDE_LO = rng();
    const ZOBRIST_SIDE_HI = rng();

    // --- 走法编解码（打包进 19-bit 正整数，避免搜索时产生垃圾对象） ---
    function encodeMove(from, to, captured) {
      return (from & 0x7F) | ((to & 0x7F) << 7) | (((captured + 8) & 0x1F) << 14);
    }
    function moveFrom(move) { return move & 0x7F; }
    function moveTo(move) { return (move >> 7) & 0x7F; }
    function moveCaptured(move) { return ((move >> 14) & 0x1F) - 8; }

    function sqToRC(sq) { return { row: (sq / 9) | 0, col: sq % 9 }; }
    function rcToSq(row, col) { return row * 9 + col; }

    function pieceSide(piece) { return piece > 0 ? RED : (piece < 0 ? BLACK : 0); }
    function pieceType(piece) { return piece < 0 ? -piece : piece; }

    // --- 预计算偏移表 ---
    const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    // 马的 8 个方向：[目标dr, 目标dc, 蹩腿dr, 蹩腿dc]
    const HORSE_JUMPS = [
      [-2, -1, -1, 0], [-2, 1, -1, 0],
      [2, -1, 1, 0],   [2, 1, 1, 0],
      [-1, -2, 0, -1], [1, -2, 0, -1],
      [-1, 2, 0, 1],   [1, 2, 0, 1],
    ];
    // 反向检测某格子是否受对方马攻击：[马位置dr, 马位置dc, 马腿位置dr, 马腿位置dc]
    const REV_HORSE_CHECKS = [
      [-2, -1, -1, -1], [-2, 1, -1, 1],
      [2, -1, 1, -1],   [2, 1, 1, 1],
      [-1, -2, -1, -1], [1, -2, 1, -1],
      [-1, 2, -1, 1],   [1, 2, 1, 1],
    ];
    // 象的 4 个方向：[目标dr, 目标dc, 象眼dr, 象眼dc]
    const ELEPHANT_JUMPS = [
      [-2, -2, -1, -1], [-2, 2, -1, 1],
      [2, -2, 1, -1],   [2, 2, 1, 1],
    ];

    function inPalace(row, col, side) {
      if (col < 3 || col > 5) return false;
      return side === RED ? (row >= 7 && row <= 9) : (row >= 0 && row <= 2);
    }

    function computeHash(board, side) {
      let lo = 0, hi = 0;
      for (let sq = 0; sq < BOARD_SIZE; sq++) {
        const p = board[sq];
        if (p !== 0) {
          lo = (lo ^ ZOBRIST_LO[p + 7][sq]) >>> 0;
          hi = (hi ^ ZOBRIST_HI[p + 7][sq]) >>> 0;
        }
      }
      if (side === BLACK) {
        lo = (lo ^ ZOBRIST_SIDE_LO) >>> 0;
        hi = (hi ^ ZOBRIST_SIDE_HI) >>> 0;
      }
      return { lo, hi };
    }

    function hashKey(lo, hi) {
      return hi.toString(36) + '_' + lo.toString(36);
    }

    // --- 局面对象构造与 FEN 解析/导出 ---
    function createPosition(fen) {
      const pos = {
        board: new Int8Array(BOARD_SIZE),
        side: RED,
        redKingSq: -1,
        blackKingSq: -1,
        hashLo: 0,
        hashHi: 0,
        halfMoveClock: 0, // 连续无吃子半回合数（自然限着）
        fullMoveNumber: 1,
      };
      loadFEN(pos, fen || INITIAL_FEN);
      return pos;
    }

    function clonePosition(pos) {
      return {
        board: new Int8Array(pos.board),
        side: pos.side,
        redKingSq: pos.redKingSq,
        blackKingSq: pos.blackKingSq,
        hashLo: pos.hashLo,
        hashHi: pos.hashHi,
        halfMoveClock: pos.halfMoveClock,
        fullMoveNumber: pos.fullMoveNumber,
      };
    }

    function loadFEN(pos, fen) {
      const parts = fen.trim().split(/\s+/);
      const rows = parts[0].split('/');
      if (rows.length !== ROWS) {
        throw new Error('无效的象棋 FEN：行数必须为 10，实际为 ' + rows.length);
      }
      pos.board.fill(0);
      pos.redKingSq = -1;
      pos.blackKingSq = -1;

      for (let r = 0; r < ROWS; r++) {
        let c = 0;
        const rowStr = rows[r];
        for (let i = 0; i < rowStr.length; i++) {
          const ch = rowStr[i];
          if (ch >= '1' && ch <= '9') {
            c += (ch.charCodeAt(0) - 48);
          } else {
            const p = FEN_TO_PIECE[ch];
            if (!p) throw new Error('无效的 FEN 棋子字符: ' + ch);
            if (c >= COLS) throw new Error('无效的 FEN：第 ' + r + ' 行列数越界');
            const sq = r * 9 + c;
            pos.board[sq] = p;
            if (p === R_KING) pos.redKingSq = sq;
            else if (p === B_KING) pos.blackKingSq = sq;
            c++;
          }
        }
        if (c !== COLS) {
          throw new Error('无效的 FEN：第 ' + r + ' 行列数不足 9，实际为 ' + c);
        }
      }

      pos.side = (parts[1] && (parts[1] === 'b' || parts[1] === 'B')) ? BLACK : RED;
      pos.halfMoveClock = parts[4] ? (parseInt(parts[4], 10) || 0) : 0;
      pos.fullMoveNumber = parts[5] ? (parseInt(parts[5], 10) || 1) : 1;

      const h = computeHash(pos.board, pos.side);
      pos.hashLo = h.lo;
      pos.hashHi = h.hi;
      return pos;
    }

    function toFEN(pos) {
      const rows = [];
      for (let r = 0; r < ROWS; r++) {
        let s = '';
        let emptyCount = 0;
        for (let c = 0; c < COLS; c++) {
          const p = pos.board[r * 9 + c];
          if (p === 0) {
            emptyCount++;
          } else {
            if (emptyCount > 0) { s += emptyCount; emptyCount = 0; }
            s += PIECE_TO_FEN[p];
          }
        }
        if (emptyCount > 0) s += emptyCount;
        rows.push(s);
      }
      return rows.join('/') + ' ' + (pos.side === RED ? 'w' : 'b') + ' - - ' + pos.halfMoveClock + ' ' + pos.fullMoveNumber;
    }

    // --- 走子与撤回（用于搜索与合法性校验，O(1) 增量更新哈希和将帅坐标） ---
    function makeMove(pos, move) {
      const from = move & 0x7F;
      const to = (move >> 7) & 0x7F;
      const board = pos.board;
      const piece = board[from];
      const captured = board[to];

      const undo = {
        move,
        piece,
        captured,
        hashLo: pos.hashLo,
        hashHi: pos.hashHi,
        redKingSq: pos.redKingSq,
        blackKingSq: pos.blackKingSq,
        halfMoveClock: pos.halfMoveClock,
        fullMoveNumber: pos.fullMoveNumber,
      };

      // 更新 Zobrist 哈希
      let lo = pos.hashLo;
      let hi = pos.hashHi;
      lo = (lo ^ ZOBRIST_LO[piece + 7][from]) >>> 0;
      hi = (hi ^ ZOBRIST_HI[piece + 7][from]) >>> 0;
      if (captured !== 0) {
        lo = (lo ^ ZOBRIST_LO[captured + 7][to]) >>> 0;
        hi = (hi ^ ZOBRIST_HI[captured + 7][to]) >>> 0;
      }
      lo = (lo ^ ZOBRIST_LO[piece + 7][to]) >>> 0;
      hi = (hi ^ ZOBRIST_HI[piece + 7][to]) >>> 0;
      lo = (lo ^ ZOBRIST_SIDE_LO) >>> 0;
      hi = (hi ^ ZOBRIST_SIDE_HI) >>> 0;

      board[to] = piece;
      board[from] = EMPTY;

      if (piece === R_KING) pos.redKingSq = to;
      else if (piece === B_KING) pos.blackKingSq = to;
      if (captured === R_KING) pos.redKingSq = -1;
      else if (captured === B_KING) pos.blackKingSq = -1;

      pos.hashLo = lo;
      pos.hashHi = hi;
      pos.halfMoveClock = captured !== 0 ? 0 : (pos.halfMoveClock + 1);
      if (pos.side === BLACK) pos.fullMoveNumber++;
      pos.side = -pos.side;

      return undo;
    }

    function unmakeMove(pos, undo) {
      const move = undo.move;
      const from = move & 0x7F;
      const to = (move >> 7) & 0x7F;

      pos.side = -pos.side;
      pos.board[from] = undo.piece;
      pos.board[to] = undo.captured;
      pos.hashLo = undo.hashLo;
      pos.hashHi = undo.hashHi;
      pos.redKingSq = undo.redKingSq;
      pos.blackKingSq = undo.blackKingSq;
      pos.halfMoveClock = undo.halfMoveClock;
      pos.fullMoveNumber = undo.fullMoveNumber;
    }

    // --- 将帅照面检测 ---
    function areGeneralsFacing(pos) {
      const rSq = pos.redKingSq;
      const bSq = pos.blackKingSq;
      if (rSq < 0 || bSq < 0) return false;
      const rCol = rSq % 9;
      const bCol = bSq % 9;
      if (rCol !== bCol) return false;
      const board = pos.board;
      for (let sq = bSq + 9; sq < rSq; sq += 9) {
        if (board[sq] !== 0) return false;
      }
      return true;
    }

    // --- 高速将军检测（从己方将/帅反向辐射扫描，含将帅照面） ---
    function isInCheck(pos, side) {
      const kingSq = side === RED ? pos.redKingSq : pos.blackKingSq;
      if (kingSq < 0) return true; // 将/帅不存在视为被吃

      const board = pos.board;
      const kr = (kingSq / 9) | 0;
      const kc = kingSq % 9;
      const enemy = -side;
      const enemyKing = enemy * KING;
      const enemyChariot = enemy * CHARIOT;
      const enemyCannon = enemy * CANNON;
      const enemyHorse = enemy * HORSE;
      const enemyPawn = enemy * PAWN;

      // 1. 四个正交方向：车、炮、对脸将/帅
      // 向上
      let jumped = false;
      for (let r = kr - 1; r >= 0; r--) {
        const p = board[r * 9 + kc];
        if (p !== 0) {
          if (!jumped) {
            if (p === enemyChariot || p === enemyKing) return true;
            jumped = true;
          } else {
            if (p === enemyCannon) return true;
            break;
          }
        }
      }
      // 向下
      jumped = false;
      for (let r = kr + 1; r < ROWS; r++) {
        const p = board[r * 9 + kc];
        if (p !== 0) {
          if (!jumped) {
            if (p === enemyChariot || p === enemyKing) return true;
            jumped = true;
          } else {
            if (p === enemyCannon) return true;
            break;
          }
        }
      }
      // 向左
      jumped = false;
      for (let c = kc - 1; c >= 0; c--) {
        const p = board[kr * 9 + c];
        if (p !== 0) {
          if (!jumped) {
            if (p === enemyChariot) return true;
            jumped = true;
          } else {
            if (p === enemyCannon) return true;
            break;
          }
        }
      }
      // 向右
      jumped = false;
      for (let c = kc + 1; c < COLS; c++) {
        const p = board[kr * 9 + c];
        if (p !== 0) {
          if (!jumped) {
            if (p === enemyChariot) return true;
            jumped = true;
          } else {
            if (p === enemyCannon) return true;
            break;
          }
        }
      }

      // 2. 对方马的 8 个反向攻击位（验证马腿为空）
      for (let i = 0; i < 8; i++) {
        const h = REV_HORSE_CHECKS[i];
        const hr = kr + h[0];
        const hc = kc + h[1];
        if (hr >= 0 && hr < ROWS && hc >= 0 && hc < COLS) {
          if (board[hr * 9 + hc] === enemyHorse) {
            const lr = kr + h[2];
            const lc = kc + h[3];
            if (board[lr * 9 + lc] === EMPTY) return true;
          }
        }
      }

      // 3. 对方兵/卒（前方 1 格，以及左右 1 格；九宫必在敌方过河区域内）
      const frontRow = side === RED ? kr - 1 : kr + 1;
      if (frontRow >= 0 && frontRow < ROWS && board[frontRow * 9 + kc] === enemyPawn) return true;
      if (kc > 0 && board[kr * 9 + (kc - 1)] === enemyPawn) return true;
      if (kc < COLS - 1 && board[kr * 9 + (kc + 1)] === enemyPawn) return true;

      return false;
    }

    // 检测任意格子是否受某一方攻击（用于战术提示：如“该子无根/受攻击”）
    function isSquareAttackedBy(pos, targetSq, attackerSide) {
      const board = pos.board;
      const tr = (targetSq / 9) | 0;
      const tc = targetSq % 9;
      const aKing = attackerSide * KING;
      const aAdvisor = attackerSide * ADVISOR;
      const aElephant = attackerSide * ELEPHANT;
      const aHorse = attackerSide * HORSE;
      const aChariot = attackerSide * CHARIOT;
      const aCannon = attackerSide * CANNON;
      const aPawn = attackerSide * PAWN;

      // 1. 车与炮（以及将帅相邻/对脸）
      for (let d = 0; d < 4; d++) {
        const dr = ORTHO_DIRS[d][0];
        const dc = ORTHO_DIRS[d][1];
        let r = tr + dr;
        let c = tc + dc;
        let jumped = false;
        let dist = 1;
        while (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
          const p = board[r * 9 + c];
          if (p !== 0) {
            if (!jumped) {
              if (p === aChariot) return true;
              if (p === aKing && dist === 1 && inPalace(tr, tc, attackerSide)) return true;
              jumped = true;
            } else {
              if (p === aCannon) return true;
              break;
            }
          }
          r += dr;
          c += dc;
          dist++;
        }
      }

      // 2. 马
      for (let i = 0; i < 8; i++) {
        const h = REV_HORSE_CHECKS[i];
        const hr = tr + h[0];
        const hc = tc + h[1];
        if (hr >= 0 && hr < ROWS && hc >= 0 && hc < COLS && board[hr * 9 + hc] === aHorse) {
          if (board[(tr + h[2]) * 9 + (tc + h[3])] === EMPTY) return true;
        }
      }

      // 3. 兵/卒
      const pawnSrcRow = attackerSide === RED ? tr + 1 : tr - 1;
      if (pawnSrcRow >= 0 && pawnSrcRow < ROWS && board[pawnSrcRow * 9 + tc] === aPawn) return true;
      const crossed = attackerSide === RED ? (tr <= 4) : (tr >= 5);
      if (crossed) {
        if (tc > 0 && board[tr * 9 + (tc - 1)] === aPawn) return true;
        if (tc < COLS - 1 && board[tr * 9 + (tc + 1)] === aPawn) return true;
      }

      // 4. 仕/士（仅攻击己方九宫）
      if (inPalace(tr, tc, attackerSide)) {
        for (let i = 0; i < 4; i++) {
          const ar = tr + DIAG_DIRS[i][0];
          const ac = tc + DIAG_DIRS[i][1];
          if (inPalace(ar, ac, attackerSide) && board[ar * 9 + ac] === aAdvisor) return true;
        }
      }

      // 5. 相/象（仅攻击己方半场）
      const ownHalf = attackerSide === RED ? (tr >= 5) : (tr <= 4);
      if (ownHalf) {
        for (let i = 0; i < 4; i++) {
          const e = ELEPHANT_JUMPS[i];
          const er = tr + e[0];
          const ec = tc + e[1];
          if (er >= 0 && er < ROWS && ec >= 0 && ec < COLS) {
            const validHalf = attackerSide === RED ? (er >= 5) : (er <= 4);
            if (validHalf && board[er * 9 + ec] === aElephant) {
              if (board[(tr + e[2]) * 9 + (tc + e[3])] === EMPTY) return true;
            }
          }
        }
      }

      return false;
    }

    // --- 伪合法走法生成（capturesOnly 可用于静态搜索） ---
    function generatePseudoLegalMoves(pos, capturesOnly) {
      const moves = [];
      const board = pos.board;
      const side = pos.side;

      for (let sq = 0; sq < BOARD_SIZE; sq++) {
        const piece = board[sq];
        if (piece === 0 || (side === RED ? piece < 0 : piece > 0)) continue;

        const r = (sq / 9) | 0;
        const c = sq % 9;
        const type = piece < 0 ? -piece : piece;

        if (type === CHARIOT) {
          for (let d = 0; d < 4; d++) {
            const dr = ORTHO_DIRS[d][0];
            const dc = ORTHO_DIRS[d][1];
            let nr = r + dr;
            let nc = c + dc;
            while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
              const to = nr * 9 + nc;
              const target = board[to];
              if (target === 0) {
                if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
              } else {
                if (side === RED ? target < 0 : target > 0) {
                  moves.push(encodeMove(sq, to, target));
                }
                break;
              }
              nr += dr;
              nc += dc;
            }
          }
        } else if (type === CANNON) {
          for (let d = 0; d < 4; d++) {
            const dr = ORTHO_DIRS[d][0];
            const dc = ORTHO_DIRS[d][1];
            let nr = r + dr;
            let nc = c + dc;
            let screen = false;
            while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
              const to = nr * 9 + nc;
              const target = board[to];
              if (!screen) {
                if (target === 0) {
                  if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
                } else {
                  screen = true;
                }
              } else {
                if (target !== 0) {
                  if (side === RED ? target < 0 : target > 0) {
                    moves.push(encodeMove(sq, to, target));
                  }
                  break;
                }
              }
              nr += dr;
              nc += dc;
            }
          }
        } else if (type === HORSE) {
          for (let i = 0; i < 8; i++) {
            const h = HORSE_JUMPS[i];
            const nr = r + h[0];
            const nc = c + h[1];
            if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
            // 检查蹩马腿
            if (board[(r + h[2]) * 9 + (c + h[3])] !== EMPTY) continue;
            const to = nr * 9 + nc;
            const target = board[to];
            if (target === 0) {
              if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
            } else if (side === RED ? target < 0 : target > 0) {
              moves.push(encodeMove(sq, to, target));
            }
          }
        } else if (type === PAWN) {
          // 前进一步
          const nr = side === RED ? r - 1 : r + 1;
          if (nr >= 0 && nr < ROWS) {
            const to = nr * 9 + c;
            const target = board[to];
            if (target === 0) {
              if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
            } else if (side === RED ? target < 0 : target > 0) {
              moves.push(encodeMove(sq, to, target));
            }
          }
          // 过河后允许左右平移
          const crossed = side === RED ? (r <= 4) : (r >= 5);
          if (crossed) {
            if (c > 0) {
              const to = r * 9 + (c - 1);
              const target = board[to];
              if (target === 0) {
                if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
              } else if (side === RED ? target < 0 : target > 0) {
                moves.push(encodeMove(sq, to, target));
              }
            }
            if (c < COLS - 1) {
              const to = r * 9 + (c + 1);
              const target = board[to];
              if (target === 0) {
                if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
              } else if (side === RED ? target < 0 : target > 0) {
                moves.push(encodeMove(sq, to, target));
              }
            }
          }
        } else if (type === ELEPHANT) {
          for (let i = 0; i < 4; i++) {
            const e = ELEPHANT_JUMPS[i];
            const nr = r + e[0];
            const nc = c + e[1];
            if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
            // 不能过河
            if (side === RED ? nr < 5 : nr > 4) continue;
            // 检查塞象眼
            if (board[(r + e[2]) * 9 + (c + e[3])] !== EMPTY) continue;
            const to = nr * 9 + nc;
            const target = board[to];
            if (target === 0) {
              if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
            } else if (side === RED ? target < 0 : target > 0) {
              moves.push(encodeMove(sq, to, target));
            }
          }
        } else if (type === ADVISOR) {
          for (let i = 0; i < 4; i++) {
            const nr = r + DIAG_DIRS[i][0];
            const nc = c + DIAG_DIRS[i][1];
            if (!inPalace(nr, nc, side)) continue;
            const to = nr * 9 + nc;
            const target = board[to];
            if (target === 0) {
              if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
            } else if (side === RED ? target < 0 : target > 0) {
              moves.push(encodeMove(sq, to, target));
            }
          }
        } else if (type === KING) {
          for (let d = 0; d < 4; d++) {
            const nr = r + ORTHO_DIRS[d][0];
            const nc = c + ORTHO_DIRS[d][1];
            if (!inPalace(nr, nc, side)) continue;
            const to = nr * 9 + nc;
            const target = board[to];
            if (target === 0) {
              if (!capturesOnly) moves.push(encodeMove(sq, to, 0));
            } else if (side === RED ? target < 0 : target > 0) {
              moves.push(encodeMove(sq, to, target));
            }
          }
        }
      }

      return moves;
    }

    // --- 严格合法走法生成（过滤送将、将帅照面） ---
    function generateLegalMoves(pos, capturesOnly) {
      const pseudo = generatePseudoLegalMoves(pos, !!capturesOnly);
      const legal = [];
      const mover = pos.side;
      for (let i = 0; i < pseudo.length; i++) {
        const m = pseudo[i];
        const undo = makeMove(pos, m);
        if (!isInCheck(pos, mover)) {
          legal.push(m);
        }
        unmakeMove(pos, undo);
      }
      return legal;
    }

    // 获取某个格子的所有合法目标走法（UI 点选高亮用）
    function getLegalMovesFrom(pos, sq) {
      const p = pos.board[sq];
      if (p === 0 || pieceSide(p) !== pos.side) return [];
      const all = generateLegalMoves(pos, false);
      const out = [];
      for (let i = 0; i < all.length; i++) {
        if ((all[i] & 0x7F) === sq) out.push(all[i]);
      }
      return out;
    }

    // --- 双方无进攻子力和棋判断 ---
    function isInsufficientMaterial(pos) {
      const board = pos.board;
      for (let sq = 0; sq < BOARD_SIZE; sq++) {
        const t = pieceType(board[sq]);
        if (t === CHARIOT || t === CANNON || t === HORSE || t === PAWN) {
          return false;
        }
      }
      return true;
    }

    // --- 局面终局与状态检查 ---
    // historyMeta: [{ hash, inCheck, moverSide }, ...] 用于判定三次重复与长将
    function getGameStatus(pos, historyMeta) {
      const legalMoves = generateLegalMoves(pos, false);
      const inCheck = isInCheck(pos, pos.side);

      if (legalMoves.length === 0) {
        return {
          over: true,
          winner: -pos.side, // 无论是否被将军，中国象棋无子可动（困毙）同样判负
          reason: inCheck ? 'checkmate' : 'stalemate',
          reasonText: inCheck ? '绝杀' : '困毙',
          inCheck,
          legalCount: 0,
        };
      }

      if (isInsufficientMaterial(pos)) {
        return {
          over: true,
          winner: 0,
          reason: 'insufficient_material',
          reasonText: '双方均无进攻子力，判和',
          inCheck,
          legalCount: legalMoves.length,
        };
      }

      if (pos.halfMoveClock >= 120) {
        return {
          over: true,
          winner: 0,
          reason: 'sixty_move',
          reasonText: '六十回合自然限着，判和',
          inCheck,
          legalCount: legalMoves.length,
        };
      }

      if (historyMeta && historyMeta.length >= 6) {
        const curHash = hashKey(pos.hashLo, pos.hashHi);
        let repeatIndices = [];
        for (let i = 0; i < historyMeta.length; i++) {
          if (historyMeta[i].hash === curHash) repeatIndices.push(i);
        }
        // 包含当前局面共出现 >= 3 次
        if (repeatIndices.length >= 3) {
          // 检测重复循环内是否为单方连续长将（长将判负）
          const firstIdx = repeatIndices[repeatIndices.length - 3];
          const lastIdx = repeatIndices[repeatIndices.length - 1];
          let redAlwaysChecking = true;
          let blackAlwaysChecking = true;
          let redMovesInLoop = 0;
          let blackMovesInLoop = 0;

          for (let i = firstIdx + 1; i <= lastIdx; i++) {
            const rec = historyMeta[i];
            if (rec.moverSide === RED) {
              redMovesInLoop++;
              if (!rec.gaveCheck) redAlwaysChecking = false;
            } else if (rec.moverSide === BLACK) {
              blackMovesInLoop++;
              if (!rec.gaveCheck) blackAlwaysChecking = false;
            }
          }

          if (redMovesInLoop > 0 && redAlwaysChecking && !(blackMovesInLoop > 0 && blackAlwaysChecking)) {
            return {
              over: true,
              winner: BLACK,
              reason: 'perpetual_check',
              reasonText: '红方长将不变，判黑胜',
              inCheck,
              legalCount: legalMoves.length,
            };
          }
          if (blackMovesInLoop > 0 && blackAlwaysChecking && !(redMovesInLoop > 0 && redAlwaysChecking)) {
            return {
              over: true,
              winner: RED,
              reason: 'perpetual_check',
              reasonText: '黑方长将不变，判红胜',
              inCheck,
              legalCount: legalMoves.length,
            };
          }
          return {
            over: true,
            winner: 0,
            reason: 'repetition',
            reasonText: '三次重复局面，判和',
            inCheck,
            legalCount: legalMoves.length,
          };
        }
      }

      return {
        over: false,
        winner: 0,
        reason: null,
        reasonText: '',
        inCheck,
        legalCount: legalMoves.length,
      };
    }

    // --- 标准中国象棋中文纵线记谱法（执行走法前调用） ---
    function moveToChinese(pos, move) {
      const from = move & 0x7F;
      const to = (move >> 7) & 0x7F;
      const board = pos.board;
      const piece = board[from];
      if (!piece) return '';

      const side = piece > 0 ? RED : BLACK;
      const type = piece < 0 ? -piece : piece;
      const fromRow = (from / 9) | 0;
      const fromCol = from % 9;
      const toRow = (to / 9) | 0;
      const toCol = to % 9;

      const nums = side === RED ? RED_NUMS : BLACK_ASCII_NUMS;
      const fromFile = side === RED ? (9 - fromCol) : (fromCol + 1);
      const toFile = side === RED ? (9 - toCol) : (toCol + 1);
      const name = NOTATION_PIECE_NAMES[piece];

      // 判定同纵线是否存在同种棋子需要前后区分（仕/士、相/象按传统惯例无需前后）
      let prefix = '';
      if (type !== ADVISOR && type !== ELEPHANT && type !== KING) {
        const sameColRows = [];
        for (let r = 0; r < ROWS; r++) {
          if (board[r * 9 + fromCol] === piece) sameColRows.push(r);
        }
        if (sameColRows.length > 1) {
          // 按前进方向排序：红方 row 越小越靠前；黑方 row 越大越靠前
          sameColRows.sort((a, b) => side === RED ? (a - b) : (b - a));
          const idx = sameColRows.indexOf(fromRow);
          if (sameColRows.length === 2) {
            prefix = (idx === 0 ? '前' : '后') + name;
          } else if (sameColRows.length === 3) {
            prefix = (idx === 0 ? '前' : (idx === 1 ? '中' : '后')) + name;
          } else {
            const labels = ['前', '二', '三', '四', '后'];
            prefix = (idx === sameColRows.length - 1 ? '后' : labels[idx]) + name;
          }
        } else {
          prefix = name + nums[fromFile];
        }
      } else {
        prefix = name + nums[fromFile];
      }

      // 进、退、平 及第四字
      let action = '';
      let targetStr = '';
      if (fromRow === toRow) {
        action = '平';
        targetStr = nums[toFile];
      } else {
        const isForward = side === RED ? (toRow < fromRow) : (toRow > fromRow);
        action = isForward ? '进' : '退';
        if (type === ADVISOR || type === ELEPHANT || type === HORSE) {
          targetStr = nums[toFile];
        } else {
          const steps = Math.abs(toRow - fromRow);
          targetStr = nums[steps];
        }
      }

      return prefix + action + targetStr;
    }

    // 坐标转 UCCI / 简短坐标串，如 "h2e2"（用于开局库与测试）
    function moveToCoord(move) {
      const from = move & 0x7F;
      const to = (move >> 7) & 0x7F;
      const fr = (from / 9) | 0, fc = from % 9;
      const tr = (to / 9) | 0, tc = to % 9;
      return String.fromCharCode(97 + fc) + (9 - fr) + String.fromCharCode(97 + tc) + (9 - tr);
    }

    function coordToMove(pos, coord) {
      if (!coord || coord.length !== 4) return 0;
      const fc = coord.charCodeAt(0) - 97;
      const fr = 9 - (coord.charCodeAt(1) - 48);
      const tc = coord.charCodeAt(2) - 97;
      const tr = 9 - (coord.charCodeAt(3) - 48);
      if (fc < 0 || fc >= COLS || fr < 0 || fr >= ROWS || tc < 0 || tc >= COLS || tr < 0 || tr >= ROWS) return 0;
      const from = fr * 9 + fc;
      const to = tr * 9 + tc;
      return encodeMove(from, to, pos.board[to]);
    }

    return {
      ROWS, COLS, BOARD_SIZE,
      RED, BLACK,
      EMPTY, KING, ADVISOR, ELEPHANT, HORSE, CHARIOT, CANNON, PAWN,
      R_KING, R_ADVISOR, R_ELEPHANT, R_HORSE, R_CHARIOT, R_CANNON, R_PAWN,
      B_KING, B_ADVISOR, B_ELEPHANT, B_HORSE, B_CHARIOT, B_CANNON, B_PAWN,
      INITIAL_FEN,
      PIECE_CHARS,
      NOTATION_PIECE_NAMES,
      RED_NUMS,
      BLACK_NUMS,
      BLACK_ASCII_NUMS,
      encodeMove,
      moveFrom,
      moveTo,
      moveCaptured,
      sqToRC,
      rcToSq,
      pieceSide,
      pieceType,
      inPalace,
      computeHash,
      hashKey,
      createPosition,
      clonePosition,
      loadFEN,
      toFEN,
      makeMove,
      unmakeMove,
      areGeneralsFacing,
      isInCheck,
      isSquareAttackedBy,
      generatePseudoLegalMoves,
      generateLegalMoves,
      getLegalMovesFrom,
      isInsufficientMaterial,
      getGameStatus,
      moveToChinese,
      moveToCoord,
      coordToMove,
    };
  }

  const engineInstance = createXiangqiEngine();
  engineInstance.createXiangqiEngine = createXiangqiEngine;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = engineInstance;
  } else {
    root.XiangqiEngine = engineInstance;
    root.createXiangqiEngine = createXiangqiEngine;
  }
})(typeof self !== 'undefined' ? self : this);
