/**
 * 中国象棋 AI 搜索引擎、经典开局库与军师解说模块 (Xiangqi AI)
 * -------------------------------------------------------------------
 * 核心特性：
 * - 迭代加深 (Iterative Deepening) + Alpha-Beta 剪枝
 * - 置换表 (Transposition Table) 含 EXACT / LOWER / UPPER 界值与杀棋层数修正
 * - 静态搜索 (Quiescence Search) 消除水平线效应
 * - 走法排序：置换表着法 -> MVV-LVA 吃子 -> 杀手启发 (Killer) -> 历史启发 (History)
 * - 空着裁剪 (Null-Move Pruning) 与 LMR 晚着缩减（高难度档位启用）
 * - 象棋专用子力位置表 (PST) + 动态马炮子力平衡 + 空头炮/当头炮/士象全评估
 * - 左右镜像对称的经典开局库与实时开局名称识别
 * - 5 档平滑难度配置（入门闲弈 -> 宗师挑战）
 */
(function (root) {
  'use strict';

  function createXiangqiAI(E) {
    const RED = E.RED;
    const BLACK = E.BLACK;
    const KING = E.KING;
    const ADVISOR = E.ADVISOR;
    const ELEPHANT = E.ELEPHANT;
    const HORSE = E.HORSE;
    const CHARIOT = E.CHARIOT;
    const CANNON = E.CANNON;
    const PAWN = E.PAWN;
    const BOARD_SIZE = E.BOARD_SIZE;

    const INF = 50000;
    const MATE_SCORE = 30000;
    const MATE_THRESHOLD = 28000;

    // 5 档难度配置
    const DIFFICULTY_PRESETS = {
      1: {
        id: 1,
        name: '入门闲弈',
        badge: '新手',
        desc: '轻松热身，招法温和，适合找回下棋手感',
        maxDepth: 2,
        timeMs: 120,
        useBook: false,
        useQuiescence: false,
        noise: 65,
        blunderChance: 0.14,
        useNullMove: false,
      },
      2: {
        id: 2,
        name: '茶馆棋友',
        badge: '初级',
        desc: '走法自然，懂得基本吃子与防守，趣味十足',
        maxDepth: 3,
        timeMs: 260,
        useBook: true,
        useQuiescence: true,
        noise: 24,
        blunderChance: 0.04,
        useNullMove: false,
      },
      3: {
        id: 3,
        name: '街巷高手',
        badge: '中级',
        desc: '开局稳健，战术敏锐，步步紧逼有来有回',
        maxDepth: 4,
        timeMs: 600,
        useBook: true,
        useQuiescence: true,
        noise: 6,
        blunderChance: 0,
        useNullMove: true,
      },
      4: {
        id: 4,
        name: '棋社名手',
        badge: '进阶',
        desc: '深算杀招与中局攻防，严惩随手棋与漏着',
        maxDepth: 5,
        timeMs: 1300,
        useBook: true,
        useQuiescence: true,
        noise: 0,
        blunderChance: 0,
        useNullMove: true,
      },
      5: {
        id: 5,
        name: '宗师挑战',
        badge: '大师',
        desc: '全速深搜与精确残局计算，全力以赴的对决',
        maxDepth: 7,
        timeMs: 2500,
        useBook: true,
        useQuiescence: true,
        noise: 0,
        blunderChance: 0,
        useNullMove: true,
      },
    };

    // 基础子力价值（分值单位：厘兵 / centipawns）
    const BASE_VALUE = [0, 10000, 200, 200, 400, 900, 450, 100];
    // MVV-LVA 吃子价值排序权重
    const MVV_VALUE = [0, 1000, 20, 20, 42, 95, 46, 12];

    // --- 象棋 90 格位置价值表 (PST，红方视角：row 0 为黑方底线，row 9 为红方底线) ---
    // 帥/將
    const PST_KING = [
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0, -8, -6, -8,  0,  0,  0,
       0,  0,  0, -2,  2, -2,  0,  0,  0,
       0,  0,  0,  6, 14,  6,  0,  0,  0,
    ];

    // 仕/士
    const PST_ADVISOR = [
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  2,  0,  2,  0,  0,  0,
       0,  0,  0,  0, 22,  0,  0,  0,  0,
       0,  0,  0, 12,  0, 12,  0,  0,  0,
    ];

    // 相/象
    const PST_ELEPHANT = [
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0,  6,  0,  0,  0,  6,  0,  0,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
      -4,  0,  0,  0, 26,  0,  0,  0, -4,
       0,  0,  0,  0,  0,  0,  0,  0,  0,
       0,  0, 14,  0,  0,  0, 14,  0,  0,
    ];

    // 傌/馬（鼓励跳正马、河口马、卧槽马、挂角马，惩罚边马与底角滞马）
    const PST_HORSE = [
      -10,  4,  8, 12,  6, 12,  8,  4,-10,
        4, 16, 26, 22, 16, 22, 26, 16,  4,
        8, 22, 42, 46, 32, 46, 42, 22,  8,
       12, 24, 38, 44, 42, 44, 38, 24, 12,
        6, 20, 32, 36, 38, 36, 32, 20,  6,
        2, 16, 28, 30, 32, 30, 28, 16,  2,
       -2, 12, 22, 22, 20, 22, 22, 12, -2,
       -6,  8, 22, 18, 18, 18, 22,  8, -6,
      -12,  0,  8,  6,  4,  6,  8,  0,-12,
      -16, -6,  0,  2, -4,  2,  0, -6,-16,
    ];

    // 俥/車（鼓励出直车、占肋道、巡河、压敌卒林与下二路）
    const PST_CHARIOT = [
       14, 24, 24, 30, 26, 30, 24, 24, 14,
       20, 32, 30, 38, 36, 38, 30, 32, 20,
       18, 26, 26, 36, 34, 36, 26, 26, 18,
       16, 28, 26, 34, 32, 34, 26, 28, 16,
       14, 24, 24, 30, 28, 30, 24, 24, 14,
       14, 24, 24, 28, 26, 28, 24, 24, 14,
        8, 20, 18, 24, 22, 24, 18, 20,  8,
        4, 18, 16, 22, 20, 22, 16, 18,  4,
        2, 16, 14, 20, 16, 20, 14, 16,  2,
       -6, 14, 10, 18, 10, 18, 10, 14, -6,
    ];

    // 炮/砲（鼓励中炮、巡河炮、沉底炮、士角炮）
    const PST_CANNON = [
       12, 14, 16, 12, 18, 12, 16, 14, 12,
        6,  8, 10, 12, 14, 12, 10,  8,  6,
        6, 10, 14, 16, 22, 16, 14, 10,  6,
        4,  8, 12, 16, 24, 16, 12,  8,  4,
        6, 10, 14, 18, 24, 18, 14, 10,  6,
        6, 10, 12, 14, 20, 14, 12, 10,  6,
        2,  6,  8, 10, 18, 10,  8,  6,  2,
        4,  8, 10, 14, 30, 14, 10,  8,  4,
        2,  4,  6, 12, 16, 12,  6,  4,  2,
        0,  2,  4,  8,  8,  8,  4,  2,  0,
    ];

    // 兵/卒（未过河保守，过河暴涨，逼宫极强，沉底老兵回落）
    const PST_PAWN = [
       -6, -2,  4, 10, 12, 10,  4, -2, -6,
       30, 56, 84,116,128,116, 84, 56, 30,
       26, 52, 82,110,124,110, 82, 52, 26,
       18, 42, 66, 86, 94, 86, 66, 42, 18,
       10, 26, 44, 56, 62, 56, 44, 26, 10,
      -12,  0,  4,  0, 12,  0,  4,  0,-12,
      -20,  0, -4,  0,  4,  0, -4,  0,-20,
        0,  0,  0,  0,  0,  0,  0,  0,  0,
        0,  0,  0,  0,  0,  0,  0,  0,  0,
        0,  0,  0,  0,  0,  0,  0,  0,  0,
    ];

    const PST_BY_TYPE = [
      null,
      PST_KING,
      PST_ADVISOR,
      PST_ELEPHANT,
      PST_HORSE,
      PST_CHARIOT,
      PST_CANNON,
      PST_PAWN,
    ];

    // 镜像格子索引：将黑方棋子坐标垂直翻转到红方视角查 PST
    const MIRROR_V = new Int8Array(BOARD_SIZE);
    const MIRROR_H = new Int8Array(BOARD_SIZE);
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        MIRROR_V[r * 9 + c] = (9 - r) * 9 + c;
        MIRROR_H[r * 9 + c] = r * 9 + (8 - c);
      }
    }

    // --- 经典开局库（使用 UCCI 坐标串，自动支持左右对称镜像识别与应招） ---
    const OPENING_LINES = [
      { name: '中炮局', moves: ['h2e2'] },
      { name: '中炮对屏风马', moves: ['h2e2', 'h9g7', 'h0g2', 'i9h9', 'i0h0', 'b9c7', 'c3c4', 'c6c5'] },
      { name: '中炮过河车对屏风马', moves: ['h2e2', 'h9g7', 'h0g2', 'i9h9', 'i0h0', 'b9c7', 'g3g4', 'g6g5', 'h0h6', 'h7i7'] },
      { name: '中炮对屏风马进七卒', moves: ['h2e2', 'h9g7', 'h0g2', 'g6g5', 'i0h0', 'b9c7', 'g3g4', 'i9h9'] },
      { name: '中炮对反宫马', moves: ['h2e2', 'b9c7', 'h0g2', 'h7f7', 'i0h0', 'h9i7', 'c3c4', 'i9h9'] },
      { name: '中炮对单提马', moves: ['h2e2', 'b9a7', 'h0g2', 'h9g7', 'i0h0', 'i9h9'] },
      { name: '顺炮直车对横车', moves: ['h2e2', 'h7e7', 'h0g2', 'h9g7', 'i0h0', 'i9i8', 'b0c2', 'i8d8'] },
      { name: '顺炮横车对直车', moves: ['h2e2', 'h7e7', 'h0g2', 'h9g7', 'i0i1', 'i9h9', 'i1d1', 'b9c7'] },
      { name: '列炮局', moves: ['h2e2', 'b7e7', 'h0g2', 'b9c7', 'i0h0', 'a9b9', 'b0c2', 'h9g7'] },
      { name: '仙人指路对卒底炮', moves: ['g3g4', 'b7c7', 'h2g2', 'b9c7'] },
      { name: '仙人指路对卒底炮（正着）', moves: ['g3g4', 'b7c7', 'b2e2', 'h9g7', 'h0g2', 'i9h9'] },
      { name: '仙人指路对飞象', moves: ['g3g4', 'c9e7', 'h2e2', 'h9g7', 'h0g2', 'i9h9'] },
      { name: '飞相局对过宫炮', moves: ['c0e2', 'h7d7', 'h0g2', 'h9g7', 'i0h0', 'i9h9'] },
      { name: '飞相局对中炮', moves: ['c0e2', 'h7e7', 'b0c2', 'h9g7', 'a0b0', 'i9h9'] },
      { name: '起马局对挺卒', moves: ['h0g2', 'c6c5', 'h2e2', 'b9c7', 'i0h0', 'a9b9'] },
      { name: '过宫炮对进马', moves: ['h2d2', 'h9g7', 'h0g2', 'i9h9', 'i0h0', 'b9c7'] },
    ];

    function mirrorCoord(coord) {
      const fc = 8 - (coord.charCodeAt(0) - 97);
      const tc = 8 - (coord.charCodeAt(2) - 97);
      return String.fromCharCode(97 + fc) + coord[1] + String.fromCharCode(97 + tc) + coord[3];
    }

    // 根据已走历史坐标串，返回当前开局名称与推荐开局库着法列表
    function queryOpeningBook(coordHistory, pos) {
      let matchedName = '';
      let maxMatchedLen = 0;
      const candidates = [];
      const len = coordHistory.length;

      for (let i = 0; i < OPENING_LINES.length; i++) {
        const line = OPENING_LINES[i];
        // 同时测试原向与左右镜像
        for (let flip = 0; flip < 2; flip++) {
          let ok = true;
          const compareLen = Math.min(len, line.moves.length);
          for (let k = 0; k < compareLen; k++) {
            const expected = flip === 0 ? line.moves[k] : mirrorCoord(line.moves[k]);
            if (coordHistory[k] !== expected) {
              ok = false;
              break;
            }
          }
          if (!ok) continue;

          if (compareLen > 0 && compareLen >= maxMatchedLen && len >= 1) {
            // 只要前 compareLen 步全部吻合且至少匹配到该变例的辨识长度
            if (len <= line.moves.length + 4 && compareLen > maxMatchedLen) {
              maxMatchedLen = compareLen;
              matchedName = line.name;
            }
          }

          if (len < line.moves.length) {
            const nextCoord = flip === 0 ? line.moves[len] : mirrorCoord(line.moves[len]);
            if (pos) {
              const mv = E.coordToMove(pos, nextCoord);
              if (mv) {
                // 校验着法确实合法
                const legal = E.generateLegalMoves(pos, false);
                if (legal.indexOf(mv) !== -1 && candidates.indexOf(mv) === -1) {
                  candidates.push(mv);
                }
              }
            }
          }
        }
      }

      return { openingName: matchedName, bookMoves: candidates };
    }

    // --- 静态局面评估（返回当前行棋方 pos.side 视角的分值） ---
    function evaluate(pos) {
      const board = pos.board;
      let scoreRed = 0;
      let totalPieces = 0;
      let redAdvisors = 0, blackAdvisors = 0;
      let redElephants = 0, blackElephants = 0;
      let redChariots = 0, blackChariots = 0;
      let redCannons = 0, blackCannons = 0;
      let redHorses = 0, blackHorses = 0;

      for (let sq = 0; sq < BOARD_SIZE; sq++) {
        const p = board[sq];
        if (p === 0) continue;
        totalPieces++;

        if (p > 0) {
          scoreRed += BASE_VALUE[p] + PST_BY_TYPE[p][sq];
          if (p === ADVISOR) redAdvisors++;
          else if (p === ELEPHANT) redElephants++;
          else if (p === CHARIOT) redChariots++;
          else if (p === CANNON) redCannons++;
          else if (p === HORSE) redHorses++;
        } else {
          const t = -p;
          scoreRed -= BASE_VALUE[t] + PST_BY_TYPE[t][MIRROR_V[sq]];
          if (t === ADVISOR) blackAdvisors++;
          else if (t === ELEPHANT) blackElephants++;
          else if (t === CHARIOT) blackChariots++;
          else if (t === CANNON) blackCannons++;
          else if (t === HORSE) blackHorses++;
        }
      }

      // 动态马炮价值调整：开局棋子多利于炮（炮架多），残局棋子少利于马
      const phaseDelta = totalPieces - 18; // 正数偏开中局，负数偏残局
      const cannonAdj = (phaseDelta * 2.5) | 0;
      const horseAdj = (-phaseDelta * 2.2) | 0;
      scoreRed += (redCannons - blackCannons) * cannonAdj;
      scoreRed += (redHorses - blackHorses) * horseAdj;

      // 士象全防守加成（尤其对方仍有车时）
      if (redAdvisors === 2 && blackChariots > 0) scoreRed += 26;
      if (blackAdvisors === 2 && redChariots > 0) scoreRed -= 26;
      if (redElephants === 2) scoreRed += 18;
      if (blackElephants === 2) scoreRed -= 18;

      // 残缺防守在敌方双车或车炮面前更加危险
      if (redAdvisors === 0 && blackChariots > 0) scoreRed -= 40 * blackChariots;
      if (blackAdvisors === 0 && redChariots > 0) scoreRed += 40 * redChariots;

      // 中炮 / 空头炮评估（检查第 4 列即中路）
      const bKingSq = pos.blackKingSq;
      const rKingSq = pos.redKingSq;
      if (bKingSq >= 0 && (bKingSq % 9) === 4) {
        let between = 0;
        for (let r = ((bKingSq / 9) | 0) + 1; r <= 9; r++) {
          const p = board[r * 9 + 4];
          if (p === E.R_CANNON) {
            if (between === 0) scoreRed += 95; // 空头炮极大威胁！
            else if (between === 1) scoreRed += 22; // 镇中炮
            break;
          } else if (p !== 0) {
            between++;
            if (between > 2) break;
          }
        }
      }
      if (rKingSq >= 0 && (rKingSq % 9) === 4) {
        let between = 0;
        for (let r = ((rKingSq / 9) | 0) - 1; r >= 0; r--) {
          const p = board[r * 9 + 4];
          if (p === E.B_CANNON) {
            if (between === 0) scoreRed -= 95;
            else if (between === 1) scoreRed -= 22;
            break;
          } else if (p !== 0) {
            between++;
            if (between > 2) break;
          }
        }
      }

      return pos.side === RED ? scoreRed : -scoreRed;
    }

    // --- 置换表（固定大小开放寻址 TypedArray，零 GC 压力） ---
    const TT_SIZE = 1 << 17; // 131072 条目 (~3MB)
    const TT_MASK = TT_SIZE - 1;
    const TT_EXACT = 1;
    const TT_LOWER = 2;
    const TT_UPPER = 3;

    const ttHashHi = new Uint32Array(TT_SIZE);
    const ttHashLo = new Uint32Array(TT_SIZE);
    const ttScore = new Int32Array(TT_SIZE);
    const ttMove = new Int32Array(TT_SIZE);
    const ttDepth = new Int8Array(TT_SIZE);
    const ttFlag = new Uint8Array(TT_SIZE);

    function clearTT() {
      ttFlag.fill(0);
    }

    function ttStore(lo, hi, depth, flag, score, bestMove, ply) {
      const idx = lo & TT_MASK;
      // 替换策略：更深或空槽覆盖
      if (ttFlag[idx] !== 0 && ttDepth[idx] > depth && ttHashLo[idx] === lo && ttHashHi[idx] === hi) {
        return;
      }
      let storeScore = score;
      if (storeScore > MATE_THRESHOLD) storeScore += ply;
      else if (storeScore < -MATE_THRESHOLD) storeScore -= ply;

      ttHashLo[idx] = lo;
      ttHashHi[idx] = hi;
      ttDepth[idx] = depth;
      ttFlag[idx] = flag;
      ttScore[idx] = storeScore;
      ttMove[idx] = bestMove;
    }

    // 杀手启发与历史启发
    const MAX_PLY = 64;
    const killer1 = new Int32Array(MAX_PLY);
    const killer2 = new Int32Array(MAX_PLY);
    const historyTable = new Int32Array(BOARD_SIZE * BOARD_SIZE);

    function scoreMove(pos, move, ttBestMove, ply) {
      if (move === ttBestMove) return 2000000;
      const cap = E.moveCaptured(move);
      const from = move & 0x7F;
      const to = (move >> 7) & 0x7F;
      if (cap !== 0) {
        const attacker = E.pieceType(pos.board[from]);
        const victim = E.pieceType(cap);
        return 1000000 + MVV_VALUE[victim] * 100 - MVV_VALUE[attacker];
      }
      if (ply < MAX_PLY) {
        if (move === killer1[ply]) return 900000;
        if (move === killer2[ply]) return 850000;
      }
      return historyTable[from * 90 + to];
    }

    function pickBestMove(moves, scores, startIdx) {
      let bestIdx = startIdx;
      let bestVal = scores[startIdx];
      for (let i = startIdx + 1; i < moves.length; i++) {
        if (scores[i] > bestVal) {
          bestVal = scores[i];
          bestIdx = i;
        }
      }
      if (bestIdx !== startIdx) {
        const tm = moves[startIdx]; moves[startIdx] = moves[bestIdx]; moves[bestIdx] = tm;
        const ts = scores[startIdx]; scores[startIdx] = scores[bestIdx]; scores[bestIdx] = ts;
      }
      return moves[startIdx];
    }

    // --- 主搜索引擎上下文 ---
    function searchBestMove(pos, options) {
      const opts = options || {};
      const level = opts.level || 3;
      const preset = DIFFICULTY_PRESETS[level] || DIFFICULTY_PRESETS[3];

      const maxDepth = opts.maxDepth !== undefined ? opts.maxDepth : preset.maxDepth;
      const timeLimitMs = opts.timeMs !== undefined ? opts.timeMs : preset.timeMs;
      const useBook = opts.useBook !== undefined ? opts.useBook : preset.useBook;
      const useQuiescence = opts.useQuiescence !== undefined ? opts.useQuiescence : preset.useQuiescence;
      const useNullMove = opts.useNullMove !== undefined ? opts.useNullMove : preset.useNullMove;
      const noise = opts.noise !== undefined ? opts.noise : preset.noise;
      const blunderChance = opts.blunderChance !== undefined ? opts.blunderChance : preset.blunderChance;
      const coordHistory = opts.coordHistory || [];
      const historyHashes = opts.historyHashes || [];

      const legalRoot = E.generateLegalMoves(pos, false);
      if (legalRoot.length === 0) {
        return { move: 0, score: -MATE_SCORE, depth: 0, nodes: 0, pv: [], fromBook: false, openingName: '' };
      }

      // 1. 查询开局库
      const bookRes = queryOpeningBook(coordHistory, pos);
      if (useBook && bookRes.bookMoves.length > 0 && !opts.ignoreBook) {
        const chosen = bookRes.bookMoves[(Math.random() * bookRes.bookMoves.length) | 0];
        return {
          move: chosen,
          score: evaluate(pos),
          depth: 0,
          nodes: 1,
          pv: [chosen],
          fromBook: true,
          openingName: bookRes.openingName,
        };
      }

      // 唯一合法走法直接返回（但保留一次轻量评估供局势条使用）
      if (legalRoot.length === 1 && !opts.exactScore) {
        const u = E.makeMove(pos, legalRoot[0]);
        const sc = -evaluate(pos);
        E.unmakeMove(pos, u);
        return {
          move: legalRoot[0],
          score: sc,
          depth: 1,
          nodes: 1,
          pv: [legalRoot[0]],
          fromBook: false,
          openingName: bookRes.openingName,
        };
      }

      // 搜索状态准备
      const startTime = Date.now();
      const deadline = startTime + timeLimitMs;
      let nodes = 0;
      let aborted = false;

      killer1.fill(0);
      killer2.fill(0);
      // 衰减历史表，避免跨局溢出
      for (let i = 0; i < historyTable.length; i++) historyTable[i] >>= 2;

      // 重复局面计数集合（包含游戏历史 + 当前搜索路径）
      const repMap = new Map();
      for (let i = 0; i < historyHashes.length; i++) {
        const hk = historyHashes[i];
        repMap.set(hk, (repMap.get(hk) || 0) + 1);
      }
      const rootKey = E.hashKey(pos.hashLo, pos.hashHi);
      if (!repMap.has(rootKey)) repMap.set(rootKey, 1);

      function checkTimeout() {
        if ((nodes & 2047) === 0 && Date.now() >= deadline) {
          aborted = true;
        }
        return aborted;
      }

      // 静态搜索（只搜索吃子着法，防止水平线误判送车）
      function quiescence(alpha, beta, qPly) {
        nodes++;
        if (checkTimeout()) return 0;

        const standPat = evaluate(pos);
        if (qPly >= 8) return standPat;
        if (standPat >= beta) return beta;
        if (standPat > alpha) alpha = standPat;

        const caps = E.generatePseudoLegalMoves(pos, true);
        if (caps.length === 0) return alpha;

        const scores = new Int32Array(caps.length);
        for (let i = 0; i < caps.length; i++) {
          const cap = E.moveCaptured(caps[i]);
          const atk = E.pieceType(pos.board[caps[i] & 0x7F]);
          scores[i] = MVV_VALUE[E.pieceType(cap)] * 100 - MVV_VALUE[atk];
        }

        const mover = pos.side;
        for (let i = 0; i < caps.length; i++) {
          const m = pickBestMove(caps, scores, i);
          // Delta 剪枝：即便吃掉目标棋子也远追不上 alpha 时跳过
          const capVal = BASE_VALUE[E.pieceType(E.moveCaptured(m))];
          if (standPat + capVal + 180 < alpha && capVal < 5000) continue;

          const undo = E.makeMove(pos, m);
          if (E.isInCheck(pos, mover)) {
            E.unmakeMove(pos, undo);
            continue;
          }
          const score = -quiescence(-beta, -alpha, qPly + 1);
          E.unmakeMove(pos, undo);

          if (aborted) return 0;
          if (score >= beta) return beta;
          if (score > alpha) alpha = score;
        }
        return alpha;
      }

      function alphaBeta(depth, alpha, beta, ply, allowNull) {
        nodes++;
        if (ply > 0 && checkTimeout()) return 0;

        // 重复局面检测（避免长将犯规或优势方重复走成和棋）
        const curKey = E.hashKey(pos.hashLo, pos.hashHi);
        if (ply > 0 && (repMap.get(curKey) || 0) >= 1) {
          // 如果正在将军导致的重复，给予严厉惩罚避免长将判负
          return E.isInCheck(pos, pos.side) ? 200 : -40;
        }

        const inCheck = E.isInCheck(pos, pos.side);
        // 将军延伸（避免漏算连续将军杀）
        if (inCheck && ply < MAX_PLY - 4 && depth <= 0) {
          depth = 1;
        }

        if (depth <= 0) {
          return useQuiescence ? quiescence(alpha, beta, 0) : evaluate(pos);
        }

        const origAlpha = alpha;
        const isPV = (beta - alpha) > 1;

        // 置换表查询
        const ttIdx = pos.hashLo & TT_MASK;
        let ttBest = 0;
        if (ttFlag[ttIdx] !== 0 && ttHashLo[ttIdx] === pos.hashLo && ttHashHi[ttIdx] === pos.hashHi) {
          ttBest = ttMove[ttIdx];
          if (ttDepth[ttIdx] >= depth && !isPV && ply > 0) {
            let sc = ttScore[ttIdx];
            if (sc > MATE_THRESHOLD) sc -= ply;
            else if (sc < -MATE_THRESHOLD) sc += ply;

            const fl = ttFlag[ttIdx];
            if (fl === TT_EXACT) return sc;
            if (fl === TT_LOWER && sc >= beta) return sc;
            if (fl === TT_UPPER && sc <= alpha) return sc;
          }
        }

        // 空着裁剪 (Null-Move Pruning)
        if (useNullMove && allowNull && !inCheck && !isPV && depth >= 3 && ply > 0) {
          // 跳过一方行棋（仅翻转行棋方与哈希）
          pos.side = -pos.side;
          const origLo = pos.hashLo;
          const origHi = pos.hashHi;
          // 简单扰动避免撞哈希
          pos.hashLo = (pos.hashLo ^ 0x9E3779B9) >>> 0;
          pos.hashHi = (pos.hashHi ^ 0x85EBCA6B) >>> 0;

          const R = depth >= 6 ? 3 : 2;
          const nullScore = -alphaBeta(depth - 1 - R, -beta, -beta + 1, ply + 1, false);

          pos.side = -pos.side;
          pos.hashLo = origLo;
          pos.hashHi = origHi;

          if (aborted) return 0;
          if (nullScore >= beta && nullScore < MATE_THRESHOLD) {
            return beta;
          }
        }

        const moves = E.generatePseudoLegalMoves(pos, false);
        const scores = new Int32Array(moves.length);
        for (let i = 0; i < moves.length; i++) {
          scores[i] = scoreMove(pos, moves[i], ttBest, ply);
        }

        let bestMove = 0;
        let bestScore = -INF;
        let legalMovesPlayed = 0;
        const mover = pos.side;

        // 将当前局面加入路径重复表
        repMap.set(curKey, (repMap.get(curKey) || 0) + 1);

        for (let i = 0; i < moves.length; i++) {
          const m = pickBestMove(moves, scores, i);
          const undo = E.makeMove(pos, m);

          if (E.isInCheck(pos, mover)) {
            E.unmakeMove(pos, undo);
            continue;
          }

          legalMovesPlayed++;
          let score;

          if (legalMovesPlayed === 1) {
            score = -alphaBeta(depth - 1, -beta, -alpha, ply + 1, true);
          } else {
            // LMR 晚着缩减（对靠后的安静走法先减深试探）
            const isCapture = undo.captured !== 0;
            const givesCheck = E.isInCheck(pos, pos.side);
            let reduction = 0;
            if (depth >= 3 && legalMovesPlayed >= 4 && !inCheck && !isCapture && !givesCheck) {
              reduction = legalMovesPlayed >= 10 ? 2 : 1;
            }
            // PVS 零窗口试探
            score = -alphaBeta(depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, true);
            if (!aborted && score > alpha && reduction > 0) {
              score = -alphaBeta(depth - 1, -alpha - 1, -alpha, ply + 1, true);
            }
            if (!aborted && score > alpha && score < beta) {
              score = -alphaBeta(depth - 1, -beta, -alpha, ply + 1, true);
            }
          }

          E.unmakeMove(pos, undo);

          if (aborted) {
            const cnt = repMap.get(curKey) - 1;
            if (cnt <= 0) repMap.delete(curKey); else repMap.set(curKey, cnt);
            return 0;
          }

          if (score > bestScore) {
            bestScore = score;
            bestMove = m;
            if (score > alpha) {
              alpha = score;
              if (alpha >= beta) {
                // Beta 截断：记录杀手着法与历史分
                if (undo.captured === 0 && ply < MAX_PLY) {
                  if (killer1[ply] !== m) {
                    killer2[ply] = killer1[ply];
                    killer1[ply] = m;
                  }
                  const from = m & 0x7F;
                  const to = (m >> 7) & 0x7F;
                  historyTable[from * 90 + to] += depth * depth;
                }
                break;
              }
            }
          }
        }

        // 退出当前节点时恢复路径重复表
        const cnt = repMap.get(curKey) - 1;
        if (cnt <= 0) repMap.delete(curKey); else repMap.set(curKey, cnt);

        // 无合法走法：中国象棋绝杀与困毙均判负！
        if (legalMovesPlayed === 0) {
          return -MATE_SCORE + ply;
        }

        let flag = TT_EXACT;
        if (bestScore <= origAlpha) flag = TT_UPPER;
        else if (bestScore >= beta) flag = TT_LOWER;
        ttStore(pos.hashLo, pos.hashHi, depth, flag, bestScore, bestMove, ply);

        return bestScore;
      }

      // 迭代加深主循环（根节点记录所有合法走法分数，便于低难度可控拟人化抽样）
      let bestMoveOverall = legalRoot[0];
      let bestScoreOverall = -INF;
      let completedDepth = 0;
      let rootMoveScores = new Map();

      for (let depth = 1; depth <= maxDepth; depth++) {
        aborted = false;
        let alpha = -INF;
        const beta = INF;
        let curBestMove = 0;
        let curBestScore = -INF;

        // 根节点排序：上一层最优着法排最前
        const ordered = legalRoot.slice();
        const rootScores = new Int32Array(ordered.length);
        for (let i = 0; i < ordered.length; i++) {
          rootScores[i] = scoreMove(pos, ordered[i], bestMoveOverall, 0);
        }

        const iterScores = new Map();
        for (let i = 0; i < ordered.length; i++) {
          const m = pickBestMove(ordered, rootScores, i);
          const undo = E.makeMove(pos, m);

          let score;
          if (i === 0) {
            score = -alphaBeta(depth - 1, -beta, -alpha, 1, true);
          } else {
            // 为低难度保留次优着真实评估（当 noise > 0 且 depth === maxDepth 时用稍宽窗口）
            if (noise > 0 && depth === maxDepth) {
              const wideAlpha = Math.max(-INF, alpha - noise - 100);
              score = -alphaBeta(depth - 1, -beta, -wideAlpha, 1, true);
            } else {
              score = -alphaBeta(depth - 1, -alpha - 1, -alpha, 1, true);
              if (!aborted && score > alpha) {
                score = -alphaBeta(depth - 1, -beta, -alpha, 1, true);
              }
            }
          }

          E.unmakeMove(pos, undo);

          if (aborted) break;

          iterScores.set(m, score);
          if (score > curBestScore) {
            curBestScore = score;
            curBestMove = m;
            if (score > alpha) alpha = score;
          }
        }

        if (!aborted && curBestMove !== 0) {
          bestMoveOverall = curBestMove;
          bestScoreOverall = curBestScore;
          completedDepth = depth;
          rootMoveScores = iterScores;

          // 已找到必杀棋则提前结束，不必浪费时间
          if (bestScoreOverall > MATE_THRESHOLD || bestScoreOverall < -MATE_THRESHOLD) {
            break;
          }
        } else {
          break;
        }

        // 时间已经用掉超过 55%，下一层很可能超时，直接停止
        if (Date.now() - startTime > timeLimitMs * 0.55) {
          break;
        }
      }

      // 低难度可控拟人化波动（确保绝不送绝杀，但给新手留出可乘之机）
      if ((noise > 0 || blunderChance > 0) && bestScoreOverall < MATE_THRESHOLD && rootMoveScores.size > 1) {
        const candidates = [];
        const tolerance = (Math.random() < blunderChance) ? (noise * 2.4) : noise;
        rootMoveScores.forEach((sc, mv) => {
          if (sc >= bestScoreOverall - tolerance && sc > -MATE_THRESHOLD) {
            candidates.push({ mv, sc });
          }
        });
        if (candidates.length > 1) {
          // 轻微偏好高分着法
          candidates.sort((a, b) => b.sc - a.sc);
          const pickPool = candidates.slice(0, Math.min(4, candidates.length));
          const picked = pickPool[(Math.random() * pickPool.length) | 0];
          bestMoveOverall = picked.mv;
          bestScoreOverall = picked.sc;
        }
      }

      // 提取主变例 PV（从置换表读取后续几步）
      const pv = [];
      const pvClone = E.clonePosition(pos);
      const pvSeen = new Set();
      for (let step = 0; step < 6; step++) {
        const key = E.hashKey(pvClone.hashLo, pvClone.hashHi);
        if (pvSeen.has(key)) break;
        pvSeen.add(key);

        let mv = step === 0 ? bestMoveOverall : 0;
        if (step > 0) {
          const idx = pvClone.hashLo & TT_MASK;
          if (ttFlag[idx] !== 0 && ttHashLo[idx] === pvClone.hashLo && ttHashHi[idx] === pvClone.hashHi) {
            mv = ttMove[idx];
          }
        }
        if (!mv) break;
        const legal = E.generateLegalMoves(pvClone, false);
        if (legal.indexOf(mv) === -1) break;
        pv.push(mv);
        E.makeMove(pvClone, mv);
      }

      return {
        move: bestMoveOverall,
        score: bestScoreOverall,
        depth: completedDepth,
        nodes,
        pv,
        elapsedMs: Date.now() - startTime,
        fromBook: false,
        openingName: bookRes.openingName,
      };
    }

    // --- 军师支招中文战理解说（针对「只知道规则」的老大特别优化！） ---
    function explainMove(pos, move, searchResult) {
      if (!move) return '当前无合法走法。';
      const chinese = E.moveToChinese(pos, move);
      const from = move & 0x7F;
      const to = (move >> 7) & 0x7F;
      const piece = pos.board[from];
      const captured = pos.board[to];
      const side = pos.side;
      const type = E.pieceType(piece);
      const pieceName = E.NOTATION_PIECE_NAMES[piece];

      const beforeAttacked = E.isSquareAttackedBy(pos, from, -side);
      const targetDefended = captured !== 0 ? E.isSquareAttackedBy(pos, to, -side) : false;

      const clone = E.clonePosition(pos);
      E.makeMove(clone, move);
      const statusAfter = E.getGameStatus(clone);
      const givesCheck = statusAfter.inCheck;

      const reasons = [];

      if (statusAfter.over && statusAfter.winner === side) {
        return `${chinese} — 一招${statusAfter.reasonText}！直接锁定胜局！`;
      }

      if (searchResult && searchResult.score > MATE_THRESHOLD) {
        const pliesToMate = MATE_SCORE - searchResult.score;
        const fullSteps = Math.max(1, Math.ceil(pliesToMate / 2));
        reasons.push(`已形成 ${fullSteps} 步内必杀攻势`);
      }

      if (searchResult && searchResult.fromBook && searchResult.openingName) {
        reasons.push(`走出经典「${searchResult.openingName}」正着，稳健布局`);
      }

      if (givesCheck) {
        reasons.push('先手将军，打乱对方部署');
      }

      if (captured !== 0) {
        const capName = E.NOTATION_PIECE_NAMES[captured];
        if (!targetDefended) {
          reasons.push(`白吃对方无根「${capName}」，净赚子力`);
        } else if (BASE_VALUE[E.pieceType(captured)] > BASE_VALUE[type]) {
          reasons.push(`以小换大吃掉对方「${capName}」`);
        } else {
          reasons.push(`吃掉对方「${capName}」简化局势或抢占先手`);
        }
      }

      if (beforeAttacked && captured === 0) {
        reasons.push(`及时撤离受攻击的「${pieceName}」，化险为夷`);
      }

      if (reasons.length === 0) {
        const fr = (from / 9) | 0, fc = from % 9;
        const tr = (to / 9) | 0, tc = to % 9;
        if (type === CANNON && tc === 4 && fc !== 4) {
          reasons.push('架起当头中炮，直指对方中路薄弱处');
        } else if (type === CHARIOT) {
          reasons.push('出动强子大车，抢占开放要道与肋线');
        } else if (type === HORSE) {
          reasons.push('跳马盘活子力，控制中腹与河口要点');
        } else if (type === PAWN) {
          const crossedNow = side === RED ? (fr >= 5 && tr <= 4) : (fr <= 4 && tr >= 5);
          reasons.push(crossedNow ? '挺兵过河，战斗力大幅跃升' : '推进兵卒，开辟马路并压缩敌方空间');
        } else if (type === ADVISOR || type === ELEPHANT) {
          reasons.push('补强士象防线，稳固己方九宫安全');
        } else if (type === KING) {
          reasons.push('调整将帅位置，避开敌方攻杀线路或借力助攻');
        } else {
          reasons.push('调兵遣将，改善全盘阵型与子力协同');
        }
      }

      return `${chinese} — ${reasons.slice(0, 2).join('，')}。`;
    }

    return {
      DIFFICULTY_PRESETS,
      MATE_SCORE,
      MATE_THRESHOLD,
      BASE_VALUE,
      OPENING_LINES,
      evaluate,
      clearTT,
      queryOpeningBook,
      searchBestMove,
      explainMove,
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createXiangqiAI };
  } else {
    root.createXiangqiAI = createXiangqiAI;
    if (root.XiangqiEngine) {
      root.XiangqiAI = createXiangqiAI(root.XiangqiEngine);
    }
  }
})(typeof self !== 'undefined' ? self : this);
