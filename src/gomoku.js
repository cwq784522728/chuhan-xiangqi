/**
 * 弈境棋院 · 五子棋完整引擎、AI、Canvas 棋盘与好友联机控制器 (Gomoku)
 * ---------------------------------------------------------------------
 * 兼容：浏览器 (file:// / http:// / https://) 与 Node.js 自动化测试
 * 特性：
 * - 标准 15×15 棋盘，支持「自由五子棋」与「黑棋禁手（三三/四四/长连）」切换
 * - 棋型识别 + 必杀/必防拦截 + 候选剪枝 Alpha-Beta 搜索（3 档棋力）
 * - 花梨古木 / 水墨宣纸 / 夜幕沉香三套主题 + 3D 玉石云子渲染 + 获胜五连金线
 * - 完整好友远程联机（6位房间号、?room= 微信邀请链接、实时落子、协商悔棋/求和/换先重开、快捷喊话）
 */
(function (root) {
  'use strict';

  const SIZE = 15;
  const CELLS = SIZE * SIZE;
  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = -1;
  const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
  const COL_LABELS = 'ABCDEFGHIJKLMNO';
  const STAR_POINTS = [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]];

  function inBounds(r, c) {
    return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
  }

  function rcToIdx(r, c) { return r * SIZE + c; }
  function idxToRC(idx) { return { r: (idx / SIZE) | 0, c: idx % SIZE }; }
  function rcToCoord(r, c) { return COL_LABELS[c] + String(SIZE - r); }
  function coordToRC(coord) {
    if (!coord || coord.length < 2) return null;
    const c = COL_LABELS.indexOf(coord[0].toUpperCase());
    const rowNum = parseInt(coord.slice(1), 10);
    const r = SIZE - rowNum;
    if (c < 0 || !inBounds(r, c)) return null;
    return { r, c };
  }

  // ==================== 1. 五子棋规则引擎 ====================
  const GomokuEngine = {
    SIZE, CELLS, EMPTY, BLACK, WHITE, DIRS, COL_LABELS, STAR_POINTS,
    inBounds, rcToIdx, idxToRC, rcToCoord, coordToRC,

    createBoard() {
      return new Int8Array(CELLS);
    },

    // 检查 (r, c) 落子后是否连成五子（返回获胜连线坐标数组或 null）
    checkWin(board, r, c, side, renjuForbidden) {
      for (let d = 0; d < 4; d++) {
        const dr = DIRS[d][0], dc = DIRS[d][1];
        const line = [{ r, c }];
        let nr = r + dr, nc = c + dc;
        while (inBounds(nr, nc) && board[nr * SIZE + nc] === side) {
          line.push({ r: nr, c: nc });
          nr += dr; nc += dc;
        }
        nr = r - dr; nc = c - dc;
        while (inBounds(nr, nc) && board[nr * SIZE + nc] === side) {
          line.unshift({ r: nr, c: nc });
          nr -= dr; nc -= dc;
        }
        if (renjuForbidden && side === BLACK) {
          if (line.length === 5) return line;
        } else {
          if (line.length >= 5) return line;
        }
      }
      return null;
    },

    // 判断某一条方向线在 (r, c) 放入黑子后，能形成多少个五连点（用于精确判定活四/冲四/长连）
    _analyzeBlackLine(board, r, c, dr, dc) {
      // 提取以 (r, c) 为中心、前后各 5 格的 11 格窗口（越界视为白子阻挡）
      let count = 1;
      let nr = r + dr, nc = c + dc;
      while (inBounds(nr, nc) && board[nr * SIZE + nc] === BLACK) { count++; nr += dr; nc += dc; }
      nr = r - dr; nc = c - dc;
      while (inBounds(nr, nc) && board[nr * SIZE + nc] === BLACK) { count++; nr -= dr; nc -= dc; }

      if (count === 5) return { exactFive: true, overline: false, fours: 0, openThree: false };
      if (count > 5) return { exactFive: false, overline: true, fours: 0, openThree: false };

      // 检查该轴线上前后 4 格内的空位：放黑子能否形成精确五连（形成 1 个冲四点或 2 个活四点）
      let fiveMakers = 0;
      const empties = [];
      for (let step = -4; step <= 4; step++) {
        if (step === 0) continue;
        const er = r + dr * step, ec = c + dc * step;
        if (!inBounds(er, ec)) continue;
        const idx = er * SIZE + ec;
        if (board[idx] !== EMPTY) continue;
        empties.push({ r: er, c: ec, idx });
        board[idx] = BLACK;
        // 检查该轴是否恰好连成 5 子
        let cnt = 1;
        let tr = er + dr, tc = ec + dc;
        while (inBounds(tr, tc) && board[tr * SIZE + tc] === BLACK) { cnt++; tr += dr; tc += dc; }
        tr = er - dr; tc = ec - dc;
        while (inBounds(tr, tc) && board[tr * SIZE + tc] === BLACK) { cnt++; tr -= dr; tc -= dc; }
        board[idx] = EMPTY;
        if (cnt === 5) fiveMakers++;
      }

      if (fiveMakers >= 2) {
        // 活四或同轴双冲四（如 X_X_X 补中 -> 两个五连点，若为分离双冲四本身即四四！）
        // 区分标准活四（连续 4 子两端皆空）与同轴双冲四
        const isStraightOpenFour = (count === 4);
        return { exactFive: false, overline: false, fours: isStraightOpenFour ? 1 : 2, openThree: false };
      }
      if (fiveMakers === 1) {
        return { exactFive: false, overline: false, fours: 1, openThree: false };
      }

      // 检查是否为真活三：在同轴某个空位再补一黑子，能变成两端皆空的标准活四（且该点自身不是长连）
      let openThree = false;
      for (let i = 0; i < empties.length; i++) {
        const e = empties[i];
        board[e.idx] = BLACK;
        // 检验该轴是否形成连续 4 子且两端均为空（且不构成 5 或 6）
        let run = 1;
        let fr = e.r + dr, fc = e.c + dc;
        while (inBounds(fr, fc) && board[fr * SIZE + fc] === BLACK) { run++; fr += dr; fc += dc; }
        const end1Open = inBounds(fr, fc) && board[fr * SIZE + fc] === EMPTY;
        let br = e.r - dr, bc = e.c - dc;
        while (inBounds(br, bc) && board[br * SIZE + bc] === BLACK) { run++; br -= dr; bc -= dc; }
        const end2Open = inBounds(br, bc) && board[br * SIZE + bc] === EMPTY;

        // 还须确保两端再往外 1 格不是黑子（否则成四后两端一补变成 6 长连，不是真活四！）
        let end1MakesFive = false;
        if (end1Open) {
          const fr2 = fr + dr, fc2 = fc + dc;
          end1MakesFive = !(inBounds(fr2, fc2) && board[fr2 * SIZE + fc2] === BLACK);
        }
        let end2MakesFive = false;
        if (end2Open) {
          const br2 = br - dr, bc2 = bc - dc;
          end2MakesFive = !(inBounds(br2, bc2) && board[br2 * SIZE + bc2] === BLACK);
        }

        board[e.idx] = EMPTY;
        if (run === 4 && end1MakesFive && end2MakesFive) {
          openThree = true;
          break;
        }
      }

      return { exactFive: false, overline: false, fours: 0, openThree };
    },

    // 黑棋禁手判断（连珠规则：五连优先；长连、四四、三三判禁）
    isForbiddenBlackMove(board, r, c) {
      const idx = r * SIZE + c;
      if (board[idx] !== EMPTY) return null;
      board[idx] = BLACK;

      let overline = false;
      let exactFive = false;
      let totalFours = 0;
      let totalOpenThrees = 0;

      for (let d = 0; d < 4; d++) {
        const info = this._analyzeBlackLine(board, r, c, DIRS[d][0], DIRS[d][1]);
        if (info.exactFive) exactFive = true;
        if (info.overline) overline = true;
        totalFours += info.fours;
        if (info.openThree) totalOpenThrees++;
      }

      board[idx] = EMPTY;

      if (exactFive) return null; // 恰好五连优先生效，不判禁手
      if (overline) return '长连禁手（超过五子）';
      if (totalFours >= 2) return '四四禁手';
      if (totalOpenThrees >= 2) return '三三禁手';
      return null;
    },

    isBoardFull(board) {
      for (let i = 0; i < CELLS; i++) if (board[i] === EMPTY) return false;
      return true;
    },
  };

  // ==================== 2. 五子棋战术 AI 引擎 ====================
  const GomokuAI = {
    DIFFICULTIES: {
      1: { name: '入门棋童', desc: '轻松休闲，懂得基本攻防，适合放松热身', depth: 1, candLimit: 10, noise: 180 },
      2: { name: '茶馆棋手', desc: '攻守平衡，会抓活三与冲四，颇有趣味', depth: 2, candLimit: 12, noise: 25 },
      3: { name: '连珠名手', desc: '深算杀招与双活三/冲四组合，步步惊心', depth: 4, candLimit: 12, noise: 0 },
    },

    // 评估单个棋型分数（连续子数 + 两端开放数）
    _patternScore(count, openEnds) {
      if (count >= 5) return 1000000;
      if (openEnds === 0) return 0;
      if (count === 4) return openEnds === 2 ? 120000 : 14000;
      if (count === 3) return openEnds === 2 ? 11500 : 1200;
      if (count === 2) return openEnds === 2 ? 950 : 140;
      if (count === 1) return openEnds === 2 ? 55 : 12;
      return 0;
    },

    // 快速点位局部评分（用于候选排序与快速攻防威胁识别）
    scorePoint(board, r, c, side) {
      const idx = r * SIZE + c;
      board[idx] = side;
      let total = 0;
      let openThrees = 0;
      let fours = 0;

      for (let d = 0; d < 4; d++) {
        const dr = DIRS[d][0], dc = DIRS[d][1];
        let cnt = 1;
        let r1 = r + dr, c1 = c + dc;
        while (inBounds(r1, c1) && board[r1 * SIZE + c1] === side) { cnt++; r1 += dr; c1 += dc; }
        let open1 = inBounds(r1, c1) && board[r1 * SIZE + c1] === EMPTY ? 1 : 0;

        let r2 = r - dr, c2 = c - dc;
        while (inBounds(r2, c2) && board[r2 * SIZE + c2] === side) { cnt++; r2 -= dr; c2 -= dc; }
        let open2 = inBounds(r2, c2) && board[r2 * SIZE + c2] === EMPTY ? 1 : 0;

        // 检测跳活三/跳冲四（空一格后还有同色子）
        let jump1 = 0, jump2 = 0;
        if (open1) {
          let jr = r1 + dr, jc = c1 + dc;
          while (inBounds(jr, jc) && board[jr * SIZE + jc] === side) { jump1++; jr += dr; jc += dc; }
        }
        if (open2) {
          let jr = r2 - dr, jc = c2 - dc;
          while (inBounds(jr, jc) && board[jr * SIZE + jc] === side) { jump2++; jr -= dr; jc -= dc; }
        }

        const openEnds = open1 + open2;
        let lineSc = this._patternScore(cnt, openEnds);

        // 跳冲四 / 跳活三加分
        const bestJump = Math.max(jump1, jump2);
        if (cnt + bestJump >= 4 && cnt < 5) {
          lineSc = Math.max(lineSc, 13000);
          fours++;
        } else if (cnt + bestJump === 3 && openEnds === 2) {
          lineSc = Math.max(lineSc, 7800);
          openThrees++;
        } else {
          if (cnt === 4 && openEnds >= 1) fours++;
          else if (cnt === 3 && openEnds === 2) openThrees++;
        }

        total += lineSc;
      }

      board[idx] = EMPTY;

      // 组合杀招极大加权（双四、四三、双活三）
      if (fours >= 2) total += 95000;
      else if (fours >= 1 && openThrees >= 1) total += 85000;
      else if (openThrees >= 2) total += 48000;

      // 天元中心倾向微调
      const distCenter = Math.abs(r - 7) + Math.abs(c - 7);
      total += (14 - distCenter) * 4;
      return total;
    },

    // 全盘静态评估（正数利于 side）
    evaluateBoard(board, side) {
      let scoreMy = 0;
      let scoreOpp = 0;
      const opp = -side;

      const evalLineList = (startR, startC, dr, dc) => {
        let r = startR, c = startC;
        while (inBounds(r, c)) {
          const p = board[r * SIZE + c];
          if (p === EMPTY) { r += dr; c += dc; continue; }

          const prevR = r - dr, prevC = c - dc;
          const openStart = inBounds(prevR, prevC) && board[prevR * SIZE + prevC] === EMPTY ? 1 : 0;

          let cnt = 0;
          while (inBounds(r, c) && board[r * SIZE + c] === p) {
            cnt++;
            r += dr; c += dc;
          }
          const openEnd = inBounds(r, c) && board[r * SIZE + c] === EMPTY ? 1 : 0;
          const sc = this._patternScore(cnt, openStart + openEnd);
          if (p === side) scoreMy += sc;
          else if (p === opp) scoreOpp += sc;
        }
      };

      for (let i = 0; i < SIZE; i++) {
        evalLineList(i, 0, 0, 1); // 行
        evalLineList(0, i, 1, 0); // 列
      }
      for (let i = 0; i < SIZE; i++) {
        evalLineList(i, 0, 1, 1);
        if (i > 0) evalLineList(0, i, 1, 1);
        evalLineList(i, SIZE - 1, 1, -1);
        if (i > 0) evalLineList(0, SIZE - 1 - i, 1, -1);
      }

      // 防守略微加权，防止忽视对手活三/冲四
      return scoreMy - scoreOpp * 1.12;
    },

    // 生成候选落点（已有棋子周围 2 格内空位，按攻防联合启发排序）
    getCandidates(board, side, renjuForbidden, limit) {
      let hasStone = false;
      const marked = new Uint8Array(CELLS);
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          if (board[r * SIZE + c] !== EMPTY) {
            hasStone = true;
            for (let dr = -2; dr <= 2; dr++) {
              for (let dc = -2; dc <= 2; dc++) {
                const nr = r + dr, nc = c + dc;
                if (inBounds(nr, nc) && board[nr * SIZE + nc] === EMPTY) {
                  marked[nr * SIZE + nc] = 1;
                }
              }
            }
          }
        }
      }

      if (!hasStone) return [{ r: 7, c: 7, score: 100 }];

      const cands = [];
      for (let idx = 0; idx < CELLS; idx++) {
        if (!marked[idx]) continue;
        const r = (idx / SIZE) | 0, c = idx % SIZE;
        if (renjuForbidden && side === BLACK && GomokuEngine.isForbiddenBlackMove(board, r, c)) {
          continue;
        }
        const atk = this.scorePoint(board, r, c, side);
        const def = this.scorePoint(board, r, c, -side);
        cands.push({ r, c, atk, def, score: atk * 1.06 + def });
      }

      cands.sort((a, b) => b.score - a.score);
      return cands.slice(0, limit || 14);
    },

    findBestMove(board, side, options) {
      const opts = options || {};
      const level = opts.level || 2;
      const preset = this.DIFFICULTIES[level] || this.DIFFICULTIES[2];
      const renju = !!opts.renjuForbidden;
      const maxDepth = opts.depth !== undefined ? opts.depth : preset.depth;
      const candLimit = preset.candLimit;
      const noise = opts.noNoise ? 0 : preset.noise;

      const cands = this.getCandidates(board, side, renju, candLimit);
      if (cands.length === 0) return null;
      if (cands.length === 1) return { r: cands[0].r, c: cands[0].c, reason: '开局抢占天元中心要位。' };

      // 1. 必胜一步直接下
      for (let i = 0; i < cands.length; i++) {
        const m = cands[i];
        board[m.r * SIZE + m.c] = side;
        const win = GomokuEngine.checkWin(board, m.r, m.c, side, renju);
        board[m.r * SIZE + m.c] = EMPTY;
        if (win) return { r: m.r, c: m.c, reason: '一子成五，直接锁定胜局！' };
      }

      // 2. 对手一步必杀必须立刻封堵
      for (let i = 0; i < cands.length; i++) {
        const m = cands[i];
        board[m.r * SIZE + m.c] = -side;
        const oppWin = GomokuEngine.checkWin(board, m.r, m.c, -side, renju);
        board[m.r * SIZE + m.c] = EMPTY;
        if (oppWin) return { r: m.r, c: m.c, reason: '必须立刻封堵对手冲四绝杀点！' };
      }

      // 3. 己方直接形成活四必胜
      if (cands[0].atk >= 110000) {
        return { r: cands[0].r, c: cands[0].c, reason: '走出双端活四，下步必杀！' };
      }

      const startTime = Date.now();
      const timeLimit = level >= 3 ? 650 : 280;
      let aborted = false;

      const alphaBeta = (depth, alpha, beta, curSide) => {
        if (Date.now() - startTime > timeLimit) { aborted = true; return 0; }
        if (depth <= 0) return this.evaluateBoard(board, curSide);

        const list = this.getCandidates(board, curSide, renju, depth >= 3 ? 10 : 8);
        if (list.length === 0) return 0;

        let best = -9999999;
        for (let i = 0; i < list.length; i++) {
          const mv = list[i];
          const idx = mv.r * SIZE + mv.c;
          board[idx] = curSide;
          let sc;
          if (GomokuEngine.checkWin(board, mv.r, mv.c, curSide, renju)) {
            sc = 900000 + depth * 1000;
          } else {
            sc = -alphaBeta(depth - 1, -beta, -alpha, -curSide);
          }
          board[idx] = EMPTY;
          if (aborted) return 0;
          if (sc > best) best = sc;
          if (sc > alpha) alpha = sc;
          if (alpha >= beta) break;
        }
        return best;
      };

      const scored = [];
      let bestMove = cands[0];
      let bestScore = -9999999;

      for (let i = 0; i < cands.length; i++) {
        const mv = cands[i];
        const idx = mv.r * SIZE + mv.c;
        board[idx] = side;
        let sc;
        if (maxDepth <= 1) {
          sc = this.evaluateBoard(board, side) + mv.atk * 0.25 + mv.def * 0.2;
        } else {
          sc = -alphaBeta(maxDepth - 1, -9999999, 9999999, -side);
        }
        board[idx] = EMPTY;
        if (aborted) break;

        scored.push({ mv, sc });
        if (sc > bestScore) {
          bestScore = sc;
          bestMove = mv;
        }
      }

      if (noise > 0 && scored.length > 1 && bestScore < 50000) {
        const pool = scored.filter((x) => x.sc >= bestScore - noise).slice(0, 3);
        if (pool.length > 1) {
          bestMove = pool[(Math.random() * pool.length) | 0].mv;
        }
      }

      let reason = '抢占攻守兼备的棋型要点。';
      if (bestMove.atk >= 45000) reason = '形成双活三或四三杀势，极具威胁！';
      else if (bestMove.def >= 45000) reason = '化解对手双活三/活四致命攻势。';
      else if (bestMove.atk >= 10000) reason = '先手活三/冲四展开攻势，掌握主动。';
      else if (bestMove.def >= 10000) reason = '及时拦住对手活三，稳固防线。';

      return { r: bestMove.r, c: bestMove.c, score: bestScore, reason };
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { GomokuEngine, GomokuAI };
    return;
  }

  // ==================== 3. 浏览器渲染与交互控制器 ====================
  const BOARD_THEMES = {
    wood: { frame: '#5b3016', bg1: '#e6be82', bg2: '#d5a15c', line: '#4c2712', grain: 'rgba(110,56,18,0.075)', coord: 'rgba(84,42,18,0.68)' },
    ink:  { frame: '#3a4148', bg1: '#f4efe2', bg2: '#e7dec9', line: '#2c3138', grain: 'rgba(60,68,76,0.045)', coord: 'rgba(58,66,76,0.68)' },
    night:{ frame: '#1e1813', bg1: '#2e241c', bg2: '#221a14', line: '#b59264', grain: 'rgba(255,214,158,0.035)', coord: 'rgba(202,168,118,0.65)' },
  };

  class GomokuApp {
    constructor() {
      this.E = GomokuEngine;
      this.AI = GomokuAI;
      this.sound = new root.XiangqiSound();
      this.Online = root.XiangqiOnline || null;

      const prefs = this._loadJSON('gomoku_prefs_v1', {});
      this.theme = (root.BoardHubTheme ? root.BoardHubTheme.get(prefs.theme || 'wood') : (prefs.theme || 'wood'));
      this.soundEnabled = prefs.soundEnabled !== false;
      this.aiLevel = prefs.aiLevel || 2;
      this.humanSide = prefs.humanSide === WHITE ? WHITE : BLACK;
      this.renjuForbidden = !!prefs.renjuForbidden;
      this.onlineNickname = prefs.onlineNickname || '';

      this.mode = 'ai'; // 'ai' | 'online' | 'pvp'
      this.board = this.E.createBoard();
      this.turn = BLACK;
      this.history = []; // [{ r, c, side, coord }]
      this.winLine = null;
      this.hintPoint = null;
      this.hoverRC = null;
      this.gameOver = false;
      this.aiThinking = false;

      // 联机状态
      this.onlineHostPrefSide = BLACK;
      this.onlineInRoom = false;
      this.onlineRole = '';
      this.onlineMySide = 0;
      this.onlineHostId = '';
      this.onlineHostName = '';
      this.onlineHostSide = BLACK;
      this.onlineGuestId = '';
      this.onlineGuestName = '';
      this.onlinePeerConnected = false;
      this.onlineRound = 1;
      this.onlinePendingReq = null;
      this.onlineHelloTimer = null;
      this.onlineHbTimer = null;
      this.onlineGuestHasExplicitSv = false;
      this.onlineGuestTriedServers = new Set();

      this.onlineClient = this.Online ? new this.Online.XiangqiOnlineClient({
        topicPrefix: 'chuhan-gomoku-v1/room/',
        onStatusChange: (st, note) => this._onOnlineStatus(st, note),
        onMessage: (msg) => this._onOnlineMessage(msg),
        onError: (e) => this.setCoach('联机提示：' + e),
      }) : null;

      this._cacheDom();
      this.ctx = this.dom.canvas.getContext('2d');
      this.bgCanvas = document.createElement('canvas');
      this.bgDirty = true;

      this._bindUI();
      this._applyPrefs();
      this._renderQuickChat();
      this._resizeCanvas();

      const urlRoom = this._getRoomFromUrl();
      if (urlRoom.room && this.onlineClient) {
        this.switchMode('online');
        this.dom.onlineRoomInput.value = urlRoom.room;
        this.joinOnlineRoom(urlRoom.room, urlRoom.sv, urlRoom.hasSv);
      } else {
        this.startNewGame(true);
      }

      window.addEventListener('resize', () => this._resizeCanvas());
    }

    _cacheDom() {
      const $ = (id) => document.getElementById(id);
      this.dom = {
        canvas: $('board-canvas'),
        stampBadge: $('stamp-badge'),
        gameoverCard: $('gameover-card'),
        gameoverTitle: $('gameover-title'),
        gameoverDesc: $('gameover-desc'),
        btnGameoverPrimary: $('btn-gameover-primary'),
        btnGameoverClose: $('btn-gameover-close'),

        stripTop: $('strip-top'), badgeTop: $('badge-top'), nameTop: $('name-top'), turnTop: $('turn-top'),
        stripBottom: $('strip-bottom'), badgeBottom: $('badge-bottom'), nameBottom: $('name-bottom'), turnBottom: $('turn-bottom'),

        cardAiSettings: $('card-ai-settings'),
        cardOnlinePanel: $('card-online-panel'),
        cardPvpPanel: $('card-pvp-panel'),
        navOnlineDot: $('nav-online-dot'),

        diffGrid: $('diff-grid'), diffDesc: $('diff-desc'),
        sidePicker: $('side-picker'), rulePicker: $('rule-picker'), pvpRulePicker: $('pvp-rule-picker'),

        onlineLobby: $('online-lobby'), onlineRoomBox: $('online-room-box'),
        onlineNickname: $('online-nickname'), onlineHostSide: $('online-host-side'),
        onlineRoomInput: $('online-room-input'), btnOnlineCreate: $('btn-online-create'),
        btnOnlineJoin: $('btn-online-join'), onlineCodeDisplay: $('online-code-display'),
        onlineStatusPill: $('online-status-pill'), btnOnlineCopy: $('btn-online-copy'),
        btnOnlineLeave: $('btn-online-leave'), onlineReqBar: $('online-req-bar'),
        onlineReqText: $('online-req-text'), btnReqAccept: $('btn-req-accept'),
        btnReqReject: $('btn-req-reject'), onlineQuickChat: $('online-quick-chat'),

        coachText: $('coach-text'), moveList: $('move-list'), moveCountLabel: $('move-count-label'),
        btnSound: $('btn-sound'), btnRules: $('btn-rules'),
        btnHint: $('btn-hint'), btnUndo: $('btn-undo'), btnNew: $('btn-new'), btnResign: $('btn-resign'),
      };
    }

    _bindUI() {
      document.querySelectorAll('.mode-tab').forEach((b) => {
        b.addEventListener('click', () => { if (b.dataset.mode !== this.mode) this.switchMode(b.dataset.mode); });
      });
      document.querySelectorAll('.theme-btn').forEach((b) => {
        b.addEventListener('click', () => this.setTheme(b.dataset.theme));
      });
      this.dom.btnSound.addEventListener('click', () => {
        this.soundEnabled = !this.soundEnabled;
        this.sound.setEnabled(this.soundEnabled);
        this._updateSoundBtn();
        this._savePrefs();
        if (this.soundEnabled) this.sound.playMove();
      });
      this.dom.btnRules.addEventListener('click', () => document.getElementById('rules-modal').classList.add('open'));
      document.querySelectorAll('[data-close]').forEach((b) => {
        b.addEventListener('click', () => document.getElementById(b.dataset.close).classList.remove('open'));
      });
      document.querySelectorAll('.modal-backdrop').forEach((bg) => {
        bg.addEventListener('click', (e) => { if (e.target === bg) bg.classList.remove('open'); });
      });

      this.dom.diffGrid.querySelectorAll('.diff-btn').forEach((b) => {
        b.addEventListener('click', () => {
          this.aiLevel = parseInt(b.dataset.level, 10) || 2;
          this._savePrefs();
          this._updateDiffUI();
          this._updateStrips();
        });
      });

      this.dom.sidePicker.querySelectorAll('.pill-opt').forEach((b) => {
        b.addEventListener('click', () => {
          const s = parseInt(b.dataset.side, 10);
          if (s === this.humanSide) return;
          this.humanSide = s;
          this._savePrefs();
          this._updateSideUI();
          this.startNewGame();
        });
      });

      const bindRulePicker = (el) => {
        el.querySelectorAll('.pill-opt').forEach((b) => {
          b.addEventListener('click', () => {
            this.renjuForbidden = b.dataset.renju === '1';
            this._savePrefs();
            this._updateRuleUI();
            this.render();
            this.setCoach(this.renjuForbidden ? '已开启专业「黑棋禁手」：黑方禁止三三、四四与长连。' : '已切换「自由五子棋」：任意一方连成五子即胜！');
          });
        });
      };
      bindRulePicker(this.dom.rulePicker);
      bindRulePicker(this.dom.pvpRulePicker);

      // Canvas 交互
      const getRC = (ev) => {
        const rect = this.dom.canvas.getBoundingClientRect();
        const x = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
        const y = (ev.touches ? ev.touches[0].clientY : ev.clientY) - rect.top;
        const c = Math.round((x - this.pad) / this.cell);
        const r = Math.round((y - this.pad) / this.cell);
        if (!inBounds(r, c)) return null;
        if (Math.hypot(x - (this.pad + c * this.cell), y - (this.pad + r * this.cell)) > this.cell * 0.48) return null;
        return { r, c };
      };
      this.dom.canvas.addEventListener('pointerdown', (ev) => {
        if (ev.button && ev.button !== 0) return;
        const rc = getRC(ev);
        if (rc) this.handleClick(rc.r, rc.c);
      });
      this.dom.canvas.addEventListener('pointermove', (ev) => {
        const rc = getRC(ev);
        const changed = (!!rc !== !!this.hoverRC) || (rc && this.hoverRC && (rc.r !== this.hoverRC.r || rc.c !== this.hoverRC.c));
        if (changed) {
          this.hoverRC = rc;
          this.dom.canvas.style.cursor = rc ? 'pointer' : 'default';
          this.render();
        }
      });
      this.dom.canvas.addEventListener('pointerleave', () => { this.hoverRC = null; this.render(); });

      // 主操作按钮
      this.dom.btnHint.addEventListener('click', () => this.requestHint());
      this.dom.btnUndo.addEventListener('click', () => {
        if (this.mode === 'online') this.requestOnlineUndo();
        else this.undoMove();
      });
      this.dom.btnNew.addEventListener('click', () => {
        if (this.mode === 'online') {
          if (this.gameOver) this.requestOnlineRematch();
          else this.requestOnlineDraw();
        } else {
          this.startNewGame();
        }
      });
      this.dom.btnResign.addEventListener('click', () => this.resignGame());
      this.dom.btnGameoverClose.addEventListener('click', () => this.dom.gameoverCard.classList.remove('visible'));
      this.dom.btnGameoverPrimary.addEventListener('click', () => {
        this.dom.gameoverCard.classList.remove('visible');
        if (this.mode === 'online') this.requestOnlineRematch();
        else this.startNewGame();
      });

      // 联机大厅与房间按钮
      this.dom.onlineNickname.value = this.onlineNickname;
      this.dom.onlineNickname.addEventListener('change', () => {
        this.onlineNickname = this.dom.onlineNickname.value.trim().slice(0, 10);
        this._savePrefs();
      });
      this.dom.onlineHostSide.querySelectorAll('.pill-opt').forEach((b) => {
        b.addEventListener('click', () => {
          this.onlineHostPrefSide = parseInt(b.dataset.side, 10) || BLACK;
          this.dom.onlineHostSide.querySelectorAll('.pill-opt').forEach((x) => x.classList.toggle('active', parseInt(x.dataset.side, 10) === this.onlineHostPrefSide));
        });
      });
      this.dom.btnOnlineCreate.addEventListener('click', () => this.createOnlineRoom());
      this.dom.btnOnlineJoin.addEventListener('click', () => this.joinOnlineRoom(this.dom.onlineRoomInput.value, 0, false));
      this.dom.onlineRoomInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.joinOnlineRoom(this.dom.onlineRoomInput.value, 0, false); });
      this.dom.btnOnlineCopy.addEventListener('click', () => this.copyOnlineInvite());
      this.dom.btnOnlineLeave.addEventListener('click', () => this.leaveOnlineRoom(false));
      this.dom.btnReqAccept.addEventListener('click', () => this._respondOnlineReq(true));
      this.dom.btnReqReject.addEventListener('click', () => this._respondOnlineReq(false));
    }

    _applyPrefs() {
      this.setTheme(this.theme, true);
      this.sound.setEnabled(this.soundEnabled);
      this._updateSoundBtn();
      this._updateDiffUI();
      this._updateSideUI();
      this._updateRuleUI();
    }

    setTheme(t, skipSave) {
      this.theme = t;
      if (root.BoardHubTheme) root.BoardHubTheme.set(t);
      document.body.setAttribute('data-theme', t);
      document.querySelectorAll('.theme-btn').forEach((b) => b.classList.toggle('active', b.dataset.theme === t));
      this.bgDirty = true;
      this.render();
      if (!skipSave) this._savePrefs();
    }

    _updateSoundBtn() {
      this.dom.btnSound.textContent = this.soundEnabled ? '🔊 音效' : '🔇 静音';
      this.dom.btnSound.classList.toggle('muted', !this.soundEnabled);
    }

    _updateDiffUI() {
      const p = this.AI.DIFFICULTIES[this.aiLevel];
      this.dom.diffGrid.querySelectorAll('.diff-btn').forEach((b) => b.classList.toggle('active', parseInt(b.dataset.level, 10) === this.aiLevel));
      this.dom.diffDesc.textContent = `${p.name}：${p.desc}`;
    }

    _updateSideUI() {
      this.dom.sidePicker.querySelectorAll('.pill-opt').forEach((b) => b.classList.toggle('active', parseInt(b.dataset.side, 10) === this.humanSide));
    }

    _updateRuleUI() {
      [this.dom.rulePicker, this.dom.pvpRulePicker].forEach((el) => {
        el.querySelectorAll('.pill-opt').forEach((b) => b.classList.toggle('active', (b.dataset.renju === '1') === this.renjuForbidden));
      });
    }

    switchMode(next) {
      if (this.mode === 'online' && next !== 'online' && this.onlineInRoom) this.leaveOnlineRoom(true);
      this.mode = next;
      this.aiThinking = false;
      document.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === next));
      this.dom.cardAiSettings.classList.toggle('hidden', next !== 'ai');
      this.dom.cardOnlinePanel.classList.toggle('hidden', next !== 'online');
      this.dom.cardPvpPanel.classList.toggle('hidden', next !== 'pvp');

      if (next === 'online') {
        this._resetBoard();
        this._updateOnlineVisibility();
        this._updateStrips();
        this._updateButtons();
        this.setCoach('欢迎来到五子棋好友联机！创建房间发邀请链接给微信好友，即可隔空五子连珠！');
      } else {
        this.startNewGame();
      }
    }

    _resetBoard() {
      this.board = this.E.createBoard();
      this.turn = BLACK;
      this.history = [];
      this.winLine = null;
      this.hintPoint = null;
      this.gameOver = false;
      this.aiThinking = false;
      this.dom.gameoverCard.classList.remove('visible');
      this.render();
      this._renderMoveList();
    }

    startNewGame(silent) {
      this._resetBoard();
      this._updateStrips();
      this._updateButtons();
      if (this.mode === 'ai') {
        const p = this.AI.DIFFICULTIES[this.aiLevel];
        if (this.humanSide === WHITE) {
          this.setCoach(`新局开始！你执白后手，由「${p.name}」黑方先行落子…`);
          this._triggerAI();
        } else {
          this.setCoach(`新局开始！你执黑先手对阵「${p.name}」，连成五子即获胜！`);
        }
      } else if (this.mode === 'pvp') {
        this.setCoach('双人同屏五子棋已开始，黑方先行！');
      }
      if (!silent) this.sound.playSelect();
    }

    handleClick(r, c) {
      if (this.gameOver || this.aiThinking) return;
      if (this.board[r * SIZE + c] !== EMPTY) return;
      if (this.mode === 'ai' && this.turn !== this.humanSide) return;
      if (this.mode === 'online') {
        if (!this.onlineInRoom || !this.onlinePeerConnected || this.onlineRole === 'spectator' || this.turn !== this.onlineMySide) {
          if (this.onlineInRoom && !this.onlinePeerConnected) this.setCoach('等待好友进入房间后即可落子！');
          return;
        }
      }

      if (this.renjuForbidden && this.turn === BLACK) {
        const forbid = this.E.isForbiddenBlackMove(this.board, r, c);
        if (forbid) {
          this.sound.playIllegal();
          this.setCoach(`⚠️ 此处为黑方「${forbid}」，不能落子！`);
          return;
        }
      }

      this._placeStone(r, c, false);
    }

    _placeStone(r, c, fromRemote) {
      const side = this.turn;
      this.board[r * SIZE + c] = side;
      this.hintPoint = null;
      const coord = rcToCoord(r, c);
      this.history.push({ r, c, side, coord });
      this.turn = -side;

      const winLine = this.E.checkWin(this.board, r, c, side, this.renjuForbidden);
      const isFull = !winLine && this.E.isBoardFull(this.board);

      if (this.mode === 'online' && !fromRemote && this.onlineClient && this.onlineInRoom) {
        this.onlineClient.send('move', { r, c, ply: this.history.length, round: this.onlineRound });
      }

      if (winLine) {
        this.winLine = winLine;
        this._finishGame(side, '五子连珠获胜！');
      } else if (isFull) {
        this._finishGame(0, '棋盘已满，双方和棋！');
      } else {
        this.sound.playMove();
        if (this.mode === 'online') {
          this.setCoach(fromRemote ? `好友落子 ${coord}，轮到你落子！` : `你落子 ${coord}，等待好友应招…`);
        }
      }

      this.render();
      this._renderMoveList();
      this._updateStrips();
      this._updateButtons();

      if (!this.gameOver && this.mode === 'ai' && this.turn !== this.humanSide) {
        this._triggerAI();
      }
    }

    _triggerAI() {
      this.aiThinking = true;
      this._updateStrips();
      this._updateButtons();
      setTimeout(() => {
        if (this.gameOver || this.mode !== 'ai') { this.aiThinking = false; return; }
        const mv = this.AI.findBestMove(this.board, this.turn, { level: this.aiLevel, renjuForbidden: this.renjuForbidden });
        this.aiThinking = false;
        if (mv) {
          this._placeStone(mv.r, mv.c, false);
          if (!this.gameOver) this.setCoach(`AI 落子 ${rcToCoord(mv.r, mv.c)}，轮到你走！`);
        }
      }, 220);
    }

    requestHint() {
      if (this.mode === 'online' || this.gameOver || this.aiThinking) return;
      const mv = this.AI.findBestMove(this.board, this.turn, { level: 3, renjuForbidden: this.renjuForbidden, noNoise: true });
      if (mv) {
        this.hintPoint = { r: mv.r, c: mv.c };
        this.render();
        this.sound.playHint();
        this.setCoach(`军师支招：落子 ${rcToCoord(mv.r, mv.c)} — ${mv.reason}`);
      }
    }

    undoMove() {
      if (this.history.length === 0 || this.aiThinking) return;
      const steps = (this.mode === 'ai' && this.turn === this.humanSide && this.history.length >= 2) ? 2 : 1;
      for (let i = 0; i < steps && this.history.length > 0; i++) {
        const last = this.history.pop();
        this.board[last.r * SIZE + last.c] = EMPTY;
        this.turn = last.side;
      }
      this.winLine = null;
      this.hintPoint = null;
      this.gameOver = false;
      this.dom.gameoverCard.classList.remove('visible');
      this.render();
      this._renderMoveList();
      this._updateStrips();
      this._updateButtons();
      this.sound.playSelect();
      this.setCoach('已悔棋，请重新落子！');
    }

    resignGame() {
      if (this.gameOver) return;
      if (this.mode === 'online') {
        if (!this.onlinePeerConnected || this.onlineRole === 'spectator') return;
        this.onlineClient.send('resign', { loserSide: this.onlineMySide, round: this.onlineRound });
        this._finishGame(-this.onlineMySide, (this.onlineMySide === BLACK ? '黑方' : '白方') + '投子认负');
        return;
      }
      const loser = this.mode === 'ai' ? this.humanSide : this.turn;
      this._finishGame(-loser, (loser === BLACK ? '黑方' : '白方') + '投子认负');
    }

    _finishGame(winner, reason) {
      this.gameOver = true;
      this.aiThinking = false;
      let title = winner === BLACK ? '黑方获胜' : (winner === WHITE ? '白方获胜' : '握手言和');
      let stamp = winner === 0 ? '和 棋' : '五子连珠';
      const isMyWin = (this.mode === 'ai' && winner === this.humanSide)
        || (this.mode === 'online' && winner === this.onlineMySide)
        || (this.mode === 'pvp' && winner !== 0);
      if (isMyWin) this.sound.playWin(); else this.sound.playLose();

      this.showStamp(stamp, winner === 0 ? 'type-capture' : 'type-win');
      this.setCoach(`${title} — ${reason}`);
      this.dom.gameoverTitle.textContent = title;
      this.dom.gameoverDesc.textContent = reason;
      this.dom.btnGameoverPrimary.textContent = this.mode === 'online' ? '换先再来一局' : '再来一局';
      setTimeout(() => { if (this.gameOver) this.dom.gameoverCard.classList.add('visible'); }, 550);
      this._updateStrips();
      this._updateButtons();
    }

    // ==================== Canvas 高清棋盘绘制 ====================
    _resizeCanvas() {
      const parent = this.dom.canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const sidePx = Math.floor(Math.max(280, Math.min(rect.width, rect.height, 640)));
      this.dpr = Math.min(root.devicePixelRatio || 1, 2.5);
      this.sizePx = sidePx;
      this.cell = Math.floor(sidePx / 15.6);
      this.pad = Math.round((sidePx - this.cell * (SIZE - 1)) / 2);
      this.stoneR = Math.round(this.cell * 0.44);

      this.dom.canvas.width = Math.round(sidePx * this.dpr);
      this.dom.canvas.height = Math.round(sidePx * this.dpr);
      this.dom.canvas.style.width = sidePx + 'px';
      this.dom.canvas.style.height = sidePx + 'px';
      this.bgDirty = true;
      this.render();
    }

    _rebuildBg() {
      const th = BOARD_THEMES[this.theme] || BOARD_THEMES.wood;
      const s = this.sizePx, dpr = this.dpr;
      this.bgCanvas.width = Math.round(s * dpr);
      this.bgCanvas.height = Math.round(s * dpr);
      const ctx = this.bgCanvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);

      // 外框与木纹底板
      ctx.fillStyle = th.frame;
      ctx.fillRect(0, 0, s, s);
      const inset = 8;
      const g = ctx.createLinearGradient(inset, inset, s - inset, s - inset);
      g.addColorStop(0, th.bg1); g.addColorStop(0.55, th.bg2); g.addColorStop(1, th.bg1);
      ctx.fillStyle = g;
      ctx.fillRect(inset, inset, s - inset * 2, s - inset * 2);

      // 柔和木纹
      ctx.strokeStyle = th.grain; ctx.lineWidth = 1;
      for (let i = 0; i < 42; i++) {
        const y = inset + ((s - inset * 2) / 42) * i;
        ctx.beginPath(); ctx.moveTo(inset, y);
        ctx.bezierCurveTo(s * 0.33, y + Math.sin(i) * 4, s * 0.66, y - Math.sin(i) * 4, s - inset, y);
        ctx.stroke();
      }

      // 15×15 经纬线
      ctx.strokeStyle = th.line;
      for (let i = 0; i < SIZE; i++) {
        const p = this.pad + i * this.cell;
        ctx.lineWidth = (i === 0 || i === SIZE - 1) ? 2.0 : 1.1;
        ctx.beginPath(); ctx.moveTo(this.pad, p); ctx.lineTo(this.pad + this.cell * (SIZE - 1), p); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(p, this.pad); ctx.lineTo(p, this.pad + this.cell * (SIZE - 1)); ctx.stroke();
      }

      // 五处星位与天元
      ctx.fillStyle = th.line;
      for (let i = 0; i < STAR_POINTS.length; i++) {
        const x = this.pad + STAR_POINTS[i][1] * this.cell;
        const y = this.pad + STAR_POINTS[i][0] * this.cell;
        ctx.beginPath(); ctx.arc(x, y, Math.max(3, this.cell * 0.11), 0, Math.PI * 2); ctx.fill();
      }

      // 坐标标签
      ctx.fillStyle = th.coord;
      ctx.font = `600 ${Math.max(10, Math.round(this.cell * 0.27))}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i < SIZE; i++) {
        const pos = this.pad + i * this.cell;
        ctx.fillText(COL_LABELS[i], pos, s - Math.max(12, this.pad * 0.42));
        ctx.fillText(String(SIZE - i), Math.max(13, this.pad * 0.42), pos);
      }

      ctx.restore();
      this.bgDirty = false;
    }

    _drawStone(ctx, x, y, side, alpha) {
      const r = this.stoneR;
      ctx.save();
      ctx.globalAlpha = alpha !== undefined ? alpha : 1;
      // 投影
      ctx.beginPath(); ctx.arc(x + 1.8, y + 2.5, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.34)'; ctx.fill();
      // 玉石质感立体球面渐变
      const grad = ctx.createRadialGradient(x - r * 0.34, y - r * 0.34, r * 0.1, x, y, r);
      if (side === BLACK) {
        grad.addColorStop(0, '#5a606c');
        grad.addColorStop(0.35, '#22252b');
        grad.addColorStop(1, '#090a0d');
      } else {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.65, '#f0ece1');
        grad.addColorStop(1, '#c9c1b0');
      }
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = grad; ctx.fill();
      ctx.strokeStyle = side === BLACK ? 'rgba(255,255,255,0.12)' : 'rgba(60,55,45,0.28)';
      ctx.lineWidth = 0.8; ctx.stroke();
      ctx.restore();
    }

    render() {
      if (!this.sizePx) return;
      if (this.bgDirty) this._rebuildBg();
      const ctx = this.ctx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.dom.canvas.width, this.dom.canvas.height);
      ctx.drawImage(this.bgCanvas, 0, 0);
      ctx.scale(this.dpr, this.dpr);

      // 已落棋子
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          const p = this.board[r * SIZE + c];
          if (p !== EMPTY) this._drawStone(ctx, this.pad + c * this.cell, this.pad + r * this.cell, p, 1);
        }
      }

      // 最后落子小红点
      if (this.history.length > 0) {
        const last = this.history[this.history.length - 1];
        const lx = this.pad + last.c * this.cell, ly = this.pad + last.r * this.cell;
        ctx.beginPath(); ctx.arc(lx, ly, Math.max(3.5, this.stoneR * 0.24), 0, Math.PI * 2);
        ctx.fillStyle = '#e53935'; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
      }

      // 军师支招金色靶环
      if (this.hintPoint) {
        const hx = this.pad + this.hintPoint.c * this.cell, hy = this.pad + this.hintPoint.r * this.cell;
        ctx.beginPath(); ctx.arc(hx, hy, this.stoneR * 0.88, 0, Math.PI * 2);
        ctx.strokeStyle = '#f5b83d'; ctx.lineWidth = 3; ctx.stroke();
        ctx.fillStyle = 'rgba(245, 184, 61, 0.28)'; ctx.fill();
      }

      // 悬停预览虚影
      if (this.hoverRC && !this.gameOver && !this.aiThinking && this.board[this.hoverRC.r * SIZE + this.hoverRC.c] === EMPTY) {
        const canDraw = (this.mode === 'pvp')
          || (this.mode === 'ai' && this.turn === this.humanSide)
          || (this.mode === 'online' && this.onlinePeerConnected && this.turn === this.onlineMySide);
        if (canDraw) {
          const hx = this.pad + this.hoverRC.c * this.cell, hy = this.pad + this.hoverRC.r * this.cell;
          if (this.renjuForbidden && this.turn === BLACK && this.E.isForbiddenBlackMove(this.board, this.hoverRC.r, this.hoverRC.c)) {
            ctx.strokeStyle = '#e53935'; ctx.lineWidth = 2.6;
            const d = this.stoneR * 0.5;
            ctx.beginPath(); ctx.moveTo(hx - d, hy - d); ctx.lineTo(hx + d, hy + d);
            ctx.moveTo(hx + d, hy - d); ctx.lineTo(hx - d, hy + d); ctx.stroke();
          } else {
            this._drawStone(ctx, hx, hy, this.turn, 0.42);
          }
        }
      }

      // 五子连珠金色高亮连线
      if (this.winLine && this.winLine.length >= 5) {
        const p0 = this.winLine[0], p1 = this.winLine[this.winLine.length - 1];
        ctx.save();
        ctx.strokeStyle = 'rgba(246, 190, 48, 0.92)';
        ctx.lineWidth = Math.max(5, this.stoneR * 0.34);
        ctx.lineCap = 'round';
        ctx.shadowColor = '#f5b83d'; ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(this.pad + p0.c * this.cell, this.pad + p0.r * this.cell);
        ctx.lineTo(this.pad + p1.c * this.cell, this.pad + p1.r * this.cell);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }

    _renderMoveList() {
      const total = this.history.length;
      this.dom.moveCountLabel.textContent = `共 ${total} 手`;
      if (total === 0) {
        this.dom.moveList.innerHTML = '<div class="move-list-empty">尚未落子<br />黑方先行，连成五子即获胜</div>';
        return;
      }
      const frag = document.createDocumentFragment();
      for (let i = 0; i < total; i += 2) {
        const row = document.createElement('div');
        row.className = 'move-row';
        const m1 = this.history[i];
        const m2 = this.history[i + 1];
        row.innerHTML = `<span class="move-num">${Math.floor(i / 2) + 1}.</span>`
          + `<span class="move-cell black">● ${m1.coord}</span>`
          + (m2 ? `<span class="move-cell" style="color:var(--text-secondary)">○ ${m2.coord}</span>` : '<span></span>');
        frag.appendChild(row);
      }
      this.dom.moveList.innerHTML = '';
      this.dom.moveList.appendChild(frag);
      this.dom.moveList.scrollTop = this.dom.moveList.scrollHeight;
    }

    _updateStrips() {
      const mySide = this.mode === 'ai' ? this.humanSide : (this.mode === 'online' && this.onlineMySide ? this.onlineMySide : BLACK);
      const topSide = -mySide, botSide = mySide;

      const labelOf = (side) => {
        if (this.mode === 'ai') return side === this.humanSide ? `你（${side === BLACK ? '执黑先手' : '执白后手'}）` : `AI · ${this.AI.DIFFICULTIES[this.aiLevel].name}`;
        if (this.mode === 'online') {
          if (!this.onlineInRoom) return side === BLACK ? '黑方（未进房）' : '白方（未进房）';
          const name = side === this.onlineHostSide ? (this.onlineHostName || '房主') : (this.onlineGuestName || '等待入座…');
          return side === this.onlineMySide ? `${name}（你）` : name;
        }
        return side === BLACK ? '黑方棋手（先手）' : '白方棋手（后手）';
      };

      const render = (side, strip, badge, nameEl, turnEl) => {
        const active = !this.gameOver && this.turn === side && (this.mode !== 'online' || this.onlinePeerConnected);
        strip.classList.toggle('active-turn', active);
        badge.className = 'player-badge ' + (side === BLACK ? 'black' : 'red');
        badge.textContent = side === BLACK ? '黑' : '白';
        nameEl.textContent = labelOf(side);
        turnEl.textContent = (this.aiThinking && side !== this.humanSide) ? '思考中…' : (this.mode === 'online' && side !== this.onlineMySide ? '对方思考中…' : '请落子');
      };

      render(topSide, this.dom.stripTop, this.dom.badgeTop, this.dom.nameTop, this.dom.turnTop);
      render(botSide, this.dom.stripBottom, this.dom.badgeBottom, this.dom.nameBottom, this.dom.turnBottom);
    }

    _updateButtons() {
      const n = this.history.length;
      if (this.mode === 'online') {
        const ok = this.onlineInRoom && this.onlinePeerConnected && this.onlineRole !== 'spectator';
        this.dom.btnHint.disabled = true;
        this.dom.btnUndo.textContent = '↩️ 请求悔棋';
        this.dom.btnUndo.disabled = !ok || n === 0 || this.gameOver;
        this.dom.btnNew.textContent = this.gameOver ? '🔄 再来一局' : '🤝 提议和棋';
        this.dom.btnNew.disabled = !ok || (!this.gameOver && n === 0);
        this.dom.btnResign.disabled = !ok || this.gameOver;
      } else {
        this.dom.btnHint.disabled = this.gameOver || this.aiThinking;
        this.dom.btnUndo.textContent = '↩️ 悔棋';
        this.dom.btnUndo.disabled = n === 0 || this.aiThinking;
        this.dom.btnNew.textContent = '🔄 新开一局';
        this.dom.btnNew.disabled = false;
        this.dom.btnResign.disabled = this.gameOver;
      }
    }

    showStamp(text, cls) {
      const el = this.dom.stampBadge;
      el.className = 'stamp-badge ' + cls;
      el.textContent = text;
      void el.offsetWidth;
      el.classList.add('animate');
    }

    setCoach(msg) { this.dom.coachText.textContent = msg; }

    // ==================== 好友远程联机 ====================
    _getRoomFromUrl() {
      try {
        const p = new URLSearchParams(window.location.search || '');
        return { room: this.Online ? this.Online.normalizeRoomCode(p.get('room') || '') : '', sv: parseInt(p.get('sv') || '0', 10) || 0, hasSv: p.has('sv') };
      } catch (e) { return { room: '', sv: 0, hasSv: false }; }
    }

    _setRoomInUrl(code, sv) {
      try {
        if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return;
        const u = new URL(window.location.href);
        if (code) { u.searchParams.set('room', code); if (sv > 0) u.searchParams.set('sv', String(sv)); else u.searchParams.delete('sv'); }
        else { u.searchParams.delete('room'); u.searchParams.delete('sv'); }
        window.history.replaceState(null, '', u.toString());
      } catch (e) {}
    }

    _getMyName() {
      return (this.dom.onlineNickname.value.trim() || this.onlineNickname || (this.onlineRole === 'host' ? '房主' : '好友')).slice(0, 10);
    }

    _renderQuickChat() {
      if (!this.Online) return;
      this.dom.onlineQuickChat.innerHTML = '';
      this.Online.QUICK_PHRASES.forEach((p) => {
        const b = document.createElement('button');
        b.className = 'chat-chip'; b.textContent = p;
        b.addEventListener('click', () => {
          if (!this.onlinePeerConnected) return;
          this.onlineClient.send('chat', { name: this._getMyName(), text: p });
          this.sound.playSelect();
          this.setCoach(`💬 你：「${p}」`);
        });
        this.dom.onlineQuickChat.appendChild(b);
      });
    }

    _updateOnlineVisibility() {
      this.dom.onlineLobby.classList.toggle('hidden', this.onlineInRoom);
      this.dom.onlineRoomBox.classList.toggle('hidden', !this.onlineInRoom);
      this.dom.navOnlineDot.classList.toggle('hidden', !this.onlineInRoom);
      if (!this.onlineInRoom) this.dom.onlineReqBar.classList.add('hidden');
    }

    _setPill(text, cls) {
      this.dom.onlineStatusPill.textContent = text;
      this.dom.onlineStatusPill.className = 'online-status-pill ' + cls;
    }

    createOnlineRoom() {
      const code = this.Online.generateRoomCode();
      clearInterval(this.onlineHelloTimer); clearInterval(this.onlineHbTimer);
      this.onlineInRoom = true; this.onlineRole = 'host';
      this.onlineHostId = this.onlineClient.peerId;
      this.onlineHostName = this._getMyName();
      this.onlineHostSide = this.onlineHostPrefSide;
      this.onlineMySide = this.onlineHostSide;
      this.onlineGuestId = ''; this.onlineGuestName = '';
      this.onlinePeerConnected = false; this.onlineRound = 1;
      this._resetBoard();
      this.dom.onlineCodeDisplay.textContent = code;
      this._setPill('正在连接…', 'waiting');
      this._updateOnlineVisibility(); this._updateStrips(); this._updateButtons();
      this.onlineClient.connectRoom(code, 'host', 0, false);
    }

    joinOnlineRoom(rawCode, sv, hasExplicitSv) {
      const code = this.Online.normalizeRoomCode(rawCode);
      if (!code || code.length < 4) { this.sound.playIllegal(); this.setCoach('请输入有效的 6 位房间号！'); return; }
      clearInterval(this.onlineHelloTimer); clearInterval(this.onlineHbTimer);
      this.onlineInRoom = true; this.onlineRole = 'guest'; this.onlineMySide = 0;
      this.onlineGuestName = this._getMyName(); this.onlinePeerConnected = false; this.onlineRound = 1;
      this.onlineGuestHasExplicitSv = !!hasExplicitSv;
      this.onlineGuestTriedServers = new Set([sv || 0]);
      this._resetBoard();
      this.dom.onlineCodeDisplay.textContent = code;
      this._setPill('正在进房…', 'waiting');
      this._updateOnlineVisibility(); this._updateStrips(); this._updateButtons();
      this.onlineClient.connectRoom(code, 'guest', sv || 0, !!hasExplicitSv);
    }

    leaveOnlineRoom(silent) {
      clearInterval(this.onlineHelloTimer); clearInterval(this.onlineHbTimer);
      if (this.onlineInRoom && this.onlineClient) {
        this.onlineClient.send('leave', { name: this._getMyName() });
        this.onlineClient.disconnect(true);
      }
      this.onlineInRoom = false; this.onlinePeerConnected = false; this.onlineRole = ''; this.onlineMySide = 0;
      this._setRoomInUrl('', 0);
      this._updateOnlineVisibility();
      if (!silent) { this._resetBoard(); this._updateStrips(); this._updateButtons(); this.setCoach('已退出五子棋房间。'); }
    }

    copyOnlineInvite() {
      if (!this.onlineInRoom) return;
      const code = this.onlineClient.roomCode, sv = this.onlineClient.serverIndex;
      const isWeb = window.location.protocol === 'http:' || window.location.protocol === 'https:';
      let text = `五子棋联机房间号：${code}`;
      if (isWeb) {
        const u = new URL(window.location.href);
        u.searchParams.set('room', code);
        if (sv > 0) u.searchParams.set('sv', String(sv)); else u.searchParams.delete('sv');
        text = `来下一盘五子棋！点链接直接进房：${u.toString()} （房间号：${code}）`;
      }
      const done = () => { this.sound.playHint(); this.setCoach(`已复制五子棋邀请链接（房间号 ${code}），发给微信好友即可秒进对战！`); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(() => {});
    }

    _broadcastSync() {
      this.onlineClient.send('sync', {
        hostId: this.onlineHostId, hostName: this.onlineHostName, hostSide: this.onlineHostSide,
        guestId: this.onlineGuestId, guestName: this.onlineGuestName,
        renju: this.renjuForbidden, moves: this.history.map((m) => [m.r, m.c]),
        gameOver: this.gameOver, round: this.onlineRound,
      });
    }

    _applySync(snap) {
      this.renjuForbidden = !!snap.renju;
      this._updateRuleUI();
      this._resetBoard();
      const moves = snap.moves || [];
      for (let i = 0; i < moves.length; i++) {
        const r = moves[i][0], c = moves[i][1];
        const side = this.turn;
        this.board[r * SIZE + c] = side;
        this.history.push({ r, c, side, coord: rcToCoord(r, c) });
        const wl = this.E.checkWin(this.board, r, c, side, this.renjuForbidden);
        if (wl) { this.winLine = wl; this.gameOver = true; }
        this.turn = -side;
      }
      if (snap.gameOver) this.gameOver = true;
      this.render(); this._renderMoveList(); this._updateStrips(); this._updateButtons();
    }

    _onOnlineStatus(st, note) {
      if (!this.onlineInRoom) return;
      if (st === 'connected') {
        this._setRoomInUrl(this.onlineClient.roomCode, this.onlineClient.serverIndex);
        clearInterval(this.onlineHbTimer);
        this.onlineHbTimer = setInterval(() => {
          if (this.onlineClient.state === 'connected') this.onlineClient.send('hb', { round: this.onlineRound, ply: this.history.length });
        }, 5000);
        if (this.onlineRole === 'host') {
          this._setPill(this.onlinePeerConnected ? '🟢 联机对弈中' : '🟡 等待好友加入', this.onlinePeerConnected ? 'ready' : 'waiting');
          if (!this.onlinePeerConnected) this.setCoach(`五子棋房间 ${this.onlineClient.roomCode} 已就绪，复制邀请链接发给微信好友吧！`);
          else this._broadcastSync();
        } else {
          this._setPill('🟡 正在联系房主…', 'waiting');
          const sendH = () => { if (this.onlineInRoom && !this.onlinePeerConnected) this.onlineClient.send('hello', { name: this._getMyName() }); };
          sendH();
          let retries = 0;
          clearInterval(this.onlineHelloTimer);
          this.onlineHelloTimer = setInterval(() => {
            retries++;
            if (!this.onlineInRoom || this.onlinePeerConnected) { clearInterval(this.onlineHelloTimer); return; }
            if (!this.onlineGuestHasExplicitSv && retries === 2 && this.Online.RELAY_SERVERS.length > 1) {
              const tried = this.onlineGuestTriedServers; tried.add(this.onlineClient.serverIndex);
              let nextSv = -1;
              for (let s = 0; s < this.Online.RELAY_SERVERS.length; s++) if (!tried.has(s)) { nextSv = s; break; }
              if (nextSv >= 0) {
                tried.add(nextSv); clearInterval(this.onlineHelloTimer);
                this.onlineClient.connectRoom(this.onlineClient.roomCode, 'guest', nextSv, false);
                return;
              }
            }
            if (retries > 15) { clearInterval(this.onlineHelloTimer); this._setPill('🟠 未找到房主', 'warn'); return; }
            sendH();
          }, 1800);
        }
      } else if (st === 'reconnecting') {
        this._setPill('🟠 重连中…', 'warn');
        if (note) this.setCoach(note);
      }
    }

    _onOnlineMessage(msg) {
      if (!this.onlineInRoom || this.mode !== 'online') return;
      const myId = this.onlineClient.peerId;
      if (msg.type === 'hello' && this.onlineRole === 'host') {
        if (!this.onlineGuestId || this.onlineGuestId === msg.senderId) {
          const first = !this.onlinePeerConnected;
          this.onlineGuestId = msg.senderId; this.onlineGuestName = msg.name || '好友';
          this.onlinePeerConnected = true;
          this._setPill('🟢 联机对弈中', 'ready');
          if (first) { this.sound.playHint(); this.setCoach(`好友「${this.onlineGuestName}」已入座，对局开始！`); }
          this._updateStrips(); this._updateButtons();
        }
        this._broadcastSync();
      } else if (msg.type === 'sync') {
        const was = this.onlinePeerConnected, prevR = this.onlineRound;
        this.onlineHostId = msg.hostId; this.onlineHostName = msg.hostName; this.onlineHostSide = msg.hostSide;
        this.onlineGuestId = msg.guestId; this.onlineGuestName = msg.guestName; this.onlineRound = msg.round || 1;
        clearInterval(this.onlineHelloTimer);
        if (msg.guestId === myId) { this.onlineRole = 'guest'; this.onlineMySide = -this.onlineHostSide; this.onlinePeerConnected = true; this._setPill('🟢 联机对弈中', 'ready'); }
        else if (msg.hostId === myId) { this.onlineRole = 'host'; this.onlineMySide = this.onlineHostSide; this.onlinePeerConnected = !!msg.guestId; }
        else { this.onlineRole = 'spectator'; this.onlineMySide = 0; this.onlinePeerConnected = true; this._setPill('👀 观战席', 'ready'); }
        this._applySync(msg);
        if (!was && this.onlinePeerConnected) { this.sound.playHint(); this.setCoach(`已加入五子棋房间！你执${this.onlineMySide === BLACK ? '黑先手' : '白后手'}。`); }
        else if (this.onlineRound > prevR) { this.sound.playSelect(); this.setCoach(`第 ${this.onlineRound} 局开始！黑白互换，你执${this.onlineMySide === BLACK ? '黑先手' : '白后手'}！`); }
      } else if (msg.type === 'sync_req') {
        if (this.onlineRole === 'host') this._broadcastSync();
      } else if (msg.type === 'hb') {
        if ((msg.round > this.onlineRound) || (msg.round === this.onlineRound && msg.ply > this.history.length)) this.onlineClient.send('sync_req', {});
      } else if (msg.type === 'move') {
        if (msg.round !== this.onlineRound || msg.ply > this.history.length + 1) { this.onlineClient.send('sync_req', {}); return; }
        if (msg.ply === this.history.length + 1 && this.board[msg.r * SIZE + msg.c] === EMPTY) this._placeStone(msg.r, msg.c, true);
      } else if (msg.type === 'undo_req' && this.onlineRole !== 'spectator') {
        this._showReq('undo', msg.fromSide, `「${msg.name || '好友'}」请求悔棋，是否同意？`);
      } else if (msg.type === 'draw_req' && this.onlineRole !== 'spectator') {
        this._showReq('draw', msg.fromSide, `「${msg.name || '好友'}」提议和棋，是否同意？`);
      } else if (msg.type === 'rematch_req' && this.onlineRole !== 'spectator') {
        this._showReq('rematch', msg.fromSide, `「${msg.name || '好友'}」邀请换先再来一局！`);
      } else if (msg.type === 'draw_resp' && msg.accept) {
        this._finishGame(0, '双方协议和棋');
      } else if (msg.type === 'resign' && !this.gameOver) {
        this._finishGame(-msg.loserSide, (msg.loserSide === BLACK ? '黑方' : '白方') + '投子认负');
      } else if (msg.type === 'chat') {
        this.sound.playHint(); this.setCoach(`💬 ${msg.name || '好友'}：「${msg.text}」`);
      } else if (msg.type === 'leave') {
        this.onlinePeerConnected = false; this._setPill('🟠 对方已离开', 'warn'); this._updateButtons();
        this.setCoach(`「${msg.name || '好友'}」已退出房间。`);
      }
    }

    _showReq(type, fromSide, text) {
      this.onlinePendingReq = { type, fromSide };
      this.dom.onlineReqText.textContent = text;
      this.dom.onlineReqBar.classList.remove('hidden');
      this.sound.playHint();
    }

    requestOnlineUndo() { this.onlineClient.send('undo_req', { fromSide: this.onlineMySide, name: this._getMyName() }); this.setCoach('已发送悔棋请求…'); }
    requestOnlineDraw() { this.onlineClient.send('draw_req', { fromSide: this.onlineMySide, name: this._getMyName() }); this.setCoach('已发送和棋提议…'); }
    requestOnlineRematch() { this.onlineClient.send('rematch_req', { fromSide: this.onlineMySide, name: this._getMyName() }); this.setCoach('已邀请好友换先再来一局…'); }

    _respondOnlineReq(accept) {
      const req = this.onlinePendingReq;
      this.onlinePendingReq = null;
      this.dom.onlineReqBar.classList.add('hidden');
      if (!req) return;
      this.onlineClient.send(req.type + '_resp', { accept });
      if (!accept) { this.setCoach('已拒绝请求，继续对局！'); return; }
      if (req.type === 'undo') {
        const back = (this.turn === req.fromSide && this.history.length >= 2) ? 2 : 1;
        for (let i = 0; i < back && this.history.length > 0; i++) {
          const last = this.history.pop();
          this.board[last.r * SIZE + last.c] = EMPTY;
          this.turn = last.side;
        }
        this.winLine = null; this.gameOver = false;
        this.render(); this._renderMoveList(); this._updateStrips(); this._updateButtons();
        this._broadcastSync();
      } else if (req.type === 'draw') {
        this._finishGame(0, '双方协议和棋');
      } else if (req.type === 'rematch') {
        this.onlineHostSide = -this.onlineHostSide;
        this.onlineMySide = this.onlineRole === 'host' ? this.onlineHostSide : -this.onlineHostSide;
        this.onlineRound++;
        this._resetBoard(); this._updateStrips(); this._updateButtons();
        this._broadcastSync();
      }
    }

    _loadJSON(k, fb) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : fb; } catch (e) { return fb; } }
    _savePrefs() {
      try {
        localStorage.setItem('gomoku_prefs_v1', JSON.stringify({
          theme: this.theme, soundEnabled: this.soundEnabled, aiLevel: this.aiLevel,
          humanSide: this.humanSide, renjuForbidden: this.renjuForbidden, onlineNickname: this.onlineNickname,
        }));
      } catch (e) {}
    }
  }

  root.addEventListener('DOMContentLoaded', () => { root.gomokuApp = new GomokuApp(); });
})(typeof window !== 'undefined' ? window : this);
