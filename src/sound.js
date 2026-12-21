/**
 * Web Audio API 实木象棋拟真音效合成器 (零外部音频依赖)
 * -------------------------------------------------
 * 合成：点选轻叩、落子清脆木响、吃子重击、将军铜鸣、胜利古筝五声音阶、提示玉磬
 */
(function (root) {
  'use strict';

  class XiangqiSound {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }

    _ensureCtx() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = root.AudioContext || root.webkitAudioContext;
        if (!AudioCtx) return null;
        try {
          this.ctx = new AudioCtx();
        } catch (e) {
          return null;
        }
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setEnabled(val) {
      this.enabled = !!val;
    }

    // 生成短促白噪声脉冲（用于模拟木质撞击瞬态）
    _noiseBurst(ctx, duration, freq, q, gainPeak, startTime) {
      const sampleRate = ctx.sampleRate;
      const length = Math.max(1, Math.floor(sampleRate * duration));
      const buffer = ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        const env = Math.exp(-i / (length * 0.25));
        data[i] = (Math.random() * 2 - 1) * env;
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(freq, startTime);
      filter.Q.setValueAtTime(q, startTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(gainPeak, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(startTime);
    }

    // 1. 拿起/选中棋子：轻巧木触声
    playSelect() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(540, t);
      osc.frequency.exponentialRampToValueAtTime(320, t + 0.045);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.055);
    }

    // 2. 普通落子：清脆实木“嗒”声
    playMove() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime;

      // 高频木面撞击瞬态
      this._noiseBurst(ctx, 0.055, 1350, 2.2, 0.34, t);

      // 中低频实木棋盘共鸣腔
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(295, t);
      osc.frequency.exponentialRampToValueAtTime(145, t + 0.085);
      gain.gain.setValueAtTime(0.28, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.095);
    }

    // 3. 吃子：厚重脆爽双层木击“啪咚！”
    playCapture() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime;

      // 棋子碰撞清脆爆裂感
      this._noiseBurst(ctx, 0.085, 1750, 1.6, 0.52, t);
      this._noiseBurst(ctx, 0.11, 680, 2.0, 0.38, t + 0.012);

      // 棋盘沉稳低频共鸣
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, t);
      osc.frequency.exponentialRampToValueAtTime(88, t + 0.14);
      gain.gain.setValueAtTime(0.42, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    }

    // 4. 将军：短促雄浑金鸣
    playCheck() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime;

      const freqs = [392, 587.33, 880]; // G4, D5, A5 五声和鸣带张力
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx === 0 ? 'sawtooth' : 'triangle';

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2200, t);
        lp.frequency.exponentialRampToValueAtTime(480, t + 0.55);

        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(idx === 0 ? 0.14 : 0.10, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.58);

        osc.connect(lp);
        lp.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.6);
      });
    }

    // 5. 军师支招：清雅玉磬提示音
    playHint() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime;
      [659.25, 987.77].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t + i * 0.08);
        gain.gain.setValueAtTime(0.12, t + i * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t + i * 0.08);
        osc.stop(t + i * 0.08 + 0.36);
      });
    }

    // 6. 非法走子/警告：沉闷双叩
    playIllegal() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime;
      [0, 0.09].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(160, t + offset);
        osc.frequency.exponentialRampToValueAtTime(110, t + offset + 0.07);
        gain.gain.setValueAtTime(0.18, t + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.075);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t + offset);
        osc.stop(t + offset + 0.08);
      });
    }

    // 7. 胜利：古筝风五声音阶琶音 (宫商角徵羽)
    playWin() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime;
      const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
      notes.forEach((f, idx) => {
        const start = t + idx * 0.085;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, start);
        gain.gain.setValueAtTime(0.16, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.65);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.68);
      });
    }

    // 8. 败北/和棋：低回余韵
    playLose() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime;
      const notes = [440, 392, 329.63, 261.63];
      notes.forEach((f, idx) => {
        const start = t + idx * 0.14;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, start);
        gain.gain.setValueAtTime(0.14, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.52);
      });
    }
  }

  root.XiangqiSound = XiangqiSound;
})(typeof self !== 'undefined' ? self : this);
