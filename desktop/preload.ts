import { contextBridge, ipcRenderer, webUtils } from "electron";
import { METHODS, type Bridge, type Update } from "./api.ts";

const invoke = (method: string) => (...args: unknown[]) => ipcRenderer.invoke(method, ...args);
contextBridge.exposeInMainWorld("consensus", {
  ...Object.fromEntries(METHODS.map((method) => [method, invoke(method)])),
  onUpdate: (listener: (update: Update) => void) => void ipcRenderer.on("update", (_, update) => listener(update)),
  addDropped: (files: File[]) => ipcRenderer.invoke("addPaths", files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)),
} as Bridge);
