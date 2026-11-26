// Follow the transport clock. Pending decodes and held sources belong to a playback generation.
const AtlasLiveAudio = (() => {
  let context,
    gain,
    generation = 0;
  const decoded = new WeakMap(),
    sources = new Set(),
    holds = new Map(),
    nativePlayers = new Set();
  const cueNames = {
    longCritical: 'long_critical',
    traceCritical: 'trace_critical',
    connectCritical: 'connect_critical',
    flickCritical: 'flick_critical',
    allPerfect: 'all_perfect',
    fullCombo: 'full_combo'
  };
  function unlock() {
    const Type = window.AudioContext || window.webkitAudioContext;
    if (!Type) return;
    if (!context) {
      context = new Type();
      gain = context.createGain();
      gain.connect(context.destination);
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
  }
  function volume() {
    const level = effectMuted ? 0 : effectVolume;
    if (gain) gain.gain.value = level;
    for (const player of nativePlayers) player.volume = level;
  }
  function stop(node) {
    if (!node) return;
    if (nativePlayers.delete(node)) {
      node.pause();
      node.removeAttribute('src');
      node.load();
      return;
    }
    if (sources.delete(node)) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
  }
  function clear() {
    generation++;
    for (const source of [...sources, ...nativePlayers]) stop(source);
    holds.clear();
  }
  function play(key, slots, files, hold = null, offset = 0) {
    if (!context || sources.size + nativePlayers.size >= 64) return;
    const slot = slots.get(key),
      asset = files.get(slot?.file),
      token = generation;
    const handle = { node: null };
    if (hold) holds.set(hold, handle);
    const current = () =>
      token === generation && isPlaying && !isSeeking && (!hold || holds.get(hold) === handle);
    if (!asset) {
      const name = key.slice('audio.'.length),
        cue = cueNames[name] || name;
      const player = new Audio('assets/atlas/audio/se_live_' + cue + '.wav');
      handle.node = player;
      nativePlayers.add(player);
      player.loop = !!hold;
      volume();
      player.onended = () => nativePlayers.delete(player);
      if (hold && offset)
        player.onloadedmetadata = () => {
          if (current() && player.duration > 0) player.currentTime = offset % player.duration;
        };
      void player.play().catch(() => nativePlayers.delete(player));
      return;
    }
    if (!decoded.has(asset.blob))
      decoded.set(
        asset.blob,
        asset.blob.arrayBuffer().then(bytes => context.decodeAudioData(bytes))
      );
    decoded
      .get(asset.blob)
      .then(buffer => {
        if (!current()) return;
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        sources.add(node);
        handle.node = node;
        if (hold) {
          const [a, b] = slot.loopFrames || [0, asset.frames];
          node.loop = true;
          node.loopStart = a / asset.rate;
          node.loopEnd = b / asset.rate;
          offset = node.loopStart + (offset % (node.loopEnd - node.loopStart));
        }
        volume();
        node.onended = () => {
          sources.delete(node);
          node.disconnect();
        };
        node.start(0, offset);
      })
      .catch(() => {
        if (hold && holds.get(hold) === handle) holds.delete(hold);
      });
  }
  function loop(notes, now, slots, files) {
    const active = new Set(notes);
    for (const [n, handle] of holds)
      if (!active.has(n)) {
        stop(handle.node);
        holds.delete(n);
      }
    for (const n of notes)
      if (!holds.has(n)) {
        const key = 'audio.' + (n.kind === 'trace' ? 'trace' : 'long') + (n.critical ? 'Critical' : '');
        play(key, slots, files, n, (now - n.start) / 1000);
      }
  }
  return { unlock, clear, one: play, loop, volume };
})();
