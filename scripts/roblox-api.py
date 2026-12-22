"""Makes client/src/game/api.json: Roblox's classes, properties, defaults, events, methods and enums.

Only needed when Roblox adds things. Facts come from two MIT-licensed packages:
  - rbx_reflection_database (crates.io): database.msgpack, turned into JSON first
  - @rbxts/types (npm): include/generated/None.d.ts, for event and method names

  python3 scripts/roblox-api.py db.json None.d.ts client/src/game/api.json
"""
import collections, json, re, sys

db, dts, out = sys.argv[1:4]
_, C, E = json.load(open(db))[:3]
ts = re.sub(r'/\*\*.*?\*/', '', open(dts).read(), flags=re.S)

# What a game's scripts use. (Their ancestors come along by themselves.)
KEEP = set("""
Accessory Actor AlignOrientation AlignPosition AngularVelocity Animation AnimationController AnimationTrack Animator ArcHandles Atmosphere Attachment
Backpack BadgeService BallSocketConstraint Beam BillboardGui BindableEvent BindableFunction BlockMesh BloomEffect BlurEffect BodyAngularVelocity
BodyColors BodyForce BodyGyro BodyPosition BodyThrust BodyVelocity Bone BoolValue BrickColorValue CFrameValue Camera CanvasGroup CharacterMesh Chat
ClickDetector Clouds CollectionService Color3Value ColorCorrectionEffect ColorGradingEffect Configuration ContentProvider ContextActionService
CornerWedgePart CylinderMesh CylindricalConstraint DataModel DataStore DataStoreKeyInfo DataStoreOptions DataStorePages DataStoreService
DataStoreSetOptions Debris Decal DepthOfFieldEffect Dialog DialogChoice DragDetector EditableImage EditableMesh Explosion Fire Folder ForceField Frame
GamePassService GlobalDataStore GroupService GuiService Handles HapticService Hat Highlight HingeConstraint HttpService Humanoid HumanoidDescription
IKControl ImageButton ImageLabel InputObject InsertService IntValue IntersectOperation JointsService Keyframe KeyframeSequence KeyframeSequenceProvider
LineForce LinearVelocity LocalScript LocalizationService LogService Lighting ManualWeld MarketplaceService MaterialService MemoryStoreService MeshPart
MessagingService Model ModuleScript Motor Motor6D Mouse NegateOperation NoCollisionConstraint NumberValue ObjectValue OrderedDataStore Pages Pants
Part ParticleEmitter Path PathfindingLink PathfindingModifier PathfindingService PhysicsService PlaneConstraint Player PlayerGui PlayerMouse
PlayerScripts Players PointLight PolicyService Pose PrismaticConstraint ProximityPrompt ProximityPromptService RayValue RemoteEvent RemoteFunction
ReplicatedFirst ReplicatedStorage RigidConstraint RocketPropulsion RodConstraint RopeConstraint RunService ScreenGui Script ScrollingFrame Seat
SelectionBox SelectionSphere ServerScriptService ServerStorage Shirt ShirtGraphic Sky Smoke SocialService Sound SoundGroup SoundService Sparkles
SpawnLocation SpecialMesh SpotLight SpringConstraint StarterCharacterScripts StarterGear StarterGui StarterPack StarterPlayer StarterPlayerScripts Stats
StringValue SunRaysEffect SurfaceAppearance SurfaceGui SurfaceLight Team Teams TeleportOptions TeleportService Terrain TestService TextBox TextButton
TextChannel TextChatCommand TextChatMessage TextChatService TextFilterResult TextLabel TextService TextSource Texture Tool Torque TorsionSpringConstraint
TouchTransmitter Trail TrussPart Tween TweenService UIAspectRatioConstraint UICorner UIDragDetector UIFlexItem UIGradient UIGridLayout UIListLayout
UIPadding UIPageLayout UIScale UIShadow UISizeConstraint UIStroke UITableLayout UITextSizeConstraint UnionOperation UniversalConstraint
UnreliableRemoteEvent UserGameSettings UserInputService UserService UserSettings VRService Vector3Value VectorForce VehicleSeat VideoFrame ViewportFrame
VoiceChatService WedgePart Weld WeldConstraint Workspace WorldModel
""".split())

decl = {}
for m in re.finditer(r'interface (\w+) extends (\w+)[^{]*\{(.*?)\n\}', ts, re.S):
    decl[m[1]] = m[3]

NUM = {'Float32', 'Float64', 'Int32', 'Int64'}
TYPE = {'Bool': 'b', 'String': 's', 'ContentId': 's', 'Content': 's', 'Vector3': 'v3', 'Vector2': 'v2', 'Color3': 'c3', 'Color3uint8': 'c3', 'UDim2': 'u2', 'UDim': 'u1', 'CFrame': 'cf', 'OptionalCFrame': 'cf', 'NumberRange': 'nr', 'NumberSequence': 'ns', 'ColorSequence': 'cs', 'Ref': 'r', 'Font': 'f', 'Rect': 'rc', 'BrickColor': 'bc', 'PhysicalProperties': 'pp', 'Faces': 'fc', 'Axes': 'ax'}

def kind(t):
    if 'Enum' in t:
        return 'e' + t['Enum']
    v = t.get('Value')
    if v in NUM:
        return 'n'
    return TYPE.get(v)

def num(x):
    if isinstance(x, str):
        return {'inf': 1e999, '-inf': -1e999}.get(x, 0)
    if x != x or abs(x) > 1e30:
        return 9e99 if x > 0 else -9e99
    r = float('%.6g' % x)
    return int(r) if r == int(r) else r

def flat(v):
    if isinstance(v, (list, tuple)):
        return [y for x in v for y in (flat(x) if isinstance(x, (list, tuple, dict)) else [num(x)])]
    if isinstance(v, dict):
        return [y for x in v.values() for y in (flat(x) if isinstance(x, (list, tuple, dict)) else [num(x) if not isinstance(x, str) else x])]
    return [num(v)]

ENUM_BY = {n: {v: k for k, v in e[1].items()} for n, e in E.items()}

def default(k, v):
    if v is None:
        return None
    (t, x), = v.items()
    if k == 'b':
        return bool(x)
    if k == 's':
        return x if isinstance(x, str) else ''
    if k[0] == 'e':
        return ENUM_BY.get(k[1:], {}).get(x) if isinstance(x, int) else None
    if k == 'n':
        return num(x)
    if k == 'c3':
        f = flat(x)
        return [num(a / 255) for a in f] if t == 'Color3uint8' else f
    if k in ('v3', 'v2', 'u2', 'u1', 'cf', 'nr', 'rc'):
        return flat(x) if x is not None else None
    if k == 'bc':
        return x if isinstance(x, int) else None
    if k == 'f':
        return x['family'].split('/')[-1].replace('.json', '') if isinstance(x, dict) and 'family' in x else None
    if k in ('ns', 'cs'):
        return flat(x)
    return None

print('unknown:', sorted(KEEP - set(C)))
keep = {}
for n, c in C.items():
    if n not in KEEP:
        continue
    keep[n] = c
# Every ancestor has to be there too.
for n in list(keep):
    s = C[n][2]
    while s and s in C and s not in keep:
        keep[s] = C[s]
        s = C[s][2]

# Defaults the database doesn't know, where "false" or 0 would be wrong.
FIX = {
    ('WeldConstraint', 'Enabled'): True, ('Team', 'AutoColorCharacters'): True, ('TextSource', 'CanSend'): True,
    ('Player', 'Neutral'): True, ('Player', 'AutoJumpEnabled'): True, ('Player', 'DevEnableMouseLock'): True, ('Player', 'CanLoadCharacterAppearance'): True,
    ('UserInputService', 'MouseIconEnabled'): True, ('UserInputService', 'MouseDeltaSensitivity'): 1,
    ('GuiService', 'TouchControlsEnabled'): True, ('GuiService', 'AutoSelectGuiEnabled'): True, ('GuiService', 'GuiNavigationEnabled'): True,
}
ZERO = {'b': False, 's': '', 'n': 0, 'v3': [0, 0, 0], 'v2': [0, 0], 'c3': [0, 0, 0], 'u2': [0, 0, 0, 0], 'u1': [0, 0], 'cf': [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]}
kids = collections.defaultdict(list)
for n, c in keep.items():
    kids[c[2]].append(n)

def leaves(n):
    yield n
    for k in kids[n]:
        yield from leaves(k)

classes = {}
declared = {}
for n, c in keep.items():
    props = {}
    for p, (_, access, t, tags, k) in sorted(c[3].items()):
        if access == 'None' or ('Hidden' in tags and 'Deprecated' in tags):
            continue
        code = kind(t)
        if not code:
            continue
        # The commonest default among the classes that have it.
        seen = collections.Counter()
        for l in leaves(n):
            if p in keep[l][4]:
                seen[json.dumps(default(code, keep[l][4][p]))] += 1
        d = json.loads(seen.most_common(1)[0][0]) if seen else FIX.get((n, p))
        props[p] = [('-' if access == 'Read' or 'ReadOnly' in tags else '') + code] + ([] if d is None or d == ZERO.get(code) else [d])
        declared[(n, p)] = d if d is not None else ZERO.get(code)
    body = decl.get(n, '')
    events = re.findall(r'readonly (\w+): RBXScriptSignal', body)
    methods = re.findall(r'^\s+(\w+)(?:<[^>]*>)?\(this: ', body, re.M)
    flags = ('s' if 'Service' in c[1] else '') + ('n' if 'NotCreatable' in c[1] else '')
    classes[n] = [c[2] or '', flags, props, ' '.join(sorted(set(events))), ' '.join(sorted(set(methods)))]

# Defaults that differ from what the class would inherit.
for n in classes:
    over = {}
    a = classes[n][0]
    while a:
        for p, spec in classes[a][2].items():
            if p in keep[n][4] and p not in over:
                code = spec[0].lstrip('-')
                d = default(code, keep[n][4][p])
                if d is None:
                    continue
                # What it inherits: the nearest ancestor's own override, else the declared default.
                b = classes[n][0]
                inherit = declared[(a, p)]
                while b and b != a:
                    o = classes[b][5] if len(classes[b]) > 5 else {}
                    if p in o:
                        inherit = o[p]
                        break
                    b = classes[b][0]
                if d != inherit:
                    over[p] = d
        a = classes[a][0]
    if over:
        classes[n].append(over)

used = {s[0].lstrip('-')[1:] for c in classes.values() for s in c[2].values() if s[0].lstrip('-').startswith('e')}
SCRIPT = {'Technology', 'AssetFetchStatus', 'ProximityPromptInputType', 'EasingStyle', 'EasingDirection', 'KeyCode', 'UserInputType', 'UserInputState', 'HumanoidStateType', 'RaycastFilterType', 'PathStatus', 'PathWaypointAction', 'PlaybackState', 'TweenStatus', 'RenderPriority', 'ThumbnailType', 'ThumbnailSize', 'ProductPurchaseDecision', 'MembershipType', 'CoreGuiType', 'AnimationPriority', 'ContextActionResult', 'ContextActionPriority', 'NormalId', 'Axis', 'Font', 'FontWeight', 'FontStyle', 'Material', 'PartType', 'TeleportState', 'TeleportResult', 'ChatColor', 'HttpContentType', 'BodyPart', 'BodyPartR15', 'Limb', 'AccessoryType', 'InfoType', 'CreatorType', 'DeviceType', 'Platform', 'MouseBehavior', 'SwipeDirection', 'ButtonStyle', 'ChatVersion', 'TextChannel', 'ActuatorType', 'ExplosionType', 'JointCreationMode', 'SortDirection', 'LogEventType', 'MessageType', 'ParticleOrientation', 'TextTruncate', 'AspectType', 'DominantAxis', 'TweenStyle', 'AssetType', 'AvatarItemType', 'ReverbType', 'RollOffMode', 'CameraMode', 'CameraType', 'DevComputerMovementMode', 'DevTouchMovementMode', 'DevComputerCameraMovementMode', 'DevTouchCameraMovementMode', 'GuiState', 'DataStoreRequestType', 'CompressionAlgorithm', 'HashAlgorithm', 'SecurityCapability', 'RotationOrder', 'KeyInterpolationMode', 'ScreenInsets', 'SafeAreaCompatibility', 'HttpRequestType', 'PurchaseInfoType', 'InfoType', 'CurrencyType', 'VirtualInputMode', 'UserCFrame', 'HapticEffectType', 'MouseButton', 'FriendStatus', 'ConnectionError', 'PlayerActions', 'PlayerExitReason', 'AnimatorRetargetingMode'}
enums = {}
for n in sorted((used | SCRIPT) & set(E)):
    items = sorted(E[n][1].items(), key=lambda kv: (kv[1], kv[0]))
    enums[n] = ' '.join(k if v == i else f'{k}={v}' for i, (k, v) in enumerate(items))

json.dump({'classes': classes, 'enums': enums}, open(out, 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(classes), 'classes', len(enums), 'enums')
