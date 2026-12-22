// The things the Blender test page can make. Each is a Blender Python script, using the few helpers below.

const HELPERS = `
import bpy, math
from mathutils import Vector, noise

def step(words): print('@@STEP ' + words, flush=True)

def paint(name, hexed, rough=.55, metal=0, glow=0):
    c = [int(hexed[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    c = [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c] + [1]
    m = bpy.data.materials.new(name); m.use_nodes = True
    s = m.node_tree.nodes['Principled BSDF'].inputs
    s['Base Color'].default_value = c; s['Roughness'].default_value = rough; s['Metallic'].default_value = metal
    if glow: s['Emission Color'].default_value = c; s['Emission Strength'].default_value = glow
    return m

def keep(name, mat, soft=0, seg=3, smooth=True):
    o = bpy.context.object; o.name = name
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if mat: o.data.materials.append(mat)
    if soft: b = o.modifiers.new('soft', 'BEVEL'); b.width = soft; b.segments = seg; b.limit_method = 'ANGLE'
    if smooth: bpy.ops.object.shade_smooth_by_angle(angle=math.radians(40))
    return o

def box(name, size, at, mat, soft=.08, seg=3, turn=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at, rotation=turn); bpy.context.object.scale = size
    return keep(name, mat, soft, seg)

def tube(name, r, deep, at, mat, sides=28, turn=(0, 0, 0), top=None, soft=0):
    bpy.ops.mesh.primitive_cone_add(vertices=sides, radius1=r, radius2=r if top is None else top, depth=deep, location=at, rotation=turn)
    return keep(name, mat, soft)

def shape(name, points, faces, mat, soft=0):
    m = bpy.data.meshes.new(name); m.from_pydata(points, [], faces); m.update()
    o = bpy.data.objects.new(name, m); bpy.context.collection.objects.link(o); bpy.context.view_layer.objects.active = o
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True); return keep(name, mat, soft, smooth=False)

def cut(target, tool):
    b = target.modifiers.new('cut', 'BOOLEAN'); b.object = tool; b.operation = 'DIFFERENCE'; b.solver = 'EXACT'
    tool['tool'] = 1; tool.hide_render = True

def save():
    step('Packing it up')
    bpy.ops.object.select_all(action='DESELECT')
    for o in bpy.data.objects:
        if not o.get('tool'): o.select_set(True)
    bpy.ops.export_scene.gltf(filepath='/out/model.glb', use_selection=True, export_apply=True)

SIDE = (math.pi / 2, 0, 0)
`;

const CAR = `
red = paint('Paint', 'e5322d', .25, .1); dark = paint('Trim', '1d2027', .5); glass = paint('Glass', '9fd3ee', .08, .2)
tyre = paint('Tyre', '17181b', .85); rim = paint('Rim', 'd6dae2', .25, .8); lamp = paint('Headlight', 'fff3c4', .2, 0, 1.2); tail = paint('Tail light', 'ff3b30', .3, 0, .8)
step('Shaping the body')
body = box('Body', (4.6, 2.05, .72), (0, 0, .92), red, .2, 5)
nose = box('Hood', (1.5, 1.75, .16), (1.42, 0, 1.3), red, .07, 4)
box('Cabin', (2.15, 1.72, .74), (-.35, 0, 1.6), glass, .26, 5); box('Roof', (1.5, 1.6, .16), (-.35, 0, 1.96), red, .07, 4)
for x in (-1.12, .42):
    for y in (-.8, .8): box('Pillar', (.12, .1, .72), (x, y, 1.6), red, .03, 2, (0, .32 if x < 0 else -.32, 0))
step('Cutting the wheel arches')
for x in (-1.42, 1.42): cut(body, tube('Arch', .62, 3, (x, 0, .56), None, 32, SIDE))
step('Fitting the wheels')
for x in (-1.42, 1.42):
    for y in (-.92, .92):
        s = 1 if y > 0 else -1
        tube('Tyre', .5, .36, (x, y, .5), tyre, 32, SIDE, soft=.07); tube('Rim', .31, .05, (x, y + s * .18, .5), rim, 24, SIDE, soft=.02); tube('Hub', .08, .07, (x, y + s * .2, .5), dark, 12, SIDE)
        for i in range(5):
            a = i * math.tau / 5; box('Spoke', (.24, .05, .06), (x + math.cos(a) * .17, y + s * .2, .5 + math.sin(a) * .17), dark, .015, 1, (0, -a, 0))
step('Adding lights and bumpers')
box('Front bumper', (.22, 1.9, .24), (2.28, 0, .66), dark, .08); box('Back bumper', (.22, 1.9, .24), (-2.28, 0, .66), dark, .08); box('Grille', (.08, .9, .2), (2.3, 0, .98), dark, .03)
for y in (-.7, .7): tube('Headlight', .16, .1, (2.29, y, 1.02), lamp, 20, (0, math.pi / 2, 0), soft=.03); box('Tail light', (.08, .36, .14), (-2.3, y, 1.04), tail, .03)
box('Wing', (.42, 1.9, .07), (-2.05, 0, 1.62), dark, .03)
for y in (-.65, .65): box('Wing stand', (.14, .07, .36), (-2.02, y, 1.44), dark, .02)
save()
`;

const HOUSE = `
wall = paint('Walls', 'f3e2c4', .8); roof = paint('Roof', 'b8442f', .7); wood = paint('Wood', '7a4a2b', .7); trim = paint('Trim', 'ffffff', .6); glass = paint('Glass', '8fd0f2', .1, .1, .25)
stone = paint('Stone', '8d929c', .85); grass = paint('Grass', '62b24a', .9); leaf = paint('Bush', '3f8f3a', .9); gold = paint('Handle', 'e8b83a', .3, .7); door = paint('Door', '2f7fb8', .5)
step('Raising the walls')
box('Garden', (8.6, 7.6, .3), (0, 0, -.15), grass, .12); box('Base', (5.3, 4.3, .3), (0, 0, .12), stone, .06)
w = shape('Walls', [(-2.5, -2, .2), (2.5, -2, .2), (2.5, 2, .2), (-2.5, 2, .2), (-2.5, -2, 2.8), (2.5, -2, 2.8), (2.5, 2, 2.8), (-2.5, 2, 2.8), (-2.5, 0, 4.4), (2.5, 0, 4.4)],
  [(3, 2, 1, 0), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 9, 5), (3, 0, 4, 8, 7), (4, 5, 9, 8), (6, 7, 8, 9)], wall)
step('Cutting the door and windows')
cut(w, box('Door hole', (1.05, .5, 1.9), (0, -2, 1.2), None, 0)); box('Door', (.98, .1, 1.84), (0, -1.86, 1.18), door, .03); tube('Handle', .05, .1, (.34, -1.95, 1.15), gold, 12, SIDE)
for x in (-.58, .58): box('Door frame', (.12, .16, 2.02), (x, -2.02, 1.23), trim, .03)
box('Door top', (1.3, .16, .13), (0, -2.02, 2.24), trim, .03)
def window(x, y, z, side):
    turn = (0, 0, math.pi / 2 if side else 0); n = 1 if (x if side else y) > 0 else -1; f = lambda d, u, v=0: (x + n * d, y + u, z + v) if side else (x + u, y + n * d, z + v)
    cut(w, box('Window hole', (.95, .5, .95), (x, y, z), None, 0, turn=turn)); box('Glass', (.95, .06, .95), f(-.08, 0), glass, 0, turn=turn)
    for v in (-.52, .52): box('Frame', (1.2, .14, .12), f(.03, 0, v), trim, .03, 2, turn)
    for u in (-.54, .54): box('Frame', (.12, .14, 1.1), f(.03, u), trim, .03, 2, turn)
    box('Bar', (.06, .08, .95), f(0, 0), trim, 0, turn=turn); box('Bar', (.95, .08, .06), f(0, 0), trim, 0, turn=turn); box('Sill', (1.36, .3, .1), f(.1, 0, -.62), wood, .03, 2, turn)
for x in (-1.6, 1.6): window(x, -2, 1.55, 0)
for x in (-2.5, 2.5): window(x, 0, 1.55, 1)
step('Laying the roof')
a = math.atan2(1.6, 2)
for s in (-1, 1):
    for i in range(6):
        d = 2.95 - i * .5; box('Shingles', (5.9, .62, .12), (0, s * math.cos(a) * d, 4.47 - math.sin(a) * d + i * .012), roof, .035, 2, (-s * (a - .07), 0, 0))
box('Ridge', (6, .3, .16), (0, 0, 4.52), wood, .06); box('Chimney', (.7, .7, 1.7), (1.4, .9, 4.3), stone, .05); box('Chimney top', (.88, .88, .18), (1.4, .9, 5.18), wood, .05)
step('Planting the garden')
for i in range(3): tube('Step', .42 - i * .03, .1, (.12 * (-1) ** i, -2.55 - i * .62, .03), stone, 9, soft=.03)
for n, (x, y, r) in enumerate([(-2.1, -2.55, .42), (-1.45, -2.6, .33), (2.1, -2.55, .42), (1.45, -2.6, .33), (3.3, 1.2, .6), (-3.3, 1, .55)]):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=r, location=(x, y, r * .7)); o = keep('Bush', leaf)
    for v in o.data.vertices: v.co *= 1 + .28 * noise.noise(v.co * 4 / r * .6 + Vector((n * 9, 0, 0)))
save()
`;

const TREE = `
bark = paint('Bark', '7b5233', .9); greens = [paint('Leaves ' + str(i), h, .85) for i, h in enumerate(('58b947', '43a047', '7ccf57'))]; grass = paint('Grass', '62b24a', .9); red = paint('Apple', 'e33b32', .35); stone = paint('Stone', '8d929c', .85)
step('Growing the trunk')
def limb(name, pts, r0, r1, sides=3):
    c = bpy.data.curves.new(name, 'CURVE'); c.dimensions = '3D'; c.bevel_depth = 1; c.bevel_resolution = sides; c.resolution_u = 6
    s = c.splines.new('NURBS'); s.points.add(len(pts) - 1); s.use_endpoint_u = True; s.order_u = 3
    for i, p in enumerate(pts): s.points[i].co = (*p, 1); s.points[i].radius = r0 + (r1 - r0) * (i / (len(pts) - 1)) ** .7
    o = bpy.data.objects.new(name, c); bpy.context.collection.objects.link(o)
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True); bpy.context.view_layer.objects.active = o; bpy.ops.object.convert(target='MESH'); return keep(name, bark)
limb('Trunk', [(0, 0, -.1), (.05, 0, .7), (-.12, .08, 1.6), (.1, 0, 2.6), (0, 0, 3.6)], .5, .2, 5)
for a in range(6): t = a * math.tau / 6 + .3; limb('Root', [(math.cos(t) * .2, math.sin(t) * .2, .55), (math.cos(t) * .55, math.sin(t) * .55, .14), (math.cos(t) * 1.05, math.sin(t) * 1.05, -.04)], .2, .05)
ends = []
for i, (t, z, l) in enumerate([(.4, 1.9, 1.5), (2.5, 2.2, 1.6), (4.4, 2.0, 1.45), (5.6, 2.6, 1.2)]):
    e = (math.cos(t) * l, math.sin(t) * l, z + 1.25); ends.append(e); limb('Branch', [(0, 0, z), (math.cos(t) * l * .5, math.sin(t) * l * .5, z + .35), e], .19, .07)
step('Sculpting the leaves')
puffs = [(*ends[0], 1.05), (*ends[1], 1.15), (*ends[2], 1.05), (*ends[3], .95), (0, 0, 4.5, 1.45), (.5, -.6, 3.9, 1.05), (-.6, .3, 4, 1.1)]
for n, (x, y, z, r) in enumerate(puffs):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=r, location=(x, y, z)); o = keep('Leaves', greens[n % 3])
    for v in o.data.vertices:
        d = v.co.normalized(); v.co = d * r * (1 + .16 * noise.noise(d * 2.2 + Vector((n * 7, 0, 0))) + .1 * noise.noise(d * 6 + Vector((0, n * 7, 0)))); v.co.z *= .82
step('Hanging the apples')
for n, (x, y, z, r) in enumerate(puffs[:6]):
    for k in range(2):
        t = n * 1.7 + k * 2.4; p = (x + math.cos(t) * r * .82, y + math.sin(t) * r * .82, z - r * .42)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=.14, location=p); keep('Apple', red); tube('Stem', .015, .12, (p[0], p[1], p[2] + .17), bark, 6)
bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=2.7, depth=.35, location=(0, 0, -.17)); keep('Ground', grass, .14)
for n, (x, y, r) in enumerate([(1.7, -1.2, .3), (2.05, -.8, .18), (-1.8, -1.1, .24)]):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=r, location=(x, y, r * .4)); o = keep('Rock', stone, smooth=False)
    for v in o.data.vertices: v.co *= 1 + .35 * noise.noise(v.co * 5 + Vector((n * 5, 0, 0)))
save()
`;

export const MODELS = [
  { id: 'car', name: 'Car', script: CAR },
  { id: 'house', name: 'House', script: HOUSE },
  { id: 'tree', name: 'Tree', script: TREE },
] as const;

/** The whole job for Blender: helpers, the model, and a clear last word either way. */
export const job = (script: string): string =>
  [
    'import bpy, traceback',
    'bpy.ops.wm.read_factory_settings(use_empty=True)',
    `code = ${JSON.stringify(HELPERS + script)}`,
    'try:',
    "    exec(compile(code, 'model.py', 'exec'), {})",
    "    print('@@DONE', flush=True)",
    'except BaseException:',
    '    traceback.print_exc()',
    "    print('@@FAILED', flush=True)",
  ].join('\n');
