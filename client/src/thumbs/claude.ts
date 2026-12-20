// "Design with Claude": Claude gets a picture of the shot, the game's name and contents, the
// current design and the thumbnail skill, and answers with a design as JSON.

import { api } from '../api';
import { loadSettings } from '../lib/settings';
import { pickSkills, skillText } from '@shared/skills';
import { applyClaudeDesign, parseDesignReply, thumbDesignGuide, THUMB_SIZES, type ThumbDesign } from '@shared/thumbs';
import { treeText } from '@shared/aitools';
import { getService } from '@shared/doc';
import { editor } from '../studio/editor';

export const IDEAS: { label: string; prompt: string }[] = [
  { label: 'Make it pop', prompt: 'Make it pop: punchy colors, a huge readable 3D title, strong contrast with the shot.' },
  { label: 'NEW! sticker', prompt: 'Add an eye-catching NEW! or UPDATE sticker and keep the title readable.' },
  { label: 'Golden hour', prompt: 'Warm golden-hour mood with glowing colors and a bold title.' },
  { label: 'Spooky', prompt: 'Dark, spooky horror mood with a creepy red title.' },
  { label: 'Clean & minimal', prompt: 'Clean and minimal: one short title, soft shadow, no stickers.' },
  { label: 'Simulator style', prompt: 'Bright simulator style: bubbly gradient title, a 2X or OP sticker, extra saturation.' },
];

/** What's in the game, briefly (names of the top-level things in Workspace and the GUI). */
function gameSummary(): string {
  const doc = editor.doc;
  const ws = getService(doc, 'Workspace');
  const gui = getService(doc, 'StarterGui');
  const lines: string[] = [];
  if (ws) lines.push(treeText(doc, ws.id, 2, 40));
  if (gui?.children.length) lines.push(treeText(doc, gui.id, 1, 12));
  return lines.join('\n').slice(0, 4000);
}

function designForClaude(d: ThumbDesign) {
  return {
    name: d.name,
    clock: d.clock,
    background: d.background,
    look: d.look,
    layers: d.layers.map((l) => (l.type === 'image' ? { type: 'image', name: l.name ?? 'User image', x: l.x, y: l.y, w: l.w, note: 'kept as is' } : { ...l, id: undefined })),
  };
}

export async function designWithClaude(opts: { design: ThumbDesign; request: string; gameName: string; shot: string | null }): Promise<{ design: ThumbDesign; model: string }> {
  const { design, request, gameName, shot } = opts;
  const settings = await loadSettings().catch(() => null);
  const skills = settings ? pickSkills(`thumbnail icon ${request}`, settings.skills, ['thumbnail-icon-design']).skills.slice(0, 3) : [];
  const [w, h] = THUMB_SIZES[design.kind];
  const system = [
    `You design Roblox game ${design.kind === 'icon' ? 'icons' : 'thumbnails'} in Zest Studio's thumbnail designer. Reply with ONE JSON object and nothing else: no explanation, no code fences.`,
    thumbDesignGuide(design.kind),
    `Rules: text must be readable when the ${design.kind} is shown small (${design.kind === 'icon' ? 'about 150 px' : 'about 400 px wide'}): 1–4 words, big, thick outline, high contrast. Keep important things away from the edges (5% margin). Don't cover the main subject of the shot. Use at most 4 layers unless asked for more. Match the mood of the game.`,
    ...skills.map(skillText),
  ].join('\n\n');
  const prompt = [
    `Game: "${gameName}"`,
    `What's in it:\n${gameSummary()}`,
    `Canvas: ${design.kind} ${w}×${h}.${shot ? ' The attached picture is the current shot of the game (without text layers).' : ''}`,
    `Current design:\n${JSON.stringify(designForClaude(design))}`,
    `Request: ${request.trim() || 'Design a click-worthy thumbnail for this game.'}`,
    'Answer with the complete new design JSON: {"name", "clock", "background", "look", "layers"}.',
  ].join('\n\n');
  const out = await api.askClaude({ prompt, system, image: shot ?? undefined, model: settings?.model });
  return { design: applyClaudeDesign(design, parseDesignReply(out.text)), model: out.model };
}
