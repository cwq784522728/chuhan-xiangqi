/**
 * 弈境棋院 · 公共视觉特效与全站主题互通模块 (BoardVFX + BoardHubTheme)
 * ------------------------------------------------------------------------
 * 零外部依赖，提供：
 * 1. BoardVFX：高性能 2D Canvas 粒子爆发、冲击波涟漪、喷气尾迹、胜利礼花、棋盘微震动
 * 2. BoardHubTheme：跨六棋页面自动同步主题偏好 (wood / ink / night)
 */
(function (root) {
  'use strict';

  const THEME_KEY = 'yijing_hub_theme_v1';

  const BoardHubTheme = {
    get(fallback) {
      try {
        const saved = root.localStorage && root.localStorage.getItem(THEME_KEY);
        if (saved === 'wood' || saved === 'ink' || saved === 'night') return saved;
      } catch (_) {}
      return fallback || 'wood';
    },
    set(theme) {
      if (theme !== 'wood' && theme !== 'ink' && theme !== 'night') return;
      try {
        if (root.localStorage) root.localStorage.setItem(THEME_KEY, theme);
      } catch (_) {}
      if (typeof document !== 'undefined' && document.body) {
        document.body.setAttribute('data-theme', theme);
      }
    },
  };

  class BoardVFX {
    constructor() {
      this.particles = [];
      this.waves = [];
      this.lastTick = 0;
    }

    hasActive() {
      return this.particles.length > 0 || this.waves.length > 0;
    }

    emitBurst(x, y, color, count, speedScale) {
      const n = count || 22;
      const sp = speedScale || 1;
      const palette = Array.isArray(color) ? color : [color || '#facc15', '#fff7cc', '#f97316'];
      for (let i = 0; i < n; i++) {
        const ang = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.45;
        const speed = (1.6 + Math.random() * 4.4) * sp;
        this.particles.push({
          x, y,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed,
          gravity: 0.08,
          drag: 0.94,
          size: 2.2 + Math.random() * 3.8,
          color: palette[i % palette.length],
          life: 1,
          decay: 0.022 + Math.random() * 0.02,
          shape: Math.random() > 0.35 ? 'circle' : 'diamond',
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.22,
        });
      }
    }

    emitShockwave(x, y, color, maxR) {
      this.waves.push({
        x, y,
        r: 8,
        maxR: maxR || 54,
        color: color || '#facc15',
        life: 1,
        decay: 0.045,
        width: 4,
      });
    }

    emitJetTrail(x, y, color) {
      for (let i = 0; i < 3; i++) {
        this.particles.push({
          x: x + (Math.random() - 0.5) * 8,
          y: y + (Math.random() - 0.5) * 8,
          vx: (Math.random() - 0.5) * 0.9,
          vy: (Math.random() - 0.5) * 0.9,
          gravity: 0,
          drag: 0.92,
          size: 3 + Math.random() * 4.2,
          color: i === 0 ? '#ffffff' : (color || '#fde047'),
          life: 0.9,
          decay: 0.045 + Math.random() * 0.02,
          shape: 'circle',
          rot: 0,
          vrot: 0,
        });
      }
    }

    emitFireworks(w, h, colors) {
      const palette = colors || ['#facc15', '#ef4444', '#3b82f6', '#22c55e', '#f472b6', '#ffffff'];
      const spots = [
        [w * 0.28, h * 0.32],
        [w * 0.72, h * 0.32],
        [w * 0.5,  h * 0.24],
        [w * 0.36, h * 0.58],
        [w * 0.64, h * 0.58],
      ];
      spots.forEach(([sx, sy], idx) => {
        const c = palette[idx % palette.length];
        this.emitShockwave(sx, sy, c, Math.min(w, h) * 0.16);
        for (let i = 0; i < 24; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 2 + Math.random() * 5.2;
          this.particles.push({
            x: sx, y: sy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 1.4,
            gravity: 0.11,
            drag: 0.96,
            size: 3 + Math.random() * 4.5,
            color: palette[(i + idx) % palette.length],
            life: 1.15,
            decay: 0.014 + Math.random() * 0.012,
            shape: i % 2 === 0 ? 'rect' : 'diamond',
            rot: Math.random() * Math.PI * 2,
            vrot: (Math.random() - 0.5) * 0.28,
          });
        }
      });
    }

    updateAndDraw(ctx) {
      // 冲击波
      for (let i = this.waves.length - 1; i >= 0; i--) {
        const w = this.waves[i];
        w.r += (w.maxR - w.r) * 0.22;
        w.life -= w.decay;
        if (w.life <= 0) {
          this.waves.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, w.life * 0.85);
        ctx.strokeStyle = w.color;
        ctx.lineWidth = Math.max(1, w.width * w.life);
        ctx.beginPath();
        ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 粒子
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.vx *= p.drag;
        p.vy = p.vy * p.drag + p.gravity;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        p.life -= p.decay;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * (0.45 + 0.55 * Math.min(1, p.life)), 0, Math.PI * 2);
          ctx.fill();
        } else if (p.shape === 'diamond') {
          const s = p.size;
          ctx.beginPath();
          ctx.moveTo(0, -s);
          ctx.lineTo(s * 0.72, 0);
          ctx.lineTo(0, s);
          ctx.lineTo(-s * 0.72, 0);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillRect(-p.size * 0.8, -p.size * 0.45, p.size * 1.6, p.size * 0.9);
        }
        ctx.restore();
      }
    }

    shakeElement(el, intensity) {
      if (!el || !el.animate) return;
      const amp = intensity || 5;
      try {
        el.animate([
          { transform: 'translate(0, 0)' },
          { transform: `translate(${amp}px, ${-amp * 0.7}px)` },
          { transform: `translate(${-amp * 0.9}px, ${amp * 0.6}px)` },
          { transform: `translate(${amp * 0.5}px, ${amp * 0.4}px)` },
          { transform: 'translate(0, 0)' },
        ], { duration: 190, easing: 'ease-out' });
      } catch (_) {}
    }
  }

  const exported = { BoardVFX, BoardHubTheme };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    root.BoardVFX = BoardVFX;
    root.BoardHubTheme = BoardHubTheme;
  }
})(typeof window !== 'undefined' ? window : globalThis);
