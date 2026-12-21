/**
 * 实木象棋拟真音效引擎 (Web Audio 物理模态合成 + HTML5 Audio WAV 自动兜底)
 * ------------------------------------------------------------------------
 * 零外部音频文件依赖，解决浏览器自动播放限制、suspended 吞音与音量偏轻问题：
 * 1. 捕获阶段监听首次用户手势（pointerdown / touchstart / click / keydown）立即解锁 AudioContext
 * 2. 若 AudioContext 处于 suspended，等待 resume() 完成后再以最新 currentTime 排程发声
 * 3. 采用硬木多模态共振合成（高频撞击瞬态 + 花梨木腔体共振 + 限幅防破音），声音清晰清脆
 * 4. 若 AudioContext 不可用或未能进入 running 状态，自动用内存生成的 PCM WAV + HTMLAudioElement 兜底播放
 */
(function (root) {
  'use strict';

  const SAMPLE_RATE = 22050;

  // 将 Float32 采样数组编码为标准 16-bit Mono PCM WAV Data URI（用于 Audio 兜底）
  function encodeWavDataUri(samples, sampleRate) {
    const numSamples = samples.length;
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    function writeStr(offset, str) {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    }

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    let offset = 44;
    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return 'data:audio/wav;base64,' + btoa(binary);
  }

  // 合成各种象棋拟真波形采样（归一化到清晰舒适的响度）
  function synthBuffer(type) {
    let dur = 0.14;
    if (type === 'select') dur = 0.075;
    else if (type === 'move') dur = 0.15;
    else if (type === 'capture') dur = 0.22;
    else if (type === 'check') dur = 0.65;
    else if (type === 'hint') dur = 0.42;
    else if (type === 'illegal') dur = 0.22;
    else if (type === 'win') dur = 1.05;
    else if (type === 'lose') dur = 0.85;

    const len = Math.floor(SAMPLE_RATE * dur);
    const out = new Float32Array(len);

    // 确定性伪随机噪声，避免每次波形抖动过大
    let seed = 0x12345678;
    function noise() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0x80000000) - 1;
    }

    if (type === 'select') {
      // 轻脆实木指触“哒”
      for (let i = 0; i < len; i++) {
        const t = i / SAMPLE_RATE;
        const envClick = Math.exp(-t * 110);
        const envBody = Math.exp(-t * 58);
        const s =
          0.32 * noise() * envClick +
          0.42 * Math.sin(2 * Math.PI * (780 - 220 * t * 10) * t) * envBody +
          0.24 * Math.sin(2 * Math.PI * 1620 * t) * Math.exp(-t * 95);
        out[i] = s * 0.72;
      }
    } else if (type === 'move') {
      // 清脆厚实花梨木落子“嗒！”
      for (let i = 0; i < len; i++) {
        const t = i / SAMPLE_RATE;
        const attack = Math.min(1, t / 0.0018);
        const click = 0.55 * noise() * Math.exp(-t * 95);
        const wood1 = 0.58 * Math.sin(2 * Math.PI * (340 * Math.exp(-t * 8) + 135) * t) * Math.exp(-t * 28);
        const wood2 = 0.36 * Math.sin(2 * Math.PI * 980 * t) * Math.exp(-t * 62);
        const wood3 = 0.24 * Math.sin(2 * Math.PI * 2150 * t) * Math.exp(-t * 105);
        out[i] = Math.tanh(attack * (click + wood1 + wood2 + wood3) * 0.92);
      }
    } else if (type === 'capture') {
      // 双子清脆撞击 + 棋盘低频震响“啪咚！”
      for (let i = 0; i < len; i++) {
        const t = i / SAMPLE_RATE;
        const attack = Math.min(1, t / 0.0012);
        // 第一声：双木子相撞脆响
        const hit1 =
          0.72 * noise() * Math.exp(-t * 70) +
          0.42 * Math.sin(2 * Math.PI * 1480 * t) * Math.exp(-t * 58) +
          0.30 * Math.sin(2 * Math.PI * 2650 * t) * Math.exp(-t * 88);
        // 第二声（延迟 16ms）：重落棋盘沉稳共鸣
        let hit2 = 0;
        if (t >= 0.016) {
          const t2 = t - 0.016;
          hit2 =
            0.78 * Math.sin(2 * Math.PI * (240 * Math.exp(-t2 * 9) + 92) * t2) * Math.exp(-t2 * 19) +
            0.40 * noise() * Math.exp(-t2 * 65);
        }
        out[i] = Math.tanh(attack * (hit1 + hit2) * 0.95);
      }
    } else if (type === 'check') {
      // 雄浑金鸣“铛——！”（先重落子，再鸣铜磬）
      const freqs = [392.0, 587.33, 880.0, 1174.66];
      const weights = [0.46, 0.36, 0.24, 0.14];
      for (let i = 0; i < len; i++) {
        const t = i / SAMPLE_RATE;
        const attack = Math.min(1, t / 0.004);
        let bell = 0;
        for (let k = 0; k < freqs.length; k++) {
          bell += weights[k] * Math.sin(2 * Math.PI * freqs[k] * t) * Math.exp(-t * (4.2 + k * 2.2));
        }
        const slam = 0.50 * noise() * Math.exp(-t * 80) + 0.45 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 25);
        out[i] = Math.tanh(attack * (bell * 0.9 + slam * 0.65));
      }
    } else if (type === 'hint') {
      // 清雅双音玉磬提示
      const notes = [
        { f: 659.25, t0: 0 },
        { f: 987.77, t0: 0.085 },
      ];
      for (let i = 0; i < len; i++) {
        const t = i / SAMPLE_RATE;
        let v = 0;
        for (let k = 0; k < notes.length; k++) {
          if (t >= notes[k].t0) {
            const dt = t - notes[k].t0;
            const a = Math.min(1, dt / 0.005);
            v += a * 0.45 * Math.sin(2 * Math.PI * notes[k].f * dt) * Math.exp(-dt * 9.5);
            v += a * 0.15 * Math.sin(2 * Math.PI * notes[k].f * 2 * dt) * Math.exp(-dt * 18);
          }
        }
        out[i] = Math.tanh(v);
      }
    } else if (type === 'illegal') {
      // 沉闷双叩提示
      for (let i = 0; i < len; i++) {
        const t = i / SAMPLE_RATE;
        let v = 0;
        [0, 0.095].forEach((t0) => {
          if (t >= t0) {
            const dt = t - t0;
            v += 0.55 * Math.sin(2 * Math.PI * (165 - 45 * dt * 8) * dt) * Math.exp(-dt * 34);
          }
        });
        out[i] = Math.tanh(v);
      }
    } else if (type === 'win') {
      // 古筝风五声音阶上行琶音 (C5 D5 E5 G5 A5 C6)
      const freqs = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
      for (let i = 0; i < len; i++) {
        const t = i / SAMPLE_RATE;
        let v = 0;
        for (let k = 0; k < freqs.length; k++) {
          const t0 = k * 0.085;
          if (t >= t0) {
            const dt = t - t0;
            const a = Math.min(1, dt / 0.004);
            // 弹拨音色：基频 + 二次/三次谐波快衰减
            v += a * (
              0.38 * Math.sin(2 * Math.PI * freqs[k] * dt) * Math.exp(-dt * 4.5) +
              0.16 * Math.sin(2 * Math.PI * freqs[k] * 2 * dt) * Math.exp(-dt * 9.0) +
              0.08 * Math.sin(2 * Math.PI * freqs[k] * 3 * dt) * Math.exp(-dt * 15.0)
            );
          }
        }
        out[i] = Math.tanh(v * 0.95);
      }
    } else if (type === 'lose') {
      // 低回下行五声余韵
      const freqs = [440.0, 392.0, 329.63, 261.63];
      for (let i = 0; i < len; i++) {
        const t = i / SAMPLE_RATE;
        let v = 0;
        for (let k = 0; k < freqs.length; k++) {
          const t0 = k * 0.14;
          if (t >= t0) {
            const dt = t - t0;
            const a = Math.min(1, dt / 0.008);
            v += a * 0.36 * Math.sin(2 * Math.PI * freqs[k] * dt) * Math.exp(-dt * 5.2);
          }
        }
        out[i] = Math.tanh(v * 0.9);
      }
    }

    return out;
  }

  class XiangqiSound {
    constructor() {
      this.enabled = true;
      this.ctx = null;
      this.audioBuffers = {};
      this.wavDataUris = {};
      this.pcmCache = {};
      this._bindGestureUnlock();
    }

    _bindGestureUnlock() {
      if (typeof root.addEventListener !== 'function') return;
      const unlock = () => {
        this.unlock();
      };
      ['pointerdown', 'touchstart', 'mousedown', 'click', 'keydown'].forEach((evt) => {
        root.addEventListener(evt, unlock, { capture: true, passive: true });
      });
    }

    unlock() {
      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.ctx) {
        try {
          this.ctx = new AudioCtx();
        } catch (e) {
          this.ctx = null;
          return;
        }
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      // 经典静音单采样触发，兼容 iOS Safari / 微信内置浏览器与部分桌面 WebView
      try {
        const buf = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.ctx.destination);
        src.start(0);
      } catch (e) {}
    }

    setEnabled(val) {
      this.enabled = !!val;
      if (this.enabled) this.unlock();
    }

    _getPcm(type) {
      if (!this.pcmCache[type]) {
        this.pcmCache[type] = synthBuffer(type);
      }
      return this.pcmCache[type];
    }

    _getAudioBuffer(ctx, type) {
      if (!this.audioBuffers[type]) {
        const pcm = this._getPcm(type);
        const buf = ctx.createBuffer(1, pcm.length, SAMPLE_RATE);
        buf.getChannelData(0).set(pcm);
        this.audioBuffers[type] = buf;
      }
      return this.audioBuffers[type];
    }

    _playHtmlAudioFallback(type) {
      if (typeof Audio === 'undefined') return;
      try {
        if (!this.wavDataUris[type]) {
          this.wavDataUris[type] = encodeWavDataUri(this._getPcm(type), SAMPLE_RATE);
        }
        const a = new Audio(this.wavDataUris[type]);
        a.volume = 0.88;
        const p = a.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) {}
    }

    _play(type) {
      if (!this.enabled) return;

      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) {
        this._playHtmlAudioFallback(type);
        return;
      }

      if (!this.ctx) {
        try {
          this.ctx = new AudioCtx();
        } catch (e) {
          this._playHtmlAudioFallback(type);
          return;
        }
      }

      const fireWebAudio = () => {
        try {
          const ctx = this.ctx;
          if (!ctx || ctx.state !== 'running') {
            this._playHtmlAudioFallback(type);
            return;
          }
          const src = ctx.createBufferSource();
          src.buffer = this._getAudioBuffer(ctx, type);
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.92, ctx.currentTime);
          src.connect(gain);
          gain.connect(ctx.destination);
          src.start(ctx.currentTime);
        } catch (e) {
          this._playHtmlAudioFallback(type);
        }
      };

      if (this.ctx.state === 'running') {
        fireWebAudio();
      } else {
        this.ctx.resume().then(fireWebAudio).catch(() => {
          this._playHtmlAudioFallback(type);
        });
      }
    }

    playSelect() { this._play('select'); }
    playMove() { this._play('move'); }
    playCapture() { this._play('capture'); }
    playCheck() { this._play('check'); }
    playHint() { this._play('hint'); }
    playIllegal() { this._play('illegal'); }
    playWin() { this._play('win'); }
    playLose() { this._play('lose'); }
  }

  root.XiangqiSound = XiangqiSound;
})(typeof self !== 'undefined' ? self : this);
