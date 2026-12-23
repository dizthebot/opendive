const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("dive", {
  on: (name, fn) => {
    if (["ui", "mark", "clear"].includes(name))
      ipc.on(name, (_, ...args) => fn(...args));
  },
  send: (name, ...args) => {
    if (
      [
        "resize",
        "stop",
        "hide",
        "quit",
        "result",
        "audio",
        "silenceReader",
        "command",
        "insertReply",
        "liveTask",
        "liveInterrupt",
        "revise",
        "continueTask",
        "warm",
      ].includes(name)
    )
      ipc.send(name, ...args);
  },
  invoke: (name, ...args) => {
    if (
      [
        "replyLink",
        "voice",
        "liveOffer",
        "save",
        "settings",
        "activity",
        "windows",
        "temporaryBrowser",
        "checkUpdates",
        "automaticUpdates",
        "startAtLogin",
        "uiLanguage",
        "windowsBar",
        "pointerMode",
        "showCursor",
        "driverSetting",
        "studio",
        "account",
        "routerModels",
        "gatewayModels",
        "localModels",
        "localSetup",
        "localGuide",
        "checkWhisper",
        "permissions",
        "testScreen",
        "getKey",
      ].includes(name)
    )
      return ipc.invoke(name, ...args);
  },
});
