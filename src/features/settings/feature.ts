/**
 * Settings' entry file. Settings is a CORE surface, not a switchable feature (it is not in config/features.ts): the
 * shell mounts the dialog (src/app/shell/SettingsHost.tsx) and routes the `/settings` redirect (src/app/routes.ts).
 * Features add their own sections through their manifest's `settingsSections`, never by editing this folder.
 */

type SettingsDialogComponent = typeof import('./SettingsDialog.tsx').SettingsDialog;

let loaded: SettingsDialogComponent | null = null;

/**
 * The settings dialog, as its own lazy chunk (loaded the first time `?settings` is in the URL, or ahead of it when
 * the profile menu opens).
 */
export const loadSettingsDialog = (): Promise<SettingsDialogComponent> =>
  import('./SettingsDialog.tsx').then((module) => {
    loaded = module.SettingsDialog;
    return module.SettingsDialog;
  });

/**
 * The dialog once its chunk has loaded, else null. A host renders it directly then: through React.lazy even a loaded
 * chunk suspends once, and React holds the reveal of a suspended boundary for up to 300 ms.
 */
export const settingsDialogIfLoaded = (): SettingsDialogComponent | null => loaded;
