// New Year's 2027 banner: fireworks behind the mountains, solid gold "2027" on the ridge and a
// torchlight parade skiing down. Loaded by theme.js only while the mode is on.
window.PHNewYear = (() => {
  const MIDNIGHT = new Date(2027, 0, 1).getTime();   // midnight where the visitor is
  const ZONE = (new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(MIDNIGHT)
    .find(p => p.type === 'timeZoneName') || {}).value;   // such as EST or GMT+1
  const COLORS = ['#ffd36b', '#ffffff', '#8fb8ff', '#ff7a6b', '#ffb03a', '#b9f0ff'];
  const DIGITS = {
    2: 'M13 46 C13 1 87 1 87 44 C87 72 48 92 20 129 L93 129',
    0: 'M50 13 C98 13 98 129 50 129 C2 129 2 13 50 13 Z',
    7: 'M7 13 L84 13 L33 156'
  };
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  let live = null;   // { stop } while the banner is up

  function seeded(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

  // Points spaced evenly along an SVG path.
  function along(d, gap) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    const total = p.getTotalLength(), n = Math.round(total / gap);
    return Array.from({ length: n + 1 }, (_, i) => p.getPointAtLength(total * i / n));
  }

  function layer(w, h, dpr) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
    const g = c.getContext('2d'); g.scale(dpr, dpr);
    return [c, g];
  }

  function glow(rgb) {
    const [c, g] = layer(64, 64, 1);
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, `rgba(${rgb},.9)`); r.addColorStop(.25, `rgba(${rgb},.35)`); r.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return c;
  }

  function mountains(w, h, dpr, base, peak, lit) {
    const [c, g] = layer(w, h, dpr);
    const rand = seeded(2027);
    const ridge = (pts, fill) => {
      g.beginPath(); g.moveTo(0, h);
      pts.forEach(([x, y]) => g.lineTo(x * w, y));
      g.lineTo(w, h); g.closePath(); g.fillStyle = fill; g.fill();
    };
    const u = h - base;   // height of the ridge the sign stands on
    const up = Math.min(u, peak * 1.4);   // keeps the far peaks from hiding the sky behind the sign
    ridge([[0, base + u * .1], [.09, base - up * .3], [.17, base - u * .02], [.28, base - up * .42], [.4, base + u * .08], [.52, base - up * .2], [.7, base + u * .1], [.9, base - up * .34], [1, base]],
      lit ? '#42569f' : '#1b2960');
    const front = g.createLinearGradient(0, base, 0, h);
    front.addColorStop(0, lit ? '#a9bcf2' : '#5a70b8'); front.addColorStop(1, lit ? '#4a62b4' : '#1c2d6c');
    ridge([[0, base + u * .6], [.12, base + u * .5], [.26, base + u * .52], [.42, base + u * .3], [.54, base + u * .06], [.6, base], [.92, base], [1, base + u * .12]], front);
    // Pines along the bottom.
    g.fillStyle = lit ? '#101c4d' : '#080d29';
    for (let x = -6; x < w + 10; x += 9 + rand() * 13) {
      const t = u * (.16 + rand() * .2);
      for (let k = 0; k < 3; k++) {
        const top = h - t + k * t * .24, half = t * (.13 + k * .07);
        g.beginPath(); g.moveTo(x, top); g.lineTo(x + half, top + t * .46); g.lineTo(x - half, top + t * .46); g.fill();
      }
    }
    return c;
  }

  function scene(canvas, compact) {
    const ctx = canvas.getContext('2d');
    const gold = glow('255,196,84'), torch = glow('255,138,46');
    const flash = Object.fromEntries(COLORS.map(c => [c, glow([1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join())]));
    let w, h, dpr, sky, topFade, dark, bright, digits, sign, footY, trail, unit, ridgeY, signX, signW, quiet;
    let rockets = [], sparks = [], light = 0, next = 0, finale = 0;

    function resize() {
      w = canvas.clientWidth; h = canvas.clientHeight; dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      const narrow = w <= 760;
      const column = Math.min(w, compact ? 1100 : 840);
      signW = narrow ? (compact ? 130 : Math.min(w * .68, 270)) : compact ? 250 : Math.min(400, w * .42);
      unit = signW / 454;                              // four digits, 118 apart, 100 wide
      const signH = 142 * unit;
      const signTop = narrow ? (compact ? 14 : 34) : compact ? 34 : 62;
      ridgeY = signTop + signH + (compact ? 3 : 6);
      signX = narrow ? (w - signW) / 2 : (w + column) / 2 - 20 - signW;

      const left = (w - column) / 2;
      quiet = narrow ? [0, 0] : [left - 40, left + 400];   // no fireworks right behind the words

      let g; [sky, g] = layer(w, h, dpr);
      const grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#0a1030'); grad.addColorStop(.55, '#1a2a6b'); grad.addColorStop(1, '#3d3f8f');
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
      const rand = seeded(77);
      for (let i = 0; i < w * h / 3200; i++) {
        g.globalAlpha = .25 + rand() * .7; g.fillStyle = rand() > .8 ? '#ffe3a1' : '#fff';
        const s = rand() > .9 ? 2 : 1; g.fillRect(rand() * w, rand() * h * .8, s, s);
      }
      topFade = ctx.createLinearGradient(0, 0, 0, 44);
      topFade.addColorStop(0, '#0a1030'); topFade.addColorStop(1, 'rgba(10,16,48,0)');
      dark = mountains(w, h, dpr, ridgeY, signH, false);
      bright = mountains(w, h, dpr, ridgeY, signH, true);

      // The numerals: thick gold strokes with a soft glow, drawn once.
      digits = new Path2D();
      [...'2027'].forEach((d, i) => digits.addPath(new Path2D(DIGITS[d]),
        new DOMMatrix([unit, 0, 0, unit, signX + i * 118 * unit, signTop])));
      footY = signTop + 141.5 * unit;   // cuts the foot of the 7 level with the 2s
      let shape; [shape, g] = layer(w, h, dpr);
      g.beginPath(); g.rect(0, 0, w, footY); g.clip();
      const metal = g.createLinearGradient(0, signTop, 0, signTop + signH);
      metal.addColorStop(0, '#fff0bd'); metal.addColorStop(.45, '#ffd05c'); metal.addColorStop(1, '#ee9f2a');
      g.lineWidth = 25 * unit; g.lineJoin = 'miter'; g.strokeStyle = metal; g.stroke(digits);
      [sign, g] = layer(w, h, dpr);
      g.shadowColor = 'rgba(255,176,58,.75)'; g.shadowBlur = 26 * unit * dpr;
      g.drawImage(shape, 0, 0, w, h);
      // The parade zigzags from the sign to the trees.
      const top = ridgeY + 6, drop = h - top;
      // On phones the words sit on the slope, so the parade keeps to the right of them.
      const cx = narrow ? w * .86 : signX + signW * .5, reach = narrow ? w * .2 : signW;
      const X = f => cx + f * reach, Y = f => top + f * drop;
      trail = along(`M${X(.42)} ${Y(0)} C${X(.3)} ${Y(.16)} ${X(-.1)} ${Y(.12)} ${X(-.3)} ${Y(.24)} S${X(-.3)} ${Y(.42)} ${X(.05)} ${Y(.44)} S${X(.5)} ${Y(.56)} ${X(.2)} ${Y(.68)} S${X(-.35)} ${Y(.78)} ${X(-.5)} ${Y(1.02)}`, 2);
    }

    function burst(x, y, big) {
      const color = COLORS[Math.floor(Math.random() * COLORS.length)];
      const second = Math.random() > .5 ? COLORS[Math.floor(Math.random() * COLORS.length)] : color;
      const n = Math.round((compact ? 46 : 84) * (big ? 1.3 : 1)), power = (compact ? 80 : 150) * (big ? 1.25 : .8 + Math.random() * .4);
      const ring = Math.random() > .7;
      for (let i = 0; i < n && sparks.length < 900; i++) {
        const a = Math.PI * 2 * i / n + Math.random() * .1, v = power * (ring ? .95 + Math.random() * .1 : Math.sqrt(Math.random()));
        const life = 1.1 + Math.random() * .9;
        sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, color: i % 3 ? color : second });
      }
      sparks.push({ flash: true, x, y, vx: 0, vy: 0, life: .35, max: .35, color });
      light = Math.min(.6, light + .35);
    }
    function launch(x, y, big) {
      const from = Math.max(ridgeY, y + 40);
      rockets.push({ x: x + (Math.random() - .5) * 30, y: from, tx: x, ty: y, sx: x, sy: from, t: 0, big });
    }
    function randomLaunch(big) {
      let x;
      do x = w * (.04 + Math.random() * .92); while (x > quiet[0] && x < quiet[1]);
      launch(x, h * (.08 + Math.random() * (compact ? .3 : .34)), big);
    }

    function step(dt, now) {
      if (now > next) {
        randomLaunch(false);
        if (finale > now) next = now + .13;
        else next = now + (compact ? 1.8 : .7) + Math.random() * (compact ? 2.2 : 1.3);
      }
      light = Math.max(0, light - dt * 1.1);
      rockets = rockets.filter(r => {
        r.t += dt / .75;
        const e = 1 - (1 - Math.min(r.t, 1)) ** 2;
        r.px = r.x; r.py = r.y;
        r.x = r.sx + (r.tx - r.sx) * e; r.y = r.sy + (r.ty - r.sy) * e;
        if (r.t >= 1) { burst(r.tx, r.ty, r.big); return false; }
        return true;
      });
      const drag = Math.exp(-1.7 * dt);
      sparks = sparks.filter(s => {
        s.vx *= drag; s.vy = s.vy * drag + 46 * dt;
        s.x += s.vx * dt; s.y += s.vy * dt;
        return (s.life -= dt) > 0;
      });
    }

    function dot(img, x, y, r) { ctx.drawImage(img, x - r, y - r, r * 2, r * 2); }

    function draw(now) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(sky, 0, 0, w, h);

      ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
      for (const r of rockets) { ctx.globalAlpha = .9; dot(gold, r.x, r.y, 7); ctx.strokeStyle = '#ffd36b'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x, r.y + 16 * (1 - r.t)); ctx.stroke(); }
      for (const s of sparks) {
        const f = s.life / s.max;
        if (s.flash) { ctx.globalAlpha = f * .8; dot(flash[s.color], s.x, s.y, compact ? 60 : 110); continue; }
        ctx.globalAlpha = Math.min(1, f * 1.6) * (f < .35 ? .5 + Math.random() * .5 : 1);
        ctx.strokeStyle = s.color; ctx.lineWidth = .8 + f * 1.4;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * .085, s.y - s.vy * .085); ctx.stroke();
      }

      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      ctx.fillStyle = topFade; ctx.fillRect(0, 0, w, 44);   // blends into the header
      ctx.drawImage(dark, 0, 0, w, h);
      if (light > 0) { ctx.globalAlpha = light * .7; ctx.drawImage(bright, 0, 0, w, h); }

      ctx.globalCompositeOperation = 'lighter';
      const torches = Math.round(trail.length / (compact ? 13 : 17)), size = compact ? .6 : 1;
      for (let i = 0; i < torches; i++) {
        const f = (i / torches + now * .022) % 1;
        const p = trail[Math.floor(f * (trail.length - 1))];
        const near = (.65 + f * .7) * size, flicker = .8 + .2 * Math.sin(now * 11 + i * 2.4);
        ctx.globalAlpha = Math.min(1, f * 12, (1 - f) * 12) * flicker;
        dot(torch, p.x, p.y, 15 * near);
        ctx.fillStyle = '#ffe9b8'; ctx.beginPath(); ctx.arc(p.x, p.y, 1.9 * near, 0, 7); ctx.fill();
      }

      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(sign, 0, 0, w, h);
      // A glint slides across the numerals every few seconds.
      const at = signX - signW * .3 + (now % 5) / 1.6 * signW * 1.6, band = signW * .13;
      if (at < signX + signW * 1.3) {
        const glint = ctx.createLinearGradient(at - band, ridgeY - band, at + band, ridgeY);
        glint.addColorStop(0, 'rgba(255,255,255,0)'); glint.addColorStop(.5, 'rgba(255,255,255,.85)'); glint.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, footY); ctx.clip();
        ctx.strokeStyle = glint; ctx.lineWidth = 25 * unit; ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.stroke(digits);
        ctx.restore();
      }
    }

    let raf = 0, last = 0, visible = true;
    function frame(ms) {
      const now = ms / 1000, dt = Math.min(.05, last ? now - last : .016); last = now;
      step(dt, now); draw(now);
      raf = requestAnimationFrame(frame);
    }
    // Reduced motion: one still picture with fireworks already open.
    function poster() {
      rockets = []; sparks = [];
      [[.1, .22], [.5, .2], [.9, .3]].forEach(([x, y]) => burst(w * x, h * y, false));
      for (let i = 0; i < 22; i++) { next = Infinity; step(.03, 0); }
      draw(0);
    }
    function update() {
      cancelAnimationFrame(raf); raf = 0; last = 0;
      if (still.matches) poster();
      else { next = 0; if (visible && !document.hidden) raf = requestAnimationFrame(frame); }
    }
    const sizer = new ResizeObserver(() => { if (canvas.clientWidth) { resize(); update(); } });
    const watcher = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (w) update(); });
    sizer.observe(canvas); watcher.observe(canvas);
    document.addEventListener('visibilitychange', update);
    still.addEventListener('change', update);

    return {
      launch(x, y) { if (!still.matches) launch(x, Math.min(y, ridgeY - 10), true); },
      celebrate(seconds) { finale = performance.now() / 1000 + seconds; next = 0; },
      stop() {
        cancelAnimationFrame(raf); sizer.disconnect(); watcher.disconnect();
        document.removeEventListener('visibilitychange', update); still.removeEventListener('change', update);
      }
    };
  }

  function start() {
    const topbar = document.querySelector('.topbar');
    if (live || !topbar) return;
    const compact = Boolean(document.getElementById('app'));
    const hero = document.createElement('section');
    hero.className = 'ny-hero' + (compact ? ' compact' : '');
    hero.setAttribute('aria-label', "New Year's 2027");
    hero.innerHTML = `<canvas aria-hidden="true"></canvas>
      <div class="ny-copy"><p class="ny-title"></p>
        <div class="ny-count" role="timer">${['days', 'hours', 'minutes', 'seconds'].map(u => `<div><b></b><span>${u}</span></div>`).join('')}</div>
        <p class="ny-sub"></p></div>`;
    topbar.after(hero);
    const show = scene(hero.querySelector('canvas'), compact);
    const title = hero.querySelector('.ny-title'), count = hero.querySelector('.ny-count'), sub = hero.querySelector('.ny-sub');
    const cells = [...count.querySelectorAll('div')];
    let state = '';
    function tick() {
      const left = Math.ceil((MIDNIGHT - Date.now()) / 1000);
      const nowState = left > 0 ? 'before' : 'after';
      if (nowState !== state) {
        title.textContent = left > 0 ? 'THE WAIT IS NEARLY OVER..' : 'Happy New Year from Pine Hill!';
        sub.textContent = left > 0 ? `Until midnight your time${ZONE ? ` (${ZONE})` : ''}` : 'Welcome to 2027. See you on the slopes.';
        count.hidden = left <= 0;
        if (state === 'before') show.celebrate(25);   // the page was open at midnight
        state = nowState;
      }
      if (left > 0) {
        [Math.floor(left / 86400), Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60].forEach((n, i) => {
          cells[i].firstChild.textContent = i ? String(n).padStart(2, '0') : n;
          cells[i].lastChild.textContent = ['day', 'hour', 'minute', 'second'][i] + (n === 1 ? '' : 's');
        });
      }
    }
    tick();
    const timer = setInterval(tick, 1000);
    show.celebrate(3);
    hero.addEventListener('click', (e) => { const r = hero.getBoundingClientRect(); show.launch(e.clientX - r.left, e.clientY - r.top); });
    live = { stop() { clearInterval(timer); show.stop(); hero.remove(); } };
  }

  function stop() { if (live) { live.stop(); live = null; } }

  return { start, stop };
})();
