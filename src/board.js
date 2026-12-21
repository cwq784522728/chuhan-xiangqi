/**
 * 新中式高清 Canvas 象棋棋盘与实木棋子渲染器 (XiangqiBoardRenderer)
 * ------------------------------------------------------------------
 * 特性：
 * - 3 套文化主题：「花梨古木」「水墨宣纸」「夜幕沉香」
 * - 离屏缓存棋盘底板纹理 + 高分屏 DPR 自适应，保证 60fps 丝滑动画
 * - 完整传统棋盘细节：外框嵌线、九宫斜线、楚河汉界书法、14处规范兵炮十字准星、红黑纵线坐标
 * - 精雕 3D 质感木棋子：高光、内凹双圆线、传统书法字体、拿起抬升投影
 * - 动画与战术可视化：抛物线滑行落子、落地微涟漪、将军红脉光环、合法走法高亮、军师支招金箭
 */
(function (root) {
  'use strict';

  const THEMES = {
    wood: {
      name: '花梨古木',
      frameOuter: '#4c2612',
      frameInner: '#713c1d',
      frameHighlight: '#9d5d33',
      boardBg1: '#e6be82',
      boardBg2: '#d5a15c',
      grainColor: 'rgba(110, 56, 18, 0.075)',
      lineColor: '#4c2712',
      riverBg: 'rgba(148, 86, 36, 0.065)',
      riverText: 'rgba(84, 42, 18, 0.78)',
      coordText: 'rgba(84, 42, 18, 0.65)',
      pieceBodyTop: '#fff7e4',
      pieceBodyMid: '#f0d8a8',
      pieceBodyBot: '#cfa468',
      pieceRim: '#8d5b2b',
      redInk: '#b71c1c',
      redRing: '#c62828',
      blackInk: '#1c1d22',
      blackRing: '#2d3138',
      hintDot: 'rgba(29, 132, 74, 0.72)',
      hintCapture: 'rgba(214, 52, 42, 0.85)',
      lastMoveColor: 'rgba(34, 134, 198, 0.85)',
      selectGlow: '#e8a025',
      arrowColor: 'rgba(218, 152, 22, 0.88)',
      arrowStroke: '#6d4100',
    },
    ink: {
      name: '水墨宣纸',
      frameOuter: '#2c3035',
      frameInner: '#464d54',
      frameHighlight: '#69727c',
      boardBg1: '#f4efe2',
      boardBg2: '#e7dec9',
      grainColor: 'rgba(60, 68, 76, 0.045)',
      lineColor: '#2c3138',
      riverBg: 'rgba(62, 76, 92, 0.055)',
      riverText: 'rgba(42, 48, 56, 0.76)',
      coordText: 'rgba(58, 66, 76, 0.65)',
      pieceBodyTop: '#fdfcf8',
      pieceBodyMid: '#ece7da',
      pieceBodyBot: '#cdc4b0',
      pieceRim: '#6d695e',
      redInk: '#a91e22',
      redRing: '#b7282e',
      blackInk: '#1d2228',
      blackRing: '#2d343d',
      hintDot: 'rgba(38, 134, 96, 0.72)',
      hintCapture: 'rgba(196, 48, 48, 0.86)',
      lastMoveColor: 'rgba(54, 114, 168, 0.85)',
      selectGlow: '#c98828',
      arrowColor: 'rgba(202, 138, 24, 0.88)',
      arrowStroke: '#593600',
    },
    night: {
      name: '夜幕沉香',
      frameOuter: '#14110f',
      frameInner: '#2a221b',
      frameHighlight: '#4a3a2b',
      boardBg1: '#2e241c',
      boardBg2: '#221a14',
      grainColor: 'rgba(255, 214, 158, 0.035)',
      lineColor: '#b59264',
      riverBg: 'rgba(210, 168, 108, 0.045)',
      riverText: 'rgba(218, 182, 126, 0.75)',
      coordText: 'rgba(202, 168, 118, 0.62)',
      pieceBodyTop: '#f5ead2',
      pieceBodyMid: '#dfcca2',
      pieceBodyBot: '#b69763',
      pieceRim: '#755632',
      redInk: '#b71c1c',
      redRing: '#c42b2b',
      blackInk: '#17191e',
      blackRing: '#2b303a',
      hintDot: 'rgba(72, 210, 138, 0.82)',
      hintCapture: 'rgba(244, 88, 72, 0.90)',
      lastMoveColor: 'rgba(92, 186, 248, 0.88)',
      selectGlow: '#f5b83d',
      arrowColor: 'rgba(246, 188, 52, 0.90)',
      arrowStroke: '#523200',
    },
  };

  // 14 处标准兵/卒/炮位十字星标记 (row, col)
  const CROSS_MARKS = [
    [2, 1], [2, 7],
    [3, 0], [3, 2], [3, 4], [3, 6], [3, 8],
    [6, 0], [6, 2], [6, 4], [6, 6], [6, 8],
    [7, 1], [7, 7],
  ];

  class XiangqiBoardRenderer {
    constructor(canvas, engine, options) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.E = engine;
      this.themeKey = (options && options.theme) || 'wood';
      this.flipped = false;
      this.showHints = true;

      // 布局几何参数（CSS 像素）
      this.width = 560;
      this.height = 620;
      this.dpr = Math.min(root.devicePixelRatio || 1, 2.5);
      this.cell = 56;
      this.padX = 56;
      this.padY = 56;
      this.pieceRadius = 24;

      // 棋盘离屏缓存
      this.bgCanvas = document.createElement('canvas');
      this.bgDirty = true;

      // 交互视觉状态
      this.board = new Int8Array(90);
      this.selectedSq = -1;
      this.legalTargets = []; // [{ sq, isCapture }]
      this.lastMove = null;   // { from, to }
      this.checkKingSq = -1;
      this.hintArrow = null;  // { from, to }
      this.hoverSq = -1;

      // 动画状态
      this.anim = null;       // { piece, fromSq, toSq, startTime, duration, onComplete }
      this.ripples = [];      // [{ sq, startTime, duration, isCapture }]
      this.rafId = 0;

      this._bindEvents(options && options.onSquareClick);
      this.resize();
    }

    _bindEvents(onSquareClick) {
      const getSqFromEvent = (ev) => {
        const rect = this.canvas.getBoundingClientRect();
        const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
        const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        return this.pixelToSq(x, y);
      };

      this.canvas.addEventListener('pointerdown', (ev) => {
        if (ev.button && ev.button !== 0) return;
        const sq = getSqFromEvent(ev);
        if (sq >= 0 && typeof onSquareClick === 'function') {
          onSquareClick(sq);
        }
      });

      this.canvas.addEventListener('pointermove', (ev) => {
        const sq = getSqFromEvent(ev);
        if (sq !== this.hoverSq) {
          this.hoverSq = sq;
          this.canvas.style.cursor = sq >= 0 ? 'pointer' : 'default';
          if (!this.rafId) this.render();
        }
      });

      this.canvas.addEventListener('pointerleave', () => {
        if (this.hoverSq !== -1) {
          this.hoverSq = -1;
          if (!this.rafId) this.render();
        }
      });
    }

    setTheme(themeKey) {
      if (!THEMES[themeKey]) return;
      this.themeKey = themeKey;
      this.bgDirty = true;
      this.render();
    }

    setFlipped(flipped) {
      this.flipped = !!flipped;
      this.bgDirty = true;
      this.render();
    }

    setShowHints(show) {
      this.showHints = !!show;
      this.render();
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      // 保持中国象棋黄金长宽比 (宽 9 格 + 左右边距 : 高 10 格 + 上下边距 ≈ 9.6 : 10.65)
      const availW = Math.max(280, rect.width);
      const availH = Math.max(310, rect.height);

      const cellFromW = availW / 9.85;
      const cellFromH = availH / 11.2;
      this.cell = Math.floor(Math.max(28, Math.min(cellFromW, cellFromH, 68)));
      this.padX = Math.round(this.cell * 0.90);
      this.padY = Math.round(this.cell * 1.06);
      this.width = this.cell * 8 + this.padX * 2;
      this.height = this.cell * 9 + this.padY * 2;
      this.pieceRadius = Math.round(this.cell * 0.44);

      this.dpr = Math.min(root.devicePixelRatio || 1, 2.5);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.canvas.style.width = this.width + 'px';
      this.canvas.style.height = this.height + 'px';

      this.bgDirty = true;
      this.render();
    }

    sqToPixel(sq) {
      const r = (sq / 9) | 0;
      const c = sq % 9;
      const vr = this.flipped ? (9 - r) : r;
      const vc = this.flipped ? (8 - c) : c;
      return {
        x: this.padX + vc * this.cell,
        y: this.padY + vr * this.cell,
      };
    }

    pixelToSq(x, y) {
      const vc = Math.round((x - this.padX) / this.cell);
      const vr = Math.round((y - this.padY) / this.cell);
      if (vc < 0 || vc > 8 || vr < 0 || vr > 9) return -1;
      const px = this.padX + vc * this.cell;
      const py = this.padY + vr * this.cell;
      const dist = Math.hypot(x - px, y - py);
      if (dist > this.cell * 0.54) return -1;
      const r = this.flipped ? (9 - vr) : vr;
      const c = this.flipped ? (8 - vc) : vc;
      return r * 9 + c;
    }

    setState(state) {
      if (state.board) this.board = new Int8Array(state.board);
      if (state.selectedSq !== undefined) this.selectedSq = state.selectedSq;
      if (state.legalTargets !== undefined) this.legalTargets = state.legalTargets;
      if (state.lastMove !== undefined) this.lastMove = state.lastMove;
      if (state.checkKingSq !== undefined) this.checkKingSq = state.checkKingSq;
      if (state.hintArrow !== undefined) this.hintArrow = state.hintArrow;
      this.render();
      if (this.checkKingSq >= 0 || this.hintArrow) {
        this._ensureAnimLoop();
      }
    }

    animateMove(piece, fromSq, toSq, isCapture, onComplete) {
      this.anim = {
        piece,
        fromSq,
        toSq,
        isCapture: !!isCapture,
        startTime: performance.now(),
        duration: 210,
        onComplete,
      };
      this._ensureAnimLoop();
    }

    addLandingRipple(sq, isCapture) {
      this.ripples.push({
        sq,
        isCapture: !!isCapture,
        startTime: performance.now(),
        duration: isCapture ? 460 : 340,
      });
      this._ensureAnimLoop();
    }

    _ensureAnimLoop() {
      if (this.rafId) return;
      const tick = (now) => {
        this.rafId = 0;
        let needMore = false;

        if (this.anim) {
          const p = (now - this.anim.startTime) / this.anim.duration;
          if (p >= 1) {
            const done = this.anim;
            this.anim = null;
            this.addLandingRipple(done.toSq, done.isCapture);
            if (typeof done.onComplete === 'function') done.onComplete();
          } else {
            needMore = true;
          }
        }

        if (this.ripples.length > 0) {
          this.ripples = this.ripples.filter((rp) => (now - rp.startTime) < rp.duration);
          if (this.ripples.length > 0) needMore = true;
        }

        if (this.checkKingSq >= 0 || this.hintArrow) {
          needMore = true;
        }

        this.render(now);

        if (needMore) {
          this.rafId = requestAnimationFrame(tick);
        }
      };
      this.rafId = requestAnimationFrame(tick);
    }

    // 预渲染静态棋盘底图到离屏 Canvas
    _rebuildBackground() {
      const th = THEMES[this.themeKey] || THEMES.wood;
      const dpr = this.dpr;
      this.bgCanvas.width = Math.round(this.width * dpr);
      this.bgCanvas.height = Math.round(this.height * dpr);

      const ctx = this.bgCanvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);

      const w = this.width;
      const h = this.height;
      const padX = this.padX;
      const padY = this.padY;
      const cell = this.cell;

      // 1. 实木外框与圆角底板
      const radius = 14;
      this._roundRect(ctx, 0, 0, w, h, radius);
      const frameGrad = ctx.createLinearGradient(0, 0, w, h);
      frameGrad.addColorStop(0, th.frameHighlight);
      frameGrad.addColorStop(0.18, th.frameInner);
      frameGrad.addColorStop(1, th.frameOuter);
      ctx.fillStyle = frameGrad;
      ctx.fill();

      // 内嵌木面棋盘区
      const inset = Math.max(8, Math.round(cell * 0.19));
      this._roundRect(ctx, inset, inset, w - inset * 2, h - inset * 2, 8);
      const boardGrad = ctx.createLinearGradient(inset, inset, w - inset, h - inset);
      boardGrad.addColorStop(0, th.boardBg1);
      boardGrad.addColorStop(0.55, th.boardBg2);
      boardGrad.addColorStop(1, th.boardBg1);
      ctx.fillStyle = boardGrad;
      ctx.fill();

      // 柔和的有机木纹/宣纸肌理
      ctx.save();
      this._roundRect(ctx, inset, inset, w - inset * 2, h - inset * 2, 8);
      ctx.clip();
      ctx.strokeStyle = th.grainColor;
      ctx.lineWidth = 1.1;
      for (let i = 0; i < 48; i++) {
        const y0 = inset + ((h - inset * 2) / 48) * i;
        ctx.beginPath();
        ctx.moveTo(inset, y0);
        const wave = Math.sin(i * 0.7) * 5;
        ctx.bezierCurveTo(
          w * 0.33, y0 + wave,
          w * 0.66, y0 - wave,
          w - inset, y0 + Math.cos(i * 0.5) * 3
        );
        ctx.stroke();
      }
      // 柔和内暗角增加立体质感
      const vig = ctx.createRadialGradient(w / 2, h / 2, w * 0.28, w / 2, h / 2, w * 0.78);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(0,0,0,0.14)');
      ctx.fillStyle = vig;
      ctx.fillRect(inset, inset, w - inset * 2, h - inset * 2);
      ctx.restore();

      // 内框镶边线
      const gx0 = padX;
      const gy0 = padY;
      const gw = cell * 8;
      const gh = cell * 9;

      ctx.strokeStyle = th.lineColor;
      ctx.lineWidth = 2.6;
      ctx.strokeRect(gx0 - 6, gy0 - 6, gw + 12, gh + 12);

      // 2. 楚河汉界河道底色
      ctx.fillStyle = th.riverBg;
      ctx.fillRect(gx0, gy0 + cell * 4, gw, cell);

      // 水墨淡山峦河波装饰
      ctx.save();
      ctx.strokeStyle = th.grainColor;
      ctx.lineWidth = 1.2;
      const ry = gy0 + cell * 4.5;
      ctx.beginPath();
      for (let x = gx0 + 12; x <= gx0 + gw - 12; x += 6) {
        const y = ry + Math.sin((x - gx0) * 0.045) * (cell * 0.11);
        if (x === gx0 + 12) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // 3. 标准 9×10 棋盘经纬线
      ctx.strokeStyle = th.lineColor;
      ctx.lineWidth = 1.35;

      // 10 条横线
      for (let r = 0; r < 10; r++) {
        const y = gy0 + r * cell;
        ctx.beginPath();
        ctx.moveTo(gx0, y);
        ctx.lineTo(gx0 + gw, y);
        ctx.stroke();
      }

      // 9 条纵线（中间 7 条在楚河汉界处断开）
      for (let c = 0; c < 9; c++) {
        const x = gx0 + c * cell;
        ctx.beginPath();
        if (c === 0 || c === 8) {
          ctx.moveTo(x, gy0);
          ctx.lineTo(x, gy0 + gh);
        } else {
          ctx.moveTo(x, gy0);
          ctx.lineTo(x, gy0 + cell * 4);
          ctx.moveTo(x, gy0 + cell * 5);
          ctx.lineTo(x, gy0 + gh);
        }
        ctx.stroke();
      }

      // 4. 上下九宫斜线
      ctx.lineWidth = 1.3;
      const drawPalaceCross = (topRow) => {
        ctx.beginPath();
        ctx.moveTo(gx0 + 3 * cell, gy0 + topRow * cell);
        ctx.lineTo(gx0 + 5 * cell, gy0 + (topRow + 2) * cell);
        ctx.moveTo(gx0 + 5 * cell, gy0 + topRow * cell);
        ctx.lineTo(gx0 + 3 * cell, gy0 + (topRow + 2) * cell);
        ctx.stroke();
      };
      drawPalaceCross(0);
      drawPalaceCross(7);

      // 5. 14 处规范兵/卒/炮位折角准星（边缘列自动裁切半边）
      const arm = Math.max(5, Math.round(cell * 0.145));
      const gap = Math.max(3, Math.round(cell * 0.085));
      ctx.lineWidth = 1.3;
      for (let i = 0; i < CROSS_MARKS.length; i++) {
        const r = CROSS_MARKS[i][0];
        const c = CROSS_MARKS[i][1];
        const x = gx0 + c * cell;
        const y = gy0 + r * cell;
        // 左侧两角
        if (c > 0) {
          this._drawCornerMark(ctx, x - gap, y - gap, -arm, -arm);
          this._drawCornerMark(ctx, x - gap, y + gap, -arm, arm);
        }
        // 右侧两角
        if (c < 8) {
          this._drawCornerMark(ctx, x + gap, y - gap, arm, -arm);
          this._drawCornerMark(ctx, x + gap, y + gap, arm, arm);
        }
      }

      // 6. 书法“楚河  漢界”
      ctx.save();
      ctx.fillStyle = th.riverText;
      const riverFontSize = Math.round(cell * 0.56);
      ctx.font = `600 ${riverFontSize}px "KaiTi", "STKaiti", "FangSong", "Noto Serif SC", "SimSun", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const riverCenterY = gy0 + cell * 4.5 + 1;
      const leftText = this.flipped ? '漢 界' : '楚 河';
      const rightText = this.flipped ? '楚 河' : '漢 界';
      ctx.fillText(leftText, gx0 + cell * 2.0, riverCenterY);
      ctx.fillText(rightText, gx0 + cell * 6.0, riverCenterY);
      ctx.restore();

      // 7. 传统纵线坐标（底部红方九~一 / 顶部黑方1~9，翻转时自动互换）
      ctx.save();
      ctx.fillStyle = th.coordText;
      const coordSize = Math.max(11, Math.round(cell * 0.24));
      ctx.font = `600 ${coordSize}px "KaiTi", "STKaiti", "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const topLabels = this.flipped
        ? ['一', '二', '三', '四', '五', '六', '七', '八', '九']
        : ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
      const botLabels = this.flipped
        ? ['9', '8', '7', '6', '5', '4', '3', '2', '1']
        : ['九', '八', '七', '六', '五', '四', '三', '二', '一'];

      const topY = gy0 - Math.round(this.pieceRadius + (padY - this.pieceRadius) * 0.48);
      const botY = gy0 + gh + Math.round(this.pieceRadius + (padY - this.pieceRadius) * 0.52);
      for (let c = 0; c < 9; c++) {
        const x = gx0 + c * cell;
        ctx.fillText(topLabels[c], x, topY);
        ctx.fillText(botLabels[c], x, botY);
      }
      ctx.restore();

      ctx.restore();
      this.bgDirty = false;
    }

    _drawCornerMark(ctx, x, y, dx, dy) {
      ctx.beginPath();
      ctx.moveTo(x + dx, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy);
      ctx.stroke();
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    // 绘制精美 3D 实木雕刻棋子
    _drawPiece(ctx, x, y, piece, opts) {
      const th = THEMES[this.themeKey] || THEMES.wood;
      const isRed = piece > 0;
      const scale = (opts && opts.scale) || 1;
      const lift = (opts && opts.lift) || 0;
      const isSelected = opts && opts.isSelected;
      const r = this.pieceRadius * scale;

      ctx.save();
      ctx.translate(x, y - lift);

      // 1. 实木底托阴影
      ctx.save();
      ctx.beginPath();
      ctx.arc(2 + lift * 0.35, 3.5 + lift * 0.9, r * 1.01, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? 'rgba(0, 0, 0, 0.42)' : 'rgba(0, 0, 0, 0.32)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.36)';
      ctx.shadowBlur = isSelected ? 12 : 6;
      ctx.fill();
      ctx.restore();

      // 2. 选中金色光环
      if (isSelected) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, r + 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = th.selectGlow;
        ctx.lineWidth = 3;
        ctx.shadowColor = th.selectGlow;
        ctx.shadowBlur = 12;
        ctx.stroke();
        ctx.restore();
      }

      // 3. 棋子侧面厚边（增加立体雕琢感）
      ctx.beginPath();
      ctx.arc(0, 2.2 * scale, r, 0, Math.PI * 2);
      ctx.fillStyle = th.pieceRim;
      ctx.fill();

      // 4. 棋子主表面径向渐变
      const bodyGrad = ctx.createRadialGradient(-r * 0.32, -r * 0.34, r * 0.08, 0, 0, r);
      bodyGrad.addColorStop(0, th.pieceBodyTop);
      bodyGrad.addColorStop(0.65, th.pieceBodyMid);
      bodyGrad.addColorStop(1, th.pieceBodyBot);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = bodyGrad;
      ctx.fill();

      // 外缘微高光
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
      ctx.stroke();

      // 5. 经典内凹双圆雕线
      const ringColor = isRed ? th.redRing : th.blackRing;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = Math.max(1.5, r * 0.075);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, r * 0.74, 0, Math.PI * 2);
      ctx.strokeStyle = isRed ? 'rgba(183, 28, 28, 0.32)' : 'rgba(28, 29, 34, 0.28)';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // 6. 传统楷体书法汉字（带微浮雕阴刻高光）
      const char = this.E.PIECE_CHARS[piece] || '';
      const fontSize = Math.round(r * 1.12);
      ctx.font = `700 ${fontSize}px "KaiTi", "STKaiti", "FangSong", "Noto Serif SC", "SimSun", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // 阴刻微高光底字
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillText(char, 0.8, 1.8);

      // 主墨色汉字
      ctx.fillStyle = isRed ? th.redInk : th.blackInk;
      ctx.fillText(char, 0, 0.9);

      ctx.restore();
    }

    // 绘制角落方括号定位框（用于标示上一步起止格）
    _drawBracketBox(ctx, x, y, size, color, lineWidth) {
      const half = size;
      const len = size * 0.42;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth || 2.4;
      ctx.lineCap = 'round';
      const corners = [
        [-1, -1], [1, -1], [-1, 1], [1, 1],
      ];
      for (let i = 0; i < 4; i++) {
        const sx = corners[i][0];
        const sy = corners[i][1];
        const cx = x + sx * half;
        const cy = y + sy * half;
        ctx.beginPath();
        ctx.moveTo(cx - sx * len, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy - sy * len);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 绘制军师支招金箭
    _drawHintArrow(ctx, fromSq, toSq, now) {
      const th = THEMES[this.themeKey] || THEMES.wood;
      const p1 = this.sqToPixel(fromSq);
      const p2 = this.sqToPixel(toSq);
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 4) return;

      const angle = Math.atan2(dy, dx);
      const pulse = 0.88 + 0.12 * Math.sin((now || performance.now()) * 0.006);
      const startOffset = this.pieceRadius * 0.35;
      const endOffset = this.pieceRadius * 0.45;
      const sx = p1.x + Math.cos(angle) * startOffset;
      const sy = p1.y + Math.sin(angle) * startOffset;
      const ex = p2.x - Math.cos(angle) * endOffset;
      const ey = p2.y - Math.sin(angle) * endOffset;

      const headLen = Math.max(15, this.cell * 0.32);
      const lineW = Math.max(6, this.cell * 0.13);

      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // 描边阴影增强清晰度
      ctx.strokeStyle = th.arrowStroke;
      ctx.lineWidth = lineW + 3;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex - Math.cos(angle) * (headLen * 0.55), ey - Math.sin(angle) * (headLen * 0.55));
      ctx.stroke();

      // 金色箭杆
      ctx.strokeStyle = th.arrowColor;
      ctx.lineWidth = lineW;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex - Math.cos(angle) * (headLen * 0.55), ey - Math.sin(angle) * (headLen * 0.55));
      ctx.stroke();

      // 箭头三角
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - headLen * Math.cos(angle - Math.PI / 6), ey - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(ex - headLen * Math.cos(angle + Math.PI / 6), ey - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fillStyle = th.arrowColor;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = th.arrowStroke;
      ctx.stroke();

      ctx.restore();
    }

    render(now) {
      const ts = now || performance.now();
      if (this.bgDirty) this._rebuildBackground();

      const ctx = this.ctx;
      const th = THEMES[this.themeKey] || THEMES.wood;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.drawImage(this.bgCanvas, 0, 0);
      ctx.scale(this.dpr, this.dpr);

      // 1. 上一步起止标记
      if (this.lastMove) {
        const pf = this.sqToPixel(this.lastMove.from);
        const pt = this.sqToPixel(this.lastMove.to);
        this._drawBracketBox(ctx, pf.x, pf.y, this.pieceRadius * 0.88, th.lastMoveColor, 2.2);
        this._drawBracketBox(ctx, pt.x, pt.y, this.pieceRadius * 1.06, th.lastMoveColor, 2.6);
      }

      // 2. 落地涟漪特效
      for (let i = 0; i < this.ripples.length; i++) {
        const rp = this.ripples[i];
        const t = Math.min(1, (ts - rp.startTime) / rp.duration);
        const p = this.sqToPixel(rp.sq);
        const radius = this.pieceRadius * (0.95 + t * (rp.isCapture ? 0.95 : 0.55));
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = rp.isCapture
          ? `rgba(218, 52, 42, ${(1 - t) * 0.72})`
          : `rgba(232, 168, 48, ${(1 - t) * 0.55})`;
        ctx.lineWidth = rp.isCapture ? 3.2 : 2.2;
        ctx.stroke();
        ctx.restore();
      }

      // 3. 将军红色脉动警戒光环
      if (this.checkKingSq >= 0) {
        const kp = this.sqToPixel(this.checkKingSq);
        const pulse = 0.5 + 0.5 * Math.sin(ts * 0.009);
        ctx.save();
        const grad = ctx.createRadialGradient(kp.x, kp.y, this.pieceRadius * 0.6, kp.x, kp.y, this.pieceRadius * 1.55);
        grad.addColorStop(0, `rgba(220, 28, 28, ${0.42 + pulse * 0.25})`);
        grad.addColorStop(1, 'rgba(220, 28, 28, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(kp.x, kp.y, this.pieceRadius * 1.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 4. 悬停格微提示
      if (this.hoverSq >= 0 && this.hoverSq !== this.selectedSq) {
        const hp = this.sqToPixel(this.hoverSq);
        ctx.save();
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, this.pieceRadius * 1.04, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      }

      // 5. 所有静止棋子（动画期间跳过正在飞行的棋子所在位置）
      for (let sq = 0; sq < 90; sq++) {
        const piece = this.board[sq];
        if (piece === 0) continue;
        if (this.anim && sq === this.anim.toSq) continue;
        const p = this.sqToPixel(sq);
        const isSel = sq === this.selectedSq;
        this._drawPiece(ctx, p.x, p.y, piece, {
          isSelected: isSel,
          scale: isSel ? 1.06 : 1,
          lift: isSel ? 4.5 : 0,
        });
      }

      // 6. 合法落点与可吃子靶标（绘制在棋子上层以便吃子红圈清晰可见）
      if (this.showHints && this.legalTargets.length > 0 && !this.anim) {
        for (let i = 0; i < this.legalTargets.length; i++) {
          const t = this.legalTargets[i];
          const tp = this.sqToPixel(t.sq);
          ctx.save();
          if (t.isCapture) {
            // 可吃子：红色瞄准圈
            ctx.beginPath();
            ctx.arc(tp.x, tp.y, this.pieceRadius * 1.06, 0, Math.PI * 2);
            ctx.strokeStyle = th.hintCapture;
            ctx.lineWidth = 3.2;
            ctx.setLineDash([6, 4]);
            ctx.stroke();
          } else {
            // 空位可走：温润翡翠点
            ctx.beginPath();
            ctx.arc(tp.x, tp.y, Math.max(5.5, this.cell * 0.135), 0, Math.PI * 2);
            ctx.fillStyle = th.hintDot;
            ctx.fill();
            ctx.beginPath();
            ctx.arc(tp.x, tp.y, Math.max(8, this.cell * 0.19), 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // 7. 军师支招金箭
      if (this.hintArrow && !this.anim) {
        this._drawHintArrow(ctx, this.hintArrow.from, this.hintArrow.to, ts);
      }

      // 8. 正在飞行的棋子（抛物线抬升 + 缓出滑行）
      if (this.anim) {
        const rawT = Math.min(1, Math.max(0, (ts - this.anim.startTime) / this.anim.duration));
        const ease = 1 - Math.pow(1 - rawT, 3);
        const pf = this.sqToPixel(this.anim.fromSq);
        const pt = this.sqToPixel(this.anim.toSq);
        const cx = pf.x + (pt.x - pf.x) * ease;
        const cy = pf.y + (pt.y - pf.y) * ease;
        const arc = Math.sin(rawT * Math.PI);
        this._drawPiece(ctx, cx, cy, this.anim.piece, {
          scale: 1 + arc * 0.13,
          lift: arc * 10,
          isSelected: false,
        });
      }

      ctx.restore();
    }
  }

  root.XiangqiBoardRenderer = XiangqiBoardRenderer;
  root.XIANGQI_THEMES = THEMES;
})(typeof self !== 'undefined' ? self : this);
