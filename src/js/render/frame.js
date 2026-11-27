function drawFrame() {
  const density = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * density);
  const height = Math.round(canvas.clientHeight * density);
  if (!width || !height) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  const seconds = isSeeking ? Number(ui.progressRange.value) : getPlaybackTimeSeconds();
  if (!isSeeking && isPlaying) {
    const duration = Number.isFinite(audio.duration) ? audio.duration : Number(ui.progressRange.max);
    ui.progressRange.value = seconds;
    updateTimeLabels(seconds, duration);
    updateProgressFill(seconds, duration);
  }
  window.AtlasScene?.draw(ctx, width, height, seconds * 1000);
  if (isPlaying) {
    cancelAnimationFrame(animationId);
    animationId = requestAnimationFrame(drawFrame);
  }
}
