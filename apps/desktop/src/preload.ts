import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('nexusDesktop', {
  platform: process.platform,
  arch: process.arch,
  pickDirectory: (): Promise<string | null> => ipcRenderer.invoke('nexus:pick-directory'),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('nexus:open-external', url),
  restartDaemon: (): Promise<void> => ipcRenderer.invoke('nexus:restart-daemon')
});
