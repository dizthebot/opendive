const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("studioPlatform", process.platform);
contextBridge.exposeInMainWorld("studio", (name, value) =>
  ipcRenderer.invoke("studio:request", name, value),
);
contextBridge.exposeInMainWorld("onStudioI18n", (fn) =>
  ipcRenderer.on("studio:i18n", (_, data) => fn(data)),
);
