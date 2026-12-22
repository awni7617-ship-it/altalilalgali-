// Roblox classes, properties and enums supported by the editor, the AI tools and the
// .rbxlx exporter. Only properties that matter for building games are modeled; anything
// not listed takes Roblox's own default when the file is opened in Roblox Studio.

import type { PropValue } from './types';

export type PropType =
  | 'string'
  | 'bool'
  | 'float'
  | 'double'
  | 'int'
  | 'int64'
  | 'Vector3'
  | 'Vector2'
  | 'Color3'
  | 'UDim2'
  | 'UDim'
  | 'enum'
  | 'content'
  | 'source'
  | 'font'
  | 'NumberRange'
  | 'NumberSequence'
  | 'ColorSequence'
  | 'ref'
  | 'position'
  | 'orientation';

export interface PropDef {
  name: string;
  type: PropType;
  def: PropValue;
  cat: string;
  enum?: string;
  min?: number;
  max?: number;
  step?: number;
  /** Name used in the .rbxlx file when it differs from `name`. */
  xml?: string;
  /** Not shown in the Properties panel. */
  hidden?: boolean;
  doc?: string;
}

export type IconKey =
  | 'game' | 'workspace' | 'players' | 'lighting' | 'replicated' | 'server' | 'storage' | 'gui'
  | 'pack' | 'player' | 'sound' | 'teams' | 'camera' | 'part' | 'wedge' | 'cornerwedge' | 'sphere'
  | 'cylinder' | 'spawn' | 'seat' | 'model' | 'folder' | 'script' | 'localscript' | 'modulescript'
  | 'remote' | 'remotefn' | 'bindable' | 'value' | 'light' | 'particles' | 'prompt' | 'click' | 'decal'
  | 'screengui' | 'billboard' | 'frame' | 'text' | 'button' | 'textbox' | 'image' | 'scroll' | 'uimod'
  | 'tool' | 'sky' | 'atmosphere' | 'config' | 'fire' | 'attachment' | 'beam' | 'effect' | 'humanoid'
  | 'weld' | 'anim' | 'highlight';

export interface ClassDef {
  name: string;
  base?: string;
  icon: IconKey;
  /** Insert-menu group. */
  group: string;
  desc: string;
  props: PropDef[];
  service?: boolean;
  noInsert?: boolean;
  /** Abstract base class: never instantiated. */
  abstract?: boolean;
}

// ---------------------------------------------------------------------------------------
// Enums. Values are the real Roblox enum item values (used in the .rbxlx file).

export const ENUMS: Record<string, Record<string, number>> = {
  Material: {
    Plastic: 256, SmoothPlastic: 272, Neon: 288, Wood: 512, WoodPlanks: 528, Marble: 784,
    Basalt: 788, Slate: 800, CrackedLava: 804, Concrete: 816, Limestone: 820, Granite: 832,
    Pavement: 836, Brick: 848, Pebble: 864, Cobblestone: 880, Rock: 896, Sandstone: 912,
    CorrodedMetal: 1040, DiamondPlate: 1056, Foil: 1072, Metal: 1088, Grass: 1280,
    LeafyGrass: 1284, Sand: 1296, Fabric: 1312, Snow: 1328, Mud: 1344, Ground: 1360,
    Asphalt: 1376, Salt: 1392, Ice: 1536, Glacier: 1552, Glass: 1568, ForceField: 1584,
  },
  PartType: { Ball: 0, Block: 1, Cylinder: 2 },
  RunContext: { Legacy: 0, Server: 1, Client: 2 },
  TextXAlignment: { Left: 0, Right: 1, Center: 2 },
  TextYAlignment: { Top: 0, Center: 1, Bottom: 2 },
  ZIndexBehavior: { Global: 0, Sibling: 1 },
  FillDirection: { Horizontal: 0, Vertical: 1 },
  HorizontalAlignment: { Center: 0, Left: 1, Right: 2 },
  VerticalAlignment: { Center: 0, Top: 1, Bottom: 2 },
  SortOrder: { Name: 0, Custom: 1, LayoutOrder: 2 },
  NormalId: { Right: 0, Top: 1, Back: 2, Left: 3, Bottom: 4, Front: 5 },
  Technology: { Legacy: 0, Voxel: 1, Compatibility: 2, ShadowMap: 3, Future: 4 },
  ScaleType: { Stretch: 0, Slice: 1, Tile: 2, Fit: 3, Crop: 4 },
  FontWeight: {
    Thin: 100, ExtraLight: 200, Light: 300, Regular: 400, Medium: 500, SemiBold: 600, Bold: 700,
    ExtraBold: 800, Heavy: 900,
  },
  ApplyStrokeMode: { Contextual: 0, Border: 1 },
  KeyCode: {
    E: 101, F: 102, G: 103, Q: 113, R: 114, T: 116, X: 120, Z: 122, One: 49, Two: 50, Three: 51,
  },
  ProximityPromptStyle: { Default: 0, Custom: 1 },
  ScrollingDirection: { X: 1, Y: 2, XY: 4 },
  AutomaticSize: { None: 0, X: 1, Y: 2, XY: 3 },
  TextureMode: { Stretch: 0, Wrap: 1, Static: 2 },
  HighlightDepthMode: { AlwaysOnTop: 0, Occluded: 1 },
  ParticleEmitterShape: { Box: 0, Sphere: 1, Cylinder: 2, Disc: 3 },
  ParticleEmitterShapeStyle: { Volume: 0, Surface: 1 },
  ParticleOrientation: { FacingCamera: 0, FacingCameraWorldUp: 1, VelocityParallel: 2, VelocityPerpendicular: 3 },
  HumanoidDisplayDistanceType: { Viewer: 0, Subject: 1, None: 2 },
  HumanoidRigType: { R6: 0, R15: 1 },
};

/** Font families available for FontFace (serialized as rbxasset://fonts/families/<name>.json). */
export const FONT_FAMILIES = [
  'BuilderSans', 'GothamSSm', 'SourceSansPro', 'FredokaOne', 'LuckiestGuy', 'Bangers',
  'PressStart2P', 'Roboto', 'RobotoMono', 'Ubuntu', 'Oswald', 'Nunito', 'Merriweather',
  'PermanentMarker', 'Creepster', 'DenkOne', 'IndieFlower', 'SpecialElite', 'TitilliumWeb',
  'AmaticSC', 'Michroma',
];
ENUMS.FontFamily = Object.fromEntries(FONT_FAMILIES.map((f, i) => [f, i]));

/** CSS stacks used to preview Roblox fonts in the browser. */
export const FONT_CSS: Record<string, string> = {
  BuilderSans: "'Montserrat', 'Segoe UI', Arial, sans-serif",
  GothamSSm: "'Montserrat', 'Segoe UI', Arial, sans-serif",
  SourceSansPro: "'Source Sans 3', 'Segoe UI', Arial, sans-serif",
  FredokaOne: "'Fredoka', 'Arial Rounded MT Bold', sans-serif",
  LuckiestGuy: "'Luckiest Guy', Impact, sans-serif",
  Bangers: "'Bangers', Impact, sans-serif",
  PressStart2P: "'Press Start 2P', monospace",
  Roboto: "Roboto, Arial, sans-serif",
  RobotoMono: "'Roboto Mono', Consolas, monospace",
  Ubuntu: "Ubuntu, Arial, sans-serif",
  Oswald: "Oswald, 'Arial Narrow', sans-serif",
  Nunito: "Nunito, Arial, sans-serif",
  Merriweather: "Merriweather, Georgia, serif",
  PermanentMarker: "'Permanent Marker', 'Comic Sans MS', cursive",
  Creepster: "Creepster, Impact, fantasy",
  DenkOne: "'Denk One', Arial, sans-serif",
  IndieFlower: "'Indie Flower', 'Comic Sans MS', cursive",
  SpecialElite: "'Special Elite', 'Courier New', monospace",
  TitilliumWeb: "'Titillium Web', Arial, sans-serif",
  AmaticSC: "'Amatic SC', 'Comic Sans MS', cursive",
  Michroma: "Michroma, Arial, sans-serif",
};

// ---------------------------------------------------------------------------------------
// Property helpers

const p = (
  name: string,
  type: PropType,
  def: PropValue,
  cat: string,
  extra: Partial<PropDef> = {},
): PropDef => ({ name, type, def, cat, ...extra });

const col = (r: number, g: number, b: number): number[] => [r / 255, g / 255, b / 255];

const BASEPART_PROPS: PropDef[] = [
  p('Position', 'position', [0, 0, 0], 'Transform', { doc: 'Center of the part in studs [x,y,z]. Y is up.' }),
  p('Orientation', 'orientation', [0, 0, 0], 'Transform', { doc: 'Rotation in degrees [x,y,z] (Roblox YXZ order).' }),
  p('Size', 'Vector3', [4, 1, 2], 'Transform', { xml: 'size', min: 0.001, doc: 'Size in studs [x,y,z].' }),
  p('Color', 'Color3', col(163, 162, 165), 'Appearance', { xml: 'Color3uint8' }),
  p('Material', 'enum', 'Plastic', 'Appearance', { enum: 'Material' }),
  p('Transparency', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.05 }),
  p('Reflectance', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.05 }),
  p('CastShadow', 'bool', true, 'Appearance'),
  p('Anchored', 'bool', true, 'Behavior', { doc: 'Anchored parts never move from physics. Almost always true for map pieces.' }),
  p('CanCollide', 'bool', true, 'Behavior'),
  p('CanTouch', 'bool', true, 'Behavior'),
  p('CanQuery', 'bool', true, 'Behavior'),
  p('Massless', 'bool', false, 'Behavior'),
  p('Locked', 'bool', false, 'Behavior'),
];

const GUIOBJECT_PROPS: PropDef[] = [
  p('Position', 'UDim2', [0, 0, 0, 0], 'Layout', { doc: 'UDim2 [xScale, xOffset, yScale, yOffset]' }),
  p('Size', 'UDim2', [0, 100, 0, 100], 'Layout', { doc: 'UDim2 [xScale, xOffset, yScale, yOffset]' }),
  p('AnchorPoint', 'Vector2', [0, 0], 'Layout', { step: 0.5 }),
  p('AutomaticSize', 'enum', 'None', 'Layout', { enum: 'AutomaticSize' }),
  p('LayoutOrder', 'int', 0, 'Layout'),
  p('ZIndex', 'int', 1, 'Layout'),
  p('Rotation', 'float', 0, 'Layout'),
  p('BackgroundColor3', 'Color3', col(255, 255, 255), 'Appearance'),
  p('BackgroundTransparency', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.05 }),
  p('BorderColor3', 'Color3', col(27, 42, 53), 'Appearance'),
  p('BorderSizePixel', 'int', 0, 'Appearance', { min: 0 }),
  p('Visible', 'bool', true, 'Appearance'),
  p('ClipsDescendants', 'bool', false, 'Behavior'),
];

const TEXT_PROPS: PropDef[] = [
  p('Text', 'string', 'Label', 'Text'),
  p('TextColor3', 'Color3', col(27, 42, 53), 'Text'),
  p('TextSize', 'float', 14, 'Text', { min: 1, max: 100 }),
  p('TextScaled', 'bool', false, 'Text'),
  p('TextWrapped', 'bool', false, 'Text'),
  p('RichText', 'bool', false, 'Text'),
  p('Font', 'font', 'BuilderSans', 'Text', { enum: 'FontFamily', xml: 'FontFace' }),
  p('FontWeight', 'enum', 'Regular', 'Text', { enum: 'FontWeight' }),
  p('TextXAlignment', 'enum', 'Center', 'Text', { enum: 'TextXAlignment' }),
  p('TextYAlignment', 'enum', 'Center', 'Text', { enum: 'TextYAlignment' }),
  p('TextTransparency', 'float', 0, 'Text', { min: 0, max: 1, step: 0.05 }),
  p('TextStrokeTransparency', 'float', 1, 'Text', { min: 0, max: 1, step: 0.05 }),
  p('TextStrokeColor3', 'Color3', col(0, 0, 0), 'Text'),
];

const IMAGE_PROPS: PropDef[] = [
  p('Image', 'content', '', 'Image', { doc: 'Asset id like rbxassetid://123456' }),
  p('ImageColor3', 'Color3', col(255, 255, 255), 'Image'),
  p('ImageTransparency', 'float', 0, 'Image', { min: 0, max: 1, step: 0.05 }),
  p('ScaleType', 'enum', 'Stretch', 'Image', { enum: 'ScaleType' }),
];

const SCRIPT_PROPS: PropDef[] = [
  p('Source', 'source', '', 'Data', { hidden: true }),
  p('Disabled', 'bool', false, 'Behavior'),
];

const LIGHT_PROPS: PropDef[] = [
  p('Brightness', 'float', 1, 'Appearance', { min: 0, max: 40 }),
  p('Color', 'Color3', col(255, 255, 255), 'Appearance'),
  p('Range', 'float', 8, 'Appearance', { min: 0, max: 60 }),
  p('Shadows', 'bool', false, 'Appearance'),
  p('Enabled', 'bool', true, 'Behavior'),
];

// ---------------------------------------------------------------------------------------
// Classes

const CLASS_LIST: ClassDef[] = [
  { name: 'Instance', icon: 'folder', group: '', desc: '', abstract: true, props: [] },

  // Services
  { name: 'DataModel', icon: 'game', group: '', desc: 'The game', service: true, props: [] },
  {
    name: 'Workspace', icon: 'workspace', group: '', service: true,
    desc: 'Everything in the 3D world. Parts must be here (or in a Model/Folder inside it) to be visible.',
    props: [p('Gravity', 'float', 196.2, 'Physics', { min: 0 })],
  },
  { name: 'Players', icon: 'players', group: '', service: true, desc: 'Players in the game (runtime only).', props: [] },
  {
    name: 'Lighting', icon: 'lighting', group: '', service: true, desc: 'Sun, sky, ambient light and post effects.',
    props: [
      p('ClockTime', 'float', 14.5, 'Appearance', { min: 0, max: 24, step: 0.25, xml: 'TimeOfDay' }),
      p('Brightness', 'float', 2, 'Appearance', { min: 0, max: 10 }),
      p('Ambient', 'Color3', col(70, 70, 70), 'Appearance'),
      p('OutdoorAmbient', 'Color3', col(128, 128, 128), 'Appearance'),
      p('GlobalShadows', 'bool', true, 'Appearance'),
      p('FogColor', 'Color3', col(192, 192, 192), 'Fog'),
      p('FogStart', 'float', 0, 'Fog', { min: 0 }),
      p('FogEnd', 'float', 100000, 'Fog', { min: 0 }),
      p('Technology', 'enum', 'ShadowMap', 'Appearance', { enum: 'Technology' }),
    ],
  },
  { name: 'ReplicatedFirst', icon: 'replicated', group: '', service: true, desc: 'Replicated to clients first (loading screens).', props: [] },
  { name: 'ReplicatedStorage', icon: 'replicated', group: '', service: true, desc: 'Shared between server and clients: RemoteEvents, ModuleScripts, assets.', props: [] },
  { name: 'ServerScriptService', icon: 'server', group: '', service: true, desc: 'Server Scripts go here.', props: [] },
  { name: 'ServerStorage', icon: 'storage', group: '', service: true, desc: 'Server-only storage (clients cannot see it).', props: [] },
  {
    name: 'StarterGui', icon: 'gui', group: '', service: true, desc: 'ScreenGuis here are copied to each player\'s PlayerGui.',
    props: [p('ShowDevelopmentGui', 'bool', true, 'Behavior')],
  },
  { name: 'StarterPack', icon: 'pack', group: '', service: true, desc: 'Tools here are given to every player.', props: [] },
  {
    name: 'StarterPlayer', icon: 'player', group: '', service: true, desc: 'Player and character settings.',
    props: [
      p('CharacterWalkSpeed', 'float', 16, 'Character', { min: 0 }),
      p('CharacterJumpPower', 'float', 50, 'Character', { min: 0 }),
      p('CharacterUseJumpPower', 'bool', true, 'Character', { hidden: true }),
      p('CameraMaxZoomDistance', 'float', 128, 'Camera', { min: 0.5 }),
      p('CameraMinZoomDistance', 'float', 0.5, 'Camera', { min: 0.5 }),
    ],
  },
  { name: 'StarterPlayerScripts', icon: 'player', group: '', service: true, desc: 'LocalScripts here run for each player.', props: [] },
  { name: 'StarterCharacterScripts', icon: 'player', group: '', service: true, desc: 'Scripts here are copied into each character.', props: [] },
  { name: 'SoundService', icon: 'sound', group: '', service: true, desc: 'Global sound settings.', props: [] },
  { name: 'Teams', icon: 'teams', group: '', service: true, desc: 'Team objects.', props: [] },
  {
    name: 'Camera', icon: 'camera', group: '', noInsert: true, desc: 'The editor camera.',
    props: [
      p('Position', 'position', [0, 20, 30], 'Transform', { hidden: true }),
      p('Orientation', 'orientation', [-30, 0, 0], 'Transform', { hidden: true }),
      p('FieldOfView', 'float', 70, 'Camera', { min: 1, max: 120 }),
    ],
  },

  // Parts
  { name: 'BasePart', icon: 'part', group: '', desc: '', abstract: true, props: BASEPART_PROPS },
  {
    name: 'Part', base: 'BasePart', icon: 'part', group: 'Parts', desc: 'A basic building block (Block, Ball or Cylinder).',
    props: [p('Shape', 'enum', 'Block', 'Part', { enum: 'PartType', xml: 'shape', doc: 'Block, Ball or Cylinder (cylinder axis is X)' })],
  },
  { name: 'WedgePart', base: 'BasePart', icon: 'wedge', group: 'Parts', desc: 'A ramp. The slope faces the front (-Z) and goes up toward the back (+Z).', props: [] },
  { name: 'CornerWedgePart', base: 'BasePart', icon: 'cornerwedge', group: 'Parts', desc: 'A corner wedge.', props: [] },
  {
    name: 'SpawnLocation', base: 'BasePart', icon: 'spawn', group: 'Parts', desc: 'Where players spawn.',
    props: [
      p('Duration', 'int', 0, 'Behavior', { doc: 'Seconds of spawn ForceField' }),
      p('Neutral', 'bool', true, 'Behavior'),
      p('Enabled', 'bool', true, 'Behavior'),
      p('AllowTeamChangeOnTouch', 'bool', false, 'Behavior'),
    ],
  },
  {
    name: 'Seat', base: 'BasePart', icon: 'seat', group: 'Parts', desc: 'A part characters can sit on.',
    props: [p('Disabled', 'bool', false, 'Behavior')],
  },

  // Containers
  { name: 'Model', icon: 'model', group: 'Containers', desc: 'Groups parts into one object.', props: [] },
  { name: 'Folder', icon: 'folder', group: 'Containers', desc: 'Organizes objects.', props: [] },
  { name: 'Configuration', icon: 'config', group: 'Containers', desc: 'Holds value objects used as settings.', props: [] },
  {
    name: 'Tool', icon: 'tool', group: 'Containers', desc: 'An item players can equip. Needs a Part child named "Handle" unless RequiresHandle is false.',
    props: [
      p('ToolTip', 'string', '', 'Data'),
      p('RequiresHandle', 'bool', true, 'Behavior'),
      p('CanBeDropped', 'bool', true, 'Behavior'),
      p('ManualActivationOnly', 'bool', false, 'Behavior'),
    ],
  },

  // Scripts
  {
    name: 'Script', icon: 'script', group: 'Scripts', desc: 'Runs on the server. Put in ServerScriptService or inside a part/model in Workspace.',
    props: [...SCRIPT_PROPS, p('RunContext', 'enum', 'Legacy', 'Behavior', { enum: 'RunContext' })],
  },
  {
    name: 'LocalScript', icon: 'localscript', group: 'Scripts', desc: 'Runs on the player\'s device. Put in StarterPlayerScripts, StarterCharacterScripts, StarterGui or a Tool.',
    props: SCRIPT_PROPS,
  },
  {
    name: 'ModuleScript', icon: 'modulescript', group: 'Scripts', desc: 'Reusable code loaded with require(). Usually in ReplicatedStorage or ServerScriptService.',
    props: [p('Source', 'source', 'local module = {}\n\nreturn module\n', 'Data', { hidden: true })],
  },

  // Communication
  { name: 'RemoteEvent', icon: 'remote', group: 'Networking', desc: 'Client <-> server messages. Usually in ReplicatedStorage.', props: [] },
  { name: 'UnreliableRemoteEvent', icon: 'remote', group: 'Networking', desc: 'Fast, unordered client <-> server messages.', props: [] },
  { name: 'RemoteFunction', icon: 'remotefn', group: 'Networking', desc: 'Client <-> server calls that return a value.', props: [] },
  { name: 'BindableEvent', icon: 'bindable', group: 'Networking', desc: 'Same-side script messages.', props: [] },
  { name: 'BindableFunction', icon: 'bindable', group: 'Networking', desc: 'Same-side script calls.', props: [] },

  // Values
  { name: 'IntValue', icon: 'value', group: 'Values', desc: 'Stores an integer.', props: [p('Value', 'int64', 0, 'Data')] },
  { name: 'NumberValue', icon: 'value', group: 'Values', desc: 'Stores a number.', props: [p('Value', 'double', 0, 'Data')] },
  { name: 'StringValue', icon: 'value', group: 'Values', desc: 'Stores text.', props: [p('Value', 'string', '', 'Data')] },
  { name: 'BoolValue', icon: 'value', group: 'Values', desc: 'Stores true/false.', props: [p('Value', 'bool', false, 'Data')] },
  { name: 'Color3Value', icon: 'value', group: 'Values', desc: 'Stores a color.', props: [p('Value', 'Color3', [1, 1, 1], 'Data')] },
  { name: 'Vector3Value', icon: 'value', group: 'Values', desc: 'Stores a Vector3.', props: [p('Value', 'Vector3', [0, 0, 0], 'Data')] },
  { name: 'ObjectValue', icon: 'value', group: 'Values', desc: 'Stores a reference to another instance.', props: [p('Value', 'ref', null, 'Data')] },

  // Lights & effects
  { name: 'PointLight', icon: 'light', group: 'Lights', desc: 'Light shining in all directions from its parent part.', props: LIGHT_PROPS },
  {
    name: 'SpotLight', icon: 'light', group: 'Lights', desc: 'Cone of light from a face of its parent part.',
    props: [...LIGHT_PROPS, p('Angle', 'float', 90, 'Appearance', { min: 0, max: 180 }), p('Face', 'enum', 'Front', 'Appearance', { enum: 'NormalId' })],
  },
  {
    name: 'SurfaceLight', icon: 'light', group: 'Lights', desc: 'Light from a whole face of its parent part.',
    props: [...LIGHT_PROPS, p('Angle', 'float', 90, 'Appearance', { min: 0, max: 180 }), p('Face', 'enum', 'Front', 'Appearance', { enum: 'NormalId' })],
  },
  {
    name: 'ParticleEmitter', icon: 'particles', group: 'Effects', desc: 'Emits particles from its parent part or Attachment. Size/Transparency are NumberSequences (a number, or keypoints over the particle\'s life); Color is a ColorSequence.',
    props: [
      p('Color', 'ColorSequence', [1, 1, 1], 'Appearance', { doc: 'A color, [start, end], or keypoints over life' }),
      p('Size', 'NumberSequence', 1, 'Appearance', { doc: 'Studs: a number or keypoints like [[0,1],[1,0]] (grow/shrink over life)' }),
      p('Transparency', 'NumberSequence', 0, 'Appearance', { doc: '0..1: a number or keypoints like [[0,0],[1,1]] (fade out)' }),
      p('Texture', 'content', 'rbxasset://textures/particles/sparkles_main.dds', 'Appearance'),
      p('LightEmission', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.1, doc: '1 = additive glow' }),
      p('LightInfluence', 'float', 1, 'Appearance', { min: 0, max: 1, step: 0.1, doc: '0 = ignores scene lighting (bright VFX)' }),
      p('Brightness', 'float', 1, 'Appearance', { min: 0, max: 100, step: 0.5 }),
      p('ZOffset', 'float', 0, 'Appearance', { doc: 'Draw closer to (+) or further from (-) the camera' }),
      p('Orientation', 'enum', 'FacingCamera', 'Appearance', { enum: 'ParticleOrientation' }),
      p('Rate', 'float', 20, 'Emission', { min: 0, doc: 'Particles per second (0 + :Emit(n) for bursts)' }),
      p('Lifetime', 'NumberRange', [1, 2], 'Emission'),
      p('Speed', 'NumberRange', [5, 5], 'Emission'),
      p('SpreadAngle', 'Vector2', [0, 0], 'Emission', { doc: 'Degrees of random spread [x, y]' }),
      p('EmissionDirection', 'enum', 'Top', 'Emission', { enum: 'NormalId' }),
      p('Shape', 'enum', 'Box', 'Emission', { enum: 'ParticleEmitterShape' }),
      p('ShapeStyle', 'enum', 'Volume', 'Emission', { enum: 'ParticleEmitterShapeStyle' }),
      p('Rotation', 'NumberRange', [0, 0], 'Motion', { doc: 'Starting rotation, degrees' }),
      p('RotSpeed', 'NumberRange', [0, 0], 'Motion', { doc: 'Spin, degrees per second' }),
      p('Acceleration', 'Vector3', [0, 0, 0], 'Motion', { doc: 'Studs/s² — [0,-30,0] for gravity, [0,5,0] to rise' }),
      p('Drag', 'float', 0, 'Motion', { min: 0, doc: 'Slows particles down over time' }),
      p('LockedToPart', 'bool', false, 'Motion', { doc: 'Particles move with the part' }),
      p('TimeScale', 'float', 1, 'Motion', { min: 0, max: 1, step: 0.05 }),
      p('Enabled', 'bool', true, 'Emission'),
    ],
  },
  {
    name: 'Beam', icon: 'beam', group: 'Effects',
    desc: 'A textured ribbon between Attachment0 and Attachment1 (lasers, light shafts, ropes, portals). Put it in a part that holds both Attachments.',
    props: [
      p('Attachment0', 'ref', null, 'Attachments'),
      p('Attachment1', 'ref', null, 'Attachments'),
      p('Color', 'ColorSequence', [1, 1, 1], 'Appearance'),
      p('Transparency', 'NumberSequence', 0.5, 'Appearance'),
      p('Width0', 'float', 1, 'Shape', { min: 0 }),
      p('Width1', 'float', 1, 'Shape', { min: 0 }),
      p('CurveSize0', 'float', 0, 'Shape'),
      p('CurveSize1', 'float', 0, 'Shape'),
      p('Segments', 'int', 10, 'Shape', { min: 1, max: 1000 }),
      p('FaceCamera', 'bool', false, 'Shape'),
      p('Texture', 'content', '', 'Texture'),
      p('TextureLength', 'float', 1, 'Texture', { min: 0 }),
      p('TextureMode', 'enum', 'Stretch', 'Texture', { enum: 'TextureMode' }),
      p('TextureSpeed', 'float', 1, 'Texture'),
      p('LightEmission', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.1 }),
      p('LightInfluence', 'float', 1, 'Appearance', { min: 0, max: 1, step: 0.1 }),
      p('Brightness', 'float', 1, 'Appearance', { min: 0, max: 100, step: 0.5 }),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'Trail', icon: 'beam', group: 'Effects',
    desc: 'A fading streak drawn behind a moving part, between Attachment0 and Attachment1 (sword swings, speed lines, dashes).',
    props: [
      p('Attachment0', 'ref', null, 'Attachments'),
      p('Attachment1', 'ref', null, 'Attachments'),
      p('Color', 'ColorSequence', [1, 1, 1], 'Appearance'),
      p('Transparency', 'NumberSequence', 0.5, 'Appearance'),
      p('WidthScale', 'NumberSequence', 1, 'Appearance'),
      p('Lifetime', 'float', 2, 'Emission', { min: 0, max: 20 }),
      p('MinLength', 'float', 0.1, 'Emission', { min: 0 }),
      p('MaxLength', 'float', 0, 'Emission', { min: 0, doc: '0 = no limit' }),
      p('FaceCamera', 'bool', false, 'Appearance'),
      p('Texture', 'content', '', 'Texture'),
      p('TextureLength', 'float', 1, 'Texture', { min: 0 }),
      p('TextureMode', 'enum', 'Stretch', 'Texture', { enum: 'TextureMode' }),
      p('LightEmission', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.1 }),
      p('LightInfluence', 'float', 1, 'Appearance', { min: 0, max: 1, step: 0.1 }),
      p('Brightness', 'float', 1, 'Appearance', { min: 0, max: 100, step: 0.5 }),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'Smoke', icon: 'particles', group: 'Effects', desc: 'Classic rising smoke from its parent part.',
    props: [
      p('Color', 'Color3', col(255, 255, 255), 'Appearance'),
      p('Opacity', 'float', 0.5, 'Appearance', { min: 0, max: 1, step: 0.05, xml: 'opacity_xml' }),
      p('RiseVelocity', 'float', 1, 'Appearance', { min: -25, max: 25, xml: 'riseVelocity_xml' }),
      p('Size', 'float', 1, 'Appearance', { min: 0.1, max: 100, xml: 'size_xml' }),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'Sparkles', icon: 'particles', group: 'Effects', desc: 'Classic sparkles around its parent part.',
    props: [p('SparkleColor', 'Color3', col(144, 25, 255), 'Appearance'), p('Enabled', 'bool', true, 'Behavior')],
  },
  {
    name: 'Highlight', icon: 'highlight', group: 'Effects',
    desc: 'Glowing outline and fill around its parent model or part (or Adornee). At most 31 show at once.',
    props: [
      p('FillColor', 'Color3', col(255, 0, 0), 'Appearance'),
      p('FillTransparency', 'float', 0.5, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('OutlineColor', 'Color3', col(255, 255, 255), 'Appearance'),
      p('OutlineTransparency', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('DepthMode', 'enum', 'AlwaysOnTop', 'Appearance', { enum: 'HighlightDepthMode' }),
      p('Adornee', 'ref', null, 'Behavior'),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'Fire', icon: 'fire', group: 'Effects', desc: 'Classic fire effect.',
    props: [
      p('Color', 'Color3', col(236, 139, 70), 'Appearance'),
      p('SecondaryColor', 'Color3', col(139, 80, 55), 'Appearance'),
      p('Heat', 'float', 9, 'Appearance', { min: 0, max: 25, xml: 'heat_xml' }),
      p('Size', 'float', 5, 'Appearance', { min: 2, max: 30, xml: 'size_xml' }),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'Sound', icon: 'sound', group: 'Sound', desc: 'Plays audio.',
    props: [
      p('SoundId', 'content', '', 'Data', { doc: 'rbxassetid://...' }),
      p('Volume', 'float', 0.5, 'Data', { min: 0, max: 10, step: 0.1 }),
      p('PlaybackSpeed', 'float', 1, 'Data', { min: 0, step: 0.1 }),
      p('Looped', 'bool', false, 'Data'),
      p('Playing', 'bool', false, 'Data', { doc: 'Plays as soon as the game starts' }),
      p('RollOffMinDistance', 'float', 10, 'Data', { min: 0, doc: 'In a part: full volume within this many studs' }),
      p('RollOffMaxDistance', 'float', 10000, 'Data', { min: 0, doc: 'In a part: silent beyond this many studs' }),
    ],
  },
  {
    name: 'Decal', icon: 'decal', group: 'Decals', desc: 'An image on one face of a part.',
    props: [
      p('Texture', 'content', '', 'Appearance'),
      p('Face', 'enum', 'Front', 'Appearance', { enum: 'NormalId' }),
      p('Color3', 'Color3', [1, 1, 1], 'Appearance'),
      p('Transparency', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.05 }),
    ],
  },
  {
    name: 'Texture', icon: 'decal', group: 'Decals', desc: 'A tiled image on one face of a part.',
    props: [
      p('Texture', 'content', '', 'Appearance'),
      p('Face', 'enum', 'Top', 'Appearance', { enum: 'NormalId' }),
      p('Color3', 'Color3', [1, 1, 1], 'Appearance'),
      p('Transparency', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('StudsPerTileU', 'float', 2, 'Appearance', { min: 0.01 }),
      p('StudsPerTileV', 'float', 2, 'Appearance', { min: 0.01 }),
    ],
  },
  {
    name: 'Sky', icon: 'sky', group: 'Sky & Post Effects', desc: 'Skybox. Put in Lighting.',
    props: [
      p('CelestialBodiesShown', 'bool', true, 'Appearance'),
      p('StarCount', 'int', 3000, 'Appearance', { min: 0 }),
    ],
  },
  {
    name: 'Atmosphere', icon: 'atmosphere', group: 'Sky & Post Effects', desc: 'Realistic haze. Put in Lighting.',
    props: [
      p('Density', 'float', 0.3, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('Offset', 'float', 0.25, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('Color', 'Color3', col(199, 199, 199), 'Appearance'),
      p('Decay', 'Color3', col(106, 112, 125), 'Appearance'),
      p('Glare', 'float', 0, 'Appearance', { min: 0, max: 10 }),
      p('Haze', 'float', 0, 'Appearance', { min: 0, max: 10 }),
    ],
  },
  {
    name: 'BloomEffect', icon: 'effect', group: 'Sky & Post Effects', desc: 'Glow around bright things (Neon, lights). Put in Lighting.',
    props: [
      p('Intensity', 'float', 1, 'Appearance', { min: 0, max: 5, step: 0.05 }),
      p('Size', 'float', 24, 'Appearance', { min: 0, max: 56 }),
      p('Threshold', 'float', 2, 'Appearance', { min: 0.8, max: 4, step: 0.05, doc: 'Lower = more things glow' }),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'ColorCorrectionEffect', icon: 'effect', group: 'Sky & Post Effects', desc: 'Color grading: brightness, contrast, saturation and tint. Put in Lighting.',
    props: [
      p('Brightness', 'float', 0, 'Appearance', { min: -1, max: 1, step: 0.02 }),
      p('Contrast', 'float', 0, 'Appearance', { min: -1, max: 1, step: 0.02 }),
      p('Saturation', 'float', 0, 'Appearance', { min: -1, max: 1, step: 0.02 }),
      p('TintColor', 'Color3', [1, 1, 1], 'Appearance'),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'SunRaysEffect', icon: 'effect', group: 'Sky & Post Effects', desc: 'God rays from the sun. Put in Lighting.',
    props: [
      p('Intensity', 'float', 0.25, 'Appearance', { min: 0, max: 1, step: 0.01 }),
      p('Spread', 'float', 1, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'BlurEffect', icon: 'effect', group: 'Sky & Post Effects', desc: 'Blurs the whole screen (menus, pause screens). Put in Lighting or the Camera.',
    props: [p('Size', 'float', 24, 'Appearance', { min: 0, max: 56 }), p('Enabled', 'bool', true, 'Behavior')],
  },
  {
    name: 'DepthOfFieldEffect', icon: 'effect', group: 'Sky & Post Effects', desc: 'Blurs things far from (or very near) the camera focus. Put in Lighting.',
    props: [
      p('FarIntensity', 'float', 0.75, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('NearIntensity', 'float', 0.75, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('FocusDistance', 'float', 0.05, 'Appearance', { min: 0, max: 200 }),
      p('InFocusRadius', 'float', 10, 'Appearance', { min: 0, max: 50 }),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },


  // Attachments & constraints
  {
    name: 'Attachment', icon: 'attachment', group: 'Constraints',
    desc: 'A point on its parent part, offset from the part\'s center in the part\'s own space. Holds Beams, Trails, ParticleEmitters, lights and ProximityPrompts.',
    props: [
      p('Position', 'position', [0, 0, 0], 'Transform', { doc: 'Offset from the parent part\'s center, in the part\'s own axes (studs).' }),
      p('Orientation', 'orientation', [0, 0, 0], 'Transform', { doc: 'Rotation relative to the parent part, degrees.' }),
      p('Visible', 'bool', false, 'Appearance'),
    ],
  },
  {
    name: 'WeldConstraint', icon: 'weld', group: 'Constraints', desc: 'Glues Part0 and Part1 together so they move as one (use with unanchored parts).',
    props: [p('Part0', 'ref', null, 'Parts'), p('Part1', 'ref', null, 'Parts'), p('Enabled', 'bool', true, 'Behavior')],
  },

  // Characters & animation
  {
    name: 'Humanoid', icon: 'humanoid', group: 'Characters',
    desc: 'Makes a Model a character (health, walking, name tag). The Model needs a part named HumanoidRootPart and a Head; for NPCs, building the rig in a script with Players:CreateHumanoidModelFromDescription is easiest.',
    props: [
      p('DisplayName', 'string', '', 'Data'),
      p('Health', 'float', 100, 'Data', { min: 0 }),
      p('MaxHealth', 'float', 100, 'Data', { min: 0 }),
      p('WalkSpeed', 'float', 16, 'Movement', { min: 0 }),
      p('JumpPower', 'float', 50, 'Movement', { min: 0 }),
      p('UseJumpPower', 'bool', true, 'Movement', { hidden: true }),
      p('HipHeight', 'float', 0, 'Movement', { min: 0 }),
      p('AutoRotate', 'bool', true, 'Movement'),
      p('DisplayDistanceType', 'enum', 'Viewer', 'Data', { enum: 'HumanoidDisplayDistanceType' }),
      p('RigType', 'enum', 'R15', 'Data', { enum: 'HumanoidRigType' }),
    ],
  },
  { name: 'AnimationController', icon: 'anim', group: 'Characters', desc: 'Plays animations on a rig that has no Humanoid. Put an Animator inside it.', props: [] },
  { name: 'Animator', icon: 'anim', group: 'Characters', desc: 'Loads and plays animations. Lives inside a Humanoid or AnimationController.', props: [] },
  {
    name: 'Animation', icon: 'anim', group: 'Characters', desc: 'An animation asset to load with Animator:LoadAnimation().',
    props: [p('AnimationId', 'content', '', 'Data', { doc: 'rbxassetid://… of an animation you own or one of Roblox\'s' })],
  },

  // Interaction
  {
    name: 'ProximityPrompt', icon: 'prompt', group: 'Interaction', desc: '"Press E" prompt. Put inside a part or Attachment.',
    props: [
      p('ActionText', 'string', 'Interact', 'Data'),
      p('ObjectText', 'string', '', 'Data'),
      p('KeyboardKeyCode', 'enum', 'E', 'Data', { enum: 'KeyCode' }),
      p('HoldDuration', 'float', 0, 'Behavior', { min: 0, step: 0.1 }),
      p('MaxActivationDistance', 'float', 10, 'Behavior', { min: 0 }),
      p('RequiresLineOfSight', 'bool', true, 'Behavior'),
      p('Enabled', 'bool', true, 'Behavior'),
    ],
  },
  {
    name: 'ClickDetector', icon: 'click', group: 'Interaction', desc: 'Makes its parent part clickable.',
    props: [p('MaxActivationDistance', 'float', 32, 'Behavior', { min: 0 })],
  },

  // GUI
  {
    name: 'ScreenGui', icon: 'screengui', group: 'GUI', desc: '2D UI on the player\'s screen. Put in StarterGui.',
    props: [
      p('Enabled', 'bool', true, 'Behavior'),
      p('ResetOnSpawn', 'bool', false, 'Behavior'),
      p('IgnoreGuiInset', 'bool', false, 'Behavior'),
      p('DisplayOrder', 'int', 0, 'Behavior'),
      p('ZIndexBehavior', 'enum', 'Sibling', 'Behavior', { enum: 'ZIndexBehavior' }),
    ],
  },
  {
    name: 'BillboardGui', icon: 'billboard', group: 'GUI', desc: 'UI floating in 3D above its parent part (name tags, health bars).',
    props: [
      p('Size', 'UDim2', [0, 200, 0, 50], 'Layout'),
      p('StudsOffset', 'Vector3', [0, 2, 0], 'Layout'),
      p('AlwaysOnTop', 'bool', false, 'Behavior'),
      p('MaxDistance', 'float', 100, 'Behavior', { min: 0 }),
      p('Enabled', 'bool', true, 'Behavior'),
      p('ResetOnSpawn', 'bool', false, 'Behavior'),
    ],
  },
  {
    name: 'SurfaceGui', icon: 'billboard', group: 'GUI', desc: 'UI drawn on a face of its parent part.',
    props: [
      p('Face', 'enum', 'Front', 'Layout', { enum: 'NormalId' }),
      p('PixelsPerStud', 'float', 50, 'Layout', { min: 1 }),
      p('AlwaysOnTop', 'bool', false, 'Behavior'),
      p('Enabled', 'bool', true, 'Behavior'),
      p('ResetOnSpawn', 'bool', false, 'Behavior'),
    ],
  },
  { name: 'GuiObject', icon: 'frame', group: '', desc: '', abstract: true, props: GUIOBJECT_PROPS },
  { name: 'Frame', base: 'GuiObject', icon: 'frame', group: 'GUI', desc: 'A rectangle container.', props: [] },
  {
    name: 'CanvasGroup', base: 'GuiObject', icon: 'frame', group: 'GUI', desc: 'A Frame whose whole contents fade and tint together (GroupTransparency) — great for fading menus.',
    props: [p('GroupTransparency', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.05 }), p('GroupColor3', 'Color3', [1, 1, 1], 'Appearance')],
  },
  {
    name: 'ScrollingFrame', base: 'GuiObject', icon: 'scroll', group: 'GUI', desc: 'A scrollable container.',
    props: [
      p('CanvasSize', 'UDim2', [0, 0, 2, 0], 'Scrolling'),
      p('AutomaticCanvasSize', 'enum', 'None', 'Scrolling', { enum: 'AutomaticSize' }),
      p('ScrollBarThickness', 'int', 12, 'Scrolling', { min: 0 }),
      p('ScrollingDirection', 'enum', 'XY', 'Scrolling', { enum: 'ScrollingDirection' }),
      p('ScrollingEnabled', 'bool', true, 'Scrolling'),
    ],
  },
  { name: 'TextLabel', base: 'GuiObject', icon: 'text', group: 'GUI', desc: 'Displays text.', props: TEXT_PROPS },
  {
    name: 'TextButton', base: 'GuiObject', icon: 'button', group: 'GUI', desc: 'A clickable button with text. Use .Activated in a LocalScript.',
    props: [...TEXT_PROPS.map((d) => (d.name === 'Text' ? { ...d, def: 'Button' } : d)), p('AutoButtonColor', 'bool', true, 'Behavior')],
  },
  {
    name: 'TextBox', base: 'GuiObject', icon: 'textbox', group: 'GUI', desc: 'Text input.',
    props: [
      ...TEXT_PROPS.map((d) => (d.name === 'Text' ? { ...d, def: '' } : d)),
      p('PlaceholderText', 'string', 'Type here...', 'Text'),
      p('ClearTextOnFocus', 'bool', true, 'Behavior'),
    ],
  },
  { name: 'ImageLabel', base: 'GuiObject', icon: 'image', group: 'GUI', desc: 'Displays an image.', props: IMAGE_PROPS },
  {
    name: 'ImageButton', base: 'GuiObject', icon: 'image', group: 'GUI', desc: 'A clickable image.',
    props: [...IMAGE_PROPS, p('AutoButtonColor', 'bool', true, 'Behavior')],
  },
  {
    name: 'UICorner', icon: 'uimod', group: 'GUI Modifiers', desc: 'Rounds the corners of its parent.',
    props: [p('CornerRadius', 'UDim', [0, 8], 'Appearance')],
  },
  {
    name: 'UIStroke', icon: 'uimod', group: 'GUI Modifiers', desc: 'Outline around its parent (or its text).',
    props: [
      p('Color', 'Color3', [0, 0, 0], 'Appearance'),
      p('Thickness', 'float', 2, 'Appearance', { min: 0 }),
      p('Transparency', 'float', 0, 'Appearance', { min: 0, max: 1, step: 0.05 }),
      p('ApplyStrokeMode', 'enum', 'Contextual', 'Appearance', { enum: 'ApplyStrokeMode' }),
    ],
  },
  {
    name: 'UIGradient', icon: 'uimod', group: 'GUI Modifiers', desc: 'Gradient over its parent (white base colors look best).',
    props: [
      p('Color', 'ColorSequence', [1, 1, 1, 0.6, 0.6, 0.6], 'Appearance', { doc: '[startColor, endColor] or keypoints' }),
      p('Transparency', 'NumberSequence', 0, 'Appearance', { doc: 'Number or keypoints like [[0,0],[1,1]]' }),
      p('Rotation', 'float', 90, 'Appearance'),
      p('Offset', 'Vector2', [0, 0], 'Appearance', { doc: 'Slide the gradient (tween this for a shine sweep)' }),
    ],
  },
  {
    name: 'UIPadding', icon: 'uimod', group: 'GUI Modifiers', desc: 'Inner padding of its parent.',
    props: [
      p('PaddingTop', 'UDim', [0, 8], 'Layout'),
      p('PaddingBottom', 'UDim', [0, 8], 'Layout'),
      p('PaddingLeft', 'UDim', [0, 8], 'Layout'),
      p('PaddingRight', 'UDim', [0, 8], 'Layout'),
    ],
  },
  {
    name: 'UIListLayout', icon: 'uimod', group: 'GUI Modifiers', desc: 'Arranges siblings in a row or column.',
    props: [
      p('FillDirection', 'enum', 'Vertical', 'Layout', { enum: 'FillDirection' }),
      p('Padding', 'UDim', [0, 8], 'Layout'),
      p('HorizontalAlignment', 'enum', 'Left', 'Layout', { enum: 'HorizontalAlignment' }),
      p('VerticalAlignment', 'enum', 'Top', 'Layout', { enum: 'VerticalAlignment' }),
      p('SortOrder', 'enum', 'LayoutOrder', 'Layout', { enum: 'SortOrder' }),
    ],
  },
  {
    name: 'UIGridLayout', icon: 'uimod', group: 'GUI Modifiers', desc: 'Arranges siblings in a grid.',
    props: [
      p('CellSize', 'UDim2', [0, 100, 0, 100], 'Layout'),
      p('CellPadding', 'UDim2', [0, 8, 0, 8], 'Layout'),
      p('HorizontalAlignment', 'enum', 'Left', 'Layout', { enum: 'HorizontalAlignment' }),
      p('VerticalAlignment', 'enum', 'Top', 'Layout', { enum: 'VerticalAlignment' }),
      p('SortOrder', 'enum', 'LayoutOrder', 'Layout', { enum: 'SortOrder' }),
    ],
  },
  {
    name: 'UIAspectRatioConstraint', icon: 'uimod', group: 'GUI Modifiers', desc: 'Keeps its parent at a width/height ratio.',
    props: [p('AspectRatio', 'float', 1, 'Layout', { min: 0.01 })],
  },
  { name: 'UIScale', icon: 'uimod', group: 'GUI Modifiers', desc: 'Scales its parent.', props: [p('Scale', 'float', 1, 'Layout', { min: 0 })] },
  {
    name: 'UITextSizeConstraint', icon: 'uimod', group: 'GUI Modifiers', desc: 'Limits how big or small TextScaled text gets.',
    props: [p('MaxTextSize', 'int', 100, 'Layout', { min: 1, max: 100 }), p('MinTextSize', 'int', 1, 'Layout', { min: 1, max: 100 })],
  },
];

export const CLASSES: Record<string, ClassDef> = Object.fromEntries(CLASS_LIST.map((c) => [c.name, c]));

const propCache = new Map<string, PropDef[]>();

/** All properties of a class, including inherited ones (excluding Name). */
export function classProps(cls: string): PropDef[] {
  const cached = propCache.get(cls);
  if (cached) return cached;
  const def = CLASSES[cls];
  const out: PropDef[] = [];
  if (def) {
    if (def.base) out.push(...classProps(def.base));
    for (const pd of def.props) {
      const i = out.findIndex((o) => o.name === pd.name);
      if (i >= 0) out[i] = pd;
      else out.push(pd);
    }
  }
  propCache.set(cls, out);
  return out;
}

export function propDef(cls: string, name: string): PropDef | undefined {
  return classProps(cls).find((d) => d.name === name);
}

export function isA(cls: string, base: string): boolean {
  let c: string | undefined = cls;
  while (c) {
    if (c === base) return true;
    c = CLASSES[c]?.base;
  }
  return false;
}

export const isPart = (cls: string) => isA(cls, 'BasePart');
export const isGui = (cls: string) => isA(cls, 'GuiObject');
export const isScript = (cls: string) => cls === 'Script' || cls === 'LocalScript' || cls === 'ModuleScript';
export const isService = (cls: string) => !!CLASSES[cls]?.service;

export function defaultProps(cls: string): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const d of classProps(cls)) out[d.name] = structuredCloneValue(d.def);
  return out;
}

function structuredCloneValue(v: PropValue): PropValue {
  return Array.isArray(v) ? (JSON.parse(JSON.stringify(v)) as number[]) : v;
}

/** Classes that can be inserted from the Insert menu / AI, grouped. */
export function insertableGroups(): { group: string; classes: ClassDef[] }[] {
  const groups = new Map<string, ClassDef[]>();
  for (const c of CLASS_LIST) {
    if (c.service || c.abstract || c.noInsert || !c.group) continue;
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group)!.push(c);
  }
  return [...groups].map(([group, classes]) => ({ group, classes }));
}

export const SERVICE_ORDER = [
  'Workspace', 'Players', 'Lighting', 'ReplicatedFirst', 'ReplicatedStorage', 'ServerScriptService',
  'ServerStorage', 'StarterGui', 'StarterPack', 'StarterPlayer', 'Teams', 'SoundService',
];

/** Short reference of supported classes and props, for the AI system prompt. */
export function classReference(): string {
  const lines: string[] = [];
  for (const c of CLASS_LIST) {
    if (c.abstract || c.name === 'DataModel') continue;
    const own = c.props.filter((d) => !d.hidden).map((d) => {
      let t: string = d.type;
      if (d.type === 'enum' || d.type === 'font') t = Object.keys(ENUMS[d.enum!]).slice(0, 12).join('|');
      if (d.type === 'position') t = 'Vector3';
      if (d.type === 'orientation') t = 'Vector3 degrees';
      return `${d.name}:${t}`;
    });
    const base = c.base ? ` (inherits ${c.base})` : '';
    lines.push(`- ${c.name}${base}${c.service ? ' [service]' : ''}: ${c.desc}${own.length ? ' Props: ' + own.join(', ') : ''}`);
  }
  return lines.join('\n');
}
