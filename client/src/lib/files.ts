// Saving generated files. The self-hosted app downloads directly; the claude.ai artifact goes
// through the page runtime's `downloads` capability, which only takes common file types, so
// Roblox files are handed over inside a .zip.

import { use, type Downloads } from '../local/runtime';

const DIRECT_EXT = /\.(txt|json|md|csv|html|svg|zip)$/i;

export type SaveOutcome = 'saved' | 'declined' | 'unavailable' | 'failed';

export function canSaveFiles(): Promise<boolean> {
  if (!__ARTIFACT__) return Promise.resolve(true);
  return use<Downloads>('downloads').then((d) => !!d);
}

export async function saveTextFile(filename: string, text: string): Promise<{ outcome: SaveOutcome; savedAs: string; message?: string }> {
  if (!__ARTIFACT__) {
    const blob = new Blob([text], { type: 'application/xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return { outcome: 'saved', savedAs: filename };
  }
  const downloads = await use<Downloads>('downloads');
  if (!downloads) return { outcome: 'unavailable', savedAs: filename, message: 'Saving files is not available in this view.' };
  let savedAs = filename;
  let data: string | Blob = text;
  if (!DIRECT_EXT.test(filename)) {
    const { makeZip } = await import('../local/zip');
    data = await makeZip([{ name: filename, data: text }]);
    savedAs = filename.replace(/\.[^.]+$/, '') + '.zip';
  }
  try {
    await downloads.save({ filename: savedAs, data });
    return { outcome: 'saved', savedAs };
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === 'declined') return { outcome: 'declined', savedAs };
    if (code === 'rate_limited') return { outcome: 'failed', savedAs, message: 'Another save is still waiting for your answer. Try again in a moment.' };
    if (code === 'host_unavailable') return { outcome: 'unavailable', savedAs, message: 'This app can’t save files. Open the artifact in a browser on a computer to download it.' };
    return { outcome: 'failed', savedAs, message: (e as { message?: string })?.message || 'The file could not be saved.' };
  }
}

/** Short, safe file name from a game name. */
export function fileBase(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'game';
}
