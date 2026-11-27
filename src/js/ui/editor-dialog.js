let activeFloatingWindow = null;
let skinEditorCloseTimer = null;
let skinEditorCloseToken = 0;

function closeSkinEditorDialog(options = {}) {
  const modal = document.getElementById('skinEditorModal');
  const dialog = document.getElementById('skinEditorDialog');
  if (!modal) return false;

  if (activeFloatingWindow === 'skin-editor') {
    const textureModal = document.getElementById('textureImageEditorModal');
    if (
      textureModal &&
      (textureModal.classList.contains('active') || textureModal.style.display !== 'none') &&
      !textureModal.classList.contains('is-closing')
    ) {
      bringFloatingWindowToFront('texture-editor');
    } else {
      activeFloatingWindow = null;
    }
  }

  if (!modal.classList.contains('active')) {
    modal.classList.remove('is-closing');
    return false;
  }

  if (options && options.immediate) {
    skinEditorCloseToken++;
    if (skinEditorCloseTimer) {
      clearTimeout(skinEditorCloseTimer);
      skinEditorCloseTimer = null;
    }
    modal.classList.remove('active');
    modal.classList.remove('is-closing');
    return true;
  }

  if (skinEditorCloseTimer) {
    return true;
  }

  const currentToken = ++skinEditorCloseToken;
  modal.classList.add('is-closing');

  const finishClose = () => {
    if (skinEditorCloseToken !== currentToken) return;
    if (skinEditorCloseTimer) {
      clearTimeout(skinEditorCloseTimer);
      skinEditorCloseTimer = null;
    }
    if (dialog) dialog.removeEventListener('animationend', onAnimEnd);
    modal.classList.remove('active');
    modal.classList.remove('is-closing');
  };

  const onAnimEnd = e => {
    if (e.target === dialog) finishClose();
  };

  if (dialog) {
    dialog.addEventListener('animationend', onAnimEnd, { once: true });
  }
  const duration =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 0
      : 180;
  skinEditorCloseTimer = setTimeout(finishClose, duration);
  return true;
}

function bringFloatingWindowToFront(windowName) {
  const skinModal = document.getElementById('skinEditorModal');
  const textureModal = document.getElementById('textureImageEditorModal');

  if (windowName === 'skin-editor') {
    if (skinModal) skinModal.style.zIndex = '2400';
    if (textureModal) textureModal.style.zIndex = '2000';
    activeFloatingWindow = 'skin-editor';
  } else if (windowName === 'texture-editor') {
    if (textureModal) textureModal.style.zIndex = '2400';
    if (skinModal) skinModal.style.zIndex = '2000';
    activeFloatingWindow = 'texture-editor';
  }
}

function openSkinEditorDialog() {
  const modal = document.getElementById('skinEditorModal');
  if (!modal) return false;
  skinEditorCloseToken++;
  if (skinEditorCloseTimer) {
    clearTimeout(skinEditorCloseTimer);
    skinEditorCloseTimer = null;
  }
  modal.classList.remove('is-closing');
  modal.classList.add('active');
  bringFloatingWindowToFront('skin-editor');
  return true;
}

async function openSkinEditorDialogFromToolbar() {
  return openSkinEditorDialog();
}

function initSkinEditorDialogUI() {
  // 打开 / 关闭弹窗
  const openBtn = document.getElementById('openSkinEditorBtn');
  const closeBtn = document.getElementById('closeSkinEditorBtn');
  const backdrop = document.getElementById('skinEditorBackdrop');
  const modal = document.getElementById('skinEditorModal');

  const closeSkinEditor = () => closeSkinEditorDialog();
  window.closeSkinEditorDialog = closeSkinEditorDialog;

  if (openBtn && modal) {
    openBtn.onclick = openSkinEditorDialogFromToolbar;
  }
  if (closeBtn && modal) {
    closeBtn.onclick = closeSkinEditor;
  }
  if (backdrop && modal) {
    backdrop.onclick = closeSkinEditor;
  }

  // 绑定可拖拽窗口及折叠/复位行为
  const dialog = document.getElementById('skinEditorDialog');
  const header = document.getElementById('skinEditorHeader');
  const dockBtn = document.getElementById('dockSkinEditorBtn');
  if (dialog) {
    dialog.addEventListener('mousedown', () => {
      bringFloatingWindowToFront('skin-editor');
    });
  }
  const collapseBtn = document.getElementById('collapseSkinEditorBtn');

  if (dialog && header) {
    let isDraggingWindow = false;
    let dragStartX = 0,
      dragStartY = 0;
    let dialogStartLeft = 0,
      dialogStartTop = 0;

    header.addEventListener('mousedown', e => {
      if (e.target.closest('button') || e.target.closest('input')) return;

      isDraggingWindow = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;

      const rect = dialog.getBoundingClientRect();
      dialogStartLeft = rect.left;
      dialogStartTop = rect.top;

      dialog.style.left = `${dialogStartLeft}px`;
      dialog.style.top = `${dialogStartTop}px`;
      dialog.style.right = 'auto';
      dialog.style.bottom = 'auto';

      dialog.classList.add('is-dragging');

      const onMouseMove = moveEvent => {
        if (!isDraggingWindow) return;
        const deltaX = moveEvent.clientX - dragStartX;
        const deltaY = moveEvent.clientY - dragStartY;

        let nextLeft = dialogStartLeft + deltaX;
        let nextTop = dialogStartTop + deltaY;

        const maxLeft = window.innerWidth - 80;
        const minLeft = -dialog.offsetWidth + 80;
        const maxTop = window.innerHeight - 50;
        const minTop = 0;

        nextLeft = Math.max(minLeft, Math.min(maxLeft, nextLeft));
        nextTop = Math.max(minTop, Math.min(maxTop, nextTop));

        dialog.style.left = `${nextLeft}px`;
        dialog.style.top = `${nextTop}px`;
      };

      const onMouseUp = () => {
        if (isDraggingWindow) {
          isDraggingWindow = false;
          dialog.classList.remove('is-dragging');
        }
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      e.preventDefault();
    });

    // 双击标题栏折叠 / 展开
    header.addEventListener('dblclick', e => {
      if (e.target.closest('button')) return;
      if (collapseBtn) collapseBtn.click();
    });

    // 折叠 / 展开按钮
    if (collapseBtn) {
      collapseBtn.onclick = () => {
        const isCollapsed = dialog.classList.toggle('is-collapsed');
        collapseBtn.textContent = isCollapsed ? '+' : '−';
        collapseBtn.title = isCollapsed ? '展开窗口' : '折叠窗口';
      };
    }

    // 恢复靠右停靠默认位置
    if (dockBtn) {
      dockBtn.onclick = () => {
        dialog.style.left = 'auto';
        dialog.style.top = '48px';
        dialog.style.right = '24px';
        dialog.style.bottom = 'auto';
        dialog.style.width = '680px';
        dialog.style.height = '84vh';
        dialog.classList.remove('is-collapsed');
        if (collapseBtn) {
          collapseBtn.textContent = '−';
          collapseBtn.title = '折叠/展开窗口';
        }
      };
    }
  }
  const topbarDropdowns = [
    {
      button: document.getElementById('fileMenuBtn'),
      wrapper: document.getElementById('fileDropdownWrapper')
    },
    { button: ui.diffBtn, wrapper: ui.diffDropdown }
  ];
  const closeTopbarDropdowns = (exceptWrapper = null) => {
    topbarDropdowns.forEach(({ wrapper }) => {
      if (wrapper !== exceptWrapper) wrapper.classList.remove('open');
    });
  };

  topbarDropdowns.forEach(({ button, wrapper }) => {
    button.onclick = e => {
      e.stopPropagation();
      const shouldOpen = !wrapper.classList.contains('open');
      closeTopbarDropdowns();
      wrapper.classList.toggle('open', shouldOpen);
    };
  });

  window.addEventListener('click', () => closeTopbarDropdowns());

  // 初始化谱面难度下拉列表
  renderDiffDropdownMenu();
}
