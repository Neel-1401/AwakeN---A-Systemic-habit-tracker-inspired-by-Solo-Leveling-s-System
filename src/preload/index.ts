import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  MainEvents,
  type AwakenApi,
  type GoogleStatus,
  type IpcChannel,
  type IpcContract,
  type SyncStatus,
} from '../shared/ipc';

function invoke<C extends IpcChannel>(
  channel: C,
  ...args: IpcContract[C]['args']
): Promise<IpcContract[C]['result']> {
  return ipcRenderer.invoke(channel, ...args);
}

const api: AwakenApi = {
  habits: {
    list: () => invoke('habits:list'),
    create: (input) => invoke('habits:create', input),
    update: (id, input) => invoke('habits:update', id, input),
    archive: (id) => invoke('habits:archive', id),
    restore: (id) => invoke('habits:restore', id),
    delete: (id) => invoke('habits:delete', id),
    toggleLog: (habitId, dayKey) => invoke('habits:toggleLog', habitId, dayKey),
    getLogs: (fromDayKey, toDayKey) => invoke('habits:getLogs', fromDayKey, toDayKey),
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (changes) => invoke('settings:update', changes),
  },
  calendar: {
    listInRange: (fromDayKey, toDayKey) => invoke('events:listInRange', fromDayKey, toDayKey),
    create: (input) => invoke('events:create', input),
    update: (id, input, mayResetDays = false) => invoke('events:update', id, input, mayResetDays),
    countDaysToReset: (id, input) => invoke('events:countDaysToReset', id, input),
    updateDay: (seriesId, originalStart, input) => invoke('events:updateDay', seriesId, originalStart, input),
    deleteDay: (seriesId, originalStart) => invoke('events:deleteDay', seriesId, originalStart),
    delete: (id) => invoke('events:delete', id),
    // Spread so an omitted day isn't sent as an explicit undefined argument.
    toggleTaskDone: (id, occurrenceDay) =>
      occurrenceDay === undefined
        ? invoke('events:toggleTaskDone', id)
        : invoke('events:toggleTaskDone', id, occurrenceDay),
  },
  reminders: {
    test: () => invoke('reminders:test'),
  },
  dev: {
    seedSample: () => invoke('dev:seedSample'),
  },
  app: {
    ready: () => invoke('app:ready'),
    getLaunchAtLogin: () => invoke('app:getLaunchAtLogin'),
    setLaunchAtLogin: (on) => invoke('app:setLaunchAtLogin', on),
  },
  data: {
    export: () => invoke('data:export'),
    databasePath: () => invoke('data:databasePath'),
    showDatabase: () => invoke('data:showDatabase'),
  },
  google: {
    getStatus: () => invoke('google:getStatus'),
    connect: () => invoke('google:connect'),
    cancelConnect: () => invoke('google:cancelConnect'),
    disconnect: () => invoke('google:disconnect'),
    testConnection: () => invoke('google:testConnection'),
  },
  sync: {
    getStatus: () => invoke('sync:getStatus'),
    listFailed: () => invoke('sync:listFailed'),
    retry: (id) => invoke('sync:retry', id),
    answerUpload: (upload) => invoke('sync:answerUpload', upload),
    uploadLocal: () => invoke('sync:uploadLocal'),
    syncNow: () => invoke('sync:now'),
    dismissNote: (id) => invoke('sync:dismissNote', id),
    resolveAccountChange: (unlink) => invoke('sync:resolveAccountChange', unlink),
  },
  events: {
    onShowToday(listener) {
      // Wrap the listener so the renderer never sees Electron's event object.
      const handler = () => listener();
      ipcRenderer.on(MainEvents.showToday, handler);
      return () => ipcRenderer.removeListener(MainEvents.showToday, handler);
    },
    onGoogleStatus(listener) {
      const handler = (_event: IpcRendererEvent, status: GoogleStatus) => listener(status);
      ipcRenderer.on(MainEvents.googleStatus, handler);
      return () => ipcRenderer.removeListener(MainEvents.googleStatus, handler);
    },
    onSyncStatus(listener) {
      const handler = (_event: IpcRendererEvent, status: SyncStatus) => listener(status);
      ipcRenderer.on(MainEvents.syncStatus, handler);
      return () => ipcRenderer.removeListener(MainEvents.syncStatus, handler);
    },
  },
};

contextBridge.exposeInMainWorld('api', api);
