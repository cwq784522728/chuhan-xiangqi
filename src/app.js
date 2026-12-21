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
      this.theme = prefs.theme || 'wood';
      this.soundEnabled = prefs.soundEnabled !== false;
      this.showHints = prefs.showHints !== false;
      this.showEval = prefs.showEval !== false;
      this.aiLevel = prefs.aiLevel || 2;
      this.humanSide = prefs.humanSide === E.BLACK ? E.BLACK : E.RED;
      this.clockMinutes = prefs.clockMinutes || 0;
      this.pvpAutoFlip = !!prefs.pvpAutoFlip;

      this.solvedPuzzles = new Set(this._loadJSON(STORAGE_KEYS.SOLVED, []));

      // 对局运行时状态
      this.mode = 'ai'; // 'ai' | 'endgame' | 'pvp'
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
      this._updateSolvedBadge();

      // 尝试恢复上次未完的棋局，否则开启默认人机对局
      if (!this._tryRestoreGame()) {
        this.startNewGame({ silent: true });
      }

      window.addEventListener('resize', () => this.renderer.resize());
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
        if (this.soundEnabled) this.sound.playSelect();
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

      // 核心动作按钮
      this.dom.btnHint.addEventListener('click', () => this.requestCoachHint());
      this.dom.btnUndo.addEventListener('click', () => this.undoMove());
      this.dom.btnNew.addEventListener('click', () => {
        if (this.mode === 'endgame') {
          this.loadEndgamePuzzle(this.currentPuzzleIdx);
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
      this.mode = nextMode;
      this.activeTurnToken++;
      this.aiThinking = false;
      this.hintThinking = false;
      this._stopClock();

      document.querySelectorAll('.mode-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === nextMode);
      });

      this.dom.cardAiSettings.classList.toggle('hidden', nextMode !== 'ai');
      this.dom.cardEndgamePanel.classList.toggle('hidden', nextMode !== 'endgame');
      this.dom.cardPvpPanel.classList.toggle('hidden', nextMode !== 'pvp');

      this.dom.btnNew.textContent = nextMode === 'endgame' ? '🔄 重来本关' : '🔄 新开一局';
      this.dom.btnResign.disabled = nextMode === 'endgame';

      if (nextMode === 'endgame') {
        // 默认打开第一个未通关关卡，全通关则打开第 1 关
        let firstUnsolved = PUZZLES.findIndex((p) => !this.solvedPuzzles.has(p.id));
        if (firstUnsolved < 0) firstUnsolved = 0;
        this.loadEndgamePuzzle(firstUnsolved);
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

    // --- 执行一步合法走法（含动画、音效、记谱、终局检测与触发 AI） ---
    _executeMove(move, isAI) {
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
          } else {
            desc = `黑方凭借「${status.reasonText}」赢得对局！`;
            this.sound.playWin();
          }
        } else {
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
        } else if (this.mode === 'endgame') {
          name = isRed ? '攻擂方（执红）' : '守擂古谱（执黑）';
        } else {
          name = isRed ? '红方棋手' : '黑方棋手';
        }
        const active = !this.gameOver && this.pos.side === side;
        let turnText = '请落子';
        if (active) {
          if (this.aiThinking && ((this.mode === 'ai' && side !== this.humanSide) || (this.mode === 'endgame' && side === E.BLACK))) {
            turnText = '思考中…';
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

      this.dom.btnUndo.disabled = total === 0 || this.aiThinking;
      this.dom.btnHint.disabled = this.gameOver || this.aiThinking || this.hintThinking;
      this.dom.btnResign.disabled = this.gameOver || this.mode === 'endgame';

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
      });
    }

    _saveOngoingGame() {
      if (this.mode === 'endgame' || this.gameOver || this.moveHistory.length === 0) return;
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
  }

  root.addEventListener('DOMContentLoaded', () => {
    root.xiangqiApp = new XiangqiApp();
  });
})(typeof window !== 'undefined' ? window : this);
