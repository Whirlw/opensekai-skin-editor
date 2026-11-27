const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
let currentChartZip = null;
let currentBeatmap = null;
let beatmaps = [];
let canvasBgImage = null;
let hasCanvasBg = false;
let audioBlobUrl = null;
const audio = new Audio();
let musicVolume = 0.8,
  effectVolume = 0.8;
let musicMuted = false,
  effectMuted = false;
let scrollSpeed = 6,
  bgDim = 0;
let isPlaying = false,
  animationId;

const ui = {
  diff: document.getElementById('diffSelect'),
  diffBtn: document.getElementById('diffSelectBtn'),
  diffLabel: document.getElementById('diffSelectLabel'),
  diffMenu: document.getElementById('diffMenu'),
  diffDropdown: document.getElementById('diffDropdownWrapper'),
  speedRange: document.getElementById('speedRange'),
  speedText: document.getElementById('speedText'),
  dimRange: document.getElementById('dimRange'),
  dimText: document.getElementById('dimText'),
  bg: document.getElementById('bg-image'),
  stats: {
    diff: document.getElementById('stat-diff'),
    keys: document.getElementById('stat-keys'),
    time: document.getElementById('stat-time'),
    notes: document.getElementById('stat-notes'),
    holds: document.getElementById('stat-holds')
  },
  // 播放器控制器组件
  playerControls: document.getElementById('playerControls'),
  progressRange: document.getElementById('progressRange'),
  currentTimeText: document.getElementById('currentTimeText'),
  remainTimeText: document.getElementById('remainTimeText'),
  playPauseBtn: document.getElementById('playPauseBtn'),
  volumeRange: document.getElementById('volumeRange'),
  volumeText: document.getElementById('volumeText'),
  volumeMuteBtn: document.getElementById('volumeMuteBtn'),
  effectsVolumeRange: document.getElementById('effectsVolumeRange'),
  effectsVolumeText: document.getElementById('effectsVolumeText'),
  effectsVolumeMuteBtn: document.getElementById('effectsVolumeMuteBtn'),
  toastContainer: document.getElementById('toastContainer'),
  canvasWrapper: document.getElementById('canvasWrapper'),
  fullscreenBtn: document.getElementById('fullscreenBtn')
};
function formatPlayerTime(seconds) {
  if (!seconds || isNaN(seconds) || seconds < 0) return '00:00';
  const s = Math.floor(seconds);
  const m = Math.floor(s / 60);
  const remSec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
}
