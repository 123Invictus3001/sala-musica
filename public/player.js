// Reproductores: YouTube (IFrame API), SoundCloud (Widget API) y uno falso solo para pruebas (?fakeplayer=1).
// Todos hablan el mismo idioma: load / play / pause / seek / setVolume / getTime / isPlaying.

const loaders = {};
function loadScript(src, key, readyCheck, timeoutMs = 15000) {
  if (readyCheck()) return Promise.resolve();
  if (loaders[key]) return loaders[key];
  loaders[key] = new Promise((resolve, reject) => {
    const fail = (msg) => { delete loaders[key]; reject(new Error(msg)); };
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => { if (key !== 'yt') resolve(); };
    s.onerror = () => fail('No se pudo cargar el reproductor (¿hay internet?)');
    if (key === 'yt') {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { try { prev?.(); } catch { /* nada */ } resolve(); };
    }
    document.head.appendChild(s);
    setTimeout(() => { if (!readyCheck()) fail('El reproductor tardó demasiado en cargar'); }, timeoutMs);
  });
  return loaders[key];
}

// ---------------------------------------------------------------------------
class YouTubeAdapter {
  constructor(box, cb) { this.box = box; this.cb = cb; this.state = -1; this.time = 0; this.vol = 1; this.initP = null; }
  async init() {
    await loadScript('https://www.youtube.com/iframe_api', 'yt', () => !!window.YT?.Player);
    const holder = document.createElement('div');
    this.box.appendChild(holder);
    await new Promise((resolve) => {
      this.player = new window.YT.Player(holder, {
        width: '100%', height: '100%',
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, playsinline: 1, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: resolve,
          onApiChange: () => { try { this.player.unloadModule('captions'); } catch { /* no hay subtítulos */ } },
          onStateChange: (e) => {
            this.state = e.data;
            if (e.data === 0) this.cb.onEnded();
            if (e.data === 1) this.cb.onPlaying();
            // La sala ya trae su letra: los subtítulos de YouTube se encimarían
            if (e.data === 1) try { this.player.unloadModule('captions'); this.player.setOption('captions', 'track', {}); } catch { /* aún no cargan */ }
          },
          onError: (e) => this.cb.onError(e.data),
        },
      });
    });
    this.timer = setInterval(() => { try { this.time = this.player.getCurrentTime() || 0; } catch { /* aún no listo */ } }, 250);
  }
  async load(ref, start) {
    await (this.initP ??= this.init());
    this.state = -1;
    this.time = Math.max(0, start);
    this.player.loadVideoById({ videoId: ref, startSeconds: Math.max(0, start) });
    this.player.setVolume(Math.round(this.vol * 100));
  }
  play() { try { this.player.playVideo(); } catch { /* nada */ } }
  pause() { try { this.player?.pauseVideo(); } catch { /* nada */ } }
  seek(s) { try { this.player.seekTo(s, true); this.time = s; } catch { /* nada */ } }
  setVolume(v) { this.vol = v; try { this.player?.setVolume(Math.round(v * 100)); } catch { /* nada */ } }
  getTime() { return this.time; }
  isPlaying() { return this.state === 1 || this.state === 3; }
}

// ---------------------------------------------------------------------------
class SoundCloudAdapter {
  constructor(box, cb) { this.box = box; this.cb = cb; this.time = 0; this.vol = 1; this.playing = false; this.startAt = 0; this.ready = false; this.initP = null; }
  async init() { await loadScript('https://w.soundcloud.com/player/api.js', 'sc', () => !!window.SC?.Widget); }
  opts(extra = {}) {
    return { auto_play: true, visual: true, show_comments: false, show_user: true, hide_related: true, buying: false, sharing: false, download: false, show_playcount: false, ...extra };
  }
  async load(ref, start) {
    await (this.initP ??= this.init());
    this.startAt = start;
    this.time = Math.max(0, start);
    this.playing = false;
    if (!this.widget) {
      const q = new URLSearchParams({ url: ref, ...Object.fromEntries(Object.entries(this.opts()).map(([k, v]) => [k, String(v)])) });
      this.iframe = document.createElement('iframe');
      this.iframe.allow = 'autoplay; encrypted-media'; // sin encrypted-media no suenan las canciones protegidas
      this.iframe.src = `https://w.soundcloud.com/player/?${q}`;
      this.box.appendChild(this.iframe);
      this.widget = window.SC.Widget(this.iframe);
      const E = window.SC.Widget.Events;
      this.widget.bind(E.READY, () => this.onReady());
      this.widget.bind(E.PLAY_PROGRESS, (d) => {
        // PLAY puede llegar sin que suene nada (autoplay bloqueado): solo cuenta si el tiempo avanza
        const t = (d.currentPosition || 0) / 1000;
        const moved = t > 0 && t !== this.time;
        this.time = t;
        if (!moved) return;
        this.movedAt = performance.now();
        if (!this.playing) { this.playing = true; this.cb.onPlaying(); }
      });
      this.widget.bind(E.PAUSE, () => { this.playing = false; });
      this.widget.bind(E.FINISH, () => { this.playing = false; this.cb.onEnded(); });
      this.widget.bind(E.ERROR, () => this.cb.onError(-2));
    } else {
      this.widget.load(ref, this.opts());
    }
  }
  onReady() {
    this.ready = true;
    this.widget.setVolume(Math.round(this.vol * 100));
    if (this.startAt > 1) setTimeout(() => this.widget.seekTo(this.startAt * 1000), 400);
    this.widget.play();
  }
  play() { try { this.widget?.play(); } catch { /* nada */ } }
  pause() { try { this.widget?.pause(); } catch { /* nada */ } }
  seek(s) { try { this.widget?.seekTo(s * 1000); this.time = s; } catch { /* nada */ } }
  setVolume(v) { this.vol = v; try { this.widget?.setVolume(Math.round(v * 100)); } catch { /* nada */ } }
  getTime() { return this.time; }
  isPlaying() { return this.playing && performance.now() - this.movedAt < 4000; }
}

// ---------------------------------------------------------------------------
// Solo para probar la sincronía sin internet
class FakeAdapter {
  constructor(box, cb) {
    this.box = box; this.cb = cb; this.t = 0; this.dur = 0; this.playing = false; this.vol = 1;
    this.label = document.createElement('div');
    this.label.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;color:#fff;font:600 20px system-ui;background:linear-gradient(135deg,#5a1228,#12080d)';
    this.label.dataset.fake = '1';
    box.appendChild(this.label);
    this.last = performance.now();
    setInterval(() => {
      const now = performance.now();
      if (this.playing) {
        this.t += (now - this.last) / 1000;
        if (this.dur && this.t >= this.dur) { this.playing = false; this.cb.onEnded(); }
      }
      this.last = now;
      this.label.textContent = `Reproductor de prueba · ${this.name || ''} · ${this.t.toFixed(1)} s · vol ${Math.round(this.vol * 100)}`;
    }, 100);
  }
  async load(ref, start, item) { this.name = item?.t; this.dur = item?.d || 0; this.t = Math.max(0, start); this.playing = true; this.cb.onPlaying(); }
  play() { if (!this.playing) { this.playing = true; this.cb.onPlaying(); } }
  pause() { this.playing = false; }
  seek(s) { this.t = s; }
  setVolume(v) { this.vol = v; }
  getTime() { return this.t; }
  isPlaying() { return this.playing; }
}

// ---------------------------------------------------------------------------
export class PlayerHost {
  constructor(mount, cb) {
    this.mount = mount;
    this.cb = cb;
    this.adapters = {};
    this.boxes = {};
    this.active = null;
    this.activeKind = null;
    this.vol = 1;
    this.fake = new URLSearchParams(location.search).has('fakeplayer');
  }

  adapter(kind) {
    if (!this.adapters[kind]) {
      const box = document.createElement('div');
      box.style.cssText = 'position:absolute;inset:0;display:none';
      this.mount.appendChild(box);
      this.boxes[kind] = box;
      const Cls = { youtube: YouTubeAdapter, soundcloud: SoundCloudAdapter, fake: FakeAdapter }[kind];
      this.adapters[kind] = new Cls(box, {
        onEnded: () => { if (this.active === this.adapters[kind]) this.cb.onEnded(); },
        onError: (code) => { if (this.active === this.adapters[kind]) this.cb.onError(code); },
        onPlaying: () => { if (this.active === this.adapters[kind]) { this.finishSwap(); this.cb.onPlaying(); } },
      });
      this.adapters[kind].setVolume(this.vol);
    }
    return this.adapters[kind];
  }

  // Al cambiar de plataforma la canción actual sigue sonando hasta que la nueva arranca (keep)
  async load(item, start, keep = false) {
    const src = item.alt || item;
    const kind = this.fake ? 'fake' : src.p;
    if (kind !== 'youtube' && kind !== 'soundcloud' && kind !== 'fake') throw new Error('Fuente no compatible');
    const ad = this.adapter(kind);
    const old = this.leaving || this.activeKind;
    clearTimeout(this.leaveTimer);
    this.leaving = keep && old && old !== kind ? old : null;
    for (const [k, other] of Object.entries(this.adapters)) {
      if (k !== kind && k !== this.leaving) { other.pause(); this.boxes[k].style.display = 'none'; }
    }
    this.boxes[kind].style.display = 'block';
    this.active = ad;
    this.activeKind = kind;
    if (this.leaving) this.leaveTimer = setTimeout(() => this.revertSwap(), 9000);
    this.setVolume(this.vol);
    await ad.load(src.r, start, item);
  }

  // La plataforma nueva no arrancó en este navegador: se sigue con la anterior, que nunca dejó de sonar
  revertSwap() {
    if (!this.leaving) return;
    const k = this.leaving, bad = this.activeKind;
    this.leaving = null;
    this.adapters[bad].pause();
    this.boxes[bad].style.display = 'none';
    this.active = this.adapters[k];
    this.activeKind = k;
    this.setVolume(this.vol);
    this.cb.onSwapFail();
  }

  finishSwap() {
    if (!this.leaving) return;
    clearTimeout(this.leaveTimer);
    const k = this.leaving;
    this.leaving = null;
    this.adapters[k].pause();
    this.boxes[k].style.display = 'none';
    this.setVolume(this.vol);
  }

  play() { this.active?.play(); }
  pause() { this.finishSwap(); this.active?.pause(); }
  seek(s) { this.active?.seek(s); }
  getTime() { return this.active?.getTime() ?? 0; }
  isPlaying() { return !!this.active?.isPlaying(); }
  setVolume(v) {
    this.vol = v;
    for (const [k, a] of Object.entries(this.adapters)) a.setVolume(this.leaving && k !== this.leaving ? 0 : v);
  }
  stop() {
    clearTimeout(this.leaveTimer);
    this.leaving = null;
    for (const [k, a] of Object.entries(this.adapters)) { a.pause(); this.boxes[k].style.display = 'none'; }
    this.active = null;
    this.activeKind = null;
  }
}
