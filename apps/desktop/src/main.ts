import { startNexusServer, type NexusServerInstance } from '@nexuscode/server';
import { app, BrowserWindow, dialog, ipcMain, Menu, shell, Tray, nativeImage } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

let mainWindow: BrowserWindow | null = null;
let serverInstance: NexusServerInstance | null = null;
let tray: Tray | null = null;
let isQuitting = false;

function resolveAssetPath(rel: string): string {
  const candidates = [
    join(__dirname, '..', 'assets', rel),
    join(process.resourcesPath || '', 'assets', rel)
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0]!;
}

async function ensureServerRunning(): Promise<NexusServerInstance> {
  if (serverInstance) return serverInstance;
  const preferredPort = Number(process.env.NEXUS_PORT || '4399');
  try {
    serverInstance = await startNexusServer({
      host: '127.0.0.1',
      port: preferredPort,
      webDistDir: join(__dirname, 'web'),
      mcpStdioScriptPath: join(__dirname, 'mcp-stdio-server.cjs')
    });
  } catch {
    // Fallback to ephemeral port if 4399 is already taken
    serverInstance = await startNexusServer({
      host: '127.0.0.1',
      port: 0,
      webDistDir: join(__dirname, 'web'),
      mcpStdioScriptPath: join(__dirname, 'mcp-stdio-server.cjs')
    });
  }
  return serverInstance;
}

function createWindow(port: number): BrowserWindow {
  const isMac = process.platform === 'darwin';
  const iconPath = resolveAssetPath(process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#090d16',
    title: 'NexusCode — Multi-Agent Orchestration Studio',
    icon: existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    autoHideMenuBar: !isMac,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  void win.loadURL(`http://127.0.0.1:${port}/`);
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('close', (e) => {
    if (!isQuitting && isMac) {
      e.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    mainWindow = null;
  });
  return win;
}

function setupTray(port: number): void {
  const iconPath = resolveAssetPath('icon.png');
  if (!existsSync(iconPath)) return;
  const img = nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 });
  tray = new Tray(img);
  tray.setToolTip('NexusCode Multi-Agent Control Plane');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '打开 NexusCode',
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          } else {
            mainWindow = createWindow(port);
          }
        }
      },
      {
        label: `在浏览器中打开 (:${port})`,
        click: () => void shell.openExternal(`http://127.0.0.1:${port}/`)
      },
      { type: 'separator' },
      {
        label: '退出 NexusCode',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ])
  );
}

app.whenReady().then(async () => {
  const srv = await ensureServerRunning();
  mainWindow = createWindow(srv.port);
  setupTray(srv.port);

  ipcMain.handle('nexus:pick-directory', async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: '选择本地 Git 项目仓库'
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle('nexus:open-external', async (_ev, url: string) => {
    await shell.openExternal(url);
  });

  ipcMain.handle('nexus:restart-daemon', async () => {
    if (serverInstance) {
      await serverInstance.close();
      serverInstance = null;
    }
    const restarted = await ensureServerRunning();
    if (mainWindow) {
      await mainWindow.loadURL(`http://127.0.0.1:${restarted.port}/`);
    }
  });

  app.on('activate', () => {
    if (mainWindow) {
      mainWindow.show();
    } else {
      mainWindow = createWindow(srv.port);
    }
  });
});

app.on('before-quit', async () => {
  isQuitting = true;
  if (serverInstance) {
    await serverInstance.close().catch(() => {});
    serverInstance = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    isQuitting = true;
    app.quit();
  }
});
