// Saving generated files. The self-hosted app downloads directly; the claude.ai artifact goes
// through the page runtime's `downloads` capability, which only takes common file types, so
// Roblox files are handed over inside a .zip.

import { use, type Downloads } from '../local/runtime';

const DIRECT_EXT = /\.(txt|json|md|csv|html|svg|zip|png|jpe?g|webp)$/i;

export type SaveOutcome = 'saved' | 'declined' | 'unavailable' | 'failed';

export function canSaveFiles(): Promise<boolean> {
  if (!__ARTIFACT__) return Promise.resolve(true);
  return use<Downloads>('downloads').then((d) => !!d);
}

export type SaveResult = { outcome: SaveOutcome; savedAs: string; message?: string };

export function saveTextFile(filename: string, text: string): Promise<SaveResult> {
  return saveFile(filename, text);
}

/** Save text or binary data (a PNG, a .zip…) as a file on the user's computer. */
export async function saveFile(filename: string, content: string | Blob): Promise<SaveResult> {
  if (!__ARTIFACT__) {
    const blob = typeof content === 'string' ? new Blob([content], { type: /\.json$/i.test(filename) ? 'application/json' : 'text/plain' }) : content;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return { outcome: 'saved', savedAs: filename };
  }
  const downloads = await use<Downloads>('downloads');
  if (!downloads) return { outcome: 'unavailable', savedAs: filename, message: 'Saving files is not available in this view.' };
  let savedAs = filename;
  let data: string | Blob = content;
  if (!DIRECT_EXT.test(filename)) {
    const { makeZip } = await import('../local/zip');
    const bytes = typeof content === 'string' ? content : new Uint8Array(await content.arrayBuffer());
    data = await makeZip([{ name: filename, data: bytes }]);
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
