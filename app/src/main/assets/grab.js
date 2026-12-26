(() => {
  const seen = new Set();
  const item = raw => {
    const v = raw.video;
    const best = (v.bitrateInfo || []).filter(b => b.CodecType === 'h264' && b.PlayAddr?.UrlList?.length)
      .sort((a, b) => b.PlayAddr.Width - a.PlayAddr.Width).find(b => b.PlayAddr.Width <= 1080);
    const src = best?.PlayAddr.UrlList[0] || v.playAddr;
    const n = Number(raw.statsV2?.diggCount || raw.stats?.diggCount || 0);
    const likes = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
    return src && { id: raw.id, src, cover: v.cover || v.originCover || '', likes };
  };
  const collect = data => {
    const out = [];
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 8) return;
      if (o.id && o.video && !o.imagePost) {
        const found = !seen.has(o.id) && item(o);
        if (found) { seen.add(o.id); out.push(found); }
        return;
      }
      Object.values(o).forEach(x => walk(x, depth + 1));
    };
    walk(data, 0);
    if (out.length) window.glassApp?.postMessage(JSON.stringify(out));
  };
  const read = text => { try { collect(JSON.parse(text)); } catch (_) {} };
  const fetch0 = window.fetch;
  window.fetch = function (...args) {
    return fetch0.apply(this, args).then(r => {
      if (r.url.includes('/api/')) r.clone().text().then(read).catch(() => {});
      return r;
    });
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      if (this.responseURL.includes('/api/') && (this.responseType === '' || this.responseType === 'text')) read(this.responseText);
    });
    return send.apply(this, args);
  };
  addEventListener('DOMContentLoaded', () => read(document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent));
  window.glassMore = () => {
    for (const el of [document.scrollingElement, ...document.querySelectorAll('main, div')]) {
      if (el && el.scrollHeight > el.clientHeight + 200) el.scrollBy(0, el.clientHeight);
    }
  };
  setInterval(() => document.querySelectorAll('video').forEach(v => { v.muted = true; v.pause(); }), 500);
})();
