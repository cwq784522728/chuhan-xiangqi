/**
 * 楚汉弈境 · 主交互控制器 (Xiangqi App Controller)
 * -------------------------------------------------
 * 整合：规则引擎、Blob Web Worker 后台 AI、12关经典残局、双人对弈、
 *      实时局势评估条、中文棋谱与复盘回放、计时器、主题与音效、本地持久化
 */
(function (root) {
  'use strict';

  const E = root.XiangqiEngine;
  const createEngineFn = root.createXiangqiEngine;
  const createAIFn = root.createXiangqiAI;
  const PUZZLES = root.XiangqiEndgames || [];
  const Online = root.XiangqiOnline || null;

  const STORAGE_KEYS = {
    SOLVED: 'xiangqi_solved_puzzles_v1',
    PREFS: 'xiangqi_prefs_v1',
    SAVED_GAME: 'xiangqi_saved_game_v1',
  };

  // --- 创建后台 Web Worker AI（file:// 与 http:// 均可无阻塞运行，失败自动优雅降级） ---
  class AIWorkerBridge {
    constructor() {
      this.worker = null;
      this.fallbackAI = createAIFn(E);
      this.reqId = 0;
      this.pending = new Map();
      this._initWorker();
    }

    _initWorker() {
      if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return;
      }
      try {
        const code = [
          'const createXiangqiEngine = ' + createEngineFn.toString() + ';',
          'const createXiangqiAI = ' + createAIFn.toString() + ';',
          'const E = createXiangqiEngine();',
          'const AI = createXiangqiAI(E);',
          'self.onmessage = function(ev) {',
          '  const d = ev.data || {};',
          '  try {',
          '    if (d.type === "clearTT") { AI.clearTT(); return; }',
          '    const pos = E.createPosition(d.fen);',
          '    const res = AI.searchBestMove(pos, d.options || {});',
          '    let explanation = "";',
          '    if (d.type === "hint" && res.move) {',
          '      explanation = AI.explainMove(pos, res.move, res);',
          '    }',
          '    self.postMessage({ id: d.id, ok: true, result: res, explanation });',
          '  } catch (err) {',
          '    self.postMessage({ id: d.id, ok: false, error: String(err && err.message || err) });',
          '  }',
          '};',
        ].join('\n');

        const blob = new Blob([code], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        this.worker = new Worker(url);
        this.worker.onmessage = (ev) => {
          const msg = ev.data;
          const cb = this.pending.get(msg.id);
          if (cb) {
            this.pending.delete(msg.id);
            if (msg.ok) cb.resolve(msg);
            else cb.reject(new Error(msg.error));
          }
        };
        this.worker.onerror = () => {
          // Worker 异常时降级至主线程
          this.worker = null;
        };
      } catch (e) {
        this.worker = null;
      }
    }

    clearTT() {
      if (this.worker) {
        try { this.worker.postMessage({ type: 'clearTT' }); } catch (e) {}
      }
      this.fallbackAI.clearTT();
    }

    request(type, fen, options) {
      const id = ++this.reqId;
      if (this.worker) {
        return new Promise((resolve, reject) => {
          this.pending.set(id, { resolve, reject });
          try {
            this.worker.postMessage({ id, type, fen, options });
          } catch (err) {
            this.pending.delete(id);
            this._runFallback(type, fen, options).then(resolve, reject);
          }
        });
      }
      return this._runFallback(type, fen, options);
    }

    _runFallback(type, fen, options) {
      return new Promise((resolve) => {
        setTimeout(() => {
          const pos = E.createPosition(fen);
          const result = this.fallbackAI.searchBestMove(pos, options || {});
          const explanation = (type === 'hint' && result.move)
            ? this.fallbackAI.explainMove(pos, result.move, result)
            : '';
          resolve({ ok: true, result, explanation });
        }, 30);
      });
    }
  }

  // --- 主应用状态与 UI 控制器 ---
  class XiangqiApp {
    constructor() {
      this.sound = new root.XiangqiSound();
      this.aiBridge = new AIWorkerBridge();
      this.localAI = createAIFn(E);

      // 读取持久化偏好
      const prefs = this._loadJSON(STORAGE_KEYS.PREFS, {});
      this.theme = (root.BoardHubTheme ? root.BoardHubTheme.get(prefs.theme || 'wood') : (prefs.theme || 'wood'));
      this.soundEnabled = prefs.soundEnabled !== false;
      this.showHints = prefs.showHints !== false;
      this.showEval = prefs.showEval !== false;
      this.aiLevel = prefs.aiLevel || 2;
      this.humanSide = prefs.humanSide === E.BLACK ? E.BLACK : E.RED;
      this.clockMinutes = prefs.clockMinutes || 0;
      this.pvpAutoFlip = !!prefs.pvpAutoFlip;
      this.onlineNickname = prefs.onlineNickname || '';

      this.solvedPuzzles = new Set(this._loadJSON(STORAGE_KEYS.SOLVED, []));

      // 对局运行时状态
      this.mode = 'ai'; // 'ai' | 'online' | 'endgame' | 'pvp'
      this.pos = E.createPosition(E.INITIAL_FEN);
      this.startFen = E.INITIAL_FEN;
      this.moveHistory = []; // [{ move, chinese, coord, side, captured, gaveCheck, fenAfter, hashAfter }]
      this.historyMeta = []; // [{ hash, moverSide, gaveCheck }] 含初始局面
      this.selectedSq = -1;
      this.legalTargets = [];
      this.hintArrow = null;
      this.flipped = this.humanSide === E.BLACK;
      this.gameOver = false;
      this.gameResult = null;
      this.aiThinking = false;
      this.hintThinking = false;
      this.activeTurnToken = 0;

      // 好友联机状态
      this.onlineHostPrefSide = E.RED;
      this.onlineInRoom = false;
      this.onlineRole = ''; // 'host' | 'guest' | 'spectator'
      this.onlineMySide = 0;
      this.onlineHostId = '';
      this.onlineHostName = '';
      this.onlineHostSide = E.RED;
      this.onlineGuestId = '';
      this.onlineGuestName = '';
      this.onlinePeerConnected = false;
      this.onlineRound = 1;
      this.onlinePendingReq = null; // { type: 'undo'|'draw'|'rematch', fromSide, fromName }
      this.onlineHelloTimer = null;
      this.onlineHbTimer = null;
      this.onlineWatchdogTimer = null;
      this.onlineLastPeerHb = 0;
      this.onlineClient = Online ? new Online.XiangqiOnlineClient({
        onStatusChange: (st, note) => this._handleOnlineStatus(st, note),
        onMessage: (msg) => this._handleOnlineMessage(msg),
        onError: (err) => this.setCoach('联机提示：' + err),
      }) : null;

      // 残局模式状态
      this.currentPuzzleIdx = 0;
      this.puzzleRedMovesUsed = 0;

      // 复盘查看状态（null 表示实战实时状态；0..moveHistory.length 表示复盘第 k 步）
      this.replayIndex = null;

      // 计时器状态
      this.timeRedSec = 0;
      this.timeBlackSec = 0;
      this.clockTimer = null;

      // 局势评分（红方视角厘兵）
      this.evalRedCp = 0;
      this.evalMateText = '';

      this._cacheDom();
      this.renderer = new root.XiangqiBoardRenderer(this.dom.canvas, E, {
        theme: this.theme,
        onSquareClick: (sq) => this.handleSquareClick(sq),
      });

      this._bindUI();
      this._applyPreferencesToUI();
      this._renderEndgameGrid();
      this._renderQuickChatButtons();
      this._updateSolvedBadge();

      // 若 URL 携带 ?room=XXXXXX，自动进入好友联机房；否则恢复上次未完棋局或开新局
      const urlRoom = this._getRoomFromUrl();
      if (urlRoom.room && this.onlineClient) {
        this.switchMode('online');
        this.dom.onlineRoomInput.value = urlRoom.room;
        this.joinOnlineRoom(urlRoom.room, urlRoom.sv, urlRoom.hasSv);
      } else if (!this._tryRestoreGame()) {
        this.startNewGame({ silent: true });
      }

      window.addEventListener('resize', () => this.renderer.resize());
      window.addEventListener('beforeunload', () => {
        if (this.onlineInRoom && this.onlineClient) {
          this.onlineClient.send('leave', { name: this._getMyOnlineName() });
        }
      });
    }

    _cacheDom() {
      const $ = (id) => document.getElementById(id);
      this.dom = {
        canvas: $('board-canvas'),
        boardWrap: $('board-wrap'),
        stampBadge: $('stamp-badge'),
        gameoverCard: $('gameover-card'),
        gameoverTitle: $('gameover-title'),
        gameoverDesc: $('gameover-desc'),
        btnGameoverPrimary: $('btn-gameover-primary'),
        btnGameoverClose: $('btn-gameover-close'),

        replayBanner: $('replay-banner'),
        replayBannerText: $('replay-banner-text'),
        btnExitReplay: $('btn-exit-replay'),

        evalBarWrap: $('eval-bar-wrap'),
        evalFillRed: $('eval-fill-red'),
        evalScoreText: $('eval-score-text'),
        evalTopLabel: $('eval-top-label'),

        stripTop: $('strip-top'),
        badgeTop: $('badge-top'),
        nameTop: $('name-top'),
        turnTop: $('turn-top'),
        capturedTop: $('captured-top'),
        clockTop: $('clock-top'),

        stripBottom: $('strip-bottom'),
        badgeBottom: $('badge-bottom'),
        nameBottom: $('name-bottom'),
        turnBottom: $('turn-bottom'),
        capturedBottom: $('captured-bottom'),
        clockBottom: $('clock-bottom'),
        openingTag: $('opening-tag'),

        cardAiSettings: $('card-ai-settings'),
        cardEndgamePanel: $('card-endgame-panel'),
        cardPvpPanel: $('card-pvp-panel'),
        cardOnlinePanel: $('card-online-panel'),
        navOnlineDot: $('nav-online-dot'),
        onlineLobby: $('online-lobby'),
        onlineRoomBox: $('online-room-box'),
        onlineNickname: $('online-nickname'),
        onlineHostSide: $('online-host-side'),
        onlineRoomInput: $('online-room-input'),
        btnOnlineCreate: $('btn-online-create'),
        btnOnlineJoin: $('btn-online-join'),
        onlineCodeDisplay: $('online-code-display'),
        onlineStatusPill: $('online-status-pill'),
        btnOnlineCopy: $('btn-online-copy'),
        btnOnlineLeave: $('btn-online-leave'),
        onlineReqBar: $('online-req-bar'),
        onlineReqText: $('online-req-text'),
        btnReqAccept: $('btn-req-accept'),
        btnReqReject: $('btn-req-reject'),
        onlineQuickChat: $('online-quick-chat'),
        diffGrid: $('diff-grid'),
        diffDesc: $('diff-desc'),
        aiDepthInfo: $('ai-depth-info'),
        sidePicker: $('side-picker'),
        clockPicker: $('clock-picker'),
        toggleHints: $('toggle-hints'),
        toggleEval: $('toggle-eval'),
        pvpAutoflip: $('pvp-autoflip'),
        pvpToggleHints: $('pvp-toggle-hints'),

        solvedBadge: $('solved-badge'),
        endgameTitle: $('endgame-title'),
        endgameStepsBadge: $('endgame-steps-badge'),
        endgameCategory: $('endgame-category'),
        endgameGrid: $('endgame-grid'),

        coachText: $('coach-text'),
        moveList: $('move-list'),
        moveCountLabel: $('move-count-label'),

        btnSound: $('btn-sound'),
        btnRules: $('btn-rules'),
        btnHint: $('btn-hint'),
        btnUndo: $('btn-undo'),
        btnNew: $('btn-new'),
        btnFlip: $('btn-flip'),
        btnResign: $('btn-resign'),
        btnFen: $('btn-fen'),

        btnRepFirst: $('btn-rep-first'),
        btnRepPrev: $('btn-rep-prev'),
        btnRepNext: $('btn-rep-next'),
        btnRepLast: $('btn-rep-last'),

        rulesModal: $('rules-modal'),
        fenModal: $('fen-modal'),
        fenInput: $('fen-input'),
        btnFenCopy: $('btn-fen-copy'),
        btnFenLoad: $('btn-fen-load'),
      };
    }

    _bindUI() {
      // 模式切换
      document.querySelectorAll('.mode-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = btn.dataset.mode;
          if (nextMode !== this.mode) {
            this.switchMode(nextMode);
          }
        });
      });

      // 主题切换
      document.querySelectorAll('.theme-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.setTheme(btn.dataset.theme);
        });
      });

      // 音效开关
      this.dom.btnSound.addEventListener('click', () => {
        this.soundEnabled = !this.soundEnabled;
        this.sound.setEnabled(this.soundEnabled);
        this._updateSoundButton();
        this._savePrefs();
        if (this.soundEnabled) this.sound.playMove();
      });

      // 规则锦囊弹窗
      this.dom.btnRules.addEventListener('click', () => this._openModal('rules-modal'));
      this.dom.btnFen.addEventListener('click', () => {
        const displayPos = this._getDisplayedPosition();
        this.dom.fenInput.value = E.toFEN(displayPos);
        this._openModal('fen-modal');
      });

      document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => this._closeModal(btn.dataset.close));
      });
      document.querySelectorAll('.modal-backdrop').forEach((bg) => {
        bg.addEventListener('click', (ev) => {
          if (ev.target === bg) bg.classList.remove('open');
        });
      });

      // FEN 复制与载入
      this.dom.btnFenCopy.addEventListener('click', () => {
        const val = this.dom.fenInput.value.trim();
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).then(() => {
            this.setCoach('已将当前局面 FEN 复制到剪贴板！');
          }).catch(() => {});
        } else {
          this.dom.fenInput.select();
          document.execCommand('copy');
          this.setCoach('已复制当前局面 FEN。');
        }
        this._closeModal('fen-modal');
      });

      this.dom.btnFenLoad.addEventListener('click', () => {
        const fen = this.dom.fenInput.value.trim();
        try {
          E.createPosition(fen); // 校验 FEN 合法性
          this._closeModal('fen-modal');
          this.loadCustomFEN(fen);
        } catch (err) {
          this.sound.playIllegal();
          this.setCoach('FEN 格式有误：' + err.message);
        }
      });

      // 难度选择
      this.dom.diffGrid.querySelectorAll('.diff-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.aiLevel = parseInt(btn.dataset.level, 10) || 2;
          this._savePrefs();
          this._updateDifficultyUI();
          this._updatePlayerStrips();
          const preset = this.localAI.DIFFICULTY_PRESETS[this.aiLevel];
          this.setCoach(`对手已切换为「${preset.name}（${preset.badge}）」：${preset.desc}`);
        });
      });

      // 执红/执黑切换
      this.dom.sidePicker.querySelectorAll('.pill-opt').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextSide = parseInt(btn.dataset.side, 10);
          if (nextSide === this.humanSide) return;
          this.humanSide = nextSide;
          this.flipped = this.humanSide === E.BLACK;
          this.renderer.setFlipped(this.flipped);
          this._savePrefs();
          this._updateSidePickerUI();
          this.startNewGame();
        });
      });

      // 计时设置
      this.dom.clockPicker.querySelectorAll('.pill-opt').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.clockMinutes = parseInt(btn.dataset.minutes, 10) || 0;
          this._savePrefs();
          this._updateClockPickerUI();
          this._resetClocks();
          this._updateClockDisplay();
        });
      });

      // 辅助显示开关
      const toggleHintsHandler = () => {
        this.showHints = !this.showHints;
        this.renderer.setShowHints(this.showHints);
        this.dom.toggleHints.classList.toggle('active', this.showHints);
        this.dom.pvpToggleHints.classList.toggle('active', this.showHints);
        this._savePrefs();
      };
      this.dom.toggleHints.addEventListener('click', toggleHintsHandler);
      this.dom.pvpToggleHints.addEventListener('click', toggleHintsHandler);

      this.dom.toggleEval.addEventListener('click', () => {
        this.showEval = !this.showEval;
        this.dom.toggleEval.classList.toggle('active', this.showEval);
        this.dom.evalBarWrap.classList.toggle('hidden', !this.showEval);
        this._savePrefs();
        this.renderer.resize();
      });

      // 双人自动翻转
      this.dom.pvpAutoflip.querySelectorAll('.pill-opt').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.pvpAutoFlip = btn.dataset.flip === '1';
          this._savePrefs();
          this.dom.pvpAutoflip.querySelectorAll('.pill-opt').forEach((b) => {
            b.classList.toggle('active', (b.dataset.flip === '1') === this.pvpAutoFlip);
          });
        });
      });

      // 好友联机大厅与房间事件
      if (this.dom.onlineNickname) {
        this.dom.onlineNickname.value = this.onlineNickname;
        this.dom.onlineNickname.addEventListener('change', () => {
          this.onlineNickname = this.dom.onlineNickname.value.trim().slice(0, 10);
          this._savePrefs();
        });
      }
      if (this.dom.onlineHostSide) {
        this.dom.onlineHostSide.querySelectorAll('.pill-opt').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.onlineHostPrefSide = parseInt(btn.dataset.side, 10) || E.RED;
            this.dom.onlineHostSide.querySelectorAll('.pill-opt').forEach((b) => {
              b.classList.toggle('active', parseInt(b.dataset.side, 10) === this.onlineHostPrefSide);
            });
          });
        });
      }
      if (this.dom.btnOnlineCreate) {
        this.dom.btnOnlineCreate.addEventListener('click', () => this.createOnlineRoom());
      }
      if (this.dom.btnOnlineJoin) {
        this.dom.btnOnlineJoin.addEventListener('click', () => {
          this.joinOnlineRoom(this.dom.onlineRoomInput.value);
        });
      }
      if (this.dom.onlineRoomInput) {
        this.dom.onlineRoomInput.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') this.joinOnlineRoom(this.dom.onlineRoomInput.value);
        });
      }
      if (this.dom.btnOnlineCopy) {
        this.dom.btnOnlineCopy.addEventListener('click', () => this.copyOnlineInvite());
      }
      if (this.dom.btnOnlineLeave) {
        this.dom.btnOnlineLeave.addEventListener('click', () => this.leaveOnlineRoom(false));
      }
      if (this.dom.btnReqAccept) {
        this.dom.btnReqAccept.addEventListener('click', () => this._respondOnlineRequest(true));
      }
      if (this.dom.btnReqReject) {
        this.dom.btnReqReject.addEventListener('click', () => this._respondOnlineRequest(false));
      }

      // 核心动作按钮
      this.dom.btnHint.addEventListener('click', () => this.requestCoachHint());
      this.dom.btnUndo.addEventListener('click', () => {
        if (this.mode === 'online') this.requestOnlineUndo();
        else this.undoMove();
      });
      this.dom.btnNew.addEventListener('click', () => {
        if (this.mode === 'endgame') {
          this.loadEndgamePuzzle(this.currentPuzzleIdx);
        } else if (this.mode === 'online') {
          if (this.gameOver) this.requestOnlineRematch();
          else this.requestOnlineDraw();
        } else {
          this.startNewGame();
        }
      });
      this.dom.btnFlip.addEventListener('click', () => {
        this.flipped = !this.flipped;
        this.renderer.setFlipped(this.flipped);
        this._updatePlayerStrips();
        this._updateEvalBar(this.evalRedCp, this.evalMateText);
      });
      this.dom.btnResign.addEventListener('click', () => this.resignCurrentGame());

      // 终局弹层按钮
      this.dom.btnGameoverClose.addEventListener('click', () => {
        this.dom.gameoverCard.classList.remove('visible');
      });
      this.dom.btnGameoverPrimary.addEventListener('click', () => {
        this.dom.gameoverCard.classList.remove('visible');
        if (this.mode === 'endgame') {
          const won = this.gameResult && this.gameResult.winner === E.RED;
          if (won && this.currentPuzzleIdx + 1 < PUZZLES.length) {
            this.loadEndgamePuzzle(this.currentPuzzleIdx + 1);
          } else {
            this.loadEndgamePuzzle(this.currentPuzzleIdx);
          }
        } else if (this.mode === 'online') {
          this.requestOnlineRematch();
        } else {
          this.startNewGame();
        }
      });

      // 复盘控制
      this.dom.btnExitReplay.addEventListener('click', () => this.setReplayIndex(null));
      this.dom.btnRepFirst.addEventListener('click', () => this.setReplayIndex(0));
      this.dom.btnRepPrev.addEventListener('click', () => {
        const cur = this.replayIndex === null ? this.moveHistory.length : this.replayIndex;
        this.setReplayIndex(Math.max(0, cur - 1));
      });
      this.dom.btnRepNext.addEventListener('click', () => {
        if (this.replayIndex === null) return;
        const next = this.replayIndex + 1;
        this.setReplayIndex(next >= this.moveHistory.length ? null : next);
      });
      this.dom.btnRepLast.addEventListener('click', () => this.setReplayIndex(null));

      // 全局快捷键
      document.addEventListener('keydown', (ev) => {
        if (ev.target && (ev.target.tagName === 'TEXTAREA' || ev.target.tagName === 'INPUT')) return;
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
          ev.preventDefault();
          this.undoMove();
        } else if (ev.key.toLowerCase() === 'h' && !ev.ctrlKey && !ev.metaKey) {
          this.requestCoachHint();
        } else if (ev.key.toLowerCase() === 'f' && !ev.ctrlKey && !ev.metaKey) {
          this.dom.btnFlip.click();
        } else if (ev.key === 'ArrowLeft') {
          this.dom.btnRepPrev.click();
        } else if (ev.key === 'ArrowRight') {
          this.dom.btnRepNext.click();
        } else if (ev.key === 'Escape') {
          this._closeModal('rules-modal');
          this._closeModal('fen-modal');
          this.dom.gameoverCard.classList.remove('visible');
        }
      });
    }

    _applyPreferencesToUI() {
      this.setTheme(this.theme, true);
      this.sound.setEnabled(this.soundEnabled);
      this._updateSoundButton();
      this.renderer.setShowHints(this.showHints);
      this.dom.toggleHints.classList.toggle('active', this.showHints);
      this.dom.pvpToggleHints.classList.toggle('active', this.showHints);
      this.dom.toggleEval.classList.toggle('active', this.showEval);
      this.dom.evalBarWrap.classList.toggle('hidden', !this.showEval);
      this._updateDifficultyUI();
      this._updateSidePickerUI();
      this._updateClockPickerUI();
      this.dom.pvpAutoflip.querySelectorAll('.pill-opt').forEach((b) => {
        b.classList.toggle('active', (b.dataset.flip === '1') === this.pvpAutoFlip);
      });
    }

    setTheme(themeKey, skipSave) {
      this.theme = themeKey;
      if (root.BoardHubTheme) root.BoardHubTheme.set(themeKey);
      document.body.setAttribute('data-theme', themeKey);
      document.querySelectorAll('.theme-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.theme === themeKey);
      });
      this.renderer.setTheme(themeKey);
      if (!skipSave) this._savePrefs();
    }

    _updateSoundButton() {
      this.dom.btnSound.textContent = this.soundEnabled ? '🔊 音效' : '🔇 静音';
      this.dom.btnSound.classList.toggle('muted', !this.soundEnabled);
    }

    _updateDifficultyUI() {
      const preset = this.localAI.DIFFICULTY_PRESETS[this.aiLevel] || this.localAI.DIFFICULTY_PRESETS[2];
      this.dom.diffGrid.querySelectorAll('.diff-btn').forEach((b) => {
        b.classList.toggle('active', parseInt(b.dataset.level, 10) === this.aiLevel);
      });
      this.dom.diffDesc.textContent = `${preset.name}：${preset.desc}`;
    }

    _updateSidePickerUI() {
      this.dom.sidePicker.querySelectorAll('.pill-opt').forEach((b) => {
        b.classList.toggle('active', parseInt(b.dataset.side, 10) === this.humanSide);
      });
    }

    _updateClockPickerUI() {
      this.dom.clockPicker.querySelectorAll('.pill-opt').forEach((b) => {
        b.classList.toggle('active', parseInt(b.dataset.minutes, 10) === this.clockMinutes);
      });
    }

    _openModal(id) {
      const el = document.getElementById(id);
      if (el) el.classList.add('open');
    }

    _closeModal(id) {
      const el = document.getElementById(id);
      if (el) el.classList.remove('open');
    }

    // --- 模式切换 ---
    switchMode(nextMode) {
      if (this.mode === 'online' && nextMode !== 'online' && this.onlineInRoom) {
        this.leaveOnlineRoom(true);
      }

      this.mode = nextMode;
      this.activeTurnToken++;
      this.aiThinking = false;
      this.hintThinking = false;
      this._stopClock();

      document.querySelectorAll('.mode-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === nextMode);
      });

      this.dom.cardAiSettings.classList.toggle('hidden', nextMode !== 'ai');
      this.dom.cardOnlinePanel.classList.toggle('hidden', nextMode !== 'online');
      this.dom.cardEndgamePanel.classList.toggle('hidden', nextMode !== 'endgame');
      this.dom.cardPvpPanel.classList.toggle('hidden', nextMode !== 'pvp');

      // 好友联机模式公平起见隐藏 AI 局势评估条
      this.dom.evalBarWrap.classList.toggle('hidden', nextMode === 'online' || !this.showEval);
      this.renderer.resize();

      if (nextMode === 'endgame') {
        let firstUnsolved = PUZZLES.findIndex((p) => !this.solvedPuzzles.has(p.id));
        if (firstUnsolved < 0) firstUnsolved = 0;
        this.loadEndgamePuzzle(firstUnsolved);
      } else if (nextMode === 'online') {
        this.flipped = false;
        this.renderer.setFlipped(false);
        this._resetBoardOnly(E.INITIAL_FEN);
        this._updateOnlineLobbyVisibility();
        this._updateActionButtons();
        this._updatePlayerStrips();
        this.setCoach('进入好友联机大厅！点「创建联机房间」生成邀请链接发给微信好友，或输入好友的 6 位房间号加入。');
      } else if (nextMode === 'pvp') {
        this.flipped = false;
        this.renderer.setFlipped(false);
        this.startNewGame();
      } else {
        this.flipped = this.humanSide === E.BLACK;
        this.renderer.setFlipped(this.flipped);
        this.startNewGame();
      }
    }

    _resetBoardOnly(fen) {
      this.startFen = fen || E.INITIAL_FEN;
      this.pos = E.createPosition(this.startFen);
      this.moveHistory = [];
      this.historyMeta = [{
        hash: E.hashKey(this.pos.hashLo, this.pos.hashHi),
        moverSide: 0,
        gaveCheck: false,
      }];
      this.selectedSq = -1;
      this.legalTargets = [];
      this.hintArrow = null;
      this.replayIndex = null;
      this.gameOver = false;
      this.gameResult = null;
      this.dom.gameoverCard.classList.remove('visible');
      this.dom.openingTag.classList.remove('visible');
      this.dom.replayBanner.classList.remove('visible');
      this._syncBoardVisuals();
      this._renderMoveList();
    }

    // --- 开新局 / 载入残局 / 载入 FEN ---
    startNewGame(opts) {
      this.activeTurnToken++;
      this.aiThinking = false;
      this.hintThinking = false;
      this.aiBridge.clearTT();
      this.startFen = E.INITIAL_FEN;
      this.pos = E.createPosition(this.startFen);
      this.moveHistory = [];
      this.historyMeta = [{
        hash: E.hashKey(this.pos.hashLo, this.pos.hashHi),
        moverSide: 0,
        gaveCheck: false,
      }];
      this.selectedSq = -1;
      this.legalTargets = [];
      this.hintArrow = null;
      this.replayIndex = null;
      this.gameOver = false;
      this.gameResult = null;
      this.evalRedCp = 0;
      this.evalMateText = '';

      this.dom.gameoverCard.classList.remove('visible');
      this.dom.openingTag.classList.remove('visible');
      this.dom.aiDepthInfo.textContent = '点击切换立即生效';
      this._resetClocks();
      this._syncBoardVisuals();
      this._renderMoveList();
      this._updatePlayerStrips();
      this._updateEvalBar(0, '');
      this._updateActionButtons();
      this._saveOngoingGame();

      if (this.mode === 'ai') {
        const preset = this.localAI.DIFFICULTY_PRESETS[this.aiLevel];
        if (this.humanSide === E.BLACK) {
          this.setCoach(`新局开启！你执黑后手，由「${preset.name}」红方先行开局…`);
          this._triggerAIMove();
        } else {
          this.setCoach(`新局开启！你执红先手对阵「${preset.name}」。点选棋子可看合法落点，拿不准随时点「军师支招」。`);
          this._startClockIfNeeded();
        }
      } else if (this.mode === 'pvp') {
        this.setCoach('双人同屏对弈已开始，红方先手请落子！');
        this._startClockIfNeeded();
      }

      if (!opts || !opts.silent) {
        this.sound.playSelect();
      }
    }

    loadCustomFEN(fen) {
      if (this.mode === 'endgame') {
        this.mode = 'ai';
        document.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'ai'));
        this.dom.cardAiSettings.classList.remove('hidden');
        this.dom.cardEndgamePanel.classList.add('hidden');
        this.dom.cardPvpPanel.classList.add('hidden');
        this.dom.btnResign.disabled = false;
      }
      this.activeTurnToken++;
      this.aiThinking = false;
      this.aiBridge.clearTT();
      this.startFen = fen;
      this.pos = E.createPosition(fen);
      this.moveHistory = [];
      this.historyMeta = [{
        hash: E.hashKey(this.pos.hashLo, this.pos.hashHi),
        moverSide: 0,
        gaveCheck: false,
      }];
      this.selectedSq = -1;
      this.legalTargets = [];
      this.hintArrow = null;
      this.replayIndex = null;
      this.gameOver = false;
      this.gameResult = null;
      this.dom.gameoverCard.classList.remove('visible');
      this.dom.openingTag.classList.remove('visible');
      this.dom.aiDepthInfo.textContent = '点击切换立即生效';

      const status = E.getGameStatus(this.pos, this.historyMeta);
      if (status.over) {
        this._finishGame(status);
      }

      this._syncBoardVisuals();
      this._renderMoveList();
      this._updatePlayerStrips();
      this._updateStaticEval();
      this._updateActionButtons();
      this.setCoach('已成功载入自定义 FEN 局面！');

      if (!this.gameOver && this.mode === 'ai' && this.pos.side !== this.humanSide) {
        this._triggerAIMove();
      }
    }

    loadEndgamePuzzle(index) {
      const pz = PUZZLES[index];
      if (!pz) return;
      this.currentPuzzleIdx = index;
      this.puzzleRedMovesUsed = 0;
      this.activeTurnToken++;
      this.aiThinking = false;
      this.hintThinking = false;
      this.aiBridge.clearTT();

      this.flipped = false;
      this.renderer.setFlipped(false);

      this.startFen = pz.fen;
      this.pos = E.createPosition(pz.fen);
      this.moveHistory = [];
      this.historyMeta = [{
        hash: E.hashKey(this.pos.hashLo, this.pos.hashHi),
        moverSide: 0,
        gaveCheck: false,
      }];
      this.selectedSq = -1;
      this.legalTargets = [];
      this.hintArrow = null;
      this.replayIndex = null;
      this.gameOver = false;
      this.gameResult = null;
      this.dom.gameoverCard.classList.remove('visible');
      this.dom.openingTag.classList.remove('visible');
      this.dom.aiDepthInfo.textContent = '点击切换立即生效';
      this._stopClock();

      this._updateEndgameHeader();
      this._renderEndgameGrid();
      this._syncBoardVisuals();
      this._renderMoveList();
      this._updatePlayerStrips();
      this._updateStaticEval();
      this._updateActionButtons();
      this.setCoach(`【${pz.title} · ${pz.steps}步杀】${pz.tip}`);
      this.sound.playSelect();
    }

    _renderEndgameGrid() {
      const container = this.dom.endgameGrid;
      container.innerHTML = '';
      PUZZLES.forEach((pz, idx) => {
        const btn = document.createElement('button');
        btn.className = 'puzzle-card'
          + (idx === this.currentPuzzleIdx ? ' active' : '')
          + (this.solvedPuzzles.has(pz.id) ? ' solved' : '');
        btn.innerHTML = `<div class="puzzle-card-title">${pz.id}. ${pz.title}</div>`
          + `<div class="puzzle-card-meta">${pz.steps}步杀 · ${pz.difficulty}</div>`;
        btn.addEventListener('click', () => this.loadEndgamePuzzle(idx));
        container.appendChild(btn);
      });
    }

    _updateEndgameHeader() {
      const pz = PUZZLES[this.currentPuzzleIdx];
      if (!pz) return;
      const remain = Math.max(0, pz.steps - this.puzzleRedMovesUsed);
      this.dom.endgameTitle.textContent = `第 ${pz.id} 关 · ${pz.title}`;
      this.dom.endgameStepsBadge.textContent = `${pz.steps}步杀 · 剩${remain}步`;
      this.dom.endgameCategory.textContent = `${pz.category} · ${pz.difficulty} · 红先胜`;
    }

    _updateSolvedBadge() {
      this.dom.solvedBadge.textContent = `${this.solvedPuzzles.size}/${PUZZLES.length}`;
    }

    // --- 棋盘点选逻辑 ---
    handleSquareClick(sq) {
      if (this.replayIndex !== null) {
        this.setCoach('当前处于复盘浏览模式，点击上方「返回实战」即可继续落子。');
        this.sound.playIllegal();
        return;
      }
      if (this.gameOver || this.aiThinking || this.renderer.anim) return;

      // 判断当前是否轮到玩家操作
      if (this.mode === 'ai' && this.pos.side !== this.humanSide) return;
      if (this.mode === 'endgame' && this.pos.side !== E.RED) return;
      if (this.mode === 'online') {
        if (!this.onlineInRoom) {
          this.setCoach('请先在右侧创建联机房间或输入好友房间号加入！');
          return;
        }
        if (this.onlineRole === 'spectator') {
          this.setCoach('当前处于观战席，正在实时观看两位棋友对弈。');
          return;
        }
        if (!this.onlinePeerConnected) {
          this.setCoach('好友尚未入座，点右侧「📋 复制邀请链接」发给微信好友即可开战！');
          return;
        }
        if (this.pos.side !== this.onlineMySide) {
          this.setCoach('现在轮到好友思考落子，请稍候…');
          return;
        }
      }

      const clickedPiece = this.pos.board[sq];
      const clickedSide = E.pieceSide(clickedPiece);

      // 1. 如果已经选中一枚己方棋子，且点击了合法目标格 -> 执行走棋！
      if (this.selectedSq >= 0) {
        const hit = this.legalTargets.find((t) => t.sq === sq);
        if (hit) {
          this._executeMove(hit.move, false);
          return;
        }
      }

      // 2. 点击己方棋子 -> 选中并展示所有合法落点
      if (clickedSide === this.pos.side) {
        if (this.selectedSq === sq) {
          this.selectedSq = -1;
          this.legalTargets = [];
        } else {
          this.selectedSq = sq;
          const legalMoves = E.getLegalMovesFrom(this.pos, sq);
          this.legalTargets = legalMoves.map((m) => ({
            sq: E.moveTo(m),
            move: m,
            isCapture: E.moveCaptured(m) !== 0,
          }));
          if (legalMoves.length === 0) {
            this.sound.playIllegal();
            this.setCoach('这枚棋子当前没有合法走法（可能正被牵制或受限于己方将帅安全）。');
          } else {
            this.sound.playSelect();
          }
        }
        this._syncBoardVisuals();
        return;
      }

      // 3. 点击其他空白格或非法目标格 -> 取消选中或轻声提示
      if (this.selectedSq >= 0) {
        // 如果点击的是空白或敌子但不在合法落点里，给出温和提示（尤其在被将军时特别有用）
        if (E.isInCheck(this.pos, this.pos.side)) {
          this.sound.playIllegal();
          this.setCoach('当前正被「将军」！必须先应将（垫子、吃掉将军子或移动老帅）。');
        }
        this.selectedSq = -1;
        this.legalTargets = [];
        this._syncBoardVisuals();
      }
    }

    // --- 执行一步合法走法（含动画、音效、记谱、终局检测与触发 AI / 联机广播） ---
    _executeMove(move, isAI, metaOpts) {
      const fromRemote = !!(metaOpts && metaOpts.fromRemote);
      const from = E.moveFrom(move);
      const to = E.moveTo(move);
      const movingPiece = this.pos.board[from];
      const captured = this.pos.board[to];
      const moverSide = this.pos.side;
      const chinese = E.moveToChinese(this.pos, move);
      const coord = E.moveToCoord(move);

      // 落子前清除选中与支招箭头
      this.selectedSq = -1;
      this.legalTargets = [];
      this.hintArrow = null;

      E.makeMove(this.pos, move);

      const status = E.getGameStatus(this.pos, this.historyMeta.concat([{
        hash: E.hashKey(this.pos.hashLo, this.pos.hashHi),
        moverSide,
        gaveCheck: E.isInCheck(this.pos, this.pos.side),
      }]));

      const rec = {
        move,
        chinese,
        coord,
        side: moverSide,
        captured,
        gaveCheck: status.inCheck,
        fenAfter: E.toFEN(this.pos),
        hashAfter: E.hashKey(this.pos.hashLo, this.pos.hashHi),
      };
      this.moveHistory.push(rec);
      this.historyMeta.push({
        hash: rec.hashAfter,
        moverSide,
        gaveCheck: status.inCheck,
      });

      if (this.mode === 'endgame' && moverSide === E.RED) {
        this.puzzleRedMovesUsed++;
        this._updateEndgameHeader();
      }

      // 识别经典开局名称
      if (this.mode !== 'endgame') {
        const coords = this.moveHistory.map((m) => m.coord);
        const book = this.localAI.queryOpeningBook(coords, null);
        if (book.openingName) {
          this.dom.openingTag.textContent = '布局：' + book.openingName;
          this.dom.openingTag.classList.add('visible');
        }
      }

      // 渲染动画并在落地时播放音效和印章特效
      this.renderer.setState({
        board: this.pos.board,
        selectedSq: -1,
        legalTargets: [],
        lastMove: { from, to },
        checkKingSq: status.inCheck ? (this.pos.side === E.RED ? this.pos.redKingSq : this.pos.blackKingSq) : -1,
        hintArrow: null,
      });

      this.renderer.animateMove(movingPiece, from, to, captured !== 0, () => {
        if (status.over) {
          this._finishGame(status);
        } else if (status.inCheck) {
          this.sound.playCheck();
          this.showStamp('將 軍', 'type-check');
        } else if (captured !== 0) {
          this.sound.playCapture();
          const capType = E.pieceType(captured);
          if (capType === E.CHARIOT || capType === E.CANNON || capType === E.HORSE) {
            this.showStamp('吃', 'type-capture');
          }
        } else {
          this.sound.playMove();
        }
      });

      this._renderMoveList();
      this._updatePlayerStrips();
      this._updateActionButtons();
      this._updateStaticEval();
      this._saveOngoingGame();

      // 好友联机模式：本地落子后立即广播给对手
      if (this.mode === 'online' && !fromRemote && this.onlineClient && this.onlineInRoom) {
        this.onlineClient.send('move', {
          coord,
          ply: this.moveHistory.length,
          round: this.onlineRound,
          side: moverSide,
        });
        if (!status.over) {
          this.setCoach(`你走了「${chinese}」，已实时同步给好友，等待对方应招…`);
        }
      } else if (this.mode === 'online' && fromRemote && !status.over) {
        if (status.inCheck) {
          this.setCoach(`小心！好友走出「${chinese}」正在将军，请迅速应将！`);
        } else {
          this.setCoach(`好友走了「${chinese}」，轮到你落子！`);
        }
      }

      if (status.over) return;

      // 残局模式：检查是否超出规定步数
      if (this.mode === 'endgame') {
        const pz = PUZZLES[this.currentPuzzleIdx];
        if (moverSide === E.RED && this.puzzleRedMovesUsed >= pz.steps) {
          this.gameOver = true;
          this.gameResult = { winner: E.BLACK, reasonText: `已走满 ${pz.steps} 步仍未绝杀` };
          this.setCoach(`已走满 ${pz.steps} 步未能破局。点「悔棋」换一步试试，或点「军师支招」查看妙手！`);
          this.sound.playLose();
          this._updateActionButtons();
          return;
        }
        if (this.pos.side === E.BLACK) {
          this._triggerEndgameDefense();
        }
        return;
      }

      // 双人模式自动翻转
      if (this.mode === 'pvp' && this.pvpAutoFlip) {
        setTimeout(() => {
          this.flipped = this.pos.side === E.BLACK;
          this.renderer.setFlipped(this.flipped);
          this._updatePlayerStrips();
        }, 280);
      }

      // 人机模式：轮到 AI 时启动后台搜索
      if (this.mode === 'ai') {
        this._startClockIfNeeded();
        if (this.pos.side !== this.humanSide) {
          this._triggerAIMove();
        } else if (isAI && !status.inCheck) {
          this.setCoach(`AI 走了「${chinese}」，现在轮到你落子。`);
        } else if (isAI && status.inCheck) {
          this.setCoach(`小心！AI 走出「${chinese}」正在将军，请迅速应将！`);
        }
      }
    }

    // --- 触发 AI 走子（异步 Web Worker，绝不卡界面） ---
    _triggerAIMove() {
      const token = ++this.activeTurnToken;
      this.aiThinking = true;
      this._updatePlayerStrips();
      this._updateActionButtons();

      const fen = E.toFEN(this.pos);
      const coordHistory = this.moveHistory.map((m) => m.coord);
      const historyHashes = this.historyMeta.map((m) => m.hash);
      const minVisualDelay = 300; // 让玩家看清自己的落子动画
      const reqStart = performance.now();

      this.aiBridge.request('search', fen, {
        level: this.aiLevel,
        coordHistory,
        historyHashes,
      }).then(({ result }) => {
        if (token !== this.activeTurnToken || this.gameOver) return;
        const waitMore = Math.max(0, minVisualDelay - (performance.now() - reqStart));
        setTimeout(() => {
          if (token !== this.activeTurnToken || this.gameOver) return;
          this.aiThinking = false;
          if (!result || !result.move) return;

          // 更新高精度搜索局势条（转换为红方视角）
          const scoreRed = this.pos.side === E.RED ? result.score : -result.score;
          this._updateEvalFromSearch(scoreRed);
          if (result.depth > 0) {
            this.dom.aiDepthInfo.textContent = `深度 ${result.depth} 层 · ${result.nodes.toLocaleString()} 节点`;
          } else if (result.fromBook) {
            this.dom.aiDepthInfo.textContent = '经典开局库应招';
          }

          this._executeMove(result.move, true);
        }, waitMore);
      }).catch((err) => {
        if (token !== this.activeTurnToken) return;
        this.aiThinking = false;
        this._updatePlayerStrips();
        this._updateActionButtons();
        this.setCoach('AI 思考出现异常：' + (err && err.message ? err.message : '请重试'));
      });
    }

    // --- 残局模式：黑方采用高强精确防守 ---
    _triggerEndgameDefense() {
      const token = ++this.activeTurnToken;
      this.aiThinking = true;
      this._updatePlayerStrips();
      this._updateActionButtons();

      const fen = E.toFEN(this.pos);
      const historyHashes = this.historyMeta.map((m) => m.hash);
      const reqStart = performance.now();

      this.aiBridge.request('search', fen, {
        level: 4,
        maxDepth: 5,
        timeMs: 650,
        noise: 0,
        blunderChance: 0,
        ignoreBook: true,
        historyHashes,
      }).then(({ result }) => {
        if (token !== this.activeTurnToken || this.gameOver) return;
        const waitMore = Math.max(0, 320 - (performance.now() - reqStart));
        setTimeout(() => {
          if (token !== this.activeTurnToken || this.gameOver) return;
          this.aiThinking = false;
          if (result && result.move) {
            this._executeMove(result.move, true);
            if (!this.gameOver) {
              const pz = PUZZLES[this.currentPuzzleIdx];
              const remain = Math.max(0, pz.steps - this.puzzleRedMovesUsed);
              this.setCoach(`黑方顽强应着，还剩 ${remain} 步绝杀机会！`);
            }
          }
        }, waitMore);
      });
    }

    // --- 军师支招（绘制金色提示箭 + 给出中文战理解说） ---
    requestCoachHint() {
      if (this.mode === 'online') {
        this.setCoach('好友联机模式已禁用 AI 军师支招，公平对弈凭真本事！');
        return;
      }
      if (this.gameOver || this.aiThinking || this.hintThinking) return;
      if (this.replayIndex !== null) {
        this.setReplayIndex(null);
      }

      // 残局首步直接使用经数学验证的标准妙手
      if (this.mode === 'endgame' && this.puzzleRedMovesUsed === 0) {
        const pz = PUZZLES[this.currentPuzzleIdx];
        const mv = E.coordToMove(this.pos, pz.hintCoord);
        if (mv) {
          const ch = E.moveToChinese(this.pos, mv);
          this.hintArrow = { from: E.moveFrom(mv), to: E.moveTo(mv) };
          this._syncBoardVisuals();
          this.sound.playHint();
          this.setCoach(`军师支招：${ch} — ${pz.tip}`);
          return;
        }
      }

      const token = this.activeTurnToken;
      this.hintThinking = true;
      this.dom.btnHint.disabled = true;
      this.setCoach('军师正在推演局势，请稍候片刻…');

      const fen = E.toFEN(this.pos);
      const coordHistory = this.moveHistory.map((m) => m.coord);
      const historyHashes = this.historyMeta.map((m) => m.hash);

      const searchOpts = this.mode === 'endgame'
        ? { level: 5, maxDepth: 6, timeMs: 950, noise: 0, blunderChance: 0, ignoreBook: true, historyHashes }
        : { level: 4, maxDepth: 5, timeMs: 850, noise: 0, blunderChance: 0, coordHistory, historyHashes };

      this.aiBridge.request('hint', fen, searchOpts).then(({ result, explanation }) => {
        if (token !== this.activeTurnToken) return;
        this.hintThinking = false;
        this._updateActionButtons();
        if (result && result.move) {
          this.hintArrow = { from: E.moveFrom(result.move), to: E.moveTo(result.move) };
          this._syncBoardVisuals();
          this.sound.playHint();
          this.setCoach('军师支招：' + (explanation || E.moveToChinese(this.pos, result.move)));
        } else {
          this.setCoach('当前暂无可行招法。');
        }
      }).catch(() => {
        this.hintThinking = false;
        this._updateActionButtons();
      });
    }

    // --- 悔棋（人机与残局自动退回己方上一回合；双人退回 1 步） ---
    undoMove() {
      if (this.moveHistory.length === 0) return;
      if (this.replayIndex !== null) {
        this.setReplayIndex(null);
      }

      this.activeTurnToken++;
      this.aiThinking = false;
      this.hintThinking = false;
      this.gameOver = false;
      this.gameResult = null;
      this.dom.gameoverCard.classList.remove('visible');

      let stepsBack = 1;
      if (this.mode === 'ai') {
        // 如果现在轮到玩家走，退 2 步（撤回 AI 刚走的和玩家刚走的）；如果 AI 正在思考或刚走完前一步，退 1 步
        if (this.pos.side === this.humanSide && this.moveHistory.length >= 2) {
          stepsBack = 2;
        } else if (this.pos.side === this.humanSide && this.moveHistory.length === 1 && this.humanSide === E.BLACK) {
          // 执黑开局只走了红方第一步时不允许把红方第一步撤空后卡住，重开即可
          this.startNewGame();
          return;
        }
      } else if (this.mode === 'endgame') {
        if (this.pos.side === E.RED && this.moveHistory.length >= 2) {
          stepsBack = 2;
        } else {
          stepsBack = 1;
        }
      }

      const targetLen = Math.max(0, this.moveHistory.length - stepsBack);
      this.moveHistory = this.moveHistory.slice(0, targetLen);
      this.historyMeta = this.historyMeta.slice(0, targetLen + 1);

      // 从最后一条记录或开局 FEN 精确重建当前局面
      const targetFen = targetLen > 0 ? this.moveHistory[targetLen - 1].fenAfter : this.startFen;
      this.pos = E.createPosition(targetFen);
      this.selectedSq = -1;
      this.legalTargets = [];
      this.hintArrow = null;

      if (this.mode === 'endgame') {
        this.puzzleRedMovesUsed = this.moveHistory.filter((m) => m.side === E.RED).length;
        this._updateEndgameHeader();
      } else {
        const coords = this.moveHistory.map((m) => m.coord);
        const book = coords.length > 0 ? this.localAI.queryOpeningBook(coords, null) : { openingName: '' };
        if (book.openingName) {
          this.dom.openingTag.textContent = '布局：' + book.openingName;
          this.dom.openingTag.classList.add('visible');
        } else {
          this.dom.openingTag.classList.remove('visible');
        }
      }

      this._syncBoardVisuals();
      this._renderMoveList();
      this._updatePlayerStrips();
      this._updateStaticEval();
      this._updateActionButtons();
      this._saveOngoingGame();
      this.sound.playSelect();
      this.setCoach('已悔棋，请重新思考这一步！');
    }

    resignCurrentGame() {
      if (this.gameOver || this.mode === 'endgame') return;
      if (this.mode === 'online') {
        if (!this.onlineInRoom || !this.onlinePeerConnected || this.onlineRole === 'spectator') return;
        const loser = this.onlineMySide;
        if (this.onlineClient) {
          this.onlineClient.send('resign', { loserSide: loser, round: this.onlineRound });
        }
        this._finishGame({
          over: true,
          winner: -loser,
          reason: 'resign',
          reasonText: (loser === E.RED ? '红方' : '黑方') + '投子认负',
        });
        return;
      }
      const loser = this.mode === 'ai' ? this.humanSide : this.pos.side;
      this._finishGame({
        over: true,
        winner: -loser,
        reason: 'resign',
        reasonText: (loser === E.RED ? '红方' : '黑方') + '投子认负',
      });
    }

    // --- 终局结算 ---
    _finishGame(status) {
      this.gameOver = true;
      this.gameResult = status;
      this.activeTurnToken++;
      this.aiThinking = false;
      this._stopClock();

      let title = '和棋';
      let desc = status.reasonText || '双方握手言和';
      let stamp = '和 棋';
      let stampType = 'type-win';
      let primaryBtnText = '再来一局';

      if (this.mode === 'endgame') {
        const pz = PUZZLES[this.currentPuzzleIdx];
        if (status.winner === E.RED) {
          title = '破局成功！';
          desc = `恭喜攻破「${pz.title}」（${status.reasonText}），用时 ${this.puzzleRedMovesUsed} 步！`;
          stamp = '破局成功';
          stampType = 'type-win';
          this.solvedPuzzles.add(pz.id);
          this._saveJSON(STORAGE_KEYS.SOLVED, Array.from(this.solvedPuzzles));
          this._updateSolvedBadge();
          this._renderEndgameGrid();
          primaryBtnText = this.currentPuzzleIdx + 1 < PUZZLES.length ? '挑战下一关' : '重温本关';
          this.sound.playWin();
        } else {
          title = '挑战未果';
          desc = '黑方化险为夷，再试一次或点「军师支招」看看破局要点！';
          stamp = '惜 败';
          stampType = 'type-check';
          primaryBtnText = '重来本关';
          this.sound.playLose();
        }
      } else {
        if (status.winner === E.RED) {
          title = '红方获胜';
          stamp = status.reason === 'stalemate' ? '困 斃' : '絕 殺';
          if (this.mode === 'ai') {
            const humanWon = this.humanSide === E.RED;
            desc = humanWon ? `漂亮！你以「${status.reasonText}」拿下本局胜利！` : `AI 以「${status.reasonText}」获胜，点复盘回顾关键转折吧。`;
            if (humanWon) this.sound.playWin(); else this.sound.playLose();
          } else if (this.mode === 'online') {
            const iWon = this.onlineMySide === E.RED;
            desc = this.onlineRole === 'spectator'
              ? `红方以「${status.reasonText}」获胜！`
              : (iWon ? `漂亮！你以「${status.reasonText}」战胜了好友！` : `好友以「${status.reasonText}」获胜，点「再来一局」换先再战！`);
            primaryBtnText = '换先再来一局';
            if (iWon || this.onlineRole === 'spectator') this.sound.playWin(); else this.sound.playLose();
          } else {
            desc = `红方凭借「${status.reasonText}」赢得对局！`;
            this.sound.playWin();
          }
        } else if (status.winner === E.BLACK) {
          title = '黑方获胜';
          stamp = status.reason === 'stalemate' ? '困 斃' : '絕 殺';
          if (this.mode === 'ai') {
            const humanWon = this.humanSide === E.BLACK;
            desc = humanWon ? `漂亮！你以「${status.reasonText}」拿下本局胜利！` : `AI 以「${status.reasonText}」获胜，不妨降一档难度或复盘拆解。`;
            if (humanWon) this.sound.playWin(); else this.sound.playLose();
          } else if (this.mode === 'online') {
            const iWon = this.onlineMySide === E.BLACK;
            desc = this.onlineRole === 'spectator'
              ? `黑方以「${status.reasonText}」获胜！`
              : (iWon ? `漂亮！你以「${status.reasonText}」战胜了好友！` : `好友以「${status.reasonText}」获胜，点「再来一局」换先再战！`);
            primaryBtnText = '换先再来一局';
            if (iWon || this.onlineRole === 'spectator') this.sound.playWin(); else this.sound.playLose();
          } else {
            desc = `黑方凭借「${status.reasonText}」赢得对局！`;
            this.sound.playWin();
          }
        } else {
          if (this.mode === 'online') primaryBtnText = '换先再来一局';
          this.sound.playLose();
        }
      }

      this.showStamp(stamp, stampType);
      this.setCoach(`${title} — ${desc}`);
      this.dom.gameoverTitle.textContent = title;
      this.dom.gameoverDesc.textContent = desc;
      this.dom.btnGameoverPrimary.textContent = primaryBtnText;

      setTimeout(() => {
        if (this.gameOver) this.dom.gameoverCard.classList.add('visible');
      }, 650);

      this._updatePlayerStrips();
      this._updateActionButtons();
      this._clearSavedGame();
    }

    // --- 复盘浏览控制 ---
    setReplayIndex(idx) {
      if (idx === null || idx >= this.moveHistory.length) {
        this.replayIndex = null;
        this.dom.replayBanner.classList.remove('visible');
      } else {
        this.replayIndex = Math.max(0, idx);
        this.selectedSq = -1;
        this.legalTargets = [];
        this.hintArrow = null;
        this.dom.replayBannerText.textContent = this.replayIndex === 0
          ? '正在查看开局初始局面'
          : `正在复盘第 ${this.replayIndex} 步（${this.moveHistory[this.replayIndex - 1].chinese}）`;
        this.dom.replayBanner.classList.add('visible');
      }
      this._syncBoardVisuals();
      this._renderMoveList();
      this._updateActionButtons();
    }

    _getDisplayedPosition() {
      if (this.replayIndex === null) return this.pos;
      if (this.replayIndex === 0) return E.createPosition(this.startFen);
      return E.createPosition(this.moveHistory[this.replayIndex - 1].fenAfter);
    }

    _syncBoardVisuals() {
      const dispPos = this._getDisplayedPosition();
      const lastRec = this.replayIndex === null
        ? (this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1] : null)
        : (this.replayIndex > 0 ? this.moveHistory[this.replayIndex - 1] : null);

      const inCheck = E.isInCheck(dispPos, dispPos.side);
      const checkSq = inCheck ? (dispPos.side === E.RED ? dispPos.redKingSq : dispPos.blackKingSq) : -1;

      this.renderer.setState({
        board: dispPos.board,
        selectedSq: this.replayIndex === null ? this.selectedSq : -1,
        legalTargets: this.replayIndex === null ? this.legalTargets : [],
        lastMove: lastRec ? { from: E.moveFrom(lastRec.move), to: E.moveTo(lastRec.move) } : null,
        checkKingSq: checkSq,
        hintArrow: this.replayIndex === null ? this.hintArrow : null,
      });
    }

    // --- 中文棋谱渲染 ---
    _renderMoveList() {
      const list = this.dom.moveList;
      const total = this.moveHistory.length;
      this.dom.moveCountLabel.textContent = `第 ${Math.ceil(total / 2)} 回合 · 共 ${total} 步`;

      if (total === 0) {
        list.innerHTML = '<div class="move-list-empty">尚未落子<br />红方先行，走子后点击任意步数即可复盘</div>';
        return;
      }

      const activeIdx = this.replayIndex === null ? total : this.replayIndex;
      const frag = document.createDocumentFragment();
      for (let i = 0; i < total; i += 2) {
        const row = document.createElement('div');
        row.className = 'move-row';

        const num = document.createElement('span');
        num.className = 'move-num';
        num.textContent = (Math.floor(i / 2) + 1) + '.';
        row.appendChild(num);

        // 红方（或先手方）
        const m1 = this.moveHistory[i];
        const b1 = document.createElement('button');
        b1.className = 'move-cell ' + (m1.side === E.RED ? 'red' : 'black') + (activeIdx === i + 1 ? ' active' : '');
        b1.textContent = m1.chinese + (m1.gaveCheck ? '!' : '');
        b1.addEventListener('click', () => this.setReplayIndex(i + 1 === total ? null : i + 1));
        row.appendChild(b1);

        // 黑方（或后手方）
        if (i + 1 < total) {
          const m2 = this.moveHistory[i + 1];
          const b2 = document.createElement('button');
          b2.className = 'move-cell ' + (m2.side === E.RED ? 'red' : 'black') + (activeIdx === i + 2 ? ' active' : '');
          b2.textContent = m2.chinese + (m2.gaveCheck ? '!' : '');
          b2.addEventListener('click', () => this.setReplayIndex(i + 2 === total ? null : i + 2));
          row.appendChild(b2);
        } else {
          row.appendChild(document.createElement('span'));
        }

        frag.appendChild(row);
      }

      list.innerHTML = '';
      list.appendChild(frag);
      if (this.replayIndex === null) {
        list.scrollTop = list.scrollHeight;
      }
    }

    // --- 玩家信息条与已吃子渲染 ---
    _updatePlayerStrips() {
      const topSide = this.flipped ? E.RED : E.BLACK;
      const botSide = -topSide;

      const getMeta = (side) => {
        const isRed = side === E.RED;
        let name = isRed ? '红方' : '黑方';
        if (this.mode === 'ai') {
          const preset = this.localAI.DIFFICULTY_PRESETS[this.aiLevel];
          name = side === this.humanSide
            ? (isRed ? '你（执红先手）' : '你（执黑后手）')
            : `AI · ${preset.name}`;
        } else if (this.mode === 'online') {
          const redLabel = this.onlineHostSide === E.RED
            ? (this.onlineHostName || '房主')
            : (this.onlineGuestName || '等待入座…');
          const blackLabel = this.onlineHostSide === E.BLACK
            ? (this.onlineHostName || '房主')
            : (this.onlineGuestName || '等待入座…');
          if (!this.onlineInRoom) {
            name = isRed ? '红方（未进房）' : '黑方（未进房）';
          } else {
            const base = isRed ? redLabel : blackLabel;
            name = side === this.onlineMySide ? `${base}（你）` : base;
          }
        } else if (this.mode === 'endgame') {
          name = isRed ? '攻擂方（执红）' : '守擂古谱（执黑）';
        } else {
          name = isRed ? '红方棋手' : '黑方棋手';
        }
        const active = !this.gameOver && this.pos.side === side && (this.mode !== 'online' || this.onlinePeerConnected);
        let turnText = '请落子';
        if (active) {
          if (this.aiThinking && ((this.mode === 'ai' && side !== this.humanSide) || (this.mode === 'endgame' && side === E.BLACK))) {
            turnText = '思考中…';
          } else if (this.mode === 'online' && side !== this.onlineMySide) {
            turnText = '对方思考中…';
          } else if (E.isInCheck(this.pos, side)) {
            turnText = '被将军!';
          }
        }
        // 该方吃掉的对面棋子
        const captured = this.moveHistory
          .filter((m) => m.side === side && m.captured !== 0)
          .map((m) => m.captured);
        return { isRed, name, active, turnText, captured };
      };

      const renderStrip = (side, stripEl, badgeEl, nameEl, turnEl, capEl) => {
        const info = getMeta(side);
        stripEl.classList.toggle('active-turn', info.active);
        badgeEl.className = 'player-badge ' + (info.isRed ? 'red' : 'black');
        badgeEl.textContent = info.isRed ? '帥' : '將';
        nameEl.textContent = info.name;
        turnEl.textContent = info.turnText;

        capEl.innerHTML = '';
        info.captured.forEach((p) => {
          const sp = document.createElement('span');
          sp.className = 'cap-chip ' + (p > 0 ? 'red' : 'black');
          sp.textContent = E.PIECE_CHARS[p];
          capEl.appendChild(sp);
        });
      };

      renderStrip(topSide, this.dom.stripTop, this.dom.badgeTop, this.dom.nameTop, this.dom.turnTop, this.dom.capturedTop);
      renderStrip(botSide, this.dom.stripBottom, this.dom.badgeBottom, this.dom.nameBottom, this.dom.turnBottom, this.dom.capturedBottom);
      this._updateClockDisplay();
    }

    // --- 实时局势评估条 ---
    _updateStaticEval() {
      const scSide = this.localAI.evaluate(this.pos);
      const scRed = this.pos.side === E.RED ? scSide : -scSide;
      this._updateEvalBar(scRed, '');
    }

    _updateEvalFromSearch(scoreRed) {
      if (scoreRed > this.localAI.MATE_THRESHOLD) {
        const plies = this.localAI.MATE_SCORE - scoreRed;
        const steps = Math.max(1, Math.ceil(plies / 2));
        this._updateEvalBar(2000, `红杀${steps}`);
      } else if (scoreRed < -this.localAI.MATE_THRESHOLD) {
        const plies = this.localAI.MATE_SCORE + scoreRed;
        const steps = Math.max(1, Math.ceil(plies / 2));
        this._updateEvalBar(-2000, `黑杀${steps}`);
      } else {
        this._updateEvalBar(scoreRed, '');
      }
    }

    _updateEvalBar(scoreRedCp, mateText) {
      this.evalRedCp = scoreRedCp;
      this.evalMateText = mateText;

      const pct = Math.max(6, Math.min(94, 50 + 44 * Math.tanh(scoreRedCp / 520)));
      const track = this.dom.evalFillRed.parentElement;
      if (track) {
        track.style.justifyContent = this.flipped ? 'flex-start' : 'flex-end';
      }
      this.dom.evalTopLabel.textContent = this.flipped ? '红' : '黑';
      this.dom.evalFillRed.style.height = pct.toFixed(1) + '%';

      if (mateText) {
        this.dom.evalScoreText.textContent = mateText;
      } else if (Math.abs(scoreRedCp) < 35) {
        this.dom.evalScoreText.textContent = '均势';
      } else {
        const pawns = (Math.abs(scoreRedCp) / 100).toFixed(1);
        this.dom.evalScoreText.textContent = (scoreRedCp > 0 ? '红+' : '黑+') + pawns;
      }
    }

    // --- 按钮可用状态同步 ---
    _updateActionButtons() {
      const total = this.moveHistory.length;
      const curIdx = this.replayIndex === null ? total : this.replayIndex;

      if (this.mode === 'online') {
        const canPlayOnline = this.onlineInRoom && this.onlinePeerConnected && this.onlineRole !== 'spectator';
        this.dom.btnUndo.textContent = '↩️ 请求悔棋';
        this.dom.btnNew.textContent = this.gameOver ? '🔄 再来一局' : '🤝 提议和棋';
        this.dom.btnHint.disabled = true;
        this.dom.btnUndo.disabled = !canPlayOnline || total === 0 || this.gameOver;
        this.dom.btnNew.disabled = !canPlayOnline || (!this.gameOver && total === 0);
        this.dom.btnResign.disabled = !canPlayOnline || this.gameOver;
      } else {
        this.dom.btnUndo.textContent = '↩️ 悔棋';
        this.dom.btnNew.textContent = this.mode === 'endgame' ? '🔄 重来本关' : '🔄 新开一局';
        this.dom.btnUndo.disabled = total === 0 || this.aiThinking;
        this.dom.btnHint.disabled = this.gameOver || this.aiThinking || this.hintThinking;
        this.dom.btnNew.disabled = false;
        this.dom.btnResign.disabled = this.gameOver || this.mode === 'endgame';
      }

      this.dom.btnRepFirst.disabled = curIdx <= 0;
      this.dom.btnRepPrev.disabled = curIdx <= 0;
      this.dom.btnRepNext.disabled = this.replayIndex === null;
      this.dom.btnRepLast.disabled = this.replayIndex === null;
    }

    // --- 计时器控制 ---
    _resetClocks() {
      this._stopClock();
      this.timeRedSec = this.clockMinutes * 60;
      this.timeBlackSec = this.clockMinutes * 60;
      this._updateClockDisplay();
    }

    _startClockIfNeeded() {
      if (this.clockMinutes <= 0 || this.mode === 'endgame' || this.gameOver) {
        this._stopClock();
        return;
      }
      if (this.clockTimer) return;
      this.clockTimer = setInterval(() => {
        if (this.gameOver || this.replayIndex !== null) return;
        if (this.pos.side === E.RED) {
          this.timeRedSec = Math.max(0, this.timeRedSec - 1);
          if (this.timeRedSec === 0) {
            this._finishGame({ over: true, winner: E.BLACK, reason: 'timeout', reasonText: '红方超时判负' });
          }
        } else {
          this.timeBlackSec = Math.max(0, this.timeBlackSec - 1);
          if (this.timeBlackSec === 0) {
            this._finishGame({ over: true, winner: E.RED, reason: 'timeout', reasonText: '黑方超时判负' });
          }
        }
        this._updateClockDisplay();
      }, 1000);
    }

    _stopClock() {
      if (this.clockTimer) {
        clearInterval(this.clockTimer);
        this.clockTimer = null;
      }
    }

    _formatTime(sec) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }

    _updateClockDisplay() {
      const show = this.clockMinutes > 0 && this.mode !== 'endgame';
      this.dom.clockTop.classList.toggle('hidden', !show);
      this.dom.clockBottom.classList.toggle('hidden', !show);
      if (!show) return;

      const topSide = this.flipped ? E.RED : E.BLACK;
      const topSec = topSide === E.RED ? this.timeRedSec : this.timeBlackSec;
      const botSec = topSide === E.RED ? this.timeBlackSec : this.timeRedSec;

      this.dom.clockTop.textContent = this._formatTime(topSec);
      this.dom.clockBottom.textContent = this._formatTime(botSec);
      this.dom.clockTop.classList.toggle('low-time', topSec > 0 && topSec <= 30);
      this.dom.clockBottom.classList.toggle('low-time', botSec > 0 && botSec <= 30);
    }

    // --- 书法印章飘字 ---
    showStamp(text, typeClass) {
      const el = this.dom.stampBadge;
      el.className = 'stamp-badge ' + typeClass;
      el.textContent = text;
      void el.offsetWidth; // 强制重排以重新触发动画
      el.classList.add('animate');
    }

    setCoach(msg) {
      this.dom.coachText.textContent = msg;
    }

    // --- 本地存储持久化 ---
    _loadJSON(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (e) {
        return fallback;
      }
    }

    _saveJSON(key, val) {
      try {
        localStorage.setItem(key, JSON.stringify(val));
      } catch (e) {}
    }

    _savePrefs() {
      this._saveJSON(STORAGE_KEYS.PREFS, {
        theme: this.theme,
        soundEnabled: this.soundEnabled,
        showHints: this.showHints,
        showEval: this.showEval,
        aiLevel: this.aiLevel,
        humanSide: this.humanSide,
        clockMinutes: this.clockMinutes,
        pvpAutoFlip: this.pvpAutoFlip,
        onlineNickname: this.onlineNickname,
      });
    }

    _saveOngoingGame() {
      if (this.mode === 'endgame' || this.mode === 'online' || this.gameOver || this.moveHistory.length === 0) return;
      this._saveJSON(STORAGE_KEYS.SAVED_GAME, {
        mode: this.mode,
        startFen: this.startFen,
        humanSide: this.humanSide,
        coords: this.moveHistory.map((m) => m.coord),
      });
    }

    _clearSavedGame() {
      try { localStorage.removeItem(STORAGE_KEYS.SAVED_GAME); } catch (e) {}
    }

    _tryRestoreGame() {
      const saved = this._loadJSON(STORAGE_KEYS.SAVED_GAME, null);
      if (!saved || !saved.coords || saved.coords.length === 0) return false;
      try {
        const pos = E.createPosition(saved.startFen || E.INITIAL_FEN);
        const hist = [];
        const meta = [{ hash: E.hashKey(pos.hashLo, pos.hashHi), moverSide: 0, gaveCheck: false }];
        for (let i = 0; i < saved.coords.length; i++) {
          const mv = E.coordToMove(pos, saved.coords[i]);
          const legal = E.generateLegalMoves(pos, false);
          if (!mv || legal.indexOf(mv) === -1) return false;
          const moverSide = pos.side;
          const chinese = E.moveToChinese(pos, mv);
          const cap = E.moveCaptured(mv);
          E.makeMove(pos, mv);
          const gaveCheck = E.isInCheck(pos, pos.side);
          const hk = E.hashKey(pos.hashLo, pos.hashHi);
          hist.push({
            move: mv,
            chinese,
            coord: saved.coords[i],
            side: moverSide,
            captured: cap,
            gaveCheck,
            fenAfter: E.toFEN(pos),
            hashAfter: hk,
          });
          meta.push({ hash: hk, moverSide, gaveCheck });
        }

        this.mode = saved.mode === 'pvp' ? 'pvp' : 'ai';
        this.humanSide = saved.humanSide === E.BLACK ? E.BLACK : E.RED;
        this.startFen = saved.startFen || E.INITIAL_FEN;
        this.pos = pos;
        this.moveHistory = hist;
        this.historyMeta = meta;
        this.flipped = this.mode === 'ai' && this.humanSide === E.BLACK;
        this.renderer.setFlipped(this.flipped);

        document.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === this.mode));
        this.dom.cardAiSettings.classList.toggle('hidden', this.mode !== 'ai');
        this.dom.cardEndgamePanel.classList.add('hidden');
        this.dom.cardPvpPanel.classList.toggle('hidden', this.mode !== 'pvp');
        this._updateSidePickerUI();
        this._syncBoardVisuals();
        this._renderMoveList();
        this._updatePlayerStrips();
        this._updateStaticEval();
        this._updateActionButtons();
        this.setCoach(`已自动恢复上次未下完的对局（第 ${Math.ceil(hist.length / 2)} 回合），随时可以继续或点「新开一局」！`);

        if (this.mode === 'ai' && this.pos.side !== this.humanSide) {
          this._triggerAIMove();
        }
        return true;
      } catch (e) {
        return false;
      }
    }

    // =====================================================================
    // 好友远程联机模块（建房、链接自动进房、状态同步、协商悔棋/求和/换先重开）
    // =====================================================================
    _getRoomFromUrl() {
      try {
        const params = new URLSearchParams(window.location.search || '');
        const room = Online ? Online.normalizeRoomCode(params.get('room') || '') : '';
        const hasSv = params.has('sv');
        const sv = parseInt(params.get('sv') || '0', 10) || 0;
        return { room, sv, hasSv };
      } catch (e) {
        return { room: '', sv: 0, hasSv: false };
      }
    }

    _setRoomInUrl(code, sv) {
      try {
        if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return;
        const url = new URL(window.location.href);
        if (code) {
          url.searchParams.set('room', code);
          if (sv && sv > 0) url.searchParams.set('sv', String(sv));
          else url.searchParams.delete('sv');
        } else {
          url.searchParams.delete('room');
          url.searchParams.delete('sv');
        }
        window.history.replaceState(null, '', url.toString());
      } catch (e) {}
    }

    _getMyOnlineName() {
      const val = (this.dom.onlineNickname && this.dom.onlineNickname.value.trim()) || this.onlineNickname;
      if (val) return val.slice(0, 10);
      return this.onlineRole === 'host' ? '房主' : '好友';
    }

    _renderQuickChatButtons() {
      if (!this.dom.onlineQuickChat || !Online) return;
      this.dom.onlineQuickChat.innerHTML = '';
      Online.QUICK_PHRASES.forEach((phrase) => {
        const btn = document.createElement('button');
        btn.className = 'chat-chip';
        btn.textContent = phrase;
        btn.addEventListener('click', () => this.sendQuickChat(phrase));
        this.dom.onlineQuickChat.appendChild(btn);
      });
    }

    _updateOnlineLobbyVisibility() {
      if (!this.dom.onlineLobby || !this.dom.onlineRoomBox) return;
      this.dom.onlineLobby.classList.toggle('hidden', this.onlineInRoom);
      this.dom.onlineRoomBox.classList.toggle('hidden', !this.onlineInRoom);
      if (this.dom.navOnlineDot) {
        this.dom.navOnlineDot.classList.toggle('hidden', !this.onlineInRoom);
      }
      if (!this.onlineInRoom) {
        this._clearOnlinePendingReq();
      }
    }

    _setOnlinePill(text, styleClass) {
      if (!this.dom.onlineStatusPill) return;
      this.dom.onlineStatusPill.textContent = text;
      this.dom.onlineStatusPill.className = 'online-status-pill ' + (styleClass || 'waiting');
    }

    _clearOnlineTimers() {
      if (this.onlineHelloTimer) { clearInterval(this.onlineHelloTimer); this.onlineHelloTimer = null; }
      if (this.onlineHbTimer) { clearInterval(this.onlineHbTimer); this.onlineHbTimer = null; }
      if (this.onlineWatchdogTimer) { clearInterval(this.onlineWatchdogTimer); this.onlineWatchdogTimer = null; }
    }

    createOnlineRoom() {
      if (!this.onlineClient || !Online) {
        this.setCoach('联机模块未就绪，请刷新页面重试。');
        return;
      }
      const nick = (this.dom.onlineNickname && this.dom.onlineNickname.value.trim()) || '';
      if (nick) {
        this.onlineNickname = nick.slice(0, 10);
        this._savePrefs();
      }
      const code = Online.generateRoomCode();
      this._clearOnlineTimers();
      this._clearOnlinePendingReq();

      this.onlineInRoom = true;
      this.onlineRole = 'host';
      this.onlineHostId = this.onlineClient.peerId;
      this.onlineHostName = this._getMyOnlineName();
      this.onlineHostSide = this.onlineHostPrefSide;
      this.onlineMySide = this.onlineHostPrefSide;
      this.onlineGuestId = '';
      this.onlineGuestName = '';
      this.onlinePeerConnected = false;
      this.onlineRound = 1;
      this.onlineLastPeerHb = 0;

      this.flipped = this.onlineMySide === E.BLACK;
      this.renderer.setFlipped(this.flipped);
      this._resetBoardOnly(E.INITIAL_FEN);

      this.dom.onlineCodeDisplay.textContent = code;
      this._setOnlinePill('正在连接…', 'waiting');
      this._updateOnlineLobbyVisibility();
      this._updatePlayerStrips();
      this._updateActionButtons();
      this.setCoach(`正在创建联机房间 ${code}…`);
      this.sound.playSelect();

      this.onlineClient.connectRoom(code, 'host', 0);
    }

    joinOnlineRoom(rawCode, svIndex, hasExplicitSv) {
      if (!this.onlineClient || !Online) {
        this.setCoach('联机模块未就绪，请刷新页面重试。');
        return;
      }
      const code = Online.normalizeRoomCode(rawCode);
      if (!code || code.length < 4) {
        this.sound.playIllegal();
        this.setCoach('请输入好友发来的 6 位房间号！');
        return;
      }
      const nick = (this.dom.onlineNickname && this.dom.onlineNickname.value.trim()) || '';
      if (nick) {
        this.onlineNickname = nick.slice(0, 10);
        this._savePrefs();
      }

      this._clearOnlineTimers();
      this._clearOnlinePendingReq();

      this.onlineInRoom = true;
      this.onlineRole = 'guest';
      this.onlineMySide = 0;
      this.onlineHostId = '';
      this.onlineHostName = '';
      this.onlineGuestId = '';
      this.onlineGuestName = this._getMyOnlineName();
      this.onlinePeerConnected = false;
      this.onlineRound = 1;
      this.onlineLastPeerHb = 0;
      this.onlineGuestHasExplicitSv = !!hasExplicitSv;
      this.onlineGuestTriedServers = new Set([svIndex || 0]);

      this._resetBoardOnly(E.INITIAL_FEN);
      this.dom.onlineCodeDisplay.textContent = code;
      this._setOnlinePill('正在进房…', 'waiting');
      this._updateOnlineLobbyVisibility();
      this._updatePlayerStrips();
      this._updateActionButtons();
      this.setCoach(`正在加入房间 ${code}，等待房主回应…`);
      this.sound.playSelect();

      this.onlineClient.connectRoom(code, 'guest', svIndex || 0, !!hasExplicitSv);
    }

    leaveOnlineRoom(silent) {
      this._clearOnlineTimers();
      this._clearOnlinePendingReq();
      if (this.onlineClient && this.onlineInRoom) {
        this.onlineClient.send('leave', { name: this._getMyOnlineName() });
        this.onlineClient.disconnect(true);
      }
      this.onlineInRoom = false;
      this.onlineRole = '';
      this.onlineMySide = 0;
      this.onlinePeerConnected = false;
      this.onlineHostId = '';
      this.onlineGuestId = '';
      this._setRoomInUrl('', 0);
      this._updateOnlineLobbyVisibility();
      if (!silent) {
        this._resetBoardOnly(E.INITIAL_FEN);
        this._updatePlayerStrips();
        this._updateActionButtons();
        this.setCoach('已退出联机房间，可以重新创建或加入其他房间。');
      }
    }

    copyOnlineInvite() {
      if (!this.onlineInRoom || !this.onlineClient) return;
      const code = this.onlineClient.roomCode;
      const sv = this.onlineClient.serverIndex;
      const isWeb = window.location.protocol === 'http:' || window.location.protocol === 'https:';
      const isLocal = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';

      let text = '';
      if (isWeb) {
        const u = new URL(window.location.href);
        u.searchParams.set('room', code);
        if (sv > 0) u.searchParams.set('sv', String(sv));
        else u.searchParams.delete('sv');
        text = `来下一盘中国象棋「楚汉弈境」！点链接直接进房对战：${u.toString()} （房间号：${code}）`;
      } else {
        text = `中国象棋「楚汉弈境」好友联机房间号：${code}`;
      }

      const doneMsg = (!isWeb || isLocal)
        ? `已复制房间号 ${code}！（提示：当前是本机地址，用 GitHub Pages 网址打开再复制，微信好友点链接就能直进房间）`
        : `已复制邀请链接（房间号 ${code}）！直接粘贴发给微信好友，点开即刻入座对战！`;

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
          this.sound.playHint();
          this.setCoach(doneMsg);
        }).catch(() => {
          this._fallbackCopyText(text, doneMsg);
        });
      } else {
        this._fallbackCopyText(text, doneMsg);
      }
    }

    _fallbackCopyText(text, doneMsg) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      this.sound.playHint();
      this.setCoach(doneMsg);
    }

    _handleOnlineStatus(state, note) {
      if (!this.onlineInRoom) return;
      if (state === 'connected') {
        this._setRoomInUrl(this.onlineClient.roomCode, this.onlineClient.serverIndex);
        this._startOnlineHeartbeats();

        if (this.onlineRole === 'host') {
          if (this.onlinePeerConnected) {
            this._setOnlinePill('🟢 联机对弈中', 'ready');
            this._broadcastOnlineSync();
          } else {
            this._setOnlinePill('🟡 等待好友加入', 'waiting');
            this.setCoach(`房间 ${this.onlineClient.roomCode} 已就绪！点「📋 复制邀请链接」发给微信好友，对方点开即刻开杀！`);
          }
        } else {
          this._setOnlinePill('🟡 正在联系房主…', 'waiting');
          // 发送 hello 握手包并周期重试直到收到房主 sync
          const sendHello = () => {
            if (!this.onlineInRoom || this.onlinePeerConnected) {
              clearInterval(this.onlineHelloTimer);
              this.onlineHelloTimer = null;
              return;
            }
            this.onlineClient.send('hello', { name: this._getMyOnlineName() });
          };
          sendHello();
          let retries = 0;
          clearInterval(this.onlineHelloTimer);
          this.onlineHelloTimer = setInterval(() => {
            retries++;
            if (!this.onlineInRoom || this.onlinePeerConnected) {
              clearInterval(this.onlineHelloTimer);
              this.onlineHelloTimer = null;
              return;
            }
            // 手动输入房间号（未带 &sv=）时，若当前线路 2 次握手无回音，自动轮询其他中继节点寻房！
            if (!this.onlineGuestHasExplicitSv && retries === 2 && Online && Online.RELAY_SERVERS.length > 1) {
              const tried = this.onlineGuestTriedServers || new Set();
              tried.add(this.onlineClient.serverIndex);
              let nextSv = -1;
              for (let s = 0; s < Online.RELAY_SERVERS.length; s++) {
                if (!tried.has(s)) { nextSv = s; break; }
              }
              if (nextSv >= 0) {
                tried.add(nextSv);
                this.onlineGuestTriedServers = tried;
                clearInterval(this.onlineHelloTimer);
                this.onlineHelloTimer = null;
                this.setCoach(`正在切换备用线路搜寻房间 ${this.onlineClient.roomCode}…`);
                this.onlineClient.connectRoom(this.onlineClient.roomCode, 'guest', nextSv, false);
                return;
              }
            }
            if (retries > 15) {
              clearInterval(this.onlineHelloTimer);
              this.onlineHelloTimer = null;
              this._setOnlinePill('🟠 未找到房主', 'warn');
              this.setCoach('暂未收到房主回应，请确认房间号正确且房主仍在房间内（建议直接点房主复制的邀请链接）。');
              return;
            }
            sendHello();
          }, 1800);
        }
      } else if (state === 'reconnecting') {
        this._setOnlinePill('🟠 正在重连…', 'warn');
        if (note) this.setCoach(note);
      } else if (state === 'connecting') {
        this._setOnlinePill('🟡 连接中…', 'waiting');
      }
    }

    _startOnlineHeartbeats() {
      clearInterval(this.onlineHbTimer);
      clearInterval(this.onlineWatchdogTimer);
      this.onlineHbTimer = setInterval(() => {
        if (!this.onlineInRoom || !this.onlineClient || this.onlineClient.state !== 'connected') return;
        this.onlineClient.send('hb', {
          name: this._getMyOnlineName(),
          role: this.onlineRole,
          round: this.onlineRound,
          ply: this.moveHistory.length,
        });
      }, 5000);

      this.onlineWatchdogTimer = setInterval(() => {
        if (!this.onlineInRoom || !this.onlinePeerConnected || !this.onlineLastPeerHb) return;
        const idleMs = Date.now() - this.onlineLastPeerHb;
        if (idleMs > 18000) {
          this._setOnlinePill('🟠 对方信号弱', 'warn');
        }
      }, 4000);
    }

    _broadcastOnlineSync() {
      if (!this.onlineClient || !this.onlineInRoom) return;
      this.onlineClient.send('sync', {
        hostId: this.onlineHostId,
        hostName: this.onlineHostName,
        hostSide: this.onlineHostSide,
        guestId: this.onlineGuestId,
        guestName: this.onlineGuestName,
        startFen: this.startFen,
        coords: this.moveHistory.map((m) => m.coord),
        gameOver: this.gameOver,
        gameResult: this.gameResult,
        round: this.onlineRound,
      });
    }

    _applyOnlineSnapshot(snap) {
      const prevCoords = this.moveHistory.map((m) => m.coord);
      const nextCoords = Array.isArray(snap.coords) ? snap.coords : [];
      const samePrefix = prevCoords.length === nextCoords.length
        && prevCoords.every((c, i) => c === nextCoords[i])
        && this.startFen === (snap.startFen || E.INITIAL_FEN);

      if (!samePrefix) {
        const pos = E.createPosition(snap.startFen || E.INITIAL_FEN);
        const hist = [];
        const meta = [{ hash: E.hashKey(pos.hashLo, pos.hashHi), moverSide: 0, gaveCheck: false }];
        for (let i = 0; i < nextCoords.length; i++) {
          const mv = E.coordToMove(pos, nextCoords[i]);
          const legal = E.generateLegalMoves(pos, false);
          if (!mv || legal.indexOf(mv) === -1) break;
          const moverSide = pos.side;
          const chinese = E.moveToChinese(pos, mv);
          const cap = E.moveCaptured(mv);
          E.makeMove(pos, mv);
          const gaveCheck = E.isInCheck(pos, pos.side);
          const hk = E.hashKey(pos.hashLo, pos.hashHi);
          hist.push({
            move: mv,
            chinese,
            coord: nextCoords[i],
            side: moverSide,
            captured: cap,
            gaveCheck,
            fenAfter: E.toFEN(pos),
            hashAfter: hk,
          });
          meta.push({ hash: hk, moverSide, gaveCheck });
        }

        this.startFen = snap.startFen || E.INITIAL_FEN;
        this.pos = pos;
        this.moveHistory = hist;
        this.historyMeta = meta;
        this.selectedSq = -1;
        this.legalTargets = [];
        this.hintArrow = null;
        this.replayIndex = null;
        this.dom.replayBanner.classList.remove('visible');
      }

      this.gameOver = !!snap.gameOver;
      this.gameResult = snap.gameResult || null;
      if (!this.gameOver) {
        this.dom.gameoverCard.classList.remove('visible');
      }

      // 同步开局标签
      const coordsNow = this.moveHistory.map((m) => m.coord);
      const book = coordsNow.length > 0 ? this.localAI.queryOpeningBook(coordsNow, null) : { openingName: '' };
      if (book.openingName) {
        this.dom.openingTag.textContent = '布局：' + book.openingName;
        this.dom.openingTag.classList.add('visible');
      } else {
        this.dom.openingTag.classList.remove('visible');
      }

      this._syncBoardVisuals();
      this._renderMoveList();
      this._updatePlayerStrips();
      this._updateActionButtons();
    }

    _handleOnlineMessage(msg) {
      if (!this.onlineInRoom || this.mode !== 'online') return;
      this.onlineLastPeerHb = Date.now();
      const myId = this.onlineClient.peerId;

      if (msg.type === 'hello') {
        if (this.onlineRole === 'host') {
          const isNewGuest = !this.onlineGuestId || this.onlineGuestId === msg.senderId;
          if (isNewGuest) {
            const firstJoin = !this.onlinePeerConnected;
            this.onlineGuestId = msg.senderId;
            this.onlineGuestName = msg.name || '好友';
            this.onlinePeerConnected = true;
            this._setOnlinePill('🟢 联机对弈中', 'ready');
            if (firstJoin) {
              this.sound.playHint();
              const turnTip = this.pos.side === this.onlineMySide ? '轮到你落子！' : '等待对方落子…';
              this.setCoach(`好友「${this.onlineGuestName}」已入座！对局开始，${turnTip}`);
            }
            this._updatePlayerStrips();
            this._updateActionButtons();
          }
          this._broadcastOnlineSync();
        }
        return;
      }

      if (msg.type === 'sync') {
        const wasConnected = this.onlinePeerConnected;
        const prevRound = this.onlineRound;
        this.onlineHostId = msg.hostId;
        this.onlineHostName = msg.hostName || '房主';
        this.onlineHostSide = msg.hostSide === E.BLACK ? E.BLACK : E.RED;
        this.onlineGuestId = msg.guestId || '';
        this.onlineGuestName = msg.guestName || '好友';
        this.onlineRound = msg.round || 1;

        if (this.onlineHelloTimer) {
          clearInterval(this.onlineHelloTimer);
          this.onlineHelloTimer = null;
        }

        if (msg.guestId === myId) {
          this.onlineRole = 'guest';
          this.onlineMySide = -this.onlineHostSide;
          this.onlinePeerConnected = true;
          this._setOnlinePill('🟢 联机对弈中', 'ready');
        } else if (msg.hostId === myId) {
          this.onlineRole = 'host';
          this.onlineMySide = this.onlineHostSide;
          this.onlinePeerConnected = !!msg.guestId;
          this._setOnlinePill(this.onlinePeerConnected ? '🟢 联机对弈中' : '🟡 等待好友加入', this.onlinePeerConnected ? 'ready' : 'waiting');
        } else {
          this.onlineRole = 'spectator';
          this.onlineMySide = 0;
          this.onlinePeerConnected = true;
          this._setOnlinePill('👀 观战席', 'ready');
        }

        this.flipped = this.onlineMySide === E.BLACK;
        this.renderer.setFlipped(this.flipped);
        this._applyOnlineSnapshot(msg);

        if (!wasConnected && this.onlinePeerConnected) {
          this.sound.playHint();
          if (this.onlineRole === 'spectator') {
            this.setCoach(`房间已满，已进入实时观战模式（红方 vs 黑方）。`);
          } else {
            const sideStr = this.onlineMySide === E.RED ? '执红先手' : '执黑后手';
            const turnStr = this.pos.side === this.onlineMySide ? '轮到你落子！' : '等待对方先走…';
            this.setCoach(`已加入房间！你「${sideStr}」，对阵「${this.onlineHostName}」，${turnStr}`);
          }
        } else if (this.onlineRound > prevRound) {
          this.sound.playSelect();
          const sideStr = this.onlineMySide === E.RED ? '执红先手' : '执黑后手';
          this.setCoach(`第 ${this.onlineRound} 局开始！红黑互换，本局你「${sideStr}」！`);
        }
        return;
      }

      if (msg.type === 'sync_req') {
        if (this.onlineRole === 'host' || (this.onlineRole === 'guest' && this.moveHistory.length > 0)) {
          this._broadcastOnlineSync();
        }
        return;
      }

      if (msg.type === 'hb') {
        if (this.onlinePeerConnected) {
          this._setOnlinePill(this.onlineRole === 'spectator' ? '👀 观战席' : '🟢 联机对弈中', 'ready');
        }
        // 自动防漏步自愈：如果检测到对方局次或步数领先，立即拉取全量同步
        if ((msg.round && msg.round > this.onlineRound) || (msg.round === this.onlineRound && msg.ply > this.moveHistory.length)) {
          this.onlineClient.send('sync_req', {});
        }
        return;
      }

      if (msg.type === 'move') {
        if (msg.round && msg.round !== this.onlineRound) {
          this.onlineClient.send('sync_req', {});
          return;
        }
        if (msg.ply === this.moveHistory.length + 1) {
          if (this.replayIndex !== null) this.setReplayIndex(null);
          const mv = E.coordToMove(this.pos, msg.coord);
          const legal = E.generateLegalMoves(this.pos, false);
          if (mv && legal.indexOf(mv) !== -1) {
            this._executeMove(mv, false, { fromRemote: true });
          } else {
            this.onlineClient.send('sync_req', {});
          }
        } else if (msg.ply > this.moveHistory.length + 1) {
          this.onlineClient.send('sync_req', {});
        }
        return;
      }

      if (msg.type === 'undo_req' && this.onlineRole !== 'spectator') {
        this._showOnlinePendingReq('undo', msg.fromSide, msg.name || '好友', `「${msg.name || '好友'}」请求悔棋，是否同意？`);
        return;
      }

      if (msg.type === 'undo_resp') {
        if (msg.accept) {
          this.setCoach('好友同意了你的悔棋请求，棋局已退回！');
        } else {
          this.sound.playIllegal();
          this.setCoach('好友婉拒了悔棋请求，落子无悔继续大战！');
        }
        return;
      }

      if (msg.type === 'draw_req' && this.onlineRole !== 'spectator') {
        this._showOnlinePendingReq('draw', msg.fromSide, msg.name || '好友', `「${msg.name || '好友'}」提议握手言和，是否同意？`);
        return;
      }

      if (msg.type === 'draw_resp') {
        if (msg.accept) {
          this._finishGame({ over: true, winner: 0, reason: 'draw_agreed', reasonText: '双方协议握手言和' });
        } else {
          this.sound.playIllegal();
          this.setCoach('好友拒绝了和棋提议，看来还要决一胜负！');
        }
        return;
      }

      if (msg.type === 'rematch_req' && this.onlineRole !== 'spectator') {
        this._showOnlinePendingReq('rematch', msg.fromSide, msg.name || '好友', `「${msg.name || '好友'}」邀请换先再来一局！`);
        return;
      }

      if (msg.type === 'rematch_resp') {
        if (!msg.accept) {
          this.setCoach('好友暂未开启新一局。');
        }
        return;
      }

      if (msg.type === 'resign') {
        if (!this.gameOver) {
          const loser = msg.loserSide === E.RED ? E.RED : E.BLACK;
          this._finishGame({
            over: true,
            winner: -loser,
            reason: 'resign',
            reasonText: (loser === E.RED ? '红方' : '黑方') + '投子认负',
          });
        }
        return;
      }

      if (msg.type === 'chat') {
        this.sound.playHint();
        this.setCoach(`💬 ${msg.name || '好友'}：「${msg.text}」`);
        return;
      }

      if (msg.type === 'leave') {
        if (msg.senderId === this.onlineGuestId || msg.senderId === this.onlineHostId) {
          this.onlinePeerConnected = false;
          if (msg.senderId === this.onlineGuestId) this.onlineGuestId = '';
          this._setOnlinePill('🟠 对方已离开', 'warn');
          this._updatePlayerStrips();
          this._updateActionButtons();
          this.setCoach(`「${msg.name || '好友'}」已退出房间。你可以继续等待重新加入或退出房间。`);
        }
      }
    }

    _showOnlinePendingReq(type, fromSide, fromName, text) {
      this.onlinePendingReq = { type, fromSide, fromName };
      this.dom.onlineReqText.textContent = text;
      this.dom.onlineReqBar.classList.remove('hidden');
      this.sound.playHint();
      this.setCoach(text);
    }

    _clearOnlinePendingReq() {
      this.onlinePendingReq = null;
      if (this.dom.onlineReqBar) this.dom.onlineReqBar.classList.add('hidden');
    }

    requestOnlineUndo() {
      if (!this.onlineInRoom || !this.onlinePeerConnected || this.moveHistory.length === 0 || this.gameOver) return;
      this.onlineClient.send('undo_req', { fromSide: this.onlineMySide, name: this._getMyOnlineName() });
      this.sound.playSelect();
      this.setCoach('已向好友发出悔棋请求，等待对方同意…');
    }

    requestOnlineDraw() {
      if (!this.onlineInRoom || !this.onlinePeerConnected || this.gameOver) return;
      this.onlineClient.send('draw_req', { fromSide: this.onlineMySide, name: this._getMyOnlineName() });
      this.sound.playSelect();
      this.setCoach('已向好友提议握手言和，等待对方回应…');
    }

    requestOnlineRematch() {
      if (!this.onlineInRoom || !this.onlinePeerConnected) return;
      this.onlineClient.send('rematch_req', { fromSide: this.onlineMySide, name: this._getMyOnlineName() });
      this.sound.playSelect();
      this.setCoach('已向好友发出「换先再来一局」邀请，等待对方确认…');
    }

    _respondOnlineRequest(accept) {
      const req = this.onlinePendingReq;
      this._clearOnlinePendingReq();
      if (!req || !this.onlineClient) return;

      if (req.type === 'undo') {
        this.onlineClient.send('undo_resp', { accept });
        if (accept) {
          const stepsBack = (this.pos.side === req.fromSide && this.moveHistory.length >= 2) ? 2 : 1;
          const targetLen = Math.max(0, this.moveHistory.length - stepsBack);
          const nextCoords = this.moveHistory.slice(0, targetLen).map((m) => m.coord);
          this._applyOnlineSnapshot({ startFen: this.startFen, coords: nextCoords, gameOver: false, gameResult: null });
          this._broadcastOnlineSync();
          this.sound.playSelect();
          this.setCoach('已同意好友悔棋，局面已同步退回。');
        } else {
          this.setCoach('已拒绝悔棋请求，继续对弈！');
        }
      } else if (req.type === 'draw') {
        this.onlineClient.send('draw_resp', { accept });
        if (accept) {
          this._finishGame({ over: true, winner: 0, reason: 'draw_agreed', reasonText: '双方协议握手言和' });
        } else {
          this.setCoach('已拒绝和棋，继续战斗！');
        }
      } else if (req.type === 'rematch') {
        this.onlineClient.send('rematch_resp', { accept });
        if (accept) {
          // 自动红黑互换先手开启下一局
          this.onlineHostSide = -this.onlineHostSide;
          this.onlineMySide = this.onlineRole === 'host' ? this.onlineHostSide : -this.onlineHostSide;
          this.onlineRound++;
          this.flipped = this.onlineMySide === E.BLACK;
          this.renderer.setFlipped(this.flipped);
          this._resetBoardOnly(E.INITIAL_FEN);
          this._updatePlayerStrips();
          this._updateActionButtons();
          this._broadcastOnlineSync();
          this.sound.playSelect();
          const sideStr = this.onlineMySide === E.RED ? '执红先手' : '执黑后手';
          this.setCoach(`第 ${this.onlineRound} 局开始！红黑互换，本局你「${sideStr}」！`);
        }
      }
    }

    sendQuickChat(phrase) {
      if (!this.onlineInRoom || !this.onlineClient) return;
      if (!this.onlinePeerConnected) {
        this.setCoach('好友进房后就能互相喊话啦！');
        return;
      }
      const name = this._getMyOnlineName();
      this.onlineClient.send('chat', { name, text: phrase });
      this.sound.playSelect();
      this.setCoach(`💬 你：「${phrase}」`);
    }
  }

  root.addEventListener('DOMContentLoaded', () => {
    root.xiangqiApp = new XiangqiApp();
  });
})(typeof window !== 'undefined' ? window : this);
