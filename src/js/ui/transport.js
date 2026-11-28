// ============================================================================
// transport.js - 播放、暂停、进度拖动、音量与倍速控制
// ============================================================================

// Chromium 在暂停后恢复播放时，会按音频输出管线延迟把 audio.currentTime
// 向前对齐一小段。记录暂停时的位置，并在 play 事件中抵消这一次前跳。
let resumePlaybackPosition = null;

const songRange = ui.progressRange;
const resultRange = document.getElementById('resultProgressRange');
let chartEndSeconds = 0;
// The result and any notes beyond the soundtrack run on a monotonic clock.
let clockPosition = null, clockStartedAt = null;
function setClock(seconds, running) {
  clockPosition = seconds;
  clockStartedAt = running && seconds !== null ? performance.now() : null;
}
function durationSeconds() {
  return Number(ui.progressRange.max);
}
function displayProgress(seconds) {
  ui.progressRange.value = seconds;
  updateTimeLabels(seconds, durationSeconds());
  updateProgressFill(seconds, durationSeconds());
}
function resetSceneTransport(result) {
  cancelAnimationFrame(seekRafId);
  seekRafId = null;
  isSeeking = false;
  clearResumePlaybackPosition();
  audio.pause();
  if (audio.currentTime) audio.currentTime = 0;
  songRange.hidden = result;
  resultRange.hidden = !result;
  ui.progressRange = result ? resultRange : songRange;
  ui.progressRange.disabled = !isStartupWorkspaceReady();
  resultRange.max = AtlasScene.resultDuration / 1000;
  songRange.value = resultRange.value = 0;
  setClock(result || !audioBlobUrl ? 0 : null, isPlaying);
  displayProgress(0);
  if (isPlaying) playAudioAndBeatmap();
}
function seekPlayback(seconds) {
  if (ui.progressRange === resultRange) {
    setClock(seconds, isPlaying);
    AtlasScene.seekResult(seconds * 1000);
  } else if (!audioBlobUrl) {
    setClock(seconds, isPlaying);
  } else if (Number.isFinite(audio.duration) && seconds >= audio.duration) {
    audio.pause();
    audio.currentTime = audio.duration;
    setClock(seconds, isPlaying);
  } else {
    setClock(null, false);
    audio.currentTime = seconds;
  }
}

function rememberResumePlaybackPosition() {
  const position = audio.currentTime;
  resumePlaybackPosition = Number.isFinite(position) && position >= 0 ? position : null;
}

function clearResumePlaybackPosition() {
  resumePlaybackPosition = null;
}

function getPlaybackTimeSeconds() {
  if (clockPosition !== null) {
    const delta = clockStartedAt === null ? 0 : (performance.now() - clockStartedAt) / 1000;
    return Math.min(durationSeconds(), clockPosition + delta);
  }
  if (isPlaying && resumePlaybackPosition !== null) {
    return resumePlaybackPosition;
  }
  return audio.currentTime;
}

audio.addEventListener('play', () => {
  if (resumePlaybackPosition === null || !Number.isFinite(audio.currentTime)) return;

  const position = resumePlaybackPosition;
  resumePlaybackPosition = null;
  if (audio.currentTime > position + 0.005) {
    try {
      audio.currentTime = position;
    } catch (_) {}
  }
});

function playAudioAndBeatmap() {
  if (!currentBeatmap) return;
  if (!isStartupWorkspaceReady()) {
    return;
  }
  cancelAnimationFrame(animationId);
  animationId = null;

  // 状态立即更新为播放中，画面循环立即启动，确保拖拽后无论 Promise 状态如何均能立刻开始播放
  if (!isPlaying && ui.progressRange === resultRange && getPlaybackTimeSeconds() >= durationSeconds()) {
    seekPlayback(0);
    displayProgress(0);
  }
  isPlaying = true;

  setPlayPauseUi(true);
  animationId = requestAnimationFrame(drawFrame);
  if (clockPosition !== null) {
    if (clockStartedAt === null) clockStartedAt = performance.now();
    return;
  }
  try {
    const p = audio.play();
    if (p && typeof p.then === 'function') {
      p.catch(err => {
        console.warn('音频播放反馈:', err.name, err.message);
        if (err.name === 'NotAllowedError' && clockPosition === null) {
          isPlaying = false;
          setPlayPauseUi(false);
          cancelAnimationFrame(animationId);
          animationId = null;
          drawFrame();
        }
      });
    }
  } catch (e) {
    console.warn('音频播放异常:', e);
  }
}

function pauseAudioAndBeatmap() {
  try {
    audio.pause();
  } catch (_) {}
  if (clockPosition !== null) setClock(getPlaybackTimeSeconds(), false);
  else rememberResumePlaybackPosition();
  window.AtlasScene?.stopSounds();
  isPlaying = false;
  displayProgress(getPlaybackTimeSeconds());
  setPlayPauseUi(false);
  cancelAnimationFrame(animationId);
  animationId = null;
  drawFrame();
}

function togglePlayPause() {
  if (isPlaying) {
    pauseAudioAndBeatmap();
  } else {
    playAudioAndBeatmap();
  }
}

function setPlayPauseUi(playing) {
  if (!ui.playPauseBtn) return;
  if (playing) {
    ui.playPauseBtn.classList.add('playing');
    ui.playPauseBtn.title = '暂停 (空格键)';
  } else {
    ui.playPauseBtn.classList.remove('playing');
    ui.playPauseBtn.title = '播放 (空格键)';
  }
}

// 播放/暂停按钮
if (ui.playPauseBtn) {
  ui.playPauseBtn.addEventListener('click', togglePlayPause);
}

// 进度条拖动与 Seek
let isSeeking = false;
let seekRafId = null;

function startSeeking() {
  if (!currentBeatmap) return;
  if (!isStartupWorkspaceReady()) return;
  clearResumePlaybackPosition();
  window.AtlasScene?.stopSounds();
  isSeeking = true;
}

function stopSeeking() {
  if (!isSeeking) return;
  clearResumePlaybackPosition();
  isSeeking = false;
  if (seekRafId) {
    cancelAnimationFrame(seekRafId);
    seekRafId = null;
  }
  if (!currentBeatmap) return;

  const targetTime = parseFloat(ui.progressRange.value);
  seekPlayback(targetTime);

  // Atlas authors scrub a paused frame to edit positions directly on the canvas.
  if (!isPlaying) drawFrame();
  else playAudioAndBeatmap();
}

for (const slider of [songRange, resultRange]) {
  slider.addEventListener('pointerdown', startSeeking);
  slider.addEventListener('input', () => {
    if (!currentBeatmap || slider !== ui.progressRange) return;
    if (!isSeeking) startSeeking();
    const target = Number(slider.value);
    displayProgress(target);
    cancelAnimationFrame(seekRafId);
    seekRafId = requestAnimationFrame(() => {
      seekPlayback(target);
      drawFrame();
      seekRafId = null;
    });
  });
  slider.addEventListener('change', stopSeeking);
}
window.addEventListener('pointerup', stopSeeking);
window.addEventListener('pointercancel', stopSeeking);

// 歌曲与音效使用两套独立音量状态。歌曲只写入 audio，
// 音效通道由 AtlasLiveAudio 管理，互不影响静音状态。
audio.volume = musicVolume;
audio.muted = musicMuted;
updateVolumeFill(musicVolume);
updateVolumeFill(effectVolume, ui.effectsVolumeRange);

function clampVolume(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(1, Math.max(0, parsed));
}

if (ui.volumeRange) {
  ui.volumeRange.addEventListener('input', e => {
    const vol = clampVolume(e.target.value);
    musicVolume = vol;
    musicMuted = vol === 0;
    audio.volume = vol;
    audio.muted = vol === 0;
    if (vol > 0) lastNonZeroVolume = vol;
    updateVolumeUi(vol, audio.muted);
  });
}

let lastNonZeroVolume = 0.8;
if (ui.volumeMuteBtn) {
  ui.volumeMuteBtn.addEventListener('click', () => {
    if (audio.muted || audio.volume === 0) {
      audio.muted = false;
      musicMuted = false;
      musicVolume = lastNonZeroVolume > 0 ? lastNonZeroVolume : 0.8;
      audio.volume = musicVolume;
      if (ui.volumeRange) ui.volumeRange.value = musicVolume;
    } else {
      lastNonZeroVolume = musicVolume;
      audio.muted = true;
      audio.volume = 0;
      musicMuted = true;
      if (ui.volumeRange) ui.volumeRange.value = 0;
    }
    updateVolumeUi(audio.volume, audio.muted);
  });
}

function updateVolumeUi(vol, isMuted) {
  if (ui.volumeText) {
    const pct = Math.round(vol * 100);
    ui.volumeText.innerText = `${pct}%`;
  }
  if (ui.volumeMuteBtn) {
    const muted = isMuted || vol === 0;
    ui.volumeMuteBtn.classList.toggle('muted', muted);
    ui.volumeMuteBtn.setAttribute('aria-pressed', String(muted));
  }
  updateVolumeFill(isMuted ? 0 : vol);
}

let lastNonZeroEffectVolume = 0.8;
if (ui.effectsVolumeRange) {
  ui.effectsVolumeRange.addEventListener('input', e => {
    const vol = clampVolume(e.target.value);
    effectVolume = vol;
    effectMuted = vol === 0;
    if (vol > 0) lastNonZeroEffectVolume = vol;
    updateEffectsVolumeUi(vol, effectMuted);
  });
}

if (ui.effectsVolumeMuteBtn) {
  ui.effectsVolumeMuteBtn.addEventListener('click', () => {
    if (effectMuted || effectVolume === 0) {
      effectMuted = false;
      effectVolume = lastNonZeroEffectVolume > 0 ? lastNonZeroEffectVolume : 0.8;
      if (ui.effectsVolumeRange) ui.effectsVolumeRange.value = effectVolume;
    } else {
      lastNonZeroEffectVolume = effectVolume;
      effectMuted = true;
      if (ui.effectsVolumeRange) ui.effectsVolumeRange.value = 0;
    }
    updateEffectsVolumeUi(effectMuted ? 0 : effectVolume, effectMuted);
  });
}

function updateEffectsVolumeUi(vol, isMuted) {
  if (ui.effectsVolumeText) {
    ui.effectsVolumeText.innerText = `${Math.round(vol * 100)}%`;
  }
  if (ui.effectsVolumeMuteBtn) {
    const muted = isMuted || vol === 0;
    ui.effectsVolumeMuteBtn.classList.toggle('muted', muted);
    ui.effectsVolumeMuteBtn.setAttribute('aria-pressed', String(muted));
  }
  updateVolumeFill(isMuted ? 0 : vol, ui.effectsVolumeRange);
}

updateVolumeUi(musicVolume, musicMuted);
updateEffectsVolumeUi(effectVolume, effectMuted);

// 音频元数据就绪与播放结束
audio.onloadedmetadata = () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    songRange.max = Math.max(audio.duration, chartEndSeconds);
    if (ui.progressRange === songRange) displayProgress(getPlaybackTimeSeconds());
  }
};

audio.onended = () => {
  if (!isPlaying || ui.progressRange !== songRange || !audio.ended || isSeeking || clockPosition !== null) return;
  // A chart may have playable notes after its last audio sample.
  if (audio.duration < chartEndSeconds) setClock(audio.duration, true);
  else AtlasStudio.showSongResult();
};
