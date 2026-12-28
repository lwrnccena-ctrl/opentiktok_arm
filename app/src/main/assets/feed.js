(() => {
  if (window.top !== window || window.otFeed) return;
  window.otFeed = true;
  const path = location.pathname;
  const home = /^\/(foryou)?\/?$/.test(path), following = path.startsWith('/following'), searching = path.startsWith('/search');
  if (!home && !following && !searching) return;

  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const feed = [], seen = new Set();
  const watched = new Set(load('ot-watched', [])), liked = new Set(load('ot-liked', []));
  let saved = load('ot-saved', []), auto = load('ot-auto', false), speed = 1, sleepAt = 0, sleepTimer;
  let items = feed, index = 0, shown = null, api = null, feedUrl = null, asking = false, wantNext = false;
  let player, spare, warm, root, frame, info, rail, next, panel, popup, splash, idleTimer, okHeld = false;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const icons = {
    home: 'M3 11l9-8 9 8v10h-6v-6H9v6H3z', follow: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 8v6M14 11h6',
    search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5', user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
    live: 'M12 13a1 1 0 100-2 1 1 0 000 2zM8 8a6 6 0 000 8M16 8a6 6 0 010 8M5 5a10 10 0 000 14M19 5a10 10 0 010 14',
    gear: 'M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M8 16v4', save: 'M6 3h12v18l-6-4-6 4z',
    heart: 'M12 21C5 16 2 12.5 2 8.5 2 5.4 4.4 3 7.4 3c1.9 0 3.6 1 4.6 2.6C13 4 14.7 3 16.6 3 19.6 3 22 5.4 22 8.5c0 4-3 7.5-10 12.5z',
    chat: 'M21 12a9 8 0 01-13 7l-5 2 2-5a8 8 0 1116-4z', share: 'M13 4l8 8-8 8v-5C7 15 4 17 3 20c0-7 3-11 10-11z',
    pause: 'M7 5v14M17 5v14', play: 'M7 4l13 8-13 8z' };
  const icon = name => {
    const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
    s.setAttribute('viewBox', '0 0 24 24');
    p.setAttribute('d', icons[name]);
    s.append(p);
    return s;
  };
  const button = (cls, text, tap, ic) => {
    const b = el('button', cls);
    if (ic) b.append(icon(ic));
    b.append(el('span', '', text));
    b.onclick = () => tap(b);
    return b;
  };
  const short = n => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);

  const toItem = raw => {
    const v = raw?.video;
    if (!v || raw.imagePost || raw.isAd || raw.liveRoomInfo) return null;
    const size = b => Math.min(b.PlayAddr.Width, b.PlayAddr.Height);
    const h264 = (v.bitrateInfo || []).filter(b => b.CodecType === 'h264' && b.PlayAddr?.UrlList?.length).sort((a, b) => size(a) - size(b));
    const best = h264.filter(b => size(b) <= 576).pop() || h264[0];
    const src = best?.PlayAddr.UrlList[0] || v.playAddr, s = raw.statsV2 || raw.stats || {}, a = raw.author || {};
    return src && { id: String(raw.id), src, wide: (+v.width || 0) > (+v.height || 0) * 1.2, cover: v.cover || v.originCover || '', user: a.uniqueId || '', uid: a.secUid || '',
      avatar: a.avatarThumb || '', desc: raw.desc || '', music: raw.music?.title || 'original sound',
      likes: +s.diggCount || 0, comments: +s.commentCount || 0, saves: +s.collectCount || 0, shares: +s.shareCount || 0 };
  };

  const add = found => {
    for (const it of found) {
      if (!it || seen.has(it.id) || (home && watched.has(it.id))) continue;
      seen.add(it.id);
      feed.push(it);
    }
    if (!root || items !== feed || !feed.length) return;
    if (!shown) show(0);
    else if (wantNext && feed[index + 1]) show(index + 1);
    else upNext();
  };
  const read = text => {
    if (!text || !text.includes('"video"')) return;
    const out = [];
    const walk = (o, d) => {
      if (!o || typeof o !== 'object' || d > 8) return;
      if (o.id && o.video) out.push(toItem(o));
      else Object.values(o).forEach(x => walk(x, d + 1));
    };
    try { walk(JSON.parse(text), 0); } catch (_) {}
    add(out);
  };

  // Listen to TikTok's own requests, and stop its hidden player from downloading videos.
  const note = url => {
    if (url.includes('/api/') && url.includes('aid=')) api = new URL(url, location.href).href;
    if (url.includes('/api/recommend/item_list/')) feedUrl = new URL(url, location.href).href;
  };
  const play0 = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    return this.otMine || verifying ? play0.apply(this, arguments) : Promise.resolve();
  };
  // Hidden players never get a video address, so there is nothing for them to download.
  const src0 = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  Object.defineProperty(HTMLMediaElement.prototype, 'src', { ...src0,
    set(value) { if (this.otMine || verifying) src0.set.call(this, value); } });
  const fetch0 = window.fetch;
  window.fetch = function (input) {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    if (/\/video\/tos\//.test(url)) return new Promise(() => {});
    note(url);
    return fetch0.apply(this, arguments).then(r => {
      if (r.url.includes('/api/')) r.clone().text().then(read).catch(() => {});
      return r;
    });
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => {
      if (this.otOwn || !this.responseURL.includes('/api/') || (this.responseType && this.responseType !== 'text')) return;
      note(this.responseURL);
      read(this.responseText);
    });
    return send.apply(this, arguments);
  };

  // A request like TikTok's own, without the old signature, so it gets signed again.
  const request = (base, path, params, done) => {
    const u = new URL(base);
    u.pathname = path;
    ['X-Bogus', 'X-Gnarly', 'X-Dynosaur', 'msToken'].forEach(k => u.searchParams.delete(k));
    Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
    const x = new XMLHttpRequest();
    x.otOwn = true;
    x.open('GET', u.href);
    x.withCredentials = true;
    x.onloadend = () => done(x.responseText);
    x.send();
  };
  const more = () => {
    if (asking) return;
    asking = true;
    setTimeout(() => { asking = false; }, 2500);
    if (home && feedUrl) request(feedUrl, '/api/recommend/item_list/', {}, read);
    for (const e of [document.scrollingElement, ...document.querySelectorAll('body main, body div')]) {
      if (e && !root.contains(e) && e.scrollHeight > e.clientHeight + 200) e.scrollBy(0, e.clientHeight);
    }
  };

  // ---- Player: the current video and the next two, loaded ahead ----
  const video = () => shown ? player : null;
  const shape = (wide, ratio) => {
    root.classList.toggle('land', wide);
    player.style.objectFit = wide && ratio > 1.6 ? 'cover' : 'contain';
  };
  const makePlayer = () => {
    const v = el('video');
    v.otMine = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%';
    v.onloadedmetadata = () => { if (v === player) shape(v.videoWidth > v.videoHeight * 1.2, v.videoWidth / v.videoHeight); };
    v.ontimeupdate = () => { if (v === player) root.querySelector('.bar').style.transform = `scaleX(${v.currentTime / v.duration || 0})`; };
    v.onwaiting = () => { if (v === player) frame.classList.add('wait'); };
    v.onplaying = () => {
      if (v !== player) return;
      frame.classList.remove('wait');
      clearTimeout(warm);
      warm = setTimeout(preload, 600);
    };
    v.onended = () => { if (v === player) go(1); };
    v.onerror = () => { if (v !== player) delete v.dataset.id; else if (v.getAttribute('src')) flash('Video unavailable'); };
    return v;
  };
  const fill = (v, it) => {
    v.dataset.id = it.id;
    v.poster = it.cover;
    v.src = it.src;
  };
  // Get only the next video ready, once the current one is playing.
  const preload = () => {
    const it = items[index + 1];
    if (!it || spare.dataset.id === it.id || spare.getAnimations().length) return;
    spare.pause();
    fill(spare, it);
  };
  // Swap the two players and slide, like swiping the TikTok feed.
  const slide = (by, it) => {
    const old = player;
    [player, spare] = [spare, player];
    [old, player].forEach(v => v.getAnimations().forEach(a => a.cancel()));
    old.pause();
    if (player.dataset.id !== it.id) fill(player, it);
    else player.currentTime = 0;
    player.muted = old.muted;
    player.style.visibility = '';
    const timing = { duration: 250, easing: 'ease-out' };
    player.animate([{ transform: `translateY(${by * 100}%)` }, { transform: 'translateY(0)' }], timing);
    const out = old.animate([{ transform: 'translateY(0)' }, { transform: `translateY(${-by * 100}%)` }], { ...timing, fill: 'forwards' });
    out.onfinish = () => { old.style.visibility = 'hidden'; out.cancel(); };
  };
  const show = i => {

    if (!items[i]) return;
    const by = shown && items[i] !== shown ? (i < index ? -1 : 1) : 0;
    index = i;
    shown = items[i];
    wantNext = false;
    splash.remove();
    clearTimeout(warm);
    if (by) slide(by, shown);
    else { player.pause(); fill(player, shown); }
    const v = player;
    shape(shown.wide, 16 / 9);
    if (v.videoWidth) v.onloadedmetadata();
    v.loop = !auto;
    v.defaultPlaybackRate = v.playbackRate = speed;
    frame.classList.add('wait');
    if (!sleepAt || Date.now() < sleepAt) v.play().catch(() => {});
    const who = el('div', 'who'), pic = el('img');
    pic.src = shown.avatar;
    who.append(pic, el('b', '', shown.user));
    info.replaceChildren(who, el('p', '', shown.desc), el('small', '', '♫ ' + shown.music));
    drawRail();
    upNext();
    if (home && items === feed) {
      watched.add(shown.id);
      store('ot-watched', [...watched].slice(-1000));
      store('ot-next', feed.slice(i + 1, i + 7));
    }
    if (items === feed && feed.length - i < 5) more();
  };
  // For You always means new videos: skip everything already loaded and drop the cached queue.
  const fresh = () => {
    feed.forEach(it => watched.add(it.id));
    store('ot-watched', [...watched].slice(-1000));
    store('ot-next', []);
    location.href = '/foryou';
  };
  const go = by => {
    if (items[index + by]) show(index + by);
    else if (by > 0 && items === feed) { wantNext = true; flash('Loading more…'); more(); }
  };
  const upNext = () => next.replaceChildren(el('small', '', items[index + 1] ? 'UP NEXT' : ''),
    ...items.slice(index + 1, index + 3).map(it => { const i = el('img'); i.src = it.cover; return i; }));

  const drawRail = () => {
    const it = shown, had = rail.contains(document.activeElement) ? [...rail.children].indexOf(document.activeElement) : -1;
    const who = button('act face', 'Creator', () => creator(it));
    const pic = el('img');
    pic.src = it.avatar;
    who.prepend(pic);
    const heart = button('act' + (liked.has(it.id) ? ' on' : ''), short(it.likes), like, 'heart');
    const keep = button('act' + (saved.some(s => s.id === it.id) ? ' on' : ''), short(it.saves), () => {
      saved = saved.some(s => s.id === it.id) ? saved.filter(s => s.id !== it.id) : [it, ...saved].slice(0, 60);
      store('ot-saved', saved);
      drawRail();
    }, 'save');
    const chat = button('act', short(it.comments), () => {}, 'chat'), share = button('act', short(it.shares), () => {}, 'share');
    chat.disabled = share.disabled = true;
    rail.replaceChildren(who, heart, chat, keep, share);
    if (had >= 0) rail.children[had].focus();
  };
  const like = () => {
    liked.has(shown.id) ? liked.delete(shown.id) : liked.add(shown.id);
    store('ot-liked', [...liked].slice(-500));
    drawRail();
  };
  const flash = what => {
    popup.replaceChildren(icons[what] ? icon(what) : el('span', '', what));
    popup.className = 'popup';
    void popup.offsetWidth;
    popup.className = 'popup go';
  };

  // ---- Panels ----
  const close = () => { panel?.remove(); panel = null; document.activeElement?.blur(); };
  const open = (cls, title, ...content) => {
    close();
    panel = el('div', 'panel ' + cls);
    panel.append(el('h2', '', title), ...content);
    root.append(panel);
    panel.querySelector('button')?.focus();
  };
  const playList = (list, i) => {
    close();
    items = list;
    shown = null;
    show(i);
  };
  const tiles = list => {
    const grid = el('div', 'grid');
    list.forEach((it, i) => {
      const b = button('tile', it.desc.slice(0, 30), () => playList(list, i)), img = el('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = it.cover;
      b.prepend(img);
      grid.append(b);
    });
    return grid;
  };
  const showSaved = () => saved.length ? open('wide', 'Saved', tiles(saved))
    : open('side', 'Saved', el('p', '', 'Press the bookmark on a video to keep it here.'), button('opt', 'Close', close));
  const COMMON = ['WebIdLastTime', 'aid', 'app_language', 'app_name', 'browser_language', 'browser_name', 'browser_online',
    'browser_platform', 'browser_version', 'channel', 'cookie_enabled', 'data_collection_enabled', 'device_id',
    'focus_state', 'history_len', 'is_fullscreen', 'is_page_visible', 'odinId', 'os', 'priority_region', 'region',
    'screen_height', 'screen_width', 'tz_name', 'user_is_login', 'verifyFp', 'webcast_language'];
  // Asks TikTok for a list of videos and shows them as a grid. TikTok answers nothing when the parameters
  // aren't to its liking, so a second set is tried before giving up.
  const fetchGrid = (title, path, variants, fallback) => {
    const skeleton = el('div', 'grid');
    for (let i = 0; i < 10; i++) skeleton.append(el('i', 'skel'));
    open('wide', title, skeleton, button('opt', 'Close', close));
    const mine = panel;
    const fail = why => {
      if (panel !== mine) return;
      open('side', title, el('p', '', `TikTok returned no videos (${why}). You may need to sign in under Profile.`),
        ...(fallback ? [button('opt', 'Open TikTok search page', fallback)] : []), button('opt', 'Close', close));
    };
    const attempt = (n, tries) => {
      if (panel !== mine) return;
      if (!api) return tries < 30 ? setTimeout(() => attempt(n, tries + 1), 500) : fail('not ready');
      const base = new URL('/', api), from = new URL(api).searchParams;
      COMMON.forEach(k => { if (from.has(k)) base.searchParams.set(k, from.get(k)); });
      request(base.href, path, variants[n], text => {
        if (panel !== mine) return;
        let j = null, list = [];
        try { j = JSON.parse(text); } catch (_) {}
        const raw = j?.itemList || j?.item_list || j?.data?.map(d => d.item) || [];
        list = raw.map(toItem).filter(Boolean);
        if (list.length) return open('wide', title, tiles(list));
        if (variants[n + 1]) return attempt(n + 1, 0);
        fail(j ? 'code ' + (j.statusCode ?? j.status_code ?? '?') : 'empty answer');
      });
    };
    attempt(0, 0);
  };
  const creator = it => {
    const params = { secUid: it.uid, count: 15, cursor: 0, coverFormat: 2, post_item_list_request_type: 0, needPinnedItemIds: true };
    fetchGrid(it.user, '/api/post/item_list/', [{ ...params, device_platform: 'web_pc', from_page: 'user' }, params]);
  };
  const goSearch = q => {
    store('ot-searches', [q, ...load('ot-searches', []).filter(s => s !== q)].slice(0, 5));
    const params = { keyword: q, offset: 0, count: 20 };
    fetchGrid(q, '/api/search/item/full/', [{ ...params, device_platform: 'web_pc', from_page: 'search' }, params],
      () => { location.href = '/search/video?q=' + encodeURIComponent(q); });
  };
  const search = () => {
    let q = '';
    const typed = el('div', 'typed', 'Type to search'), keys = el('div', 'keys'), recent = el('div', 'recent');
    const type = text => { q = text; typed.textContent = q || 'Type to search'; };
    [...'abcdefghijklmnopqrstuvwxyz1234567890'].forEach(c => keys.append(button('key', c, () => type(q + c))));
    keys.append(button('key long', 'Space', () => type(q + ' ')), button('key long', 'Delete', () => type(q.slice(0, -1))),
      button('key long', 'Search', () => q.trim() && goSearch(q.trim())), button('key long', 'Close', close));
    load('ot-searches', []).forEach(s => recent.append(button('opt', s, () => goSearch(s))));
    open('wide', 'Search', typed, keys, recent);
  };
  const settings = () => {
    const sleep = m => () => {
      clearTimeout(sleepTimer);
      sleepAt = m ? Date.now() + m * 60000 : 0;
      if (m) sleepTimer = setTimeout(() => { video()?.pause(); open('side', 'Sleep timer ended', button('opt', 'Keep watching', () => { sleepAt = 0; close(); video()?.play(); })); }, m * 60000);
      close();
      flash(m ? `Stops in ${m} min` : 'Timer off');
    };
    const row = (label, list) => { const d = el('div', 'row'); d.append(el('small', '', label), ...list); return d; };
    open('side', 'Settings',
      button('opt' + (auto ? ' on' : ''), 'Auto-scroll: ' + (auto ? 'On' : 'Off'), () => { auto = !auto; store('ot-auto', auto); const v = video(); if (v) v.loop = !auto; settings(); }),
      button('opt', video()?.muted ? 'Sound: Off' : 'Sound: On', () => { const m = !video()?.muted; player.muted = m; settings(); }),
      row('Speed', [0.5, 1, 1.5, 2].map(n => button('opt' + (speed === n ? ' on' : ''), n + '×', () => { speed = n; if (video()) video().playbackRate = n; settings(); }))),
      row('Sleep timer', [15, 30, 60, 0].map(m => button('opt', m ? m + 'm' : 'Off', sleep(m)))),
      button('opt', 'Solve TikTok puzzle', () => showPage(true)), button('opt', 'Close', close));
  };

  // TikTok's puzzle check: show its page and let the remote drive a pointer, so you can solve it.
  let verifying = false, automatic = false, gone = 0, ignoreUntil = 0;
  const showPage = (on, auto) => {
    verifying = on;
    automatic = !!auto;
    gone = 0;
    if (on) { close(); video()?.pause(); }
    root.style.display = on ? 'none' : '';
    on ? document.body.style.setProperty('visibility', 'visible', 'important') : document.body.style.removeProperty('visibility');
    document.body.classList.toggle('ot-show', on);
    window.phone?.cursor(on);
    if (!on) video()?.play().catch(() => {});
  };
  const checkCaptcha = () => {
    if (!document.body) return;
    const found = [...document.querySelectorAll('[id*="captcha" i], [class*="captcha" i], iframe[src*="captcha"], iframe[src*="verify"]')]
      .some(e => { const r = e.getBoundingClientRect(); return !root.contains(e) && r.width > 200 && r.height > 150 && getComputedStyle(e).display !== 'none'; });
    if (found && !verifying && Date.now() > ignoreUntil) showPage(true, true);
    else if (verifying && automatic && !found && ++gone > 1) { showPage(false); flash('Done. Try again'); }
    else if (found) gone = 0;
  };

  const CSS = `
  #ot{position:fixed;inset:0;z-index:2147483647;background:#0b0b0f;color:#fff;font:14px/1.4 Roboto,system-ui,sans-serif;overflow:hidden}
  #ot *{box-sizing:border-box;margin:0;padding:0}
  #ot button{display:flex;align-items:center;gap:14px;background:none;border:0;color:inherit;font:inherit;outline:none}
  #ot svg{width:22px;height:22px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  #ot .frame{position:absolute;top:0;bottom:0;left:calc(50% - 28.125vh);width:56.25vh;background:#000}
  #ot video{position:absolute;inset:0;width:100%;height:100%}
  #ot .wait::before,#ot .skel{content:'';background:linear-gradient(100deg,#181820 30%,#2a2a35 50%,#181820 70%);background-size:200% 100%;animation:otsh 1.2s linear infinite}
  #ot .wait::before{position:absolute;left:0;right:0;top:0;height:3px;z-index:1}
  @keyframes otsh{to{background-position:-200% 0}}
  #ot .info{position:absolute;left:0;right:0;bottom:0;padding:70px 18px 22px;background:linear-gradient(transparent,#000d)}
  #ot .who{display:flex;gap:10px;align-items:center}
  #ot .who img{width:36px;height:36px;border-radius:50%;border:2px solid #fff}
  #ot .info p{margin:8px 0;max-height:4.2em;overflow:hidden}
  #ot .bar{position:absolute;left:0;bottom:0;height:3px;width:100%;transform:scaleX(0);transform-origin:left;background:#fe2c55}
  #ot nav{position:absolute;left:0;top:0;bottom:0;width:72px;padding:24px 12px;background:#121218;display:flex;flex-direction:column;gap:6px;overflow:hidden;z-index:2}
  #ot nav:focus-within{width:196px}
  #ot nav h1{display:flex;align-items:center;gap:12px;font-size:16px;margin:0 0 20px 8px;white-space:nowrap}
  #ot nav h1 span{opacity:0}
  #ot nav:focus-within h1 span{opacity:1}
  #ot .logo{width:32px;height:32px;flex:none;border-radius:9px;background:#fff;box-shadow:-2px -2px #25f4ee,2px 2px #fe2c55;display:grid;place-items:center}
  #ot .logo svg{width:16px;height:16px;fill:#14141f;stroke:#14141f}
  #ot nav button{padding:12px 13px;border-radius:12px;color:#a5a5b2;font-weight:600;white-space:nowrap}
  #ot nav button span{opacity:0}
  #ot nav:focus-within button span{opacity:1}
  #ot nav button.here{color:#fff;background:#ffffff17}
  #ot nav button.here svg{stroke:#fe2c55}
  #ot nav button:focus,#ot .opt:focus,#ot .key:focus{background:#fff;color:#000}
  #ot .rail{position:absolute;left:calc(50% + 28.125vh + 18px);bottom:16px;display:flex;flex-direction:column;gap:8px;transition:opacity .4s}
  #ot .act{flex-direction:column;gap:2px;width:60px;font-size:11px;color:#c9c9d2}
  #ot .act svg,#ot .act img{width:44px;height:44px;padding:11px;border-radius:50%;background:#22222c;fill:#fff;stroke:none;color:#fff}
  #ot .act img{padding:0}
  #ot .act.on svg{fill:#fe2c55}
  #ot .act:focus svg{background:#fff;fill:#14141f;color:#14141f}
  #ot .act.on:focus svg{fill:#fe2c55}
  #ot .act:focus img{box-shadow:0 0 0 2px #fff}
  #ot .act:focus span{color:#fff;font-weight:700}
  #ot .next,#ot .hint{position:absolute;right:24px;width:80px;text-align:right;color:#8a8a9a;font-size:11px;transition:opacity .4s}
  #ot .next{top:24px}
  #ot .next img{display:block;width:80px;height:106px;object-fit:cover;border-radius:8px;margin-top:8px}
  #ot .hint{bottom:20px;white-space:pre-line;line-height:2}
  #ot.idle .next,#ot.idle .hint,#ot.idle .rail:not(:focus-within){opacity:0}
  #ot .popup{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:18px 24px;border-radius:40px;background:#000b;font-size:16px;opacity:0;pointer-events:none;z-index:4}
  #ot .popup svg{width:48px;height:48px}
  #ot .popup.go{animation:otpop 1s}
  #ot.land .frame{left:0;width:100%}
  #ot.land .info{padding:60px 100px 22px 92px}
  #ot.land .info p,#ot.land .info small{max-width:60%}
  #ot.land .rail{z-index:2;left:auto;right:12px;text-shadow:0 1px 4px #000}
  #ot.land .next,#ot.land .hint{display:none}
  #ot.land nav{opacity:0}
  #ot.land nav:focus-within{opacity:1}
  #ot.land.idle .info{opacity:0}
  #ot .info{transition:opacity .4s}
  @keyframes otpop{0%,70%{opacity:1}100%{opacity:0}}
  #ot .panel{position:absolute;top:0;bottom:0;right:0;background:#16161e;padding:24px;overflow:auto;z-index:3}
  #ot .side{width:280px}
  #ot .wide{left:72px}
  #ot h2{font-size:20px;margin-bottom:16px}
  #ot .opt{padding:9px 14px;border-radius:10px;margin-bottom:6px}
  #ot .opt.on{box-shadow:inset 0 0 0 2px #fe2c55}
  #ot .row{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0}
  #ot .row small{width:100%;color:#8a8a9a}
  #ot .grid{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;padding:4px}
  #ot .tile{flex-direction:column;gap:4px;font-size:11px;height:190px;overflow:hidden;border-radius:10px}
  #ot .tile img{width:100%;height:164px;object-fit:cover;border-radius:8px;border:3px solid transparent}
  #ot .tile:focus img{border-color:#fff}
  #ot .skel{display:block;height:170px;border-radius:8px}
  #ot .typed{font-size:22px;padding:10px 0 16px}
  #ot .keys{display:grid;grid-template-columns:repeat(12,1fr);gap:6px}
  #ot .key{justify-content:center;height:40px;border-radius:8px;background:#262632}
  #ot .long{grid-column:span 3}
  #ot .recent{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}
  #ot .splash{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:#0b0b0f;font-size:24px;font-weight:800;z-index:1}
  #ot .splash .logo{width:76px;height:76px;border-radius:22px;box-shadow:-5px -5px #25f4ee,5px 5px #fe2c55;animation:otbeat 1s infinite alternate}
  #ot .splash .logo svg{width:36px;height:36px}
  @keyframes otbeat{to{transform:scale(1.08)}}`;

  const wake = () => {
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => root.classList.add('idle'), 5000);
  };
  // Moves the focus to the nearest button in the direction pressed.
  const move = (box, key) => {
    const from = document.activeElement.getBoundingClientRect();
    const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    let best, score = Infinity;
    box.querySelectorAll('button:not([disabled])').forEach(b => {
      const r = b.getBoundingClientRect();
      const dx = r.x + r.width / 2 - from.x - from.width / 2, dy = r.y + r.height / 2 - from.y - from.height / 2;
      const ahead = dx * x + dy * y, aside = Math.abs(dx * y) + Math.abs(dy * x);
      if (ahead > 4 && ahead + aside * 3 < score) { best = b; score = ahead + aside * 3; }
    });
    best?.focus();
    best?.scrollIntoView({ block: 'nearest' });
    return !!best;
  };
  const onKey = e => {
    const k = e.key;
    if (!root || root.style.display === 'none' || !(k.startsWith('Arrow') || k === 'Enter')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    wake();
    const a = document.activeElement, nav = root.querySelector('nav');
    const box = panel || (nav.contains(a) ? nav : rail.contains(a) ? rail : null);
    if (box) {
      if (k === 'Enter') { if (!e.repeat && box.contains(a)) a.click(); }
      else if (!box.contains(a)) box.querySelector('button')?.focus();
      else if (!move(box, k)) {
        if (box === nav && k === 'ArrowRight' || box === rail && k === 'ArrowLeft') a.blur();
        else if (box === panel && k === 'ArrowLeft') close();
      }
    } else if (k === 'ArrowUp') go(-1);
    else if (k === 'ArrowDown') go(1);
    else if (k === 'ArrowLeft') nav.querySelector('.here, button').focus();
    else if (k === 'ArrowRight') rail.children[1]?.focus();
    else if (shown) {
      if (!e.repeat) {
        okHeld = false;
        const v = video();
        flash(v.paused ? 'play' : 'pause');
        v.paused ? v.play() : v.pause();
      } else if (!okHeld) {
        okHeld = true;
        if (!liked.has(shown.id)) like();
        flash('heart');
        video().play();
      }
    }
  };
  window.otBack = () => {
    if (verifying) { showPage(false); ignoreUntil = Date.now() + 60000; return true; }
    if (panel) { close(); return true; }
    if (items !== feed) { playList(feed, 0); return true; }
    return false;
  };

  const mount = () => {
    root = el('div');
    root.id = 'ot';
    frame = el('div', 'frame');
    info = el('div', 'info');
    player = makePlayer();
    spare = makePlayer();
    spare.style.visibility = 'hidden';
    frame.style.overflow = 'hidden';
    frame.append(player, spare, info, el('div', 'bar'));
    info.style.zIndex = 1;
    rail = el('div', 'rail');
    next = el('div', 'next');
    popup = el('div', 'popup');
    splash = el('div', 'splash');
    const logo = () => { const l = el('i', 'logo'); l.append(icon('play')); return l; };
    splash.append(logo(), el('span', '', 'OpenTikTok'));
    const brand = el('h1');
    brand.append(logo(), el('span', '', 'OpenTikTok'));
    const nav = el('nav');
    const item = (text, ic, here, tap) => button(here ? 'here' : '', text, tap, ic);
    nav.append(brand,
      item('For You', 'home', home, fresh),
      item('Following', 'follow', following, () => { location.href = '/following'; }),
      item('Live', 'live', false, () => { location.href = '/live'; }),
      item('Search', 'search', searching, search), item('Saved', 'save', false, showSaved),
      item('Settings', 'gear', false, settings), item('Profile', 'user', false, () => { location.href = '/login/qrcode'; }));
    root.append(el('style', '', CSS + 'body{visibility:hidden!important}body.ot-light:not(.ot-show)>:not([id*=captcha i]):not([class*=captcha i]){content-visibility:hidden!important}body:not(.ot-show) *{animation:none!important;transition:none!important}'), frame, rail, next, el('div', 'hint', '▲▼ Videos\nOK Pause\n◀ Menu'), popup, splash, nav);
    document.documentElement.append(root);
    wake();
    if (home) add(load('ot-next', []).filter(it => +new URL(it.src).searchParams.get('expire') > Date.now() / 1000 + 600));

    setTimeout(() => {
      if (shown || panel) return;
      splash.remove();
      open('side', 'No videos yet', el('p', '', 'TikTok may need a check or sign-in.'),
        button('opt', 'Show TikTok page', () => showPage(true)), button('opt', 'Keep waiting', close));
    }, 15000);
    setInterval(() => {
      checkCaptcha();
      document.body?.classList.toggle('ot-light', home && !!feedUrl && feed.length > 0 && !wantNext);
      if (!root.isConnected) document.documentElement.append(root);
      document.querySelectorAll('video').forEach(v => { if (!root.contains(v) && v.getAttribute('src')) { v.pause(); v.removeAttribute('src'); v.load(); } });
      if (!feed.length) more();
    }, 2000);
  };

  const fromPage = () => read(document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent);
  const start = () => {
    if (!document.documentElement) return setTimeout(start, 10);
    mount();
    addEventListener('keydown', onKey, true);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fromPage);
    else fromPage();
    document.addEventListener('visibilitychange', () => { document.hidden ? video()?.pause() : video()?.play().catch(() => {}); });
  };
  start();
})();
