// App settings (model, effort, snapshot, skills) shared by the AI panel and the Settings page.
// Changes show at once and are saved in the background, one save at a time.

import { create } from 'zustand';
import { api, type AppSettings, type SettingsChange } from '../api';

interface SettingsState {
  settings: AppSettings | null;
  error: string;
  saving: boolean;
}

export const useSettings = create<SettingsState>(() => ({ settings: null, error: '', saving: false }));

let loading: Promise<AppSettings> | null = null;

/** Load once (or again with force). */
export function loadSettings(force = false): Promise<AppSettings> {
  const cur = useSettings.getState().settings;
  if (cur && !force) return Promise.resolve(cur);
  loading ??= api
    .settings()
    .then((s) => {
      useSettings.setState({ settings: s, error: '' });
      return s;
    })
    .catch((e: Error) => {
      useSettings.setState({ error: e.message });
      throw e;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

let chain: Promise<unknown> = Promise.resolve();
let pending = 0;

export function saveSettings(change: SettingsChange): Promise<void> {
  useSettings.setState((st) => ({ settings: st.settings ? { ...st.settings, ...change } : st.settings, saving: true }));
  pending++;
  const run = chain
    .catch(() => undefined)
    .then(() => api.saveSettings(change))
    .then(
      () => useSettings.setState({ error: '' }),
      (e: Error) => useSettings.setState({ error: `Couldn’t save settings: ${e.message}` }),
    )
    .finally(() => {
      if (--pending === 0) useSettings.setState({ saving: false });
    });
  chain = run;
  return run;
}
