function updateTimeLabels(curSec, totalSec) {
  const current = curSec && isFinite(curSec) && curSec >= 0 ? curSec : 0;
  const total = totalSec && isFinite(totalSec) && totalSec >= 0 ? totalSec : 0;
  if (ui.currentTimeText) {
    ui.currentTimeText.innerText = formatPlayerTime(current);
  }
  if (ui.remainTimeText) {
    const remain = Math.max(0, total - current);
    ui.remainTimeText.innerText = `-${formatPlayerTime(remain)}`;
  }
}

function updateProgressFill(current, total) {
  if (!ui.progressRange) return;
  const max = total && isFinite(total) && total > 0 ? total : parseFloat(ui.progressRange.max) || 100;
  const val = current && isFinite(current) ? current : parseFloat(ui.progressRange.value) || 0;
  const percent = max > 0 ? Math.min(100, Math.max(0, (val / max) * 100)) : 0;
  const grad = `linear-gradient(to right, #ff66aa 0%, #ff66aa ${percent}%, rgba(255, 255, 255, 0.2) ${percent}%, rgba(255, 255, 255, 0.2) 100%)`;
  ui.progressRange.style.setProperty('--slider-pct', `${percent}%`);
  ui.progressRange.style.setProperty('background', grad, 'important');
}

function updateVolumeFill(vol, targetRange = ui.volumeRange) {
  if (!targetRange) return;
  const percent = Math.min(100, Math.max(0, (vol || 0) * 100));
  const grad = `linear-gradient(to right, #ff66aa 0%, #ff66aa ${percent}%, rgba(255, 255, 255, 0.2) ${percent}%, rgba(255, 255, 255, 0.2) 100%)`;
  targetRange.style.setProperty('--slider-pct', `${percent}%`);
  targetRange.style.setProperty('background', grad, 'important');
}

function updateSpeedFill(val) {
  if (!ui.speedRange) return;
  const min = parseFloat(ui.speedRange.min) || 1;
  const max = parseFloat(ui.speedRange.max) || 40;
  const percent = Math.min(100, Math.max(0, ((val - min) / (max - min)) * 100));
  const grad = `linear-gradient(to right, #ff66aa 0%, #ff66aa ${percent}%, rgba(255, 255, 255, 0.2) ${percent}%, rgba(255, 255, 255, 0.2) 100%)`;
  ui.speedRange.style.setProperty('--slider-pct', `${percent}%`);
  ui.speedRange.style.setProperty('background', grad, 'important');
  ui.speedRange.style.background = grad;
}

function updateDimFill(val) {
  if (!ui.dimRange) return;
  const min = parseFloat(ui.dimRange.min) || 0;
  const max = parseFloat(ui.dimRange.max) || 100;
  const percent = Math.min(100, Math.max(0, ((val - min) / (max - min)) * 100));
  const grad = `linear-gradient(to right, #ff66aa 0%, #ff66aa ${percent}%, rgba(255, 255, 255, 0.2) ${percent}%, rgba(255, 255, 255, 0.2) 100%)`;
  ui.dimRange.style.setProperty('--slider-pct', `${percent}%`);
  ui.dimRange.style.setProperty('background', grad, 'important');
  ui.dimRange.style.background = grad;
}

updateProgressFill(0, 100);
updateVolumeFill(musicVolume);
updateVolumeFill(effectVolume, ui.effectsVolumeRange);

if (ui.speedRange) {
  ui.speedRange.addEventListener('input', e => {
    scrollSpeed = Number(e.target.value);
    if (ui.speedText) ui.speedText.innerText = String(scrollSpeed);
    updateSpeedFill(scrollSpeed);
    drawFrame();
  });
  if (ui.speedRange.value !== String(scrollSpeed)) {
    ui.speedRange.value = scrollSpeed;
  }
  if (ui.speedText) ui.speedText.innerText = String(scrollSpeed);
  updateSpeedFill(scrollSpeed);
}

if (ui.dimRange) {
  ui.dimRange.addEventListener('input', e => {
    bgDim = parseInt(e.target.value, 10) || 0;
    if (ui.dimText) ui.dimText.innerText = `${bgDim}%`;
    if (ui.bg) {
      const pageDimAlpha = Math.max(0.02, 1 - (bgDim / 100) * 0.95).toFixed(2);
      ui.bg.style.filter = `blur(5px) brightness(${pageDimAlpha})`;
    }
    updateDimFill(bgDim);
    drawFrame();
  });
  updateDimFill(bgDim);
  if (ui.bg) {
    const pageDimAlpha = Math.max(0.02, 1 - (bgDim / 100) * 0.95).toFixed(2);
    ui.bg.style.filter = `blur(5px) brightness(${pageDimAlpha})`;
  }
}
function updateStatsDisplay() {
  if (beatmaps.length === 0 || ui.diff.value === '') return;
  const bm = beatmaps[ui.diff.value];
  if (!bm) return;
  ui.stats.diff.innerText = bm.data.metadata.version;
  ui.stats.diff.title = bm.data.metadata.version;
  if (ui.stats.diff.parentElement) {
    ui.stats.diff.parentElement.title = `难度版本: ${bm.data.metadata.version}`;
  }
  ui.stats.keys.innerText = bm.stats.keys;
  ui.stats.notes.innerText = bm.stats.notes;
  ui.stats.holds.innerText = bm.stats.holds;
  const secs = Math.floor(bm.stats.lengthMs / 1000);
  ui.stats.time.innerText = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

  // 左侧资源信息吸附面板联动更新谱面与难度信息
  const meta = bm.data && bm.data.metadata ? bm.data.metadata : {};
  const titleEl = document.getElementById('infoBeatmapTitle');
  const artistEl = document.getElementById('infoBeatmapArtist');
  const mapperEl = document.getElementById('infoBeatmapMapper');

  const title = meta.titleUnicode || meta.title || '未知曲目';
  const artist = meta.artistUnicode || meta.artist || '未知艺术家';
  const creator = meta.creator || '';

  if (titleEl) {
    titleEl.setAttribute('data-i18n-ignore', '');
    titleEl.textContent = title;
    titleEl.title = title;
  }
  if (artistEl) {
    artistEl.setAttribute('data-i18n-ignore', '');
    artistEl.textContent = artist;
    artistEl.title = artist;
  }
  if (mapperEl) {
    const mapperText = creator ? `谱师: ${creator}` : '';
    mapperEl.textContent = mapperText;
    mapperEl.title = mapperText;
  }
}
function syncDifficultySelectorAvailability() {
  const enabled = Array.isArray(beatmaps) && beatmaps.length > 0;
  if (ui.diff) {
    ui.diff.disabled = !enabled;
  }
  if (ui.diffBtn) {
    ui.diffBtn.disabled = !enabled;
    ui.diffBtn.setAttribute('aria-disabled', String(!enabled));
  }
}

// 顶部谱面难度菜单
function renderDiffDropdownMenu() {
  syncDifficultySelectorAvailability();
  if (!ui.diffMenu) return;
  ui.diffMenu.innerHTML = '';

  if (!beatmaps || beatmaps.length === 0) {
    if (ui.diffLabel) ui.diffLabel.textContent = '选择难度 ▾';
    const emptyItem = document.createElement('div');
    emptyItem.className = 'dropdown-item empty';
    emptyItem.style.cssText =
      'color: rgba(255, 255, 255, 0.45); cursor: default; justify-content: center; padding: 10px; font-size: 0.78rem;';
    emptyItem.textContent = '等待导入谱面...';
    ui.diffMenu.appendChild(emptyItem);
    return;
  }

  const currentIdx = parseInt(ui.diff.value, 10) || 0;
  const currentBm = beatmaps[currentIdx] || beatmaps[0];
  if (ui.diffLabel && currentBm && currentBm.data && currentBm.data.metadata) {
    ui.diffLabel.textContent = `[${currentBm.data.metadata.version}] (${currentBm.stats.keys} 轨) ▾`;
  }

  beatmaps.forEach((bm, idx) => {
    const itemBtn = document.createElement('button');
    itemBtn.type = 'button';
    itemBtn.className = `dropdown-item${idx === currentIdx ? ' active' : ''}`;

    const iconSpan = document.createElement('span');
    iconSpan.className = 'icon';
    const badge = document.createElement('span');
    badge.className = 'diff-badge-icon';
    badge.textContent = `${bm.stats.keys} 轨`;
    iconSpan.appendChild(badge);

    const itemText = document.createElement('div');
    itemText.className = 'item-text';

    const title = document.createElement('span');
    title.className = 'title';
    title.setAttribute('data-i18n-ignore', '');
    title.textContent =
      bm.data && bm.data.metadata && bm.data.metadata.version ? bm.data.metadata.version : `难度 ${idx + 1}`;

    const desc = document.createElement('span');
    desc.className = 'desc';
    const durationSec = Math.round((bm.stats.lengthMs || 0) / 1000);
    const m = Math.floor(durationSec / 60);
    const s = durationSec % 60;
    const durStr = `${m}:${s < 10 ? '0' : ''}${s}`;
    desc.textContent = `${bm.stats.keys}  轨 | 音符: ${bm.stats.notes || 0} | 长条: ${bm.stats.holds || 0} | 时长: ${durStr}`;

    itemText.appendChild(title);
    itemText.appendChild(desc);

    itemBtn.appendChild(iconSpan);
    itemBtn.appendChild(itemText);

    itemBtn.onclick = async e => {
      e.stopPropagation();
      if (ui.diffDropdown) ui.diffDropdown.classList.remove('open');
    };

    ui.diffMenu.appendChild(itemBtn);
  });
}
