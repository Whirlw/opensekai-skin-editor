function showToast(title, message, duration = 3800, manualClose = false) {
  const localizedTitle = window.I18n ? window.I18n.t(title) : title;
  const localizedMessage = window.I18n ? window.I18n.t(message) : message;
  const closeLabel = window.I18n ? window.I18n.t('关闭') : '关闭';
  const toast = document.createElement('div');
  toast.className = 'toast';

  // 根据提示类型定制图标和边框色彩 (如错误/警告/成功)
  let iconSvg = '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>';
  if (title.includes('错误') || title.includes('失败')) {
    toast.classList.add('error');
    iconSvg =
      '<circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line>';
  } else if (title.includes('成功')) {
    toast.classList.add('success');
    iconSvg =
      '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline>';
  }

  const closeBtnHtml = manualClose
    ? `<button class="toast-close-btn" title="${closeLabel}" aria-label="${closeLabel}">&times;</button>`
    : '';

  toast.innerHTML = `
        <div class="toast-title">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${iconSvg}</svg>
            <span></span>
            ${closeBtnHtml}
        </div>
        <div class="toast-msg"></div>
    `;
  toast.querySelector('.toast-title span').textContent = localizedTitle;
  toast.querySelector('.toast-msg').textContent = localizedMessage;
  if (ui.toastContainer) {
    ui.toastContainer.appendChild(toast);
  }

  const dismiss = () => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  };

  if (manualClose) {
    const btn = toast.querySelector('.toast-close-btn');
    if (btn) btn.addEventListener('click', dismiss);
  } else if (duration > 0) {
    setTimeout(dismiss, duration);
  }

  requestAnimationFrame(() => toast.classList.add('show'));
  return toast;
}
