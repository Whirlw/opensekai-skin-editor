function renderTabs() {
  const list = byId('textureImageTabList');
  if (!list) return;
  list.innerHTML = '';

  for (const tab of tabs) {
    const tabEl = document.createElement('div');
    tabEl.className = 'texture-image-tab';
    tabEl.dataset.tabId = tab.id;
    tabEl.setAttribute('role', 'tab');
    tabEl.setAttribute('aria-selected', String(tab === state));
    tabEl.tabIndex = tab === state ? 0 : -1;
    if (tab === state) tabEl.classList.add('is-active');

    const label = document.createElement('span');
    label.className = 'texture-image-tab-label';
    label.textContent = tab.selected.path;
    label.title = tab.selected.path;
    tabEl.appendChild(label);

    if (isTabDirty(tab)) {
      const dirty = document.createElement('span');
      dirty.className = 'texture-image-tab-dirty';
      dirty.title = '有未保存的编辑';
      tabEl.appendChild(dirty);
    }

    tabEl.addEventListener('click', () => activateTab(tab.id));
    tabEl.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      activateTab(tab.id);
    });

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'texture-image-tab-close';
    close.title = `关闭 ${label.textContent}`;
    close.setAttribute('aria-label', `关闭 ${label.textContent}`);
    close.textContent = '✕';
    close.addEventListener('click', event => {
      event.stopPropagation();
      void closeTextureTabs([tab]);
    });
    tabEl.appendChild(close);

    list.appendChild(tabEl);
  }

  requestAnimationFrame(() => {
    const activeEl = list.querySelector('.texture-image-tab.is-active');
    if (!activeEl) return;
    const left = activeEl.offsetLeft;
    const right = left + activeEl.offsetWidth;
    if (left < list.scrollLeft) {
      list.scrollLeft = left;
    } else if (right > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = right - list.clientWidth;
    }
  });
}
