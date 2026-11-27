{
  const dialog = byId('textureImageEditorDialog');
  const header = byId('textureImageEditorHeader');
  const dockBtn = byId('dockTextureImageEditorBtn');
  const collapseBtn = byId('collapseTextureImageEditorBtn');

  if (dialog && header) {
    dialog.addEventListener('mousedown', () => {
      if (typeof bringFloatingWindowToFront === 'function') {
        bringFloatingWindowToFront('texture-editor');
      }
    });

    let isDraggingWindow = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dialogStartLeft = 0;
    let dialogStartTop = 0;

    header.addEventListener('mousedown', event => {
      if (event.target.closest('button') || event.target.closest('input') || event.target.closest('select'))
        return;

      isDraggingWindow = true;
      dragStartX = event.clientX;
      dragStartY = event.clientY;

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
        const nextLeft = Math.max(
          -dialog.offsetWidth + 80,
          Math.min(window.innerWidth - 80, dialogStartLeft + moveEvent.clientX - dragStartX)
        );
        const nextTop = Math.max(
          0,
          Math.min(window.innerHeight - 50, dialogStartTop + moveEvent.clientY - dragStartY)
        );
        dialog.style.left = `${nextLeft}px`;
        dialog.style.top = `${nextTop}px`;
      };

      const onMouseUp = () => {
        isDraggingWindow = false;
        dialog.classList.remove('is-dragging');
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      event.preventDefault();
    });

    header.addEventListener('dblclick', event => {
      if (event.target.closest('button')) return;
      if (collapseBtn) collapseBtn.click();
    });

    if (collapseBtn) {
      collapseBtn.onclick = () => {
        const isCollapsed = dialog.classList.toggle('is-collapsed');
        collapseBtn.textContent = isCollapsed ? '+' : '−';
        collapseBtn.title = isCollapsed ? '展开窗口' : '折叠窗口';
      };
    }

    if (dockBtn) {
      dockBtn.onclick = () => {
        dialog.style.left = 'auto';
        dialog.style.top = '48px';
        dialog.style.right = '24px';
        dialog.style.bottom = 'auto';
        dialog.style.width = '860px';
        dialog.style.height = '84vh';
        dialog.classList.remove('is-collapsed');
        if (collapseBtn) {
          collapseBtn.textContent = '−';
          collapseBtn.title = '折叠/展开窗口';
        }
      };
    }
  }
}
