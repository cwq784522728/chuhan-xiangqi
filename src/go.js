/**
 * 弈境棋院 · 围棋完整引擎、中国数子法点目、智能 AI 与好友联机控制器 (Go / Weiqi)
 * ----------------------------------------------------------------------------
 * 兼容：浏览器与 Node.js 自动化测试
 * 特性：
 * - 支持 9路（快棋）/ 13路（中盘）/ 19路（标准）三种棋盘一键切换
 * - 完整地道规则：气计算、自动提子、禁止自杀、打劫禁手（Ko）、停一手（Pass）、双停自动点目
 * - 中国数子法实时「形势判断」（棋盘半透明领地热力标记）与终局自动结算（黑贴 7.5 目 / 9路贴 5.5 目）
 * - 懂提子、打吃、长气、不填真眼、金角银边与收官停手的 3 档围棋 AI
 * - 完整好友远程联机（支持 9/13/19 路自动同步、?room= 微信邀请链接、停一手同步、协商悔棋与换先重开）
 */
(function (root) {
  'use strict';

  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = -1;
  const ORTHO = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const COL_LABELS = 'ABCDEFGHJKLMNOPQRST'; // 国际围棋惯例跳过 I

  function getStarPoints(size) {
    if (size === 9) return [[2, 2], [2, 6], [4, 4], [6, 2], [6, 6]];
    if (size === 13) return [[3, 3], [3, 9], [6, 6], [9, 3], [9, 9]];
    return [[3, 3], [3, 9], [3, 15], [9, 3], [9, 9], [9, 15], [15, 3], [15, 9], [15, 15]];
  }

  function getDefaultKomi(size) {
    return size === 9 ? 5.5 : 7.5;
  }

  function boardSignature(board) {
    let s = '';
    for (let i = 0; i < board.length; i++) {
      s += board[i] === BLACK ? 'B' : (board[i] === WHITE ? 'W' : '.');
    }
    return s;
  }

  function rcToCoord(size, r, c) {
    return COL_LABELS[c] + String(size - r);
  }

  // ==================== 1. 围棋核心规则引擎 ====================
  const GoEngine = {
    EMPTY, BLACK, WHITE, COL_LABELS, getStarPoints, getDefaultKomi, boardSignature, rcToCoord,

    createState(size) {
      const n = size || 9;
      return {
        size: n,
        komi: getDefaultKomi(n),
        board: new Int8Array(n * n),
        turn: BLACK,
        capturesBlack: 0, // 黑方提掉的白子总数
        capturesWhite: 0, // 白方提掉的黑子总数
        consecutivePasses: 0,
        prevBoardSig: '', // 上一步棋盘快照（用于判定打劫 Ko）
        koPoint: -1,      // 当前劫禁点索引（视觉提示用）
      };
    },

    cloneState(st) {
      return {
        size: st.size,
        komi: st.komi,
        board: new Int8Array(st.board),
        turn: st.turn,
        capturesBlack: st.capturesBlack,
        capturesWhite: st.capturesWhite,
        consecutivePasses: st.consecutivePasses,
        prevBoardSig: st.prevBoardSig,
        koPoint: st.koPoint,
      };
    },

    // BFS 计算整块连通棋子的棋串与精确气集合
    getGroup(board, size, r, c) {
      const start = r * size + c;
      const color = board[start];
      if (color === EMPTY) return { stones: [], liberties: new Set() };

      const visited = new Uint8Array(size * size);
      const stones = [];
      const liberties = new Set();
      const queue = [start];
      visited[start] = 1;

      while (queue.length > 0) {
        const cur = queue.pop();
        stones.push(cur);
        const cr = (cur / size) | 0;
        const cc = cur % size;
        for (let d = 0; d < 4; d++) {
          const nr = cr + ORTHO[d][0];
          const nc = cc + ORTHO[d][1];
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
          const nIdx = nr * size + nc;
          const p = board[nIdx];
          if (p === EMPTY) {
            liberties.add(nIdx);
          } else if (p === color && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }

      return { stones, liberties };
    },

    // 尝试在 (r, c) 落子：严格校验占格、提子、禁自杀与打劫 Ko
    tryPlay(state, r, c) {
      const size = state.size;
      if (r < 0 || r >= size || c < 0 || c >= size) return { ok: false, reason: '超出棋盘范围' };
      const idx = r * size + c;
      if (state.board[idx] !== EMPTY) return { ok: false, reason: '此处已有棋子' };

      const side = state.turn;
      const opp = -side;
      const curSig = boardSignature(state.board);
      const nextBoard = new Int8Array(state.board);
      nextBoard[idx] = side;

      // 1. 检查四周敌方棋串是否无气 -> 提子
      const captured = [];
      const checkedOpp = new Uint8Array(size * size);
      for (let d = 0; d < 4; d++) {
        const nr = r + ORTHO[d][0];
        const nc = c + ORTHO[d][1];
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
        const nIdx = nr * size + nc;
        if (nextBoard[nIdx] === opp && !checkedOpp[nIdx]) {
          const grp = this.getGroup(nextBoard, size, nr, nc);
          for (let i = 0; i < grp.stones.length; i++) checkedOpp[grp.stones[i]] = 1;
          if (grp.liberties.size === 0) {
            for (let i = 0; i < grp.stones.length; i++) {
              nextBoard[grp.stones[i]] = EMPTY;
              captured.push(grp.stones[i]);
            }
          }
        }
      }

      // 2. 禁止自杀校验（提子后己方仍无气则非法）
      const ownGrp = this.getGroup(nextBoard, size, r, c);
      if (ownGrp.liberties.size === 0) {
        return { ok: false, reason: '禁着点：落子后己方无气（禁止自杀）' };
      }

      // 3. 打劫禁手（Ko）校验：不能立刻还原到上一步全盘形状
      const nextSig = boardSignature(nextBoard);
      if (state.prevBoardSig && nextSig === state.prevBoardSig) {
        return { ok: false, reason: '打劫禁手：不能立刻提回劫争，请先在别处寻劫材！' };
      }

      // 计算新劫点提示（仅当提 1 子且自身成单子单气时构成直接劫形）
      let koPoint = -1;
      if (captured.length === 1 && ownGrp.stones.length === 1 && ownGrp.liberties.size === 1) {
        koPoint = captured[0];
      }

      const nextState = {
        size,
        komi: state.komi,
        board: nextBoard,
        turn: opp,
        capturesBlack: state.capturesBlack + (side === BLACK ? captured.length : 0),
        capturesWhite: state.capturesWhite + (side === WHITE ? captured.length : 0),
        consecutivePasses: 0,
        prevBoardSig: curSig,
        koPoint,
      };

      return {
        ok: true,
        nextState,
        capturedCount: captured.length,
        capturedStones: captured,
      };
    },

    applyPass(state) {
      return {
        size: state.size,
        komi: state.komi,
        board: new Int8Array(state.board),
        turn: -state.turn,
        capturesBlack: state.capturesBlack,
        capturesWhite: state.capturesWhite,
        consecutivePasses: state.consecutivePasses + 1,
        prevBoardSig: boardSignature(state.board),
        koPoint: -1,
      };
    },

    // 判断是否为己方真眼（AI 绝不能主动填死自己的真眼）
    isOwnTrueEye(board, size, r, c, side) {
      if (board[r * size + c] !== EMPTY) return false;
      for (let d = 0; d < 4; d++) {
        const nr = r + ORTHO[d][0], nc = c + ORTHO[d][1];
        if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
          if (board[nr * size + nc] !== side) return false;
        }
      }
      // 角/边眼要求所有对角均为己子；中腹眼要求至少 3 个对角为己子
      let diagTotal = 0, diagOwn = 0;
      for (let d = 0; d < 4; d++) {
        const nr = r + DIAG[d][0], nc = c + DIAG[d][1];
        if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
          diagTotal++;
          if (board[nr * size + nc] === side) diagOwn++;
        }
      }
      return diagTotal < 4 ? (diagOwn === diagTotal) : (diagOwn >= 3);
    },

    // 中国数子法点目与形势判断（黑子 + 黑空 vs 白子 + 白空 + 贴目）
    scoreChinese(board, size, komi) {
      const totalCells = size * size;
      const visited = new Uint8Array(totalCells);
      const territoryMap = new Int8Array(totalCells); // 1=黑空, -1=白空, 0=单官/有子
      let blackStones = 0, whiteStones = 0;
      let blackTerr = 0, whiteTerr = 0;

      for (let i = 0; i < totalCells; i++) {
        if (board[i] === BLACK) blackStones++;
        else if (board[i] === WHITE) whiteStones++;
      }

      for (let i = 0; i < totalCells; i++) {
        if (board[i] !== EMPTY || visited[i]) continue;
        const region = [];
        const queue = [i];
        visited[i] = 1;
        let touchesBlack = false, touchesWhite = false;

        while (queue.length > 0) {
          const cur = queue.pop();
          region.push(cur);
          const cr = (cur / size) | 0, cc = cur % size;
          for (let d = 0; d < 4; d++) {
            const nr = cr + ORTHO[d][0], nc = cc + ORTHO[d][1];
            if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
            const nIdx = nr * size + nc;
            const p = board[nIdx];
            if (p === BLACK) touchesBlack = true;
            else if (p === WHITE) touchesWhite = true;
            else if (!visited[nIdx]) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }

        if (touchesBlack && !touchesWhite) {
          blackTerr += region.length;
          for (let k = 0; k < region.length; k++) territoryMap[region[k]] = BLACK;
        } else if (touchesWhite && !touchesBlack) {
          whiteTerr += region.length;
          for (let k = 0; k < region.length; k++) territoryMap[region[k]] = WHITE;
        }
      }

      const kVal = komi !== undefined ? komi : getDefaultKomi(size);
      const blackTotal = blackStones + blackTerr;
      const whiteTotal = whiteStones + whiteTerr + kVal;
      const diff = +(blackTotal - whiteTotal).toFixed(1);

      return {
        blackStones, whiteStones,
        blackTerr, whiteTerr,
        komi: kVal,
        blackTotal,
        whiteTotal: +whiteTotal.toFixed(1),
        diff,
        winner: diff > 0 ? BLACK : (diff < 0 ? WHITE : 0),
        territoryMap,
      };
    },
  };

  // ==================== 2. 围棋启发式战术 AI ====================
  const GoAI = {
    DIFFICULTIES: {
      1: { name: '入门棋童', desc: '轻松趣味，懂得基本提子与连片，适合围棋启蒙', noise: 22, lookahead: false },
      2: { name: '业余棋友', desc: '懂得打吃、救子、金角银边与收官，对弈体验舒适', noise: 6, lookahead: false },
      3: { name: '棋院高手', desc: '结合战术前瞻计算与实地评估，攻守有章法', noise: 0, lookahead: true },
    },

    findBestMove(state, options) {
      const opts = options || {};
      const level = opts.level || 2;
      const preset = this.DIFFICULTIES[level] || this.DIFFICULTIES[2];
      const size = state.size;
      const side = state.turn;
      const opp = -side;
      const board = state.board;
      const stars = getStarPoints(size);

      let stoneCount = 0;
      for (let i = 0; i < board.length; i++) if (board[i] !== EMPTY) stoneCount++;

      // 如果对手刚刚停一手且棋局已明显占优或收官完毕，考虑顺势停一手结算
      const curScore = GoEngine.scoreChinese(board, size, state.komi);
      const myAdvantage = side === BLACK ? curScore.diff : -curScore.diff;

      const candidates = [];

      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          const idx = r * size + c;
          if (board[idx] !== EMPTY) continue;
          // 绝不填自己真眼！
          if (GoEngine.isOwnTrueEye(board, size, r, c, side)) continue;

          const res = GoEngine.tryPlay(state, r, c);
          if (!res.ok) continue;

          let score = 0;
          let tag = '布局扩张实地';
          const nb = res.nextState.board;

          // 1. 提子奖励
          if (res.capturedCount > 0) {
            score += 130 + res.capturedCount * 95;
            tag = `提掉对方 ${res.capturedCount} 枚棋子`;
          }

          // 2. 落子后己方气数评估（严惩自送打吃）
          const ownGrp = GoEngine.getGroup(nb, size, r, c);
          if (ownGrp.liberties.size === 1) {
            if (res.capturedCount === 0) {
              score -= 90 + ownGrp.stones.length * 25; // 自投罗网
            }
          } else {
            score += Math.min(ownGrp.liberties.size, 6) * 6;
          }

          // 3. 救活己方被打吃（1气）的棋串
          let savedOwn = 0;
          for (let d = 0; d < 4; d++) {
            const nr = r + ORTHO[d][0], nc = c + ORTHO[d][1];
            if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
            if (board[nr * size + nc] === side) {
              const oldGrp = GoEngine.getGroup(board, size, nr, nc);
              if (oldGrp.liberties.size === 1 && ownGrp.liberties.size >= 2) {
                savedOwn += oldGrp.stones.length;
              }
            }
          }
          if (savedOwn > 0) {
            score += 110 + savedOwn * 70;
            tag = '及时长气救出危棋';
          }

          // 4. 打吃对手（把对手气数压到 1 气）或紧气
          let atariOpp = 0;
          const seenOpp = new Set();
          for (let d = 0; d < 4; d++) {
            const nr = r + ORTHO[d][0], nc = c + ORTHO[d][1];
            if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
            const nIdx = nr * size + nc;
            if (nb[nIdx] === opp && !seenOpp.has(nIdx)) {
              const og = GoEngine.getGroup(nb, size, nr, nc);
              og.stones.forEach((s) => seenOpp.add(s));
              if (og.liberties.size === 1) {
                atariOpp += og.stones.length;
              } else if (og.liberties.size === 2) {
                score += 18;
              }
            }
          }
          if (atariOpp > 0 && ownGrp.liberties.size >= 2) {
            score += 65 + atariOpp * 35;
            if (res.capturedCount === 0 && savedOwn === 0) tag = '先手打吃施压对方';
          }

          // 5. 开局星位与金角银边（避免开局走一路死亡线）
          const edgeDist = Math.min(r, c, size - 1 - r, size - 1 - c);
          if (stoneCount < size * 1.4) {
            if (edgeDist === 0) score -= 35;
            else if (edgeDist === 2 || edgeDist === 3) score += 22;
            else if (edgeDist === 1) score += 4;
            for (let s = 0; s < stars.length; s++) {
              if (stars[s][0] === r && stars[s][1] === c) {
                score += 28;
                if (tag === '布局扩张实地') tag = '抢占星位要津';
              }
            }
          } else {
            if (edgeDist === 0) score -= 8;
          }

          // 6. 局部贴靠/联络与棋形（避免离群孤子，也不扎堆）
          let adjOwn = 0, adjOpp = 0, diagOwn = 0, diagOpp = 0;
          for (let d = 0; d < 4; d++) {
            const nr = r + ORTHO[d][0], nc = c + ORTHO[d][1];
            if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
              if (board[nr * size + nc] === side) adjOwn++;
              else if (board[nr * size + nc] === opp) adjOpp++;
            }
            const dr = r + DIAG[d][0], dc = c + DIAG[d][1];
            if (dr >= 0 && dr < size && dc >= 0 && dc < size) {
              if (board[dr * size + dc] === side) diagOwn++;
              else if (board[dr * size + dc] === opp) diagOpp++;
            }
          }
          score += diagOwn * 7 + adjOpp * 9 + diagOpp * 5;
          if (adjOwn >= 3 && adjOpp === 0 && res.capturedCount === 0) score -= 28; // 避免在自家地盘里瞎填子

          // 7. 若落在对手已明显围死的纯大空内部无后续气，减分；落在边界官子加分
          const cellOwner = curScore.territoryMap[idx];
          if (cellOwner === side && adjOpp === 0 && res.capturedCount === 0 && savedOwn === 0) {
            score -= 55; // 不往自家已围牢的空里浪费手数
          }

          candidates.push({ r, c, score, tag, nextState: res.nextState });
        }
      }

      if (candidates.length === 0) return { pass: true, reason: '已无有利落点，选择停一手准备点目。' };

      candidates.sort((a, b) => b.score - a.score);

      // 高难度做一层实地 + 对手反扑前瞻（聚焦前 10 候选）
      if (preset.lookahead && !opts.fast) {
        const topK = candidates.slice(0, Math.min(10, candidates.length));
        for (let i = 0; i < topK.length; i++) {
          const item = topK[i];
          const scAfter = GoEngine.scoreChinese(item.nextState.board, size, state.komi);
          const terrGain = (side === BLACK ? scAfter.diff : -scAfter.diff) - myAdvantage;
          item.score += terrGain * 14;
        }
        topK.sort((a, b) => b.score - a.score);
        candidates[0] = topK[0];
      }

      // 收官判停：如果对手已停一手且最佳着法分数很低（无官子可收），或全盘已无正收益着法
      if (candidates[0].score < -12 || (state.consecutivePasses >= 1 && candidates[0].score < 16 && myAdvantage > 0)) {
        return { pass: true, reason: '棋局官子已尽，停一手进入点目结算。' };
      }

      let chosen = candidates[0];
      if (preset.noise > 0 && !opts.noNoise && candidates.length > 1) {
        const pool = candidates.filter((x) => x.score >= chosen.score - preset.noise).slice(0, 3);
        chosen = pool[(Math.random() * pool.length) | 0];
      }

      return { pass: false, r: chosen.r, c: chosen.c, score: chosen.score, reason: chosen.tag };
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { GoEngine, GoAI };
    return;
  }

  // ==================== 3. 浏览器渲染与交互控制器 ====================
  const BOARD_THEMES = {
    wood: { frame: '#5b3016', bg1: '#e6be82', bg2: '#d5a15c', line: '#4c2712', grain: 'rgba(110,56,18,0.075)', coord: 'rgba(84,42,18,0.68)' },
    ink:  { frame: '#3a4148', bg1: '#f4efe2', bg2: '#e7dec9', line: '#2c3138', grain: 'rgba(60,68,76,0.045)', coord: 'rgba(58,66,76,0.68)' },
    night:{ frame: '#1e1813', bg1: '#2e241c', bg2: '#221a14', line: '#b59264', grain: 'rgba(255,214,158,0.035)', coord: 'rgba(202,168,118,0.65)' },
  };

  class GoApp {
    constructor() {
      this.E = GoEngine;
      this.AI = GoAI;
      this.sound = new root.XiangqiSound();
      this.Online = root.XiangqiOnline || null;

      const prefs = this._loadJSON('go_prefs_v1', {});
      this.theme = (root.BoardHubTheme ? root.BoardHubTheme.get(prefs.theme || 'wood') : (prefs.theme || 'wood'));
      this.soundEnabled = prefs.soundEnabled !== false;
      this.aiLevel = prefs.aiLevel || 2;
      this.boardSize = prefs.boardSize || 9;
      this.humanSide = prefs.humanSide === WHITE ? WHITE : BLACK;
      this.onlineNickname = prefs.onlineNickname || '';

      this.mode = 'ai'; // 'ai' | 'online' | 'pvp'
      this.state = this.E.createState(this.boardSize);
      this.history = []; // [{ stateBefore, move: { pass, r, c, side, coord, captured } }]
      this.showTerritory = false;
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
        topicPrefix: 'chuhan-go-v1/room/',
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

        stripTop: $('strip-top'), badgeTop: $('badge-top'), nameTop: $('name-top'), turnTop: $('turn-top'), capTop: $('cap-top'),
        stripBottom: $('strip-bottom'), badgeBottom: $('badge-bottom'), nameBottom: $('name-bottom'), turnBottom: $('turn-bottom'), capBottom: $('cap-bottom'),

        cardAiSettings: $('card-ai-settings'),
        cardOnlinePanel: $('card-online-panel'),
        cardPvpPanel: $('card-pvp-panel'),
        navOnlineDot: $('nav-online-dot'),

        diffGrid: $('diff-grid'), diffDesc: $('diff-desc'),
        sizePicker: $('size-picker'), pvpSizePicker: $('pvp-size-picker'), onlineSizePicker: $('online-size-picker'),
        sidePicker: $('side-picker'),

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
        btnPass: $('btn-pass'), btnTerritory: $('btn-territory'), btnHint: $('btn-hint'),
        btnUndo: $('btn-undo'), btnNew: $('btn-new'), btnResign: $('btn-resign'),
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
          this._savePrefs(); this._updateDiffUI(); this._updateStrips();
        });
      });

      const bindSize = (el, restart) => {
        el.querySelectorAll('.pill-opt').forEach((b) => {
          b.addEventListener('click', () => {
            const sz = parseInt(b.dataset.size, 10) || 9;
            this.boardSize = sz;
            this._savePrefs();
            this._updateSizeUI();
            if (restart) this.startNewGame();
          });
        });
      };
      bindSize(this.dom.sizePicker, true);
      bindSize(this.dom.pvpSizePicker, true);
      bindSize(this.dom.onlineSizePicker, false);

      this.dom.sidePicker.querySelectorAll('.pill-opt').forEach((b) => {
        b.addEventListener('click', () => {
          const s = parseInt(b.dataset.side, 10);
          if (s === this.humanSide) return;
          this.humanSide = s;
          this._savePrefs(); this._updateSideUI();
          this.startNewGame();
        });
      });

      // Canvas 点击
      const getRC = (ev) => {
        const rect = this.dom.canvas.getBoundingClientRect();
        const x = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
        const y = (ev.touches ? ev.touches[0].clientY : ev.clientY) - rect.top;
        const c = Math.round((x - this.pad) / this.cell);
        const r = Math.round((y - this.pad) / this.cell);
        const sz = this.state.size;
        if (r < 0 || r >= sz || c < 0 || c >= sz) return null;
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
        if (changed) { this.hoverRC = rc; this.dom.canvas.style.cursor = rc ? 'pointer' : 'default'; this.render(); }
      });
      this.dom.canvas.addEventListener('pointerleave', () => { this.hoverRC = null; this.render(); });

      // 动作按钮
      this.dom.btnPass.addEventListener('click', () => this.handlePass(false));
      this.dom.btnTerritory.addEventListener('click', () => {
        this.showTerritory = !this.showTerritory;
        this.dom.btnTerritory.classList.toggle('primary', this.showTerritory);
        this.render();
        const sc = this.E.scoreChinese(this.state.board, this.state.size, this.state.komi);
        const lead = sc.diff > 0 ? `黑领先 ${sc.diff} 目` : (sc.diff < 0 ? `白领先 ${Math.abs(sc.diff)} 目` : '双方均势');
        this.setCoach(`【形势判断（中国数子法，黑贴 ${sc.komi} 目）】黑 ${sc.blackTotal}（子${sc.blackStones}+空${sc.blackTerr}） vs 白 ${sc.whiteTotal}（子${sc.whiteStones}+空${sc.whiteTerr}+贴${sc.komi}） → ${lead}。`);
      });
      this.dom.btnHint.addEventListener('click', () => this.requestHint());
      this.dom.btnUndo.addEventListener('click', () => {
        if (this.mode === 'online') this.requestOnlineUndo();
        else this.undoMove();
      });
      this.dom.btnNew.addEventListener('click', () => {
        if (this.mode === 'online') {
          if (this.gameOver) this.requestOnlineRematch();
          else this.scoreAndFinish();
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

      // 联机事件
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
      this._updateSoundBtn(); this._updateDiffUI(); this._updateSizeUI(); this._updateSideUI();
    }

    setTheme(t, skipSave) {
      this.theme = t;
      if (root.BoardHubTheme) root.BoardHubTheme.set(t);
      document.body.setAttribute('data-theme', t);
      document.querySelectorAll('.theme-btn').forEach((b) => b.classList.toggle('active', b.dataset.theme === t));
      this.bgDirty = true; this.render();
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

    _updateSizeUI() {
      [this.dom.sizePicker, this.dom.pvpSizePicker, this.dom.onlineSizePicker].forEach((el) => {
        el.querySelectorAll('.pill-opt').forEach((b) => b.classList.toggle('active', parseInt(b.dataset.size, 10) === this.boardSize));
      });
    }

    _updateSideUI() {
      this.dom.sidePicker.querySelectorAll('.pill-opt').forEach((b) => b.classList.toggle('active', parseInt(b.dataset.side, 10) === this.humanSide));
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
        this._resetBoard(this.boardSize);
        this._updateOnlineVisibility();
        this._updateStrips(); this._updateButtons();
        this.setCoach('欢迎来到围棋好友联机！房主可选 9/13/19 路建房，发链接给微信好友即刻手谈！');
      } else {
        this.startNewGame();
      }
    }

    _resetBoard(size) {
      this.state = this.E.createState(size || this.boardSize);
      this.history = [];
      this.hintPoint = null;
      this.gameOver = false;
      this.aiThinking = false;
      this.showTerritory = false;
      this.dom.btnTerritory.classList.remove('primary');
      this.dom.gameoverCard.classList.remove('visible');
      this._resizeCanvas();
      this._renderMoveList();
    }

    startNewGame(silent) {
      this._resetBoard(this.boardSize);
      this._updateStrips(); this._updateButtons();
      if (this.mode === 'ai') {
        const p = this.AI.DIFFICULTIES[this.aiLevel];
        if (this.humanSide === WHITE) {
          this.setCoach(`新局开启（${this.boardSize}路 · 黑贴${this.state.komi}目）！你执白后手，由「${p.name}」先行…`);
          this._triggerAI();
        } else {
          this.setCoach(`新局开启（${this.boardSize}路 · 黑贴${this.state.komi}目）！你执黑先手，随时可点「📊 形势判断」查看实地。`);
        }
      } else if (this.mode === 'pvp') {
        this.setCoach(`双人同屏围棋（${this.boardSize}路）开始，黑方先行！双方连续停一手将自动点目。`);
      }
      if (!silent) this.sound.playSelect();
    }

    handleClick(r, c) {
      if (this.gameOver || this.aiThinking) return;
      if (this.mode === 'ai' && this.state.turn !== this.humanSide) return;
      if (this.mode === 'online') {
        if (!this.onlineInRoom || !this.onlinePeerConnected || this.onlineRole === 'spectator' || this.state.turn !== this.onlineMySide) return;
      }

      const res = this.E.tryPlay(this.state, r, c);
      if (!res.ok) {
        this.sound.playIllegal();
        this.setCoach('⚠️ ' + res.reason);
        return;
      }

      this._commitMove({ pass: false, r, c, side: this.state.turn, coord: rcToCoord(this.state.size, r, c), captured: res.capturedCount }, res.nextState, false);
    }

    handlePass(fromRemote) {
      if (this.gameOver || (this.aiThinking && !fromRemote)) return;
      if (!fromRemote && this.mode === 'ai' && this.state.turn !== this.humanSide) return;
      if (!fromRemote && this.mode === 'online') {
        if (!this.onlinePeerConnected || this.onlineRole === 'spectator' || this.state.turn !== this.onlineMySide) return;
      }
      const nextState = this.E.applyPass(this.state);
      this._commitMove({ pass: true, r: -1, c: -1, side: this.state.turn, coord: '停一手', captured: 0 }, nextState, fromRemote);
    }

    _commitMove(mv, nextState, fromRemote) {
      this.history.push({ stateBefore: this.E.cloneState(this.state), move: mv });
      this.state = nextState;
      this.hintPoint = null;

      if (this.mode === 'online' && !fromRemote && this.onlineClient && this.onlineInRoom) {
        this.onlineClient.send('move', { pass: mv.pass, r: mv.r, c: mv.c, ply: this.history.length, round: this.onlineRound });
      }

      if (mv.pass) {
        this.sound.playSelect();
        if (this.state.consecutivePasses >= 2) {
          this.scoreAndFinish();
          return;
        }
        this.setCoach(`${mv.side === BLACK ? '黑方' : '白方'}选择「停一手」。若下一手对方也停一手，将立即自动点目结算！`);
      } else if (mv.captured > 0) {
        this.sound.playCapture();
        this.showStamp(`提 ${mv.captured} 子`, 'type-capture');
        this.setCoach(`${mv.side === BLACK ? '黑方' : '白方'}落子 ${mv.coord}，提掉对方 ${mv.captured} 枚棋子！`);
      } else {
        this.sound.playMove();
        if (this.mode === 'online') {
          this.setCoach(fromRemote ? `好友落子 ${mv.coord}，轮到你走！` : `你落子 ${mv.coord}，等待好友应招…`);
        }
      }

      this.render();
      this._renderMoveList();
      this._updateStrips();
      this._updateButtons();

      if (!this.gameOver && this.mode === 'ai' && this.state.turn !== this.humanSide) {
        this._triggerAI();
      }
    }

    _triggerAI() {
      this.aiThinking = true;
      this._updateStrips(); this._updateButtons();
      setTimeout(() => {
        if (this.gameOver || this.mode !== 'ai') { this.aiThinking = false; return; }
        const mv = this.AI.findBestMove(this.state, { level: this.aiLevel });
        this.aiThinking = false;
        if (!mv || mv.pass) {
          this.handlePass(true);
        } else {
          const res = this.E.tryPlay(this.state, mv.r, mv.c);
          if (res.ok) {
            this._commitMove({ pass: false, r: mv.r, c: mv.c, side: this.state.turn, coord: rcToCoord(this.state.size, mv.r, mv.c), captured: res.capturedCount }, res.nextState, true);
            if (!this.gameOver && res.capturedCount === 0) this.setCoach(`AI 落子 ${rcToCoord(this.state.size, mv.r, mv.c)}，轮到你走！`);
          } else {
            this.handlePass(true);
          }
        }
      }, 240);
    }

    requestHint() {
      if (this.mode === 'online' || this.gameOver || this.aiThinking) return;
      const mv = this.AI.findBestMove(this.state, { level: 3, noNoise: true });
      if (!mv || mv.pass) {
        this.sound.playHint();
        this.setCoach('军师支招：棋局已近尾声，建议点「停一手」进入点目结算。');
      } else {
        this.hintPoint = { r: mv.r, c: mv.c };
        this.render();
        this.sound.playHint();
        this.setCoach(`军师支招：落子 ${rcToCoord(this.state.size, mv.r, mv.c)} — ${mv.reason}。`);
      }
    }

    undoMove() {
      if (this.history.length === 0 || this.aiThinking) return;
      const steps = (this.mode === 'ai' && this.state.turn === this.humanSide && this.history.length >= 2) ? 2 : 1;
      for (let i = 0; i < steps && this.history.length > 0; i++) {
        const rec = this.history.pop();
        this.state = rec.stateBefore;
      }
      this.hintPoint = null; this.gameOver = false;
      this.dom.gameoverCard.classList.remove('visible');
      this.render(); this._renderMoveList(); this._updateStrips(); this._updateButtons();
      this.sound.playSelect();
      this.setCoach('已悔棋，请重新思考落子！');
    }

    scoreAndFinish() {
      if (this.gameOver) return;
      this.showTerritory = true;
      this.dom.btnTerritory.classList.add('primary');
      const sc = this.E.scoreChinese(this.state.board, this.state.size, this.state.komi);
      const desc = `中国数子法（黑贴 ${sc.komi} 目）：黑 ${sc.blackTotal}（子${sc.blackStones}+空${sc.blackTerr}） vs 白 ${sc.whiteTotal}（子${sc.whiteStones}+空${sc.whiteTerr}+贴${sc.komi}），${sc.winner === BLACK ? '黑胜 ' + sc.diff : '白胜 ' + Math.abs(sc.diff)} 目！`;
      this._finishGame(sc.winner, desc);
    }

    resignGame() {
      if (this.gameOver) return;
      if (this.mode === 'online') {
        if (!this.onlinePeerConnected || this.onlineRole === 'spectator') return;
        this.onlineClient.send('resign', { loserSide: this.onlineMySide, round: this.onlineRound });
        this._finishGame(-this.onlineMySide, (this.onlineMySide === BLACK ? '黑方' : '白方') + '中盘认输');
        return;
      }
      const loser = this.mode === 'ai' ? this.humanSide : this.state.turn;
      this._finishGame(-loser, (loser === BLACK ? '黑方' : '白方') + '中盘认输');
    }

    _finishGame(winner, desc) {
      this.gameOver = true; this.aiThinking = false;
      const title = winner === BLACK ? '黑方胜' : (winner === WHITE ? '白方胜' : '和棋');
      const myWin = (this.mode === 'ai' && winner === this.humanSide)
        || (this.mode === 'online' && winner === this.onlineMySide)
        || (this.mode === 'pvp' && winner !== 0);
      if (myWin) this.sound.playWin(); else this.sound.playLose();

      this.showStamp(title, 'type-win');
      this.setCoach(`${title} — ${desc}`);
      this.dom.gameoverTitle.textContent = title;
      this.dom.gameoverDesc.textContent = desc;
      this.dom.btnGameoverPrimary.textContent = this.mode === 'online' ? '换先再来一局' : '再来一局';
      setTimeout(() => { if (this.gameOver) this.dom.gameoverCard.classList.add('visible'); }, 550);
      this.render(); this._updateStrips(); this._updateButtons();
    }

    // ==================== Canvas 棋盘绘制 ====================
    _resizeCanvas() {
      const parent = this.dom.canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const sidePx = Math.floor(Math.max(280, Math.min(rect.width, rect.height, 640)));
      const sz = this.state.size;
      this.dpr = Math.min(root.devicePixelRatio || 1, 2.5);
      this.sizePx = sidePx;
      this.cell = Math.floor(sidePx / (sz + 0.9));
      this.pad = Math.round((sidePx - this.cell * (sz - 1)) / 2);
      this.stoneR = Math.round(this.cell * 0.46);

      this.dom.canvas.width = Math.round(sidePx * this.dpr);
      this.dom.canvas.height = Math.round(sidePx * this.dpr);
      this.dom.canvas.style.width = sidePx + 'px';
      this.dom.canvas.style.height = sidePx + 'px';
      this.bgDirty = true;
      this.render();
    }

    _rebuildBg() {
      const th = BOARD_THEMES[this.theme] || BOARD_THEMES.wood;
      const s = this.sizePx, dpr = this.dpr, sz = this.state.size;
      this.bgCanvas.width = Math.round(s * dpr);
      this.bgCanvas.height = Math.round(s * dpr);
      const ctx = this.bgCanvas.getContext('2d');
      ctx.save(); ctx.scale(dpr, dpr);

      ctx.fillStyle = th.frame; ctx.fillRect(0, 0, s, s);
      const inset = 8;
      const g = ctx.createLinearGradient(inset, inset, s - inset, s - inset);
      g.addColorStop(0, th.bg1); g.addColorStop(0.55, th.bg2); g.addColorStop(1, th.bg1);
      ctx.fillStyle = g; ctx.fillRect(inset, inset, s - inset * 2, s - inset * 2);

      ctx.strokeStyle = th.grain; ctx.lineWidth = 1;
      for (let i = 0; i < 42; i++) {
        const y = inset + ((s - inset * 2) / 42) * i;
        ctx.beginPath(); ctx.moveTo(inset, y);
        ctx.bezierCurveTo(s * 0.33, y + Math.sin(i) * 4, s * 0.66, y - Math.sin(i) * 4, s - inset, y);
        ctx.stroke();
      }

      ctx.strokeStyle = th.line;
      for (let i = 0; i < sz; i++) {
        const p = this.pad + i * this.cell;
        ctx.lineWidth = (i === 0 || i === sz - 1) ? 2.0 : 1.05;
        ctx.beginPath(); ctx.moveTo(this.pad, p); ctx.lineTo(this.pad + this.cell * (sz - 1), p); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(p, this.pad); ctx.lineTo(p, this.pad + this.cell * (sz - 1)); ctx.stroke();
      }

      ctx.fillStyle = th.line;
      const stars = getStarPoints(sz);
      for (let i = 0; i < stars.length; i++) {
        ctx.beginPath();
        ctx.arc(this.pad + stars[i][1] * this.cell, this.pad + stars[i][0] * this.cell, Math.max(2.6, this.cell * 0.105), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = th.coord;
      ctx.font = `600 ${Math.max(9, Math.min(12, Math.round(this.cell * 0.28)))}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i < sz; i++) {
        const p = this.pad + i * this.cell;
        ctx.fillText(COL_LABELS[i], p, s - Math.max(10, this.pad * 0.36));
        ctx.fillText(String(sz - i), Math.max(11, this.pad * 0.36), p);
      }

      ctx.restore();
      this.bgDirty = false;
    }

    _drawStone(ctx, x, y, side, alpha) {
      const r = this.stoneR;
      ctx.save();
      ctx.globalAlpha = alpha !== undefined ? alpha : 1;
      ctx.beginPath(); ctx.arc(x + 1.5, y + 2.2, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.34)'; ctx.fill();
      const grad = ctx.createRadialGradient(x - r * 0.34, y - r * 0.34, r * 0.08, x, y, r);
      if (side === BLACK) {
        grad.addColorStop(0, '#5a606c'); grad.addColorStop(0.36, '#21242a'); grad.addColorStop(1, '#08090c');
      } else {
        grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.68, '#f0ece1'); grad.addColorStop(1, '#c8bfb0');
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
      const ctx = this.ctx, sz = this.state.size, board = this.state.board;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.dom.canvas.width, this.dom.canvas.height);
      ctx.drawImage(this.bgCanvas, 0, 0);
      ctx.scale(this.dpr, this.dpr);

      // 形势判断半透明领地标记
      if (this.showTerritory) {
        const sc = this.E.scoreChinese(board, sz, this.state.komi);
        const sq = Math.max(6, this.cell * 0.34);
        for (let r = 0; r < sz; r++) {
          for (let c = 0; c < sz; c++) {
            const ow = sc.territoryMap[r * sz + c];
            if (ow === 0) continue;
            const x = this.pad + c * this.cell, y = this.pad + r * this.cell;
            ctx.fillStyle = ow === BLACK ? 'rgba(15, 18, 24, 0.58)' : 'rgba(255, 252, 244, 0.78)';
            ctx.fillRect(x - sq / 2, y - sq / 2, sq, sq);
            ctx.strokeStyle = ow === BLACK ? 'rgba(255,255,255,0.35)' : 'rgba(40,40,40,0.45)';
            ctx.lineWidth = 1;
            ctx.strokeRect(x - sq / 2, y - sq / 2, sq, sq);
          }
        }
      }

      // 棋子
      for (let r = 0; r < sz; r++) {
        for (let c = 0; c < sz; c++) {
          const p = board[r * sz + c];
          if (p !== EMPTY) this._drawStone(ctx, this.pad + c * this.cell, this.pad + r * this.cell, p, 1);
        }
      }

      // 劫禁点红框提示
      if (this.state.koPoint >= 0) {
        const kr = (this.state.koPoint / sz) | 0, kc = this.state.koPoint % sz;
        const kx = this.pad + kc * this.cell, ky = this.pad + kr * this.cell;
        const ks = this.stoneR * 0.65;
        ctx.strokeStyle = '#e53935'; ctx.lineWidth = 2.2;
        ctx.strokeRect(kx - ks / 2, ky - ks / 2, ks, ks);
      }

      // 最后一手标记环
      if (this.history.length > 0) {
        const last = this.history[this.history.length - 1].move;
        if (!last.pass) {
          const lx = this.pad + last.c * this.cell, ly = this.pad + last.r * this.cell;
          ctx.beginPath(); ctx.arc(lx, ly, this.stoneR * 0.45, 0, Math.PI * 2);
          ctx.strokeStyle = last.side === BLACK ? '#f5b83d' : '#c62828';
          ctx.lineWidth = 2.2; ctx.stroke();
        }
      }

      // 军师支招金环
      if (this.hintPoint) {
        const hx = this.pad + this.hintPoint.c * this.cell, hy = this.pad + this.hintPoint.r * this.cell;
        ctx.beginPath(); ctx.arc(hx, hy, this.stoneR * 0.85, 0, Math.PI * 2);
        ctx.strokeStyle = '#f5b83d'; ctx.lineWidth = 3; ctx.stroke();
        ctx.fillStyle = 'rgba(245,184,61,0.28)'; ctx.fill();
      }

      // 悬停预览虚影
      if (this.hoverRC && !this.gameOver && !this.aiThinking && board[this.hoverRC.r * sz + this.hoverRC.c] === EMPTY) {
        const ok = (this.mode === 'pvp')
          || (this.mode === 'ai' && this.state.turn === this.humanSide)
          || (this.mode === 'online' && this.onlinePeerConnected && this.state.turn === this.onlineMySide);
        if (ok) this._drawStone(ctx, this.pad + this.hoverRC.c * this.cell, this.pad + this.hoverRC.r * this.cell, this.state.turn, 0.42);
      }

      ctx.restore();
    }

    _renderMoveList() {
      const n = this.history.length;
      this.dom.moveCountLabel.textContent = `共 ${n} 手 · ${this.state.size}路`;
      if (n === 0) {
        this.dom.moveList.innerHTML = '<div class="move-list-empty">尚未落子<br />黑方先行，黑贴 ' + this.state.komi + ' 目</div>';
        return;
      }
      const frag = document.createDocumentFragment();
      for (let i = 0; i < n; i += 2) {
        const row = document.createElement('div'); row.className = 'move-row';
        const m1 = this.history[i].move, m2 = this.history[i + 1] ? this.history[i + 1].move : null;
        row.innerHTML = `<span class="move-num">${Math.floor(i / 2) + 1}.</span>`
          + `<span class="move-cell black">● ${m1.coord}${m1.captured ? '×' + m1.captured : ''}</span>`
          + (m2 ? `<span class="move-cell" style="color:var(--text-secondary)">○ ${m2.coord}${m2.captured ? '×' + m2.captured : ''}</span>` : '<span></span>');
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
      const render = (side, strip, badge, nameEl, turnEl, capEl) => {
        const active = !this.gameOver && this.state.turn === side && (this.mode !== 'online' || this.onlinePeerConnected);
        strip.classList.toggle('active-turn', active);
        badge.className = 'player-badge ' + (side === BLACK ? 'black' : 'red');
        badge.textContent = side === BLACK ? '黑' : '白';
        nameEl.textContent = labelOf(side);
        turnEl.textContent = (this.aiThinking && side !== this.humanSide) ? '思考中…' : (this.mode === 'online' && side !== this.onlineMySide ? '对方思考中…' : '请落子');
        const caps = side === BLACK ? this.state.capturesBlack : this.state.capturesWhite;
        capEl.textContent = `提子：${caps} 枚`;
      };
      render(topSide, this.dom.stripTop, this.dom.badgeTop, this.dom.nameTop, this.dom.turnTop, this.dom.capTop);
      render(botSide, this.dom.stripBottom, this.dom.badgeBottom, this.dom.nameBottom, this.dom.turnBottom, this.dom.capBottom);
    }

    _updateButtons() {
      const n = this.history.length;
      if (this.mode === 'online') {
        const ok = this.onlineInRoom && this.onlinePeerConnected && this.onlineRole !== 'spectator';
        const myTurn = ok && this.state.turn === this.onlineMySide && !this.gameOver;
        this.dom.btnHint.disabled = true;
        this.dom.btnPass.disabled = !myTurn;
        this.dom.btnUndo.textContent = '↩️ 请求悔棋';
        this.dom.btnUndo.disabled = !ok || n === 0 || this.gameOver;
        this.dom.btnNew.textContent = this.gameOver ? '🔄 再来一局' : '🏁 点目结算';
        this.dom.btnNew.disabled = !ok || (!this.gameOver && n < 6);
        this.dom.btnResign.disabled = !ok || this.gameOver;
      } else {
        this.dom.btnHint.disabled = this.gameOver || this.aiThinking;
        this.dom.btnPass.disabled = this.gameOver || this.aiThinking;
        this.dom.btnUndo.textContent = '↩️ 悔棋';
        this.dom.btnUndo.disabled = n === 0 || this.aiThinking;
        this.dom.btnNew.textContent = '🔄 新开一局';
        this.dom.btnNew.disabled = false;
        this.dom.btnResign.disabled = this.gameOver;
      }
    }

    showStamp(text, cls) {
      const el = this.dom.stampBadge;
      el.className = 'stamp-badge ' + cls; el.textContent = text;
      void el.offsetWidth; el.classList.add('animate');
    }
    setCoach(msg) { this.dom.coachText.textContent = msg; }

    // ==================== 围棋好友联机 ====================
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
    _getMyName() { return (this.dom.onlineNickname.value.trim() || this.onlineNickname || (this.onlineRole === 'host' ? '房主' : '好友')).slice(0, 10); }
    _renderQuickChat() {
      if (!this.Online) return;
      this.dom.onlineQuickChat.innerHTML = '';
      this.Online.QUICK_PHRASES.forEach((p) => {
        const b = document.createElement('button'); b.className = 'chat-chip'; b.textContent = p;
        b.addEventListener('click', () => {
          if (!this.onlinePeerConnected) return;
          this.onlineClient.send('chat', { name: this._getMyName(), text: p });
          this.sound.playSelect(); this.setCoach(`💬 你：「${p}」`);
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
    _setPill(text, cls) { this.dom.onlineStatusPill.textContent = text; this.dom.onlineStatusPill.className = 'online-status-pill ' + cls; }

    createOnlineRoom() {
      const code = this.Online.generateRoomCode();
      clearInterval(this.onlineHelloTimer); clearInterval(this.onlineHbTimer);
      this.onlineInRoom = true; this.onlineRole = 'host';
      this.onlineHostId = this.onlineClient.peerId; this.onlineHostName = this._getMyName();
      this.onlineHostSide = this.onlineHostPrefSide; this.onlineMySide = this.onlineHostSide;
      this.onlineGuestId = ''; this.onlineGuestName = ''; this.onlinePeerConnected = false; this.onlineRound = 1;
      this._resetBoard(this.boardSize);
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
      this._resetBoard(this.boardSize);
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
      this._setRoomInUrl('', 0); this._updateOnlineVisibility();
      if (!silent) { this._resetBoard(this.boardSize); this._updateStrips(); this._updateButtons(); this.setCoach('已退出围棋房间。'); }
    }

    copyOnlineInvite() {
      if (!this.onlineInRoom) return;
      const code = this.onlineClient.roomCode, sv = this.onlineClient.serverIndex;
      const isWeb = window.location.protocol === 'http:' || window.location.protocol === 'https:';
      let text = `围棋（${this.state.size}路）联机房间号：${code}`;
      if (isWeb) {
        const u = new URL(window.location.href);
        u.searchParams.set('room', code);
        if (sv > 0) u.searchParams.set('sv', String(sv)); else u.searchParams.delete('sv');
        text = `来手谈一局围棋（${this.state.size}路）！点链接直接进房：${u.toString()} （房间号：${code}）`;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => { this.sound.playHint(); this.setCoach(`已复制围棋邀请链接（房间号 ${code}）！`); }).catch(() => {});
      }
    }

    _broadcastSync() {
      this.onlineClient.send('sync', {
        hostId: this.onlineHostId, hostName: this.onlineHostName, hostSide: this.onlineHostSide,
        guestId: this.onlineGuestId, guestName: this.onlineGuestName,
        boardSize: this.state.size,
        moves: this.history.map((h) => h.move.pass ? ['P'] : [h.move.r, h.move.c]),
        gameOver: this.gameOver, round: this.onlineRound,
      });
    }

    _applySync(snap) {
      const sz = snap.boardSize || 9;
      this.boardSize = sz; this._updateSizeUI();
      this._resetBoard(sz);
      const moves = snap.moves || [];
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        if (m[0] === 'P') {
          const ns = this.E.applyPass(this.state);
          this.history.push({ stateBefore: this.E.cloneState(this.state), move: { pass: true, r: -1, c: -1, side: this.state.turn, coord: '停一手', captured: 0 } });
          this.state = ns;
        } else {
          const r = m[0], c = m[1];
          const res = this.E.tryPlay(this.state, r, c);
          if (res.ok) {
            this.history.push({ stateBefore: this.E.cloneState(this.state), move: { pass: false, r, c, side: this.state.turn, coord: rcToCoord(sz, r, c), captured: res.capturedCount } });
            this.state = res.nextState;
          }
        }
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
          if (!this.onlinePeerConnected) this.setCoach(`围棋房间 ${this.onlineClient.roomCode}（${this.state.size}路）已就绪，复制邀请链接发给好友吧！`);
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
        this._setPill('🟠 重连中…', 'warn'); if (note) this.setCoach(note);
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
        if (!was && this.onlinePeerConnected) { this.sound.playHint(); this.setCoach(`已加入 ${this.state.size}路 围棋房间！你执${this.onlineMySide === BLACK ? '黑先手' : '白后手'}。`); }
        else if (this.onlineRound > prevR) { this.sound.playSelect(); this.setCoach(`第 ${this.onlineRound} 局开始！黑白互换！`); }
      } else if (msg.type === 'sync_req') {
        if (this.onlineRole === 'host') this._broadcastSync();
      } else if (msg.type === 'hb') {
        if ((msg.round > this.onlineRound) || (msg.round === this.onlineRound && msg.ply > this.history.length)) this.onlineClient.send('sync_req', {});
      } else if (msg.type === 'move') {
        if (msg.round !== this.onlineRound || msg.ply > this.history.length + 1) { this.onlineClient.send('sync_req', {}); return; }
        if (msg.ply === this.history.length + 1) {
          if (msg.pass) this.handlePass(true);
          else {
            const res = this.E.tryPlay(this.state, msg.r, msg.c);
            if (res.ok) this._commitMove({ pass: false, r: msg.r, c: msg.c, side: this.state.turn, coord: rcToCoord(this.state.size, msg.r, msg.c), captured: res.capturedCount }, res.nextState, true);
            else this.onlineClient.send('sync_req', {});
          }
        }
      } else if (msg.type === 'undo_req' && this.onlineRole !== 'spectator') {
        this._showReq('undo', msg.fromSide, `「${msg.name || '好友'}」请求悔棋，是否同意？`);
      } else if (msg.type === 'rematch_req' && this.onlineRole !== 'spectator') {
        this._showReq('rematch', msg.fromSide, `「${msg.name || '好友'}」邀请换先再来一局！`);
      } else if (msg.type === 'resign' && !this.gameOver) {
        this._finishGame(-msg.loserSide, (msg.loserSide === BLACK ? '黑方' : '白方') + '中盘认输');
      } else if (msg.type === 'chat') {
        this.sound.playHint(); this.setCoach(`💬 ${msg.name || '好友'}：「${msg.text}」`);
      } else if (msg.type === 'leave') {
        this.onlinePeerConnected = false; this._setPill('🟠 对方已离开', 'warn'); this._updateButtons();
        this.setCoach(`「${msg.name || '好友'}」已退出房间。`);
      }
    }

    _showReq(type, fromSide, text) { this.onlinePendingReq = { type, fromSide }; this.dom.onlineReqText.textContent = text; this.dom.onlineReqBar.classList.remove('hidden'); this.sound.playHint(); }
    requestOnlineUndo() { this.onlineClient.send('undo_req', { fromSide: this.onlineMySide, name: this._getMyName() }); this.setCoach('已发送悔棋请求…'); }
    requestOnlineRematch() { this.onlineClient.send('rematch_req', { fromSide: this.onlineMySide, name: this._getMyName() }); this.setCoach('已邀请换先再来一局…'); }

    _respondOnlineReq(accept) {
      const req = this.onlinePendingReq; this.onlinePendingReq = null; this.dom.onlineReqBar.classList.add('hidden');
      if (!req) return;
      this.onlineClient.send(req.type + '_resp', { accept });
      if (!accept) { this.setCoach('已拒绝请求，继续手谈！'); return; }
      if (req.type === 'undo') {
        const back = (this.state.turn === req.fromSide && this.history.length >= 2) ? 2 : 1;
        for (let i = 0; i < back && this.history.length > 0; i++) this.state = this.history.pop().stateBefore;
        this.gameOver = false;
        this.render(); this._renderMoveList(); this._updateStrips(); this._updateButtons();
        this._broadcastSync();
      } else if (req.type === 'rematch') {
        this.onlineHostSide = -this.onlineHostSide;
        this.onlineMySide = this.onlineRole === 'host' ? this.onlineHostSide : -this.onlineHostSide;
        this.onlineRound++;
        this._resetBoard(this.boardSize); this._updateStrips(); this._updateButtons();
        this._broadcastSync();
      }
    }

    _loadJSON(k, fb) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : fb; } catch (e) { return fb; } }
    _savePrefs() {
      try {
        localStorage.setItem('go_prefs_v1', JSON.stringify({
          theme: this.theme, soundEnabled: this.soundEnabled, aiLevel: this.aiLevel,
          boardSize: this.boardSize, humanSide: this.humanSide, onlineNickname: this.onlineNickname,
        }));
      } catch (e) {}
    }
  }

  root.addEventListener('DOMContentLoaded', () => { root.goApp = new GoApp(); });
})(typeof window !== 'undefined' ? window : this);
