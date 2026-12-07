// Llamada de voz entre navegadores (WebRTC, malla: cada persona se conecta con cada una).
// El servidor solo reenvía los mensajes de conexión; el audio viaja directo entre los navegadores.

export const hasSinkId = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

// ---------------------------------------------------------------------------
// Dispositivos
// ---------------------------------------------------------------------------
export async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices();
  const nice = (list, fallback) => {
    let n = 0;
    return list
      .filter((d) => d.deviceId !== 'communications')
      .map((d) => {
        n++;
        let label = d.label || `${fallback} ${n}`;
        if (d.deviceId === 'default') label = 'Predeterminado del sistema' + (d.label ? ` (${d.label.replace(/^Default - |^Predeterminado - /i, '')})` : '');
        return { id: d.deviceId, label };
      });
  };
  return {
    inputs: nice(all.filter((d) => d.kind === 'audioinput'), 'Micrófono'),
    outputs: nice(all.filter((d) => d.kind === 'audiooutput'), 'Salida'),
    labelsHidden: all.some((d) => d.kind === 'audioinput' && !d.label),
  };
}

export function micConstraints(micId, o = {}) {
  const audio = {
    echoCancellation: o.echo !== false,
    noiseSuppression: o.noise !== false,
    autoGainControl: o.agc !== false,
    channelCount: 1,
  };
  if (micId && micId !== 'default') audio.deviceId = { exact: micId };
  return { audio };
}

export async function openMic(micId, o) {
  try {
    return await navigator.mediaDevices.getUserMedia(micConstraints(micId, o));
  } catch (e) {
    // Si el dispositivo guardado ya no existe, probamos con el predeterminado
    if (e.name === 'OverconstrainedError' || e.name === 'NotFoundError') {
      if (micId && micId !== 'default') return navigator.mediaDevices.getUserMedia(micConstraints(null, o));
    }
    throw e;
  }
}

export function explainMicError(e) {
  switch (e?.name) {
    case 'NotAllowedError': case 'SecurityError':
      return 'El navegador bloqueó el micrófono. Haz clic en el candado de la barra de direcciones, permite el micrófono y vuelve a intentar.';
    case 'NotFoundError': return 'No encontré ningún micrófono. Conecta uno o elige «Solo escuchar».';
    case 'NotReadableError': return 'Otra aplicación está usando el micrófono. Ciérrala e intenta de nuevo.';
    default: return `No pude abrir el micrófono (${e?.message || e?.name || 'error'}).`;
  }
}

const rms = (an, buf) => {
  an.getFloatTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
};

// Medidor del micrófono para el diálogo (antes de entrar a la llamada)
export class MicMeter {
  constructor(onLevel) { this.onLevel = onLevel; }
  async start(micId, o) {
    this.stop();
    this.stream = await openMic(micId, o);
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.an = this.ctx.createAnalyser();
    this.an.fftSize = 1024;
    src.connect(this.an);
    this.buf = new Float32Array(this.an.fftSize);
    this.timer = setInterval(() => this.onLevel(Math.min(1, rms(this.an, this.buf) * 5)), 70);
    return this.stream;
  }
  stop() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.stream = this.ctx = this.an = null;
    this.onLevel(0);
  }
}

// ---------------------------------------------------------------------------
// Llamada
// ---------------------------------------------------------------------------
export class Voice {
  constructor({ iceServers, mount, signal, onSpeaking, onPeerState }) {
    this.iceServers = iceServers;
    this.mount = mount;
    this.signal = signal;               // (toId, data) => void
    this.onSpeaking = onSpeaking;       // (id|'me', bool) => void
    this.onPeerState = onPeerState;     // (id, 'connecting'|'connected'|'failed') => void
    this.peers = new Map();
    this.joined = false;
    this.muted = false;
    this.deafened = false;
    this.outId = 'default';
    this.myId = null;
  }

  async join({ micId, outId, listenOnly, echo, noise, agc }, myId) {
    this.myId = myId;
    this.outId = outId || 'default';
    this.opts = { micId, listenOnly, echo, noise, agc };
    this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    this.stream = null;
    if (!listenOnly) this.stream = await openMic(micId, { echo, noise, agc });
    this.joined = true;
    this.stream?.getAudioTracks().forEach((t) => { t.enabled = !this.muted; });
    this.watchLocal();
    this.timer = setInterval(() => this.tick(), 100);
  }

  watchLocal() {
    this.localSrc?.disconnect();
    if (!this.stream) { this.localAn = null; return; }
    this.localSrc = this.ctx.createMediaStreamSource(this.stream);
    this.localAn = this.ctx.createAnalyser();
    this.localAn.fftSize = 512;
    this.localSrc.connect(this.localAn);
    this.localBuf = new Float32Array(this.localAn.fftSize);
    this.localState = { on: false, hold: 0 };
  }

  // Quién está en la llamada según el servidor; el que entra es quien llama a los que ya estaban
  syncMembers(members, { initiate = false } = {}) {
    if (!this.joined) return;
    const inCall = new Set(members.filter((m) => m.inCall && m.id !== this.myId).map((m) => m.id));
    for (const id of [...this.peers.keys()]) if (!inCall.has(id)) this.drop(id);
    // Para cada pareja SOLO UNA persona inicia la conexión (la de id menor); la otra espera la oferta y contesta.
    // Así nunca se llaman a la vez ("choque de ofertas"), que era lo que a veces dejaba la llamada sin conectar.
    if (initiate) for (const id of inCall) if (!this.peers.has(id) && String(this.myId) < String(id)) this.connect(id);
  }

  makePeer(id, initiator = false) {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const peer = { id, pc, initiator, polite: String(this.myId) > String(id), making: false, ignore: false, attached: false, audio: null, vol: 1, an: null, state: { on: false, hold: 0 } };
    this.peers.set(id, peer);

    // Quien contesta no agrega pistas aquí (eso dispararía una oferta propia): se conectan al contestar
    if (initiator) {
      const tracks = this.stream?.getAudioTracks() || [];
      if (tracks.length) tracks.forEach((t) => pc.addTrack(t, this.stream));
      else pc.addTransceiver('audio', { direction: 'recvonly' });
      peer.attached = true;
    }

    pc.onicecandidate = (e) => { if (e.candidate) this.signal(id, { c: e.candidate }); };
    pc.onnegotiationneeded = async () => {
      try {
        peer.making = true;
        await pc.setLocalDescription();
        this.signal(id, { d: pc.localDescription });
      } catch { /* se reintenta solo */ } finally { peer.making = false; }
    };
    pc.ontrack = (e) => this.attach(peer, e.streams[0] || new MediaStream([e.track]));
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected') this.onPeerState?.(id, 'connected');
      else if (s === 'connecting') this.onPeerState?.(id, 'connecting');
      else if (s === 'failed') { this.onPeerState?.(id, 'failed'); if (peer.initiator) { try { pc.restartIce(); } catch { /* nada */ } } }
    };
    return peer;
  }

  connect(id) { return this.peers.get(id) || this.makePeer(id, true); }

  // Quien contesta conecta su micrófono a la pista que creó la oferta (así no hace falta renegociar)
  async attachLocal(peer) {
    peer.attached = true;
    const tr = peer.pc.getTransceivers().find((t) => t.receiver?.track?.kind === 'audio');
    if (!tr) return;
    const track = this.stream?.getAudioTracks()[0];
    if (track) {
      await tr.sender.replaceTrack(track);
      try { tr.sender.setStreams(this.stream); } catch { /* no es indispensable */ }
      tr.direction = 'sendrecv';
    } else tr.direction = 'recvonly';
  }

  // Los mensajes de conexión de cada persona se procesan UNO POR UNO y en orden:
  // si un candidato ICE se aplicara antes que la oferta que lo precede, se perdería y la llamada no conectaría.
  onSignal(from, data) {
    if (!this.joined || !data) return Promise.resolve();
    const peer = this.peers.get(from) || this.makePeer(from);
    peer.queue = (peer.queue || Promise.resolve()).then(() => this.processSignal(peer, data)).catch(() => {});
    return peer.queue;
  }

  async processSignal(peer, data) {
    const from = peer.id;
    const pc = peer.pc;
    if (this.peers.get(from) !== peer) return; // la persona se fue mientras esperaba su turno
    try {
      if (data.d) {
        const collision = data.d.type === 'offer' && (peer.making || pc.signalingState !== 'stable');
        peer.ignore = !peer.polite && collision;
        if (peer.ignore) return;
        await pc.setRemoteDescription(data.d);
        if (data.d.type === 'offer') {
          if (!peer.attached) await this.attachLocal(peer);
          await pc.setLocalDescription();
          this.signal(from, { d: pc.localDescription });
        }
      } else if (data.c) {
        try { await pc.addIceCandidate(data.c); } catch (e) { if (!peer.ignore) throw e; }
      }
    } catch { /* un mensaje suelto fuera de orden no debe tumbar la llamada */ }
  }

  attach(peer, stream) {
    if (!peer.audio) {
      peer.audio = new Audio();
      peer.audio.autoplay = true;
      this.mount?.appendChild(peer.audio);
    }
    peer.audio.srcObject = stream;
    peer.audio.volume = peer.vol;
    peer.audio.muted = this.deafened;
    this.applySink(peer.audio);
    peer.audio.play().catch(() => {});
    try {
      peer.an?.disconnect?.();
      const src = this.ctx.createMediaStreamSource(stream);
      peer.an = this.ctx.createAnalyser();
      peer.an.fftSize = 512;
      peer.buf = new Float32Array(peer.an.fftSize);
      src.connect(peer.an);
    } catch { /* sin detector de voz, el audio sigue sonando */ }
  }

  applySink(el) {
    if (hasSinkId && this.outId) el.setSinkId(this.outId).catch(() => el.setSinkId('default').catch(() => {}));
  }

  tick() {
    const speak = (st, level, id) => {
      if (level > 0.02) { st.hold = 6; if (!st.on) { st.on = true; this.onSpeaking?.(id, true); } }
      else if (st.on && --st.hold <= 0) { st.on = false; this.onSpeaking?.(id, false); }
    };
    if (this.localAn && !this.muted) speak(this.localState, rms(this.localAn, this.localBuf), 'me');
    else if (this.localState?.on) { this.localState.on = false; this.onSpeaking?.('me', false); }
    for (const p of this.peers.values()) {
      if (p.an) speak(p.state, this.deafened ? 0 : rms(p.an, p.buf), p.id);
    }
  }

  setMuted(m) {
    this.muted = m;
    this.stream?.getAudioTracks().forEach((t) => { t.enabled = !m; });
  }
  setDeafened(d) {
    this.deafened = d;
    for (const p of this.peers.values()) if (p.audio) p.audio.muted = d;
  }
  setPeerVolume(id, v) {
    const p = this.peers.get(id);
    if (p) { p.vol = v; if (p.audio) p.audio.volume = v; }
  }
  async setOutput(outId) {
    this.outId = outId || 'default';
    for (const p of this.peers.values()) if (p.audio) this.applySink(p.audio);
  }

  // Cambiar de micrófono sin colgar (si venías sin micrófono, se vuelve a conectar)
  async setMic(micId, o = {}) {
    const next = await openMic(micId, o);
    const track = next.getAudioTracks()[0];
    if (!this.stream) { next.getTracks().forEach((t) => t.stop()); return 'rejoin'; }
    track.enabled = !this.muted;
    for (const p of this.peers.values()) {
      const sender = p.pc.getSenders().find((s) => s.track?.kind === 'audio' || s.track === null);
      if (sender) await sender.replaceTrack(track).catch(() => {});
    }
    this.stream.getTracks().forEach((t) => t.stop());
    this.stream = next;
    this.opts = { ...this.opts, micId, ...o };
    this.watchLocal();
    return 'ok';
  }

  drop(id) {
    const p = this.peers.get(id);
    if (!p) return;
    if (p.state.on) this.onSpeaking?.(id, false);
    try { p.pc.close(); } catch { /* nada */ }
    p.audio?.remove();
    if (p.audio) p.audio.srcObject = null;
    this.peers.delete(id);
  }

  resetPeers() { for (const id of [...this.peers.keys()]) this.drop(id); }

  leave() {
    this.resetPeers();
    clearInterval(this.timer);
    this.localSrc?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.joined = false;
    if (this.localState?.on) this.onSpeaking?.('me', false);
  }
}
