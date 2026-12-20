// Luau language support for CodeMirror: highlighting (Lua mode + Luau keywords),
// Roblox-aware autocomplete and snippets.

import { autocompletion, snippetCompletion, type Completion, type CompletionContext } from '@codemirror/autocomplete';
import { HighlightStyle, StreamLanguage, indentService, indentUnit, syntaxHighlighting } from '@codemirror/language';
import type { StateCommand } from '@codemirror/state';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { tags as t } from '@lezer/highlight';
import { EditorView } from '@codemirror/view';

// Extend the Lua tokenizer with Luau keywords.
const luauBase = StreamLanguage.define({
  ...lua,
  name: 'luau',
  token(stream, state) {
    const style = lua.token(stream, state);
    const word = stream.current();
    if (style === 'variable' && /^(continue|type|export|typeof)$/.test(word)) return 'keyword';
    if (style === 'variable' && /^(game|workspace|script|Enum|task|Instance|Vector3|Vector2|CFrame|Color3|UDim2|UDim|BrickColor|TweenInfo|Ray|RaycastParams|NumberSequence|ColorSequence|NumberRange|OverlapParams|Random|DateTime|buffer)$/.test(word)) return 'builtin';
    return style;
  },
});

export const luauLanguage = luauBase;

// ---- indentation ---------------------------------------------------------------------------
// Studio-style: at most one level in after a line that opens blocks, one level out for a line
// that starts by closing them (so `Connect(function(player)` ... `end)` lines up).

const OPEN = /^(function|then|do|repeat)$/;
const CLOSE = /^(end|until)$/;

function scrub(line: string): string {
  return line
    .replace(/\[(=*)\[.*?\]\1\]/g, '""')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""')
    .replace(/--.*$/, '');
}

function tokens(line: string): string[] {
  return scrub(line).match(/[A-Za-z_]\w*|[(){}]/g) ?? [];
}

function leadingClosers(line: string): number {
  let n = 0;
  for (const t of tokens(line)) {
    if (CLOSE.test(t) || t === ')' || t === '}' || t === 'else' || t === 'elseif') n++;
    else break;
  }
  return n;
}

function netOpens(line: string): number {
  let n = 0;
  for (const t of tokens(line)) {
    if (OPEN.test(t) || t === '(' || t === '{') n++;
    else if (CLOSE.test(t) || t === ')' || t === '}') n--;
    else if (t === 'else') n += 0; // closes the branch and opens the next one
    else if (t === 'elseif') n--; // its `then` opens again
  }
  return n;
}

export const luauIndent = indentService.of((ctx, pos) => {
  const line = ctx.lineAt(pos, 1);
  let prevEnd = line.from - 1;
  let prev: { from: number; text: string } | null = null;
  while (prevEnd >= 0) {
    const l = ctx.lineAt(prevEnd, -1);
    if (l.text.trim()) {
      prev = l;
      break;
    }
    prevEnd = l.from - 1;
  }
  if (!prev) return 0;
  const base = ctx.lineIndent(prev.from, -1);
  const opened = Math.min(1, Math.max(0, netOpens(prev.text) + leadingClosers(prev.text)));
  const after = ctx.textAfterPos(pos, 1);
  const closing = leadingClosers(after) > 0 ? 1 : 0;
  return Math.max(0, base + ctx.unit * (opened - closing));
});

/**
 * Enter after a line that opens a block (`then`, `do`, `function(...)`) adds the matching `end`
 * below the cursor, like Roblox Studio. Anything after the cursor (e.g. the `)` of
 * `Connect(function(player)`) moves after the `end`.
 */
export const luauEnter: StateCommand = ({ state, dispatch }) => {
  const sel = state.selection;
  if (sel.ranges.length !== 1 || !sel.main.empty) return false;
  const pos = sel.main.head;
  const line = state.doc.lineAt(pos);
  const before = scrub(line.text.slice(0, pos - line.from)).trimEnd();
  if (!/\b(then|do)$/.test(before) && !/\bfunction\b\s*[\w.:]*\s*\([^()]*\)$/.test(before)) return false;
  const indent = /^\s*/.exec(line.text)![0];
  // Leave it alone if the block already has a body or an end below.
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const t = state.doc.line(n).text;
    if (!t.trim()) continue;
    const ind = /^\s*/.exec(t)![0];
    if (ind.length > indent.length) return false;
    if (ind.length === indent.length && /^\s*(end|else|elseif|until)\b/.test(t)) return false;
    break;
  }
  const inner = indent + state.facet(indentUnit);
  const rest = line.text.slice(pos - line.from).trim();
  dispatch(
    state.update({
      changes: { from: pos, to: line.to, insert: `\n${inner}\n${indent}end${rest}` },
      selection: { anchor: pos + 1 + inner.length },
      scrollIntoView: true,
      userEvent: 'input',
    }),
  );
  return true;
};

export const studioHighlight = HighlightStyle.define([
  { tag: t.keyword, color: '#f86d7c', fontWeight: '600' },
  { tag: [t.string, t.special(t.string)], color: '#adf195' },
  { tag: t.number, color: '#ffc600' },
  { tag: t.comment, color: '#7f8c98', fontStyle: 'italic' },
  { tag: [t.standard(t.variableName), t.variableName], color: '#e6e8eb' },
  { tag: t.function(t.variableName), color: '#fdfbac' },
  { tag: [t.bool, t.null, t.atom], color: '#ffc600' },
  { tag: t.operator, color: '#cccccc' },
  { tag: t.standard(t.name), color: '#84d6f7' },
  { tag: t.typeName, color: '#84d6f7' },
  { tag: t.special(t.variableName), color: '#84d6f7' },
]);

export const studioTheme = EditorView.theme(
  {
    '&': { backgroundColor: '#1e1e22', color: '#e6e8eb', height: '100%', fontSize: '13.5px' },
    '.cm-content': { fontFamily: "'JetBrains Mono', Consolas, 'Courier New', monospace", caretColor: '#fff', padding: '6px 0' },
    '.cm-gutters': { backgroundColor: '#1e1e22', color: '#5d6470', border: 'none', paddingRight: '6px' },
    '.cm-activeLine': { backgroundColor: '#2a2d33' },
    '.cm-activeLineGutter': { backgroundColor: '#2a2d33', color: '#c5c8ce' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: '#264f78 !important' },
    '.cm-cursor': { borderLeftColor: '#fff' },
    '.cm-matchingBracket': { backgroundColor: '#3b4252', outline: '1px solid #6c7a96' },
    '.cm-tooltip': { backgroundColor: '#252830', border: '1px solid #3a3f4b', color: '#e6e8eb' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#2f6fd6', color: '#fff' },
    '.cm-searchMatch': { backgroundColor: '#5a4a1a' },
    '.cm-panels': { backgroundColor: '#252830', color: '#e6e8eb' },
    '.cm-foldPlaceholder': { backgroundColor: '#333', border: 'none', color: '#aaa' },
  },
  { dark: true },
);

// ---- autocomplete ----------------------------------------------------------------------------

const SERVICES = [
  'Players', 'ReplicatedStorage', 'ServerScriptService', 'ServerStorage', 'Workspace', 'Lighting', 'RunService', 'UserInputService',
  'TweenService', 'DataStoreService', 'MarketplaceService', 'CollectionService', 'Debris', 'SoundService', 'StarterGui', 'StarterPlayer',
  'TeleportService', 'HttpService', 'PathfindingService', 'PhysicsService', 'ContextActionService', 'GuiService', 'TextChatService',
  'BadgeService', 'MessagingService', 'MemoryStoreService', 'ProximityPromptService', 'Teams', 'ReplicatedFirst', 'ContentProvider',
];

const GLOBALS: Completion[] = [
  ...['game', 'workspace', 'script', 'Enum', 'task', 'math', 'string', 'table', 'os', 'coroutine', 'utf8', 'bit32', 'debug', 'buffer'].map((l) => ({ label: l, type: 'namespace' })),
  ...['print', 'warn', 'error', 'require', 'pcall', 'xpcall', 'typeof', 'type', 'tostring', 'tonumber', 'pairs', 'ipairs', 'next', 'select', 'unpack', 'setmetatable', 'getmetatable', 'rawget', 'rawset', 'assert', 'tick', 'time'].map((l) => ({ label: l, type: 'function' })),
  ...['Instance', 'Vector3', 'Vector2', 'CFrame', 'Color3', 'UDim2', 'UDim', 'BrickColor', 'TweenInfo', 'RaycastParams', 'OverlapParams', 'NumberSequence', 'ColorSequence', 'NumberRange', 'Random', 'DateTime', 'Ray', 'Rect', 'Font'].map((l) => ({ label: l, type: 'class' })),
  ...['local', 'function', 'end', 'if', 'then', 'else', 'elseif', 'for', 'while', 'do', 'repeat', 'until', 'return', 'break', 'continue', 'and', 'or', 'not', 'nil', 'true', 'false', 'in', 'type', 'export'].map((l) => ({ label: l, type: 'keyword' })),
];

const SNIPPETS: Completion[] = [
  snippetCompletion('local ${name} = game:GetService("${Players}")', { label: 'gs', detail: 'GetService', type: 'text' }),
  snippetCompletion('for ${i} = ${1}, ${10} do\n\t${}\nend', { label: 'fori', detail: 'numeric for', type: 'text' }),
  snippetCompletion('for ${_}, ${v} in ${t} do\n\t${}\nend', { label: 'forin', detail: 'generic for', type: 'text' }),
  snippetCompletion('local function ${name}(${})\n\t\nend', { label: 'lfn', detail: 'local function', type: 'text' }),
  snippetCompletion('if ${cond} then\n\t${}\nend', { label: 'if', detail: 'if block', type: 'text' }),
  snippetCompletion('${Players}.PlayerAdded:Connect(function(player)\n\t${}\nend)', { label: 'playeradded', detail: 'PlayerAdded handler', type: 'text' }),
  snippetCompletion('${part}.Touched:Connect(function(hit)\n\tlocal humanoid = hit.Parent and hit.Parent:FindFirstChildOfClass("Humanoid")\n\tif humanoid then\n\t\t${}\n\tend\nend)', { label: 'touched', detail: 'Touched handler', type: 'text' }),
  snippetCompletion('local leaderstats = Instance.new("Folder")\nleaderstats.Name = "leaderstats"\nleaderstats.Parent = ${player}\n\nlocal ${Coins} = Instance.new("IntValue")\n${Coins}.Name = "${Coins}"\n${Coins}.Parent = leaderstats', { label: 'leaderstats', detail: 'leaderstats folder', type: 'text' }),
  snippetCompletion('local tween = TweenService:Create(${object}, TweenInfo.new(${0.5}, Enum.EasingStyle.${Quad}), { ${} })\ntween:Play()', { label: 'tween', detail: 'TweenService:Create', type: 'text' }),
  snippetCompletion('${remote}.OnServerEvent:Connect(function(player, ${})\n\t\nend)', { label: 'onserverevent', detail: 'RemoteEvent server handler', type: 'text' }),
  snippetCompletion('local success, result = pcall(function()\n\t${}\nend)\nif not success then\n\twarn(result)\nend', { label: 'pcall', detail: 'protected call', type: 'text' }),
];

const MEMBERS: Completion[] = [
  'FindFirstChild', 'WaitForChild', 'FindFirstChildOfClass', 'FindFirstChildWhichIsA', 'FindFirstAncestor', 'FindFirstAncestorOfClass', 'GetChildren', 'GetDescendants',
  'IsA', 'Destroy', 'Clone', 'ClearAllChildren', 'GetAttribute', 'SetAttribute', 'GetAttributeChangedSignal', 'GetPropertyChangedSignal', 'GetService', 'Connect', 'Once', 'Wait',
  'Disconnect', 'FireServer', 'FireClient', 'FireAllClients', 'InvokeServer', 'InvokeClient', 'Fire', 'Invoke', 'GetPlayers', 'GetPlayerFromCharacter', 'GetAsync', 'SetAsync',
  'UpdateAsync', 'IncrementAsync', 'RemoveAsync', 'GetDataStore', 'GetOrderedDataStore', 'Create', 'Play', 'Pause', 'Stop', 'MoveTo', 'PivotTo', 'GetPivot', 'Raycast',
  'GetPartBoundsInBox', 'GetPartsInPart', 'ApplyImpulse', 'TakeDamage', 'LoadAnimation', 'Kick', 'BindToClose', 'AddTag', 'HasTag', 'GetTagged', 'GetInstanceAddedSignal',
  'Lerp', 'Magnitude', 'Unit', 'Position', 'CFrame', 'Size', 'Parent', 'Name', 'Value', 'Changed', 'Touched', 'TouchEnded', 'Activated', 'MouseButton1Click',
  'PlayerAdded', 'PlayerRemoving', 'CharacterAdded', 'Heartbeat', 'RenderStepped', 'Stepped', 'InputBegan', 'InputEnded', 'OnServerEvent', 'OnClientEvent', 'OnServerInvoke',
  'Triggered', 'MouseClick', 'Died', 'Health', 'MaxHealth', 'WalkSpeed', 'JumpPower', 'Humanoid', 'HumanoidRootPart', 'Character', 'LocalPlayer', 'UserId', 'DisplayName',
  'Anchored', 'CanCollide', 'Transparency', 'Color', 'Material', 'BrickColor', 'Text', 'Visible', 'Enabled', 'LookVector', 'RightVector', 'UpVector', 'X', 'Y', 'Z', 'new', 'fromRGB', 'fromHSV', 'Angles', 'lookAt', 'fromScale', 'fromOffset',
  'wait', 'spawn', 'delay', 'defer', 'cancel',
].map((label) => ({ label, type: 'property' }));

function complete(ctx: CompletionContext) {
  const before = ctx.matchBefore(/[\w.:]*$/);
  if (!before || (before.from === before.to && !ctx.explicit)) return null;
  const text = before.text;
  const strCtx = ctx.matchBefore(/GetService\(\s*["'][\w]*$/);
  if (strCtx) {
    const q = strCtx.text.match(/["']([\w]*)$/)!;
    return { from: ctx.pos - q[1].length, options: SERVICES.map((s) => ({ label: s, type: 'class' })) };
  }
  const enumCtx = /Enum\.(\w*)\.?(\w*)$/.exec(text);
  if (enumCtx && text.includes('Enum.')) {
    const opts = ['Material', 'KeyCode', 'EasingStyle', 'EasingDirection', 'UserInputType', 'HumanoidStateType', 'PartType', 'Font', 'NormalId', 'RaycastFilterType'].map((l) => ({ label: l, type: 'enum' }));
    const dot = text.lastIndexOf('.');
    return { from: before.from + dot + 1, options: opts };
  }
  const dot = Math.max(text.lastIndexOf('.'), text.lastIndexOf(':'));
  if (dot >= 0) {
    const obj = text.slice(0, dot).split(/[.:]/).pop();
    const extra: Completion[] = obj === 'task' ? ['wait', 'spawn', 'delay', 'defer', 'cancel'].map((l) => ({ label: l, type: 'function' })) : [];
    return { from: before.from + dot + 1, options: [...extra, ...MEMBERS], validFor: /^\w*$/ };
  }
  // Local identifiers in the file.
  const words = new Set<string>();
  const doc = ctx.state.doc.toString();
  for (const m of doc.matchAll(/\blocal\s+(?:function\s+)?([A-Za-z_]\w*)/g)) words.add(m[1]);
  const locals = [...words].map((w) => ({ label: w, type: 'variable', boost: 1 }));
  return { from: before.from, options: [...locals, ...SNIPPETS, ...GLOBALS, ...SERVICES.map((s) => ({ label: s, type: 'class', boost: -1 }))], validFor: /^\w*$/ };
}

export const luauCompletion = autocompletion({ override: [complete], icons: true });
export const luauHighlighting = syntaxHighlighting(studioHighlight);
