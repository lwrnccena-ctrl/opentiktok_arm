(() => {
  if (window.top !== window || window.otLive) return;
  const room = location.pathname.match(/^\/@([^/]+)\/live\/?$/), list = /^\/live(\/|$)/.test(location.pathname);
  if (!room && !list) return;
  window.otLive = true;
  const load = () => { try { return JSON.parse(sessionStorage.getItem('ot-lives')) || []; } catch (_) { return []; } };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const button = (text, tap, cls) => { const b = el('button', cls, text); b.onclick = tap; return b; };
  const go = path => { location.href = path; };
  const watch = user => location.replace('/@' + encodeURIComponent(user) + '/live');
  const save = all => { try { sessionStorage.setItem('ot-lives', JSON.stringify(all.slice(-100))); } catch (_) {} };
  let root, nav, note, leaving = false, verifying = false, ticks = 0, video = null, idle;

  const CSS = `
  html,body{background:#000!important;overflow:hidden!important}
  body:not(.ot-show){visibility:hidden!important}
  body:not(.ot-show) *{animation:none!important;transition:none!important}
  body:not(.ot-show) .ot-skip{content-visibility:hidden!important}
  body video.ot-video{visibility:visible!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;object-fit:contain!important;transform:none!important;z-index:2147483646!important}
  #otl{position:fixed;inset:0;z-index:2147483647;color:#fff;font:14px/1.4 Roboto,system-ui,sans-serif}
  #otl button{display:block;border:0;background:#262632;color:#fff;font:inherit;border-radius:10px;padding:10px 14px;outline:none;text-align:left}
  #otl button:focus{background:#fff;color:#000}
  #otl nav:not(:focus-within){opacity:0}
  #otl nav{position:absolute;left:0;top:0;bottom:0;width:150px;padding:24px 10px;background:#121218;display:flex;flex-direction:column;gap:6px}
  #otl .status{position:absolute;right:20px;top:16px;background:#000c;padding:8px 14px;border-radius:20px}
  #otl.room.idle .status{visibility:hidden}`;

  const wake = () => { root.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => root.classList.add('idle'), 4000); };
  const showPage = on => {
    verifying = on;
    root.style.display = on ? 'none' : '';
    document.body.classList.toggle('ot-show', on);
    window.phone?.cursor(on);
  };

  const linked = () => [...new Set([...document.querySelectorAll('a[href*="/live"]')]
    .filter(a => !root.contains(a)).map(a => a.pathname.match(/^\/@([^/]+)\/live\/?$/)?.[1]).filter(Boolean).map(decodeURIComponent))];
  // On /live: go straight into the first stream not watched yet.
  const pick = () => {
    if (leaving) return;
    const all = load(), links = linked();
    let user = links.find(u => !all.includes(u));
    if (!user && ticks > 6) user = links.find(u => u !== all[all.length - 1]);
    if (user) {
      leaving = true;
      save([...all.filter(u => u !== user), user]);
      return watch(user);
    }
    document.querySelectorAll('body main, body div').forEach(e => { if (!root.contains(e) && e.scrollHeight > e.clientHeight + 200) e.scrollBy(0, e.clientHeight); });
    if (ticks > 8) note.textContent = 'No stream found. Press Left, then Show TikTok page.';
  };

  // TikTok's own player decodes the stream; we only enlarge its video.
  const fit = () => {
    const v = [...document.querySelectorAll('body video')].find(x => x.readyState > 0) || document.querySelector('body video');
    if (!v) { note.textContent = ticks > 10 ? 'Not live, or TikTok needs a check' : 'Connecting…'; return; }
    if (v !== video) { video = v; v.muted = false; v.play().catch(() => {}); }
    v.classList.add('ot-video');
    for (let p = v.parentElement; p && p !== document.documentElement; p = p.parentElement)
      for (const k of ['transform', 'filter', 'perspective', 'contain', 'will-change']) p.style.setProperty(k, k === 'will-change' ? 'auto' : 'none', 'important');
    // Chat, gifts and suggestions around the video are no longer drawn.
    for (let p = v; p && p !== document.body; p = p.parentElement)
      for (const other of p.parentElement.children)
        if (other !== p && !other.matches('style, script, [id*=captcha i], [class*=captcha i]')) other.classList.add('ot-skip');
    note.textContent = v.paused ? 'Paused' : '@' + decodeURIComponent(room[1]);
  };

  // Down: next stream (fetches a new one at the end of the list). Up: the one before.
  const zap = by => {
    const all = load(), next = all[all.indexOf(decodeURIComponent(room[1])) + by];
    if (next) watch(next);
    else if (by > 0) location.replace('/live');
  };
  const move = key => {
    const all = [...root.querySelectorAll('button')], a = document.activeElement;
    if (!all.includes(a)) return all[0].focus();
    const from = a.getBoundingClientRect();
    const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    let best, score = Infinity;
    all.forEach(b => {
      const r = b.getBoundingClientRect();
      const dx = r.x + r.width / 2 - from.x - from.width / 2, dy = r.y + r.height / 2 - from.y - from.height / 2;
      const ahead = dx * x + dy * y, s = ahead + (Math.abs(dx * y) + Math.abs(dy * x)) * 3;
      if (ahead > 4 && s < score) { best = b; score = s; }
    });
    best?.focus();
    best?.scrollIntoView({ block: 'nearest' });
    if (!best && key === 'ArrowRight') a.blur();
  };
  const onKey = e => {
    const k = e.key;
    if (verifying || !(k.startsWith('Arrow') || k === 'Enter')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    wake();
    if (!nav.contains(document.activeElement)) {
      if (k === 'ArrowUp' && room) zap(-1);
      else if (k === 'ArrowDown' && room) zap(1);
      else if (k === 'ArrowLeft') nav.querySelector('button').focus();
      else if (k === 'Enter' && !e.repeat && video) video.paused ? video.play() : video.pause();
    } else if (k === 'Enter') { if (!e.repeat) document.activeElement.click(); }
    else move(k);
  };
  window.otBack = () => {
    if (verifying) showPage(false);
    else go('/foryou');
    return true;
  };

  const start = () => {
    if (!document.body) return setTimeout(start, 20);
    root = el('div', room ? 'room' : '');
    root.id = 'otl';
    nav = el('nav');
    nav.append(button('For You', () => { localStorage.removeItem('ot-next'); go('/foryou'); }),
      button('Following', () => go('/following')), button('Show TikTok page', () => showPage(true)));
    note = el('div', 'status', 'Loading live stream…');
    root.append(nav, note);
    if (room) {
      const all = load(), user = decodeURIComponent(room[1]);
      if (!all.includes(user)) save([...all, user]);
    }
    document.documentElement.append(el('style', '', CSS), root);
    addEventListener('keydown', onKey, true);
    wake();
    setInterval(() => {
      ticks++;
      if (!root.isConnected) document.documentElement.append(root);
      room ? fit() : pick();
    }, 1500);
  };
  start();
})();
