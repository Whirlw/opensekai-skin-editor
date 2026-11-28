// Music and chart cues share a sample clock. Rendering reads the time at the output device.
const AtlasLiveAudio = (() => {
  let context, musicGain, effectGain, run, track, generation = 0;
  const decoded = new WeakMap(), builtins = new Map(), voices = new Set();
  const cueNames = {
    longCritical: 'long_critical', traceCritical: 'trace_critical', connectCritical: 'connect_critical',
    flickCritical: 'flick_critical', allPerfect: 'all_perfect', fullCombo: 'full_combo'
  };
  function unlock() {
    const Type = window.AudioContext || window.webkitAudioContext;
    if (!Type) return;
    if (!context) {
      context = new Type({ latencyHint: 'interactive' });
      musicGain = context.createGain();
      effectGain = context.createGain();
      musicGain.connect(context.destination);
      effectGain.connect(context.destination);
      volume();
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
  }
  function volume() {
    if (!context) return;
    musicGain.gain.value = musicMuted ? 0 : musicVolume;
    effectGain.gain.value = effectMuted ? 0 : effectVolume;
  }
  function decode(blob) {
    if (!decoded.has(blob)) decoded.set(blob, blob.arrayBuffer().then(bytes => context.decodeAudioData(bytes)));
    return decoded.get(blob);
  }
  function cueBuffer(key, slots, files) {
    const asset = files.get(slots.get(key)?.file);
    if (asset) return decode(asset.blob);
    const name = key.slice('audio.'.length);
    const path = 'audio/se_live_' + (cueNames[name] || name) + '.wav';
    if (!builtins.has(path)) {
      const promise = AtlasImages.audioBytes(path).then(bytes => context.decodeAudioData(bytes));
      builtins.set(path, promise);
      promise.catch(() => builtins.delete(path));
    }
    return builtins.get(path);
  }
  function clear() {
    generation++;
    for (const node of voices) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
    voices.clear();
  }
  function stop() {
    clear();
    if (!run) return;
    clearInterval(run.timer);
    if (run.music) {
      run.music.stop();
      run.music.disconnect();
    }
    run = null;
  }
  function voice(buffer, when, offset, loop, end) {
    if (loop) {
      const [a, b] = loop;
      if (offset >= b) offset = a + (offset - a) % (b - a);
    } else if (offset >= buffer.duration) return;
    const node = context.createBufferSource();
    node.buffer = buffer;
    if (loop) {
      node.loop = true;
      [node.loopStart, node.loopEnd] = loop;
    }
    node.connect(effectGain);
    voices.add(node);
    node.onended = () => { voices.delete(node); node.disconnect(); };
    node.start(when, offset);
    if (end !== undefined) node.stop(end);
  }
  function one(key, slots, files) {
    if (!context) return;
    const token = generation;
    cueBuffer(key, slots, files).then(buffer => {
      if (token === generation && isPlaying && !isSeeking) voice(buffer, context.currentTime, 0);
    }).catch(error => console.warn(key, error));
  }
  function outputTime() {
    const ts = context.getOutputTimestamp?.();
    if (ts?.performanceTime > 0) {
      const elapsed = context.state === 'running' ? Math.max(0, performance.now() - ts.performanceTime) / 1000 : 0;
      return Math.min(context.currentTime, ts.contextTime + elapsed);
    }
    return context.currentTime - (context.outputLatency || 0) - (context.baseLatency || 0);
  }
  function position() {
    if (!run || run.media) return null;
    return run.origin === null ? run.offset : Math.max(run.offset, outputTime() - run.origin);
  }
  function schedule(session) {
    if (session !== run || !session.bank || session.origin === null) return;
    if (session.media) {
      if (clockPosition === null && (audio.paused || audio.seeking || audio.readyState < 3)) return;
      session.origin = outputTime() - getPlaybackTimeSeconds();
    }
    const now = context.currentTime, horizon = now + 0.18;
    const { cues } = session.score;
    while (session.index < cues.length) {
      const cue = cues[session.index], at = session.origin + cue.start;
      if (at > horizon) break;
      session.index++;
      const sound = session.bank.get(cue.key);
      if (!sound || (cue.end === undefined && cue.start < session.offset)) continue;
      const end = cue.end === undefined ? undefined : session.origin + cue.end;
      const when = Math.max(now, at, session.origin + session.offset);
      if (end !== undefined && end <= when) continue;
      // After a main-thread stall, discard missed attacks instead of replaying them in a cluster.
      if (end === undefined && now - at > 0.025) continue;
      voice(sound.buffer, when, when - at, end === undefined ? null : sound.loop, end);
    }
  }
  async function configure(session, score) {
    const token = ++session.version;
    clear();
    session.bank = null;
    const bank = new Map();
    await Promise.all(score.keys.map(async key => {
      try {
        const buffer = await cueBuffer(key, score.slots, score.files);
        const slot = score.slots.get(key), asset = score.files.get(slot?.file);
        const loop = slot?.loopFrames && asset ? slot.loopFrames.map(f => f / asset.rate) : [0, buffer.duration];
        bank.set(key, { buffer, loop });
      } catch (error) { console.warn(key, error); }
    }));
    if (run !== session || session.version !== token) return;
    session.score = score;
    session.bank = bank;
    session.index = 0;
    if (session.origin !== null) session.offset = session.media ? getPlaybackTimeSeconds() : position();
    schedule(session);
  }
  function refresh(score) { if (run) void configure(run, score); }
  function start(offset, score, fallback) {
    unlock();
    if (!context) return false;
    stop();
    const session = run = { offset, origin: null, version: 0 };
    const music = track ? decode(track).catch(() => null) : null;
    Promise.all([context.resume(), music, configure(session, score)]).then(([, buffer]) => {
      if (run !== session) return;
      // Queue the downbeat before either the soundtrack or the first judgment enters the mixer.
      const when = context.currentTime + 0.035;
      session.origin = when - offset;
      if (track && !buffer) {
        session.media = true;
        fallback();
      } else if (buffer && offset < buffer.duration) {
        session.music = context.createBufferSource();
        session.music.buffer = buffer;
        session.music.connect(musicGain);
        session.music.start(when, offset);
      }
      schedule(session);
      session.timer = setInterval(() => schedule(session), 25);
    }).catch(error => {
      if (run !== session) return;
      console.warn('音频时钟启动失败', error);
      stop();
      fallback();
    });
    return true;
  }
  function setTrack(blob) {
    stop();
    track = blob;
    if (track && context) void decode(track).catch(() => {});
  }
  return { unlock, clear, stop, start, refresh, setTrack, position, one, volume };
})();
window.AtlasLiveAudio = AtlasLiveAudio;
