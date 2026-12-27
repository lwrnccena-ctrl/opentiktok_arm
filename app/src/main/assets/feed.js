(() => {
  if (window.top !== window || window.otFeed) return;
  window.otFeed = true;
  const path = location.pathname;
  const home = /^\/(foryou)?\/?$/.test(path);
  if (!home && !/^\/(following|search)/.test(path)) return;

  const KEY = 'ot-next', seen = new Set(), items = [];
  const liked = new Set(JSON.parse(localStorage.getItem('ot-liked') || '[]'));
  const watched = new Set(JSON.parse(localStorage.getItem('ot-watched') || '[]'));
  let current = 0, muted = false, feedUrl = null, asking = false, root, list, spinner;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const short = n => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);

  const toItem = raw => {
    const v = raw.video;
    if (!v || raw.imagePost || raw.isAd || raw.liveRoomInfo) return null;
    // Up to 720p H.264: sharp on a phone and quick to start.
    const best = (v.bitrateInfo || [])
      .filter(b => b.CodecType === 'h264' && b.PlayAddr?.UrlList?.length && Math.min(b.PlayAddr.Width, b.PlayAddr.Height) <= 720)
      .sort((a, b) => b.PlayAddr.Width - a.PlayAddr.Width)[0];
    const src = best?.PlayAddr.UrlList[0] || v.playAddr;
    const s = raw.statsV2 || raw.stats || {}, a = raw.author || {};
    return src && { id: String(raw.id), src, cover: v.cover || v.originCover || '', user: a.uniqueId || '',
      avatar: a.avatarThumb || '', desc: raw.desc || '', music: raw.music?.title || 'original sound',
      likes: +s.diggCount || 0, comments: +s.commentCount || 0, shares: +s.shareCount || 0 };
  };

  const add = found => {
    for (const it of found) {
      if (!it || seen.has(it.id) || (home && watched.has(it.id))) continue;
      seen.add(it.id);
      items.push(it);
      if (list) render(it);
    }
    if (items.length && spinner) { spinner.remove(); spinner = null; activate(current); }
  };

  const collect = data => {
    const out = [];
    const walk = (o, d) => {
      if (!o || typeof o !== 'object' || d > 8) return;
      if (o.id && o.video) out.push(toItem(o));
      else Object.values(o).forEach(x => walk(x, d + 1));
    };
    walk(data, 0);
    add(out);
  };
  const read = text => { try { collect(JSON.parse(text)); } catch (_) {} };

  // Listen to TikTok's own requests, and stop its hidden player from downloading videos.
  const fetch0 = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    if (/\/video\/tos\//.test(url)) return new Promise(() => {});
    if (url.includes('/api/recommend/item_list/')) feedUrl = new URL(url, location.href).href;
    return fetch0.apply(this, arguments).then(r => {
      if (r.url.includes('/api/')) r.clone().text().then(read).catch(() => {});
      return r;
    });
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => {
      if (this.responseURL.includes('/api/') && (!this.responseType || this.responseType === 'text')) read(this.responseText);
    });
    return send.apply(this, arguments);
  };

  const more = () => {
    if (asking) return;
    asking = true;
    setTimeout(() => { asking = false; }, 2500);
    if (home && feedUrl) {
      const u = new URL(feedUrl);
      ['X-Bogus', 'X-Gnarly', 'X-Dynosaur', 'msToken'].forEach(k => u.searchParams.delete(k));
      const x = new XMLHttpRequest();
      x.open('GET', u.href);
      x.withCredentials = true;
      x.send();
    }
    for (const e of [document.scrollingElement, ...document.querySelectorAll('body main, body div')]) {
      if (e && !root.contains(e) && e.scrollHeight > e.clientHeight + 200) e.scrollBy(0, e.clientHeight);
    }
  };

  const activate = i => {
    current = i;
    if (home && items[i]) {
      watched.add(items[i].id);
      localStorage.setItem('ot-watched', JSON.stringify([...watched].slice(-1000)));
    }
    [...list.querySelectorAll('section')].forEach((s, n) => {
      const v = s.querySelector('video'), it = items[n], near = n >= i - 1 && n <= i + 2;
      if (near && !v.getAttribute('src')) { v.preload = 'auto'; v.src = it.src; }
      if (!near && v.getAttribute('src')) { v.removeAttribute('src'); v.load(); }
      if (n !== i) return v.pause();
      v.muted = muted;
      v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
    });
    if (home) localStorage.setItem(KEY, JSON.stringify(items.slice(i + 1, i + 7)));
    if (items.length - i < 5) more();
  };

  const button = (icon, label, tap) => {
    const b = el('button', 'act');
    b.append(el('i', '', icon), el('span', '', label));
    b.onclick = () => tap(b);
    return b;
  };

  const render = it => {
    const s = el('section'), v = el('video'), rail = el('div', 'rail'), info = el('div', 'info'), bar = el('div', 'bar');
    v.loop = v.playsInline = true;
    v.poster = it.cover;
    v.preload = 'none';
    v.ontimeupdate = () => { bar.style.width = (v.currentTime / v.duration * 100 || 0) + '%'; };
    v.onerror = () => { if (v.getAttribute('src')) info.firstChild.textContent = 'Video unavailable, swipe up'; };
    const like = on => {
      on ? liked.add(it.id) : liked.delete(it.id);
      heart.classList.toggle('on', on);
      localStorage.setItem('ot-liked', JSON.stringify([...liked].slice(-500)));
    };
    const heart = button('♥', short(it.likes), () => like(!liked.has(it.id)));
    heart.classList.toggle('on', liked.has(it.id));
    let last = 0, timer;
    v.onclick = () => {
      const now = Date.now();
      clearTimeout(timer);
      if (now - last < 280) like(true);
      else timer = setTimeout(() => { v.paused ? v.play() : v.pause(); }, 280);
      last = now;
    };
    const avatar = el('img', 'avatar');
    avatar.src = it.avatar;
    rail.append(avatar, heart,
      button('💬', short(it.comments), () => {}),
      button('➦', short(it.shares), () => {}),
      button('🔊', 'Sound', () => { muted = !muted; v.muted = muted; }));
    rail.children[2].disabled = rail.children[3].disabled = true;
    info.append(el('b', '', '@' + it.user), el('p', '', it.desc), el('small', '', '♫ ' + it.music));
    const bg = el('div', 'bg');
    bg.style.backgroundImage = `url("${it.cover}")`;
    s.append(bg, v, rail, info, bar);
    list.append(s);
  };

  const CSS = `
  #ot{position:fixed;inset:0;z-index:2147483647;background:#000;color:#fff;font:14px/1.4 system-ui,sans-serif}
  #ot *{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
  #ot .list{position:absolute;inset:0 0 58px;overflow-y:scroll;scroll-snap-type:y mandatory}
  #ot section{position:relative;height:100%;scroll-snap-align:start;scroll-snap-stop:always;overflow:hidden}
  #ot video{width:100%;height:100%;object-fit:contain}
  #ot .info{position:absolute;left:0;right:0;bottom:0;padding:60px 80px 16px 14px;pointer-events:none;
    background:linear-gradient(transparent,#000b);text-shadow:0 1px 3px #000}
  #ot .info p{margin:4px 0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  #ot .rail{position:absolute;right:8px;bottom:24px;z-index:1;display:flex;flex-direction:column;gap:14px;align-items:center}
  #ot .avatar{width:46px;height:46px;border-radius:50%;border:2px solid #fff;background:#333}
  #ot button{background:none;border:0;color:#fff;font:inherit}
  #ot .act{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:12px;text-shadow:0 1px 3px #000}
  #ot .act i{font-style:normal;font-size:23px;width:46px;height:46px;border-radius:50%;display:grid;place-items:center;
    background:#ffffff22;backdrop-filter:blur(12px)}
  #ot .act.on i{color:#fe2c55;background:#fff}
  #ot .bar{position:absolute;left:0;bottom:0;height:2px;background:#fff}
  #ot .top{position:absolute;top:10px;left:0;right:0;display:flex;justify-content:center;gap:24px;text-shadow:0 1px 4px #000}
  #ot .top button{font-size:16px;font-weight:600;opacity:.6;padding:6px 0}
  #ot .top button.on{opacity:1;border-bottom:3px solid #fff;border-radius:2px}
  #ot nav{position:absolute;left:0;right:0;bottom:0;height:58px;display:flex;border-top:1px solid #ffffff1a}
  #ot nav button{flex:1;font-size:11px;font-weight:600;opacity:.6}
  #ot nav button.on{opacity:1}
  #ot nav button::first-line{font-size:22px}
  #ot .spin{position:absolute;top:45%;left:0;right:0;text-align:center}
  #ot .spin button{display:block;margin:20px auto;padding:10px 18px;border-radius:24px;background:#fe2c55}
  #ot .list{inset:0;overflow:hidden}
  #ot .top{display:none}
  #ot .bg{position:absolute;inset:-40px;background-size:cover;background-position:center;filter:blur(36px) brightness(.35)}
  #ot video{position:absolute;top:16px;left:calc(50% - 28.125vh);width:56.25vh;height:calc(100% - 32px);border-radius:18px;background:#000}
  #ot nav{top:0;right:auto;width:180px;height:auto;flex-direction:column;justify-content:center;gap:8px;border:0;padding:0 20px;background:linear-gradient(90deg,#000a,transparent)}
  #ot nav button{flex:none;padding:8px;border-radius:14px}
  #ot .info{left:calc(50% + 28.125vh + 24px);right:24px;bottom:100px;padding:0;background:none;font-size:16px}
  #ot .info b{font-size:20px}
  #ot .rail{left:calc(50% + 28.125vh + 24px);right:auto;bottom:20px;flex-direction:row;align-items:flex-start;gap:14px}
  #ot .avatar{width:46px;height:46px}
  #ot .act i{width:46px;height:46px;font-size:21px;backdrop-filter:none}
  #ot .bar{left:calc(50% - 28.125vh + 18px);bottom:16px;max-width:calc(56.25vh - 36px);height:3px}
  #ot button:focus{outline:none}
  #ot nav button:focus,#ot .spin button:focus{background:#fff;color:#000;opacity:1}
  #ot .act:focus i{outline:3px solid #fff;transform:scale(1.15)}
  #ot input{position:absolute;top:52px;left:16px;right:16px;width:calc(100% - 32px);padding:12px 18px;border-radius:24px;
    border:0;background:#222e;color:#fff;font:inherit}`;

  const go = url => { location.href = url; };
  const tab = (text, on, tap) => {
    const b = el('button', on ? 'on' : '', text);
    b.onclick = tap;
    return b;
  };
  const search = () => {
    const box = el('input');
    box.type = 'search';
    box.placeholder = 'Search videos';
    box.onkeydown = e => { if (e.key === 'Enter' && box.value.trim()) go('/search/video?q=' + encodeURIComponent(box.value.trim())); };
    root.append(box);
    box.focus();
  };

  const mount = () => {
    root = el('div');
    root.id = 'ot';
    list = el('div', 'list');
    const top = el('div', 'top'), nav = el('nav');
    const following = path.startsWith('/following'), searching = path.startsWith('/search');
    top.append(tab('Following', following, () => go('/following')), tab('For You', home, () => go('/foryou')));
    nav.style.whiteSpace = 'pre-line';
    nav.append(tab('⌂\nFor You', home, () => go('/foryou')), tab('♡\nFollowing', following, () => go('/following')), tab('⌕\nSearch', searching, search),
      tab('☺\nSign in', false, () => go('/login/qrcode')));
    spinner = el('div', 'spin', 'Loading…');
    root.append(el('style', '', CSS), list, top, spinner, nav);
    document.documentElement.append(root);

    let wait;
    list.onscroll = () => {
      clearTimeout(wait);
      wait = setTimeout(() => {
        const i = Math.round(list.scrollTop / list.clientHeight);
        if (i !== current && items[i]) activate(i);
      }, 80);
    };

    // Start instantly with the videos saved last time (links expire after a while).
    if (home) {
      try {
        add(JSON.parse(localStorage.getItem(KEY) || '[]')
          .filter(it => +new URL(it.src).searchParams.get('expire') > Date.now() / 1000 + 600));
      } catch (_) {}
    }

    // If TikTok asks for a check or a sign-in, let the user see its page.
    setTimeout(() => {
      if (items.length || !spinner) return;
      spinner.textContent = 'No videos yet. TikTok may need a check or sign-in.';
      const show = tab('Show TikTok page', false, () => { root.style.display = 'none'; });
      spinner.append(show);
      show.focus();
    }, 12000);

    setInterval(() => {
      if (!root.isConnected) document.documentElement.append(root);
      document.querySelectorAll('video').forEach(v => { if (!root.contains(v)) { v.muted = true; v.pause(); } });
      if (!items.length) more();
    }, 1000);
  };

  // TV remote: up/down changes video, OK pauses (hold to like), right: buttons, left: menu.
  const step = (all, by) => all[Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement) + by))]?.focus();
  let held = false;
  const video = () => list.querySelectorAll('video')[current];
  addEventListener('keydown', e => {
    const k = e.key, a = document.activeElement;
    if (!root || root.style.display === 'none' || !(k.startsWith('Arrow') || k === 'Enter')) return;
    if (a?.tagName === 'INPUT') {
      if (k.startsWith('Arrow') && k !== 'ArrowLeft' && k !== 'ArrowRight') { a.remove(); root.querySelector('nav button').focus(); }
      else return;
    } else if (a?.closest?.('#ot .spin')) {
      if (k === 'Enter') return;
      root.querySelector('nav button').focus();
    } else {
      const by = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
      const nav = [...root.querySelectorAll('nav button')];
      const rail = [...(list.children[current]?.querySelectorAll('.act:not([disabled])') || [])];
      if (nav.includes(a)) {
        if (by) step(nav, by);
        else if (k === 'ArrowRight') a.blur();
        else if (k === 'Enter') a.click();
      } else if (rail.includes(a)) {
        if (k === 'ArrowRight') step(rail, 1);
        else if (k === 'ArrowLeft') a === rail[0] ? a.blur() : step(rail, -1);
        else if (by) a.blur();
        else if (k === 'Enter') a.click();
      } else if (by && items[current + by]) {
        list.scrollTop = (current + by) * list.clientHeight;
        activate(current + by);
      } else if (k === 'ArrowLeft') nav[0].focus();
      else if (k === 'ArrowRight') rail[0]?.focus();
      else if (k === 'Enter') {
        if (!e.repeat) { held = false; const v = video(); if (v) v.paused ? v.play() : v.pause(); }
        else if (!held && rail[0]) { held = true; if (!rail[0].classList.contains('on')) rail[0].click(); video()?.play(); }
      }
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  const fromPage = () => read(document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent);
  const start = () => {
    if (!document.documentElement) return setTimeout(start, 10);
    mount();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fromPage);
    else fromPage();
    document.addEventListener('visibilitychange', () => {
      const v = list.querySelectorAll('video')[current];
      if (v) document.hidden ? v.pause() : v.play().catch(() => {});
    });
  };
  start();
})();
