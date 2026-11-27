const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, ipcMain, session, shell } = require('electron');
const { createStaticServer } = require('./static-server.cjs');

// 便携版运行环境与数据目录自适应配置：
// 1. 若运行于单文件 NSIS 便携版中，真实运行根目录位于 process.env.PORTABLE_EXECUTABLE_DIR；
// 2. 若运行于免安装绿色解压版中，真实运行根目录位于 app.getPath('exe') 同级目录；
// 当根目录中存在 .portable 标记或 data 目录时，将 userData 和缓存重定向至该 data 目录，实现数据完全便携化。
function configurePortableEnvironment() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    const realDir = process.env.PORTABLE_EXECUTABLE_DIR;
    const portableMarker = path.join(realDir, '.portable');
    const dataDir = path.join(realDir, 'data');
    if (fs.existsSync(portableMarker) || fs.existsSync(dataDir)) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        app.setPath('userData', dataDir);
      } catch (err) {
        console.warn('Failed to redirect portable userData for single-file exe:', err);
      }
    }
  } else if (app.isPackaged) {
    const exeDir = path.dirname(process.execPath);
    const portableMarker = path.join(exeDir, '.portable');
    const dataDir = path.join(exeDir, 'data');
    if (fs.existsSync(portableMarker) || fs.existsSync(dataDir)) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        app.setPath('userData', dataDir);
      } catch (err) {
        console.warn('Failed to redirect portable userData for unpacked directory:', err);
      }
    }
  }
}

configurePortableEnvironment();

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });
}

let mainWindow = null;
let staticServer = null;
let allowMainWindowClose = false;
let rendererCloseGuardReady = false;
ipcMain.on('desktop:close-guard-ready', (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  rendererCloseGuardReady = true;
});

ipcMain.on('desktop:allow-close', (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || mainWindow.isDestroyed()) return;
  allowMainWindowClose = true;
  mainWindow.close();
});

function closeHttpServer(server) {
  if (!server) return;
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  server.close();
}

async function createMainWindow() {
  const iconPath = path.join(app.getAppPath(), 'assets', 'app-icon.ico');

  if (!staticServer) {
    staticServer = createStaticServer(app.getAppPath());
    staticServer.port = await listen(staticServer);
  }

  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#1b1622',
    icon: iconPath,
    title: 'OpenSekai Atlas 资源包编辑器',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs')
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', (event) => {
    if (allowMainWindowClose || !rendererCloseGuardReady) return;
    event.preventDefault();
    mainWindow.webContents.send('desktop:close-requested');
  });
  mainWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return;
    allowMainWindowClose = false;
    rendererCloseGuardReady = false;
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    allowMainWindowClose = false;
    rendererCloseGuardReady = false;
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    allowMainWindowClose = false;
    rendererCloseGuardReady = false;
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${staticServer.port}/`);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('org.opensekai.atlas.editor');
    Menu.setApplicationMenu(null);
    session.defaultSession.on('will-download', (_event, item) => {
      item.setSaveDialogOptions({
        title: '保存文件',
        buttonLabel: '保存'
      });
      item.once('done', (_doneEvent, state) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.webContents.send('desktop:download-finished', { state });
      });
    });

    await createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createMainWindow();
    });
  }).catch((error) => {
    console.error('Unable to start application:', error);
    app.quit();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    if (staticServer) {
      closeHttpServer(staticServer);
      staticServer = null;
    }
  });
}
