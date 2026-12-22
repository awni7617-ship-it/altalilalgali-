# Zest Studio's Play-mode characters, built in Blender.
#
# Makes a blocky R15-style body (15 parts on a 15-bone rig, 1 Blender unit = 1 stud), the
# accessories your avatar and the AI team wear (hats, hair, tools, jetpacks), and every
# animation they play, then exports it all as one binary glTF file for the game to load.
#
#   pip install bpy            # Blender as a Python module (Python 3.13)
#   python blender/characters.py
#
# Conventions the game relies on (client/src/play/rig.ts):
# - The character faces Blender +Y (glTF -Z, three.js forward), feet at the origin, about 5.2 tall.
# - Body part meshes are named Body_<bone> (Body_Head, Body_UpperTorso, ...) and use a material
#   named after the bone, so the game can color each part (skin, shirt, pants).
# - Accessories are named Acc_<Name> and use materials Acc_Main (tinted per character), Acc_Dark,
#   Acc_Metal, Acc_Glow, Acc_Hair, Acc_Light, Acc_Gold, Acc_Wood and Acc_Paint.
# - Empties mark where effects come from: Tip_<Tool> (beams, sparkles) and Flame_L / Flame_R.
# - Every bone rests pointing up with no roll, so a pose's rotation (x, y, z) means:
#   x = pitch (a hanging limb swings forward; a part above its joint tilts back),
#   y = turn left, z = sideways (a right arm lifts outward; a left arm lifts outward with -z).

import math
import os
import sys

import bpy  # first: it sets up the paths for bmesh and mathutils
import bmesh
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '..', 'client', 'src', 'play', 'models', 'characters.glb'))
FPS = 30

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = FPS
COLL = scene.collection


# ---- materials ----------------------------------------------------------------------------------

def srgb(hexstr):
    h = hexstr.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def material(name, color, rough=0.5, metal=0.0, emit=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*srgb(color), 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if emit:
        bsdf.inputs['Emission Color'].default_value = (*srgb(color), 1)
        bsdf.inputs['Emission Strength'].default_value = emit
    return m


BODY_COLORS = {
    'Head': '#f5cd9b', 'UpperTorso': '#2f7de1', 'LowerTorso': '#2b2f3a',
    'LeftUpperArm': '#2f7de1', 'LeftLowerArm': '#f5cd9b', 'LeftHand': '#f5cd9b',
    'RightUpperArm': '#2f7de1', 'RightLowerArm': '#f5cd9b', 'RightHand': '#f5cd9b',
    'LeftUpperLeg': '#2b2f3a', 'LeftLowerLeg': '#2b2f3a', 'LeftFoot': '#1d1f26',
    'RightUpperLeg': '#2b2f3a', 'RightLowerLeg': '#2b2f3a', 'RightFoot': '#1d1f26',
}
ACC = {
    'Acc_Main': material('Acc_Main', '#ffffff', 0.45),
    'Acc_Dark': material('Acc_Dark', '#2a2d36', 0.4, 0.2),
    'Acc_Metal': material('Acc_Metal', '#a4adb8', 0.3, 0.8),
    'Acc_Glow': material('Acc_Glow', '#fff4b0', 0.4, 0.0, 3.0),
    'Acc_Hair': material('Acc_Hair', '#3b2a20', 0.7),
    'Acc_Light': material('Acc_Light', '#f2f2ee', 0.6),
    'Acc_Gold': material('Acc_Gold', '#ffc83d', 0.25, 0.9),
    'Acc_Wood': material('Acc_Wood', '#9a6a3c', 0.7),
    'Acc_Paint': material('Acc_Paint', '#ff4fa0', 0.5),
}
FACE = material('Face', '#ffffff', 0.6)


# ---- geometry helpers ---------------------------------------------------------------------------

def new_object(name, bm, mat_list, smooth=False):
    me = bpy.data.meshes.new(name)
    if smooth:
        for f in bm.faces:
            f.smooth = True
    bm.to_mesh(me)
    bm.free()
    for m in mat_list:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    COLL.objects.link(ob)
    return ob


def add_box(bm, lo, hi, bevel=0.0, segs=1, mat=0, xform=None):
    """A box from corner lo to corner hi, optionally bevelled, into bm."""
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    size = Vector(hi) - Vector(lo)
    center = (Vector(hi) + Vector(lo)) / 2
    for v in tmp.verts:
        v.co = Vector((v.co.x * size.x, v.co.y * size.y, v.co.z * size.z))
    if bevel > 0:
        bmesh.ops.bevel(tmp, geom=tmp.edges[:], offset=min(bevel, min(size) * 0.45), segments=segs, affect='EDGES', profile=0.5, clamp_overlap=True)
    for v in tmp.verts:
        v.co = (xform @ v.co) if xform else v.co
        v.co += center
    merge(bm, tmp, mat)


def add_cyl(bm, r1, r2, depth, at, segs=16, mat=0, rot=None, cap=True):
    """A cylinder or cone along Z (bottom radius r1, top r2), centered at `at`."""
    tmp = bmesh.new()
    bmesh.ops.create_cone(tmp, cap_ends=cap, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    for v in tmp.verts:
        if rot:
            v.co = rot @ v.co
        v.co += Vector(at)
    merge(bm, tmp, mat)


def add_sphere(bm, r, at, scale=(1, 1, 1), segs=16, rings=10, mat=0, keep=None, rot=None):
    tmp = bmesh.new()
    bmesh.ops.create_uvsphere(tmp, u_segments=segs, v_segments=rings, radius=r)
    if keep:
        bmesh.ops.delete(tmp, geom=[v for v in tmp.verts if not keep(v.co)], context='VERTS')
    for v in tmp.verts:
        v.co = Vector((v.co.x * scale[0], v.co.y * scale[1], v.co.z * scale[2]))
        if rot:
            v.co = rot @ v.co
        v.co += Vector(at)
    merge(bm, tmp, mat)


def merge(bm, tmp, mat):
    for f in tmp.faces:
        f.material_index = mat
    me = bpy.data.meshes.new('tmp')
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def rx(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'X')


def ry(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'Y')


def rz(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'Z')


# ---- the rig ------------------------------------------------------------------------------------

# name: (parent, joint position)
BONES = {
    'Root': (None, (0, 0, 0)),
    'LowerTorso': ('Root', (0, 0, 2.2)),
    'UpperTorso': ('LowerTorso', (0, 0, 2.4)),
    'Head': ('UpperTorso', (0, 0, 4.0)),
    'LeftUpperArm': ('UpperTorso', (-1.5, 0, 3.85)),
    'LeftLowerArm': ('LeftUpperArm', (-1.5, 0, 3.0)),
    'LeftHand': ('LeftLowerArm', (-1.5, 0, 2.3)),
    'RightUpperArm': ('UpperTorso', (1.5, 0, 3.85)),
    'RightLowerArm': ('RightUpperArm', (1.5, 0, 3.0)),
    'RightHand': ('RightLowerArm', (1.5, 0, 2.3)),
    'LeftUpperLeg': ('LowerTorso', (-0.5, 0, 2.0)),
    'LeftLowerLeg': ('LeftUpperLeg', (-0.5, 0, 1.1)),
    'LeftFoot': ('LeftLowerLeg', (-0.5, 0, 0.3)),
    'RightUpperLeg': ('LowerTorso', (0.5, 0, 2.0)),
    'RightLowerLeg': ('RightUpperLeg', (0.5, 0, 1.1)),
    'RightFoot': ('RightLowerLeg', (0.5, 0, 0.3)),
}

arm_data = bpy.data.armatures.new('Rig')
rig = bpy.data.objects.new('Rig', arm_data)
COLL.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for name, (parent, at) in BONES.items():
    b = arm_data.edit_bones.new(name)
    b.head = at
    b.tail = (at[0], at[1], at[2] + 0.4)
    b.roll = 0
    if parent:
        b.parent = arm_data.edit_bones[parent]
        b.use_connect = False
bpy.ops.object.mode_set(mode='OBJECT')
for pb in rig.pose.bones:
    pb.rotation_mode = 'XYZ'


def attach(ob, bone):
    """Parent an object to a bone without moving it."""
    bpy.context.view_layer.update()
    world = ob.matrix_world.copy()
    ob.parent = rig
    ob.parent_type = 'BONE'
    ob.parent_bone = bone
    bpy.context.view_layer.update()
    ob.matrix_world = world


def empty(name, at, bone):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.2
    e.location = at
    COLL.objects.link(e)
    attach(e, bone)
    return e


# ---- the body -----------------------------------------------------------------------------------

PARTS = {
    'LowerTorso': ((-1, -0.5, 2.0), (1, 0.5, 2.42)),
    'UpperTorso': ((-1, -0.5, 2.4), (1, 0.5, 4.0)),
    'LeftUpperArm': ((-2, -0.5, 3.0), (-1, 0.5, 4.0)),
    'LeftLowerArm': ((-2, -0.5, 2.3), (-1, 0.5, 3.02)),
    'LeftHand': ((-1.97, -0.47, 2.0), (-1.03, 0.47, 2.32)),
    'RightUpperArm': ((1, -0.5, 3.0), (2, 0.5, 4.0)),
    'RightLowerArm': ((1, -0.5, 2.3), (2, 0.5, 3.02)),
    'RightHand': ((1.03, -0.47, 2.0), (1.97, 0.47, 2.32)),
    'LeftUpperLeg': ((-1, -0.5, 1.1), (0, 0.5, 2.02)),
    'LeftLowerLeg': ((-1, -0.5, 0.3), (0, 0.5, 1.12)),
    'LeftFoot': ((-0.98, -0.5, 0), (-0.02, 0.56, 0.32)),
    'RightUpperLeg': ((0, -0.5, 1.1), (1, 0.5, 2.02)),
    'RightLowerLeg': ((0, -0.5, 0.3), (1, 0.5, 1.12)),
    'RightFoot': ((0.02, -0.5, 0), (0.98, 0.56, 0.32)),
}
for name, (lo, hi) in PARTS.items():
    bm = bmesh.new()
    add_box(bm, lo, hi, bevel=0.06, segs=1)
    ob = new_object('Body_' + name, bm, [material(name, BODY_COLORS[name], 0.5)], smooth=False)
    attach(ob, name)

# The head: a rounded block, a little wider than deep, like a classic blocky head.
bm = bmesh.new()
add_box(bm, (-0.62, -0.6, 4.02), (0.62, 0.6, 5.22), bevel=0.3, segs=3)
head = new_object('Body_Head', bm, [material('Head', BODY_COLORS['Head'], 0.5)], smooth=True)
attach(head, 'Head')

# The face: a plane just in front of the head that the game paints a face texture on.
bm = bmesh.new()
uv = bm.loops.layers.uv.new('UVMap')
vs = [bm.verts.new(c) for c in ((-0.5, 0.605, 4.12), (0.5, 0.605, 4.12), (0.5, 0.605, 5.12), (-0.5, 0.605, 5.12))]
f = bm.faces.new(vs)
for loop, (u, v) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
    loop[uv].uv = (u, v)
face = new_object('Face', bm, [FACE])
attach(face, 'Head')


# ---- accessories --------------------------------------------------------------------------------

def accessory(name, bone, build, mats):
    bm = bmesh.new()
    build(bm)
    ob = new_object('Acc_' + name, bm, [ACC[m] for m in mats], smooth=True)
    attach(ob, bone)
    return ob


HEAD_TOP = 5.22


def cap(bm):
    add_box(bm, (-0.68, -0.68, 4.98), (0.68, 0.64, 5.45), bevel=0.22, segs=2)
    add_box(bm, (-0.55, 0.45, 4.97), (0.55, 1.28, 5.05), bevel=0.04, segs=1)
    add_box(bm, (-0.08, -0.08, 5.42), (0.08, 0.08, 5.5), bevel=0.02, mat=1)


def hard_hat(bm):
    # Wide enough to go over any of the hair styles.
    add_sphere(bm, 0.93, (0, 0, 4.98), scale=(1, 1.02, 0.74), segs=20, rings=12, keep=lambda c: c.z >= -0.01)
    add_cyl(bm, 1.12, 1.12, 0.08, (0, 0.08, 4.99), segs=24)
    add_sphere(bm, 1.0, (0, 0, 4.98), scale=(0.13, 1.0, 0.75), segs=20, rings=12, keep=lambda c: c.z >= -0.01)


def weld_mask(bm):
    add_box(bm, (-0.6, 0.62, 4.0), (0.6, 0.74, 4.98), bevel=0.05, segs=2)
    add_box(bm, (-0.66, 0.3, 4.1), (-0.58, 0.72, 4.98), bevel=0.03)
    add_box(bm, (0.58, 0.3, 4.1), (0.66, 0.72, 4.98), bevel=0.03)
    add_box(bm, (-0.4, 0.72, 4.52), (0.4, 0.78, 4.8), bevel=0.02, mat=1)


def wizard_hat(bm):
    add_cyl(bm, 1.05, 1.05, 0.06, (0, 0, 5.12), segs=28)
    add_cyl(bm, 0.64, 0.04, 1.7, (0, -0.1, 5.98), segs=20, rot=rx(-12))
    add_box(bm, (-0.16, 0.48, 5.5), (0.16, 0.56, 5.82), bevel=0.03, mat=1, xform=rz(45))


def headset(bm):
    for i in range(13):
        a = math.pi * i / 12
        x, z = -math.cos(a) * 0.7, 4.72 + math.sin(a) * 0.58
        add_box(bm, (x - 0.08, -0.08, z - 0.08), (x + 0.08, 0.08, z + 0.08))
    for s in (-1, 1):
        add_cyl(bm, 0.33, 0.33, 0.2, (s * 0.7, 0, 4.66), segs=12, rot=ry(90), mat=1)
    add_box(bm, (-0.74, 0.0, 4.3), (-0.66, 0.68, 4.38), bevel=0.02)
    add_sphere(bm, 0.09, (-0.62, 0.72, 4.34), segs=10, rings=6, mat=1)


def beret(bm):
    add_sphere(bm, 0.82, (0.1, -0.05, 5.2), scale=(1, 1, 0.32), segs=22, rings=10, rot=ry(-10))
    add_cyl(bm, 0.05, 0.05, 0.18, (0.12, -0.05, 5.5), segs=8)


def glasses(bm):
    for s in (-1, 1):
        x = s * 0.28
        add_box(bm, (x - 0.2, 0.6, 4.58), (x + 0.2, 0.66, 4.62))
        add_box(bm, (x - 0.2, 0.6, 4.86), (x + 0.2, 0.66, 4.9))
        add_box(bm, (x - 0.2, 0.6, 4.58), (x - 0.16, 0.66, 4.9))
        add_box(bm, (x + 0.16, 0.6, 4.58), (x + 0.2, 0.66, 4.9))
        add_box(bm, (s * 0.62, -0.1, 4.82), (s * 0.66, 0.64, 4.86))
    add_box(bm, (-0.09, 0.6, 4.78), (0.09, 0.66, 4.82))


def hair_short(bm):
    add_box(bm, (-0.67, -0.67, 4.95), (0.67, 0.6, 5.36), bevel=0.18, segs=2)
    add_box(bm, (-0.67, -0.67, 4.35), (0.67, -0.45, 5.0), bevel=0.1, segs=2)
    add_box(bm, (-0.67, -0.6, 4.6), (-0.58, 0.3, 5.0), bevel=0.03)
    add_box(bm, (0.58, -0.6, 4.6), (0.67, 0.3, 5.0), bevel=0.03)
    add_box(bm, (-0.6, 0.5, 4.92), (0.3, 0.68, 5.12), bevel=0.06, segs=2, xform=ry(8))


def hair_spiky(bm):
    add_box(bm, (-0.66, -0.66, 4.9), (0.66, 0.62, 5.3), bevel=0.15, segs=2)
    add_box(bm, (-0.66, -0.66, 4.4), (0.66, -0.46, 5.0), bevel=0.08)
    for x, y, tilt in ((-0.4, 0.3, -15), (0.05, 0.38, 5), (0.42, 0.2, 18), (-0.3, -0.25, -10), (0.3, -0.3, 12), (0, -0.05, 0)):
        add_cyl(bm, 0.26, 0.0, 0.6, (x, y, 5.5), segs=4, rot=ry(tilt))


def hair_long(bm):
    add_box(bm, (-0.68, -0.68, 4.95), (0.68, 0.6, 5.38), bevel=0.2, segs=2)
    add_box(bm, (-0.7, -0.7, 3.55), (0.7, -0.42, 5.05), bevel=0.15, segs=2)
    add_box(bm, (-0.72, -0.6, 3.9), (-0.58, 0.32, 5.0), bevel=0.05)
    add_box(bm, (0.58, -0.6, 3.9), (0.72, 0.32, 5.0), bevel=0.05)


def hair_bun(bm):
    add_box(bm, (-0.67, -0.67, 4.95), (0.67, 0.6, 5.34), bevel=0.18, segs=2)
    add_box(bm, (-0.67, -0.67, 4.4), (0.67, -0.46, 5.0), bevel=0.1, segs=2)
    add_sphere(bm, 0.36, (0, -0.35, 5.55), segs=14, rings=8)


def crown(bm):
    add_cyl(bm, 0.6, 0.6, 0.22, (0, 0, 5.3), segs=20)
    for i in range(6):
        a = math.tau * i / 6
        add_cyl(bm, 0.13, 0.0, 0.3, (math.sin(a) * 0.55, math.cos(a) * 0.55, 5.55), segs=4)
    add_sphere(bm, 0.08, (0, 0.6, 5.3), segs=8, rings=6, mat=1)


def beanie(bm):
    add_sphere(bm, 0.72, (0, 0, 4.98), scale=(1, 1, 0.85), segs=20, rings=12, keep=lambda c: c.z >= -0.01)
    add_cyl(bm, 0.74, 0.74, 0.24, (0, 0, 5.0), segs=24, mat=1)
    add_sphere(bm, 0.18, (0, 0, 5.62), segs=10, rings=6, mat=1)


def jetpack(bm):
    for s in (-1, 1):
        add_cyl(bm, 0.3, 0.3, 1.15, (s * 0.38, -0.86, 3.28), segs=16)
        add_sphere(bm, 0.3, (s * 0.38, -0.86, 3.85), segs=16, rings=8, keep=lambda c: c.z >= -0.01)
        add_cyl(bm, 0.18, 0.28, 0.28, (s * 0.38, -0.86, 2.58), segs=14, mat=1)
    add_box(bm, (-0.5, -0.72, 2.85), (0.5, -0.48, 3.75), bevel=0.06, segs=2, mat=2)
    add_box(bm, (-0.14, -0.9, 3.0), (0.14, -0.7, 3.6), bevel=0.04, mat=3)


def tool_frame(length):
    """Tools in the right hand point forward and down from the fist (so a swing lands)."""
    return Matrix.Translation((1.5, 0.05, 2.12)) @ rx(-50).to_4x4()


def place(bm_build, m):
    def build(bm):
        tmp = bmesh.new()
        bm_build(tmp)
        for v in tmp.verts:
            v.co = m @ v.co
        merge_into(bm, tmp)
    return build


def merge_into(bm, tmp):
    me = bpy.data.meshes.new('tmp')
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def hammer(bm):
    add_box(bm, (-0.07, -0.1, -0.07), (0.07, 1.25, 0.07), bevel=0.02, mat=2)
    add_box(bm, (-0.16, 1.05, -0.38), (0.16, 1.4, 0.3), bevel=0.05, segs=2, mat=1)


def wand(bm):
    add_cyl(bm, 0.05, 0.035, 1.3, (0, 0.55, 0), segs=8, rot=rx(-90), mat=1)
    add_sphere(bm, 0.13, (0, 1.24, 0), segs=12, rings=8, mat=2)


def brush(bm):
    add_cyl(bm, 0.055, 0.055, 1.0, (0, 0.45, 0), segs=8, rot=rx(-90), mat=1)
    add_box(bm, (-0.1, 0.92, -0.05), (0.1, 1.05, 0.05), mat=2)
    add_box(bm, (-0.13, 1.05, -0.07), (0.13, 1.35, 0.07), bevel=0.04, mat=3)


def drill(bm):
    add_box(bm, (-0.1, -0.12, -0.42), (0.1, 0.14, 0.2), bevel=0.04, mat=1)  # grip
    add_box(bm, (-0.17, -0.24, -0.66), (0.17, 0.3, -0.42), bevel=0.05)  # battery
    add_box(bm, (-0.2, -0.34, 0.14), (0.2, 0.62, 0.56), bevel=0.08, segs=2)
    add_cyl(bm, 0.17, 0.12, 0.24, (0, 0.74, 0.35), segs=12, rot=rx(-90), mat=1)
    add_cyl(bm, 0.05, 0.03, 0.6, (0, 1.12, 0.35), segs=8, rot=rx(-90), mat=2)


def torch(bm):
    add_cyl(bm, 0.09, 0.09, 0.62, (0, 0.12, 0), segs=10, rot=rx(-90))
    add_cyl(bm, 0.05, 0.05, 0.62, (0, 0.66, 0), segs=8, rot=rx(-90), mat=1)
    add_cyl(bm, 0.05, 0.08, 0.34, (0, 1.05, -0.1), segs=8, rot=rx(-125), mat=1)
    add_sphere(bm, 0.08, (0, 1.2, -0.2), segs=8, rings=6, mat=2)


def roller(bm):
    add_cyl(bm, 0.07, 0.07, 0.7, (0, 0.2, 0), segs=10, rot=rx(-90), mat=1)
    add_box(bm, (-0.03, 0.5, -0.03), (0.03, 0.86, 0.03), mat=2)
    add_box(bm, (-0.03, 0.82, -0.03), (0.62, 0.88, 0.03), mat=2)
    add_box(bm, (0.56, 0.82, -0.03), (0.62, 1.24, 0.03), mat=2)
    add_box(bm, (0.44, 1.18, -0.03), (0.62, 1.24, 0.03), mat=2)
    add_cyl(bm, 0.2, 0.2, 0.94, (0, 1.21, 0), segs=16, rot=ry(90), mat=3)


def crate(bm):
    # Held in front of the chest with both arms.
    lo, hi = Vector((-0.98, 0.95, 2.15)), Vector((0.98, 2.55, 3.75))
    add_box(bm, lo + Vector((0.08, 0.08, 0.08)), hi - Vector((0.08, 0.08, 0.08)), mat=1)
    t = 0.24
    for a in (0, 1):
        for b in (0, 1):
            x = (lo.x, lo.x + t) if a == 0 else (hi.x - t, hi.x)
            y = (lo.y, lo.y + t) if b == 0 else (hi.y - t, hi.y)
            z = (lo.z, lo.z + t) if b == 0 else (hi.z - t, hi.z)
            z2 = (lo.z, lo.z + t) if a == 0 else (hi.z - t, hi.z)
            add_box(bm, (x[0], y[0], lo.z), (x[1], y[1], hi.z), bevel=0.02)
            add_box(bm, (x[0], lo.y, z[0]), (x[1], hi.y, z[1]), bevel=0.02)
            add_box(bm, (lo.x, y[0], z2[0]), (hi.x, y[1], z2[1]), bevel=0.02)


def tablet(bm):
    m = Matrix.Translation((-0.85, 0.32, 2.06)) @ rx(-30).to_4x4()
    tmp = bmesh.new()
    add_box(tmp, (-0.62, -0.42, -0.04), (0.62, 0.42, 0.04), bevel=0.04, mat=0)
    add_box(tmp, (-0.54, -0.34, 0.03), (0.54, 0.34, 0.05), mat=1)
    for v in tmp.verts:
        v.co = m @ v.co
    merge_into(bm, tmp)


def clipboard(bm):
    m = Matrix.Translation((-1.0, 0.3, 2.06)) @ rx(-30).to_4x4()
    tmp = bmesh.new()
    add_box(tmp, (-0.42, -0.55, -0.03), (0.42, 0.55, 0.03), bevel=0.03, mat=0)
    add_box(tmp, (-0.36, -0.48, 0.02), (0.36, 0.42, 0.04), mat=1)
    add_box(tmp, (-0.14, 0.42, 0.0), (0.14, 0.58, 0.08), mat=2)
    for v in tmp.verts:
        v.co = m @ v.co
    merge_into(bm, tmp)


accessory('Cap', 'Head', cap, ['Acc_Main', 'Acc_Dark'])
accessory('HardHat', 'Head', hard_hat, ['Acc_Main'])
accessory('WizardHat', 'Head', wizard_hat, ['Acc_Main', 'Acc_Glow'])
accessory('Headset', 'Head', headset, ['Acc_Dark', 'Acc_Main'])
accessory('Beret', 'Head', beret, ['Acc_Main'])
accessory('Glasses', 'Head', glasses, ['Acc_Dark'])
accessory('HairShort', 'Head', hair_short, ['Acc_Hair'])
accessory('HairSpiky', 'Head', hair_spiky, ['Acc_Hair'])
accessory('HairLong', 'Head', hair_long, ['Acc_Hair'])
accessory('HairBun', 'Head', hair_bun, ['Acc_Hair'])
accessory('Crown', 'Head', crown, ['Acc_Gold', 'Acc_Main'])
accessory('Beanie', 'Head', beanie, ['Acc_Main', 'Acc_Light'])
accessory('Jetpack', 'UpperTorso', jetpack, ['Acc_Metal', 'Acc_Dark', 'Acc_Main', 'Acc_Glow'])
TOOL = tool_frame(1.3)
accessory('Hammer', 'RightHand', place(hammer, TOOL), ['Acc_Main', 'Acc_Metal', 'Acc_Wood'])
accessory('Wand', 'RightHand', place(wand, TOOL), ['Acc_Main', 'Acc_Dark', 'Acc_Glow'])
accessory('Brush', 'RightHand', place(brush, TOOL), ['Acc_Main', 'Acc_Wood', 'Acc_Metal', 'Acc_Paint'])
accessory('Drill', 'RightHand', place(drill, TOOL), ['Acc_Main', 'Acc_Dark', 'Acc_Metal'])
accessory('Torch', 'RightHand', place(torch, TOOL), ['Acc_Main', 'Acc_Metal', 'Acc_Glow'])
accessory('Roller', 'RightHand', place(roller, TOOL), ['Acc_Main', 'Acc_Wood', 'Acc_Metal', 'Acc_Paint'])
accessory('Crate', 'UpperTorso', crate, ['Acc_Wood', 'Acc_Main'])
accessory('Mask', 'Head', weld_mask, ['Acc_Dark', 'Acc_Glow'])
accessory('Tablet', 'LeftHand', tablet, ['Acc_Dark', 'Acc_Glow'])
accessory('Clipboard', 'LeftHand', clipboard, ['Acc_Wood', 'Acc_Light', 'Acc_Metal'])

# Where effects start.
empty('Tip_Hammer', TOOL @ Vector((0, 1.25, 0)), 'RightHand')
empty('Tip_Wand', TOOL @ Vector((0, 1.3, 0)), 'RightHand')
empty('Tip_Brush', TOOL @ Vector((0, 1.38, 0)), 'RightHand')
empty('Tip_Drill', TOOL @ Vector((0, 1.45, 0.35)), 'RightHand')
empty('Tip_Torch', TOOL @ Vector((0, 1.24, -0.26)), 'RightHand')
empty('Tip_Roller', TOOL @ Vector((0, 1.4, 0)), 'RightHand')
empty('Tip_Hand', (1.5, 0.1, 1.95), 'RightHand')
empty('Flame_L', (-0.38, -0.86, 2.4), 'UpperTorso')
empty('Flame_R', (0.38, -0.86, 2.4), 'UpperTorso')


# ---- animations ---------------------------------------------------------------------------------
# Each clip is a list of (frame, pose). A pose maps bone -> (x, y, z) rotation, and 'Lift' -> how
# far the whole body rises (studs), 'Shift' -> how far it moves to its right.

def clip(name, frames, loop=True):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    rig.animation_data_create()
    rig.animation_data.action = act
    bones = set()
    for _, pose in frames:
        bones.update(k for k in pose if k not in ('Lift', 'Shift'))
    for frame, pose in frames:
        for b in BONES:
            if b == 'Root':
                continue
            pb = rig.pose.bones[b]
            pb.rotation_euler = pose.get(b, (0, 0, 0))
            if b in bones or b in ('UpperTorso', 'Head'):
                pb.keyframe_insert('rotation_euler', frame=frame, group=b)
        root = rig.pose.bones['Root']
        # Root's local axes: x = right, y = up, z = back.
        root.location = (pose.get('Shift', 0), pose.get('Lift', 0), 0)
        root.keyframe_insert('location', frame=frame, group='Root')
    rig.animation_data.action = None
    return act


def mirror(pose):
    """The same pose with left and right swapped."""
    out = {}
    for k, v in pose.items():
        if k == 'Lift':
            out[k] = v
            continue
        if k == 'Shift':
            out[k] = -v
            continue
        other = k.replace('Left', 'TMP').replace('Right', 'Left').replace('TMP', 'Right')
        out[other] = (v[0], -v[1], -v[2])
    return out


def mix(*poses):
    out = {}
    for p in poses:
        out.update(p)
    return out


REST_ARMS = {'LeftUpperArm': (0, 0, -0.06), 'RightUpperArm': (0, 0, 0.06), 'LeftLowerArm': (0.08, 0, 0), 'RightLowerArm': (0.08, 0, 0)}
DANGLE = {'LeftUpperLeg': (0.08, 0, -0.04), 'RightUpperLeg': (-0.04, 0, 0.04), 'LeftLowerLeg': (-0.25, 0, 0), 'RightLowerLeg': (-0.18, 0, 0)}
DANGLE2 = {'LeftUpperLeg': (-0.04, 0, -0.04), 'RightUpperLeg': (0.1, 0, 0.04), 'LeftLowerLeg': (-0.16, 0, 0), 'RightLowerLeg': (-0.3, 0, 0)}

clip('Idle', [
    (0, mix(REST_ARMS, {'UpperTorso': (0, 0, 0), 'Head': (0, 0, 0)})),
    (60, mix(REST_ARMS, {'UpperTorso': (-0.03, 0, 0), 'Head': (0.04, 0.1, 0), 'LeftUpperArm': (0, 0, -0.1), 'RightUpperArm': (0, 0, 0.1), 'Lift': -0.03})),
    (120, mix(REST_ARMS, {'UpperTorso': (0, 0, 0), 'Head': (0, 0, 0)})),
])

walk_a = {'RightUpperLeg': (0.55, 0, 0), 'LeftUpperLeg': (-0.55, 0, 0), 'RightLowerLeg': (-0.1, 0, 0), 'LeftLowerLeg': (-0.35, 0, 0),
          'RightUpperArm': (-0.5, 0, 0.05), 'LeftUpperArm': (0.5, 0, -0.05), 'RightLowerArm': (0.12, 0, 0), 'LeftLowerArm': (0.25, 0, 0),
          'UpperTorso': (0, 0.06, 0), 'Head': (0, -0.04, 0), 'Lift': 0}
walk_pass = {'RightUpperLeg': (0, 0, 0), 'LeftUpperLeg': (0, 0, 0), 'RightLowerLeg': (0, 0, 0), 'LeftLowerLeg': (-0.65, 0, 0),
             'RightUpperArm': (0, 0, 0.05), 'LeftUpperArm': (0, 0, -0.05), 'RightLowerArm': (0.1, 0, 0), 'LeftLowerArm': (0.1, 0, 0),
             'UpperTorso': (0, 0, 0), 'Head': (0, 0, 0), 'Lift': 0.12}
clip('Walk', [(0, walk_a), (6, walk_pass), (12, mirror(walk_a)), (18, mirror(walk_pass)), (24, walk_a)])

run_a = {'RightUpperLeg': (1.0, 0, 0), 'LeftUpperLeg': (-0.85, 0, 0), 'RightLowerLeg': (-0.35, 0, 0), 'LeftLowerLeg': (-1.05, 0, 0),
         'RightUpperArm': (-0.95, 0, 0.08), 'LeftUpperArm': (0.95, 0, -0.08), 'RightLowerArm': (0.95, 0, 0), 'LeftLowerArm': (0.95, 0, 0),
         'LowerTorso': (0, 0, 0), 'UpperTorso': (-0.2, 0.1, 0), 'Head': (0.14, -0.06, 0), 'Lift': 0}
run_pass = {'RightUpperLeg': (0.15, 0, 0), 'LeftUpperLeg': (0.05, 0, 0), 'RightLowerLeg': (-0.2, 0, 0), 'LeftLowerLeg': (-1.4, 0, 0),
            'RightUpperArm': (0, 0, 0.08), 'LeftUpperArm': (0, 0, -0.08), 'RightLowerArm': (0.95, 0, 0), 'LeftLowerArm': (0.95, 0, 0),
            'LowerTorso': (0, 0, 0), 'UpperTorso': (-0.2, 0, 0), 'Head': (0.14, 0, 0), 'Lift': 0.28}
clip('Run', [(0, run_a), (5, run_pass), (9, mirror(run_a)), (14, mirror(run_pass)), (18, run_a)])

jump = {'RightUpperArm': (2.75, 0, 0.12), 'LeftUpperArm': (2.75, 0, -0.12), 'RightLowerArm': (0.1, 0, 0), 'LeftLowerArm': (0.1, 0, 0),
        'RightUpperLeg': (0.35, 0, 0), 'RightLowerLeg': (-0.55, 0, 0), 'LeftUpperLeg': (0.1, 0, 0), 'LeftLowerLeg': (-0.25, 0, 0),
        'UpperTorso': (0.05, 0, 0), 'Head': (0.1, 0, 0)}
clip('Jump', [(0, mix(REST_ARMS, {'Head': (0, 0, 0), 'UpperTorso': (0, 0, 0)})), (5, jump), (12, jump)], loop=False)

fall_a = {'RightUpperArm': (0.35, 0, 1.1), 'LeftUpperArm': (0.35, 0, -1.1), 'RightLowerArm': (0.3, 0, 0), 'LeftLowerArm': (0.3, 0, 0),
          'RightUpperLeg': (0.3, 0, 0.08), 'LeftUpperLeg': (-0.1, 0, -0.08), 'RightLowerLeg': (-0.2, 0, 0), 'LeftLowerLeg': (-0.4, 0, 0),
          'UpperTorso': (0.05, 0, 0), 'Head': (0.15, 0, 0)}
fall_b = mix(fall_a, {'RightUpperArm': (0.2, 0, 1.35), 'LeftUpperArm': (0.2, 0, -1.35), 'RightUpperLeg': (0.15, 0, 0.08), 'LeftUpperLeg': (0.05, 0, -0.08)})
clip('Fall', [(0, fall_a), (10, fall_b), (20, fall_a)])

fly_arms = {'RightUpperArm': (0.2, 0, 0.35), 'LeftUpperArm': (0.2, 0, -0.35), 'RightLowerArm': (0.3, 0, 0), 'LeftLowerArm': (0.3, 0, 0)}
clip('Fly', [
    (0, mix(DANGLE, fly_arms, {'UpperTorso': (-0.06, 0, 0), 'Head': (0.05, 0, 0), 'Lift': 0})),
    (18, mix(DANGLE2, fly_arms, {'RightUpperArm': (0.12, 0, 0.42), 'LeftUpperArm': (0.12, 0, -0.42), 'UpperTorso': (-0.06, 0, 0), 'Head': (0.02, 0, 0), 'Lift': 0.14})),
    (36, mix(DANGLE, fly_arms, {'UpperTorso': (-0.06, 0, 0), 'Head': (0.05, 0, 0), 'Lift': 0})),
])

hold_l = {'LeftUpperArm': (0.9, 0, -0.1), 'LeftLowerArm': (0.6, 0, 0)}
clip('Build', [
    (0, mix(DANGLE, hold_l, {'RightUpperArm': (2.4, 0, 0.1), 'RightLowerArm': (0.7, 0, 0), 'UpperTorso': (0.04, 0, 0), 'Head': (-0.1, 0, 0)})),
    (6, mix(DANGLE, hold_l, {'RightUpperArm': (0.85, 0, 0.05), 'RightLowerArm': (0.15, 0, 0), 'UpperTorso': (-0.14, 0, 0), 'Head': (-0.25, 0, 0)})),
    (8, mix(DANGLE, hold_l, {'RightUpperArm': (1.05, 0, 0.05), 'RightLowerArm': (0.25, 0, 0), 'UpperTorso': (-0.12, 0, 0), 'Head': (-0.22, 0, 0)})),
    (16, mix(DANGLE, hold_l, {'RightUpperArm': (2.4, 0, 0.1), 'RightLowerArm': (0.7, 0, 0), 'UpperTorso': (0.04, 0, 0), 'Head': (-0.1, 0, 0)})),
])

# On the building site: both feet on the ground, working on something in front.

def squat(t, spread=0.08):
    """Bent knees with the feet flat under the hips (t: how far the thighs swing forward)."""
    s = math.asin(0.9 * math.sin(t) / 1.1)
    out = {'Lift': 0.9 * math.cos(t) + 1.1 * math.cos(s) - 2.0}
    for side, z in (('Left', -spread), ('Right', spread)):
        out[side + 'UpperLeg'] = (t, 0, z)
        out[side + 'LowerLeg'] = (-t - s, 0, 0)
        out[side + 'Foot'] = (s, 0, -z)
    return out


brace_l = {'LeftUpperArm': (1.05, 0, 0.12), 'LeftLowerArm': (0.35, 0, 0)}
ham_up = mix(squat(0.3), brace_l, {'RightUpperArm': (2.75, 0, 0.12), 'RightLowerArm': (0.95, 0, 0), 'UpperTorso': (0.1, -0.16, 0), 'Head': (-0.12, 0.1, 0)})
ham_hit = mix(squat(0.68), brace_l, {'RightUpperArm': (0.95, 0, -0.05), 'RightLowerArm': (0.12, 0, 0), 'UpperTorso': (-0.32, 0.14, 0), 'Head': (-0.05, -0.08, 0),
                                     'LeftUpperArm': (1.3, 0, 0.12)})
ham_bounce = mix(squat(0.6), brace_l, {'RightUpperArm': (1.3, 0, -0.02), 'RightLowerArm': (0.4, 0, 0), 'UpperTorso': (-0.26, 0.1, 0), 'Head': (-0.06, -0.06, 0),
                                       'LeftUpperArm': (1.25, 0, 0.12)})
# The hammer lands at frame 8 (HIT in client/src/play/avatar.ts).
clip('Hammer', [(0, ham_up), (4, mix(ham_up, {'RightUpperArm': (2.85, 0, 0.12)})), (8, ham_hit), (10, ham_bounce), (12, ham_bounce), (20, ham_up)])

drill_hold = {'RightUpperArm': (0.95, 0, -0.12), 'RightLowerArm': (0.3, 0, 0), 'LeftUpperArm': (1.12, 0, 0.42), 'LeftLowerArm': (0.35, 0, 0.1), 'Head': (0.0, -0.06, 0)}
drill_frames = []
for i in range(13):
    push = 0.5 - 0.5 * math.cos(math.tau * i / 12)  # lean in, ease off
    buzz = 0.022 if i % 2 else -0.022
    if i in (0, 12):
        buzz = 0
    drill_frames.append((i * 4, mix(squat(0.4 + 0.18 * push), drill_hold, {
        'UpperTorso': (-0.2 - 0.14 * push + buzz * 0.5, 0.05, 0),
        'RightUpperArm': (0.95 + buzz, 0, -0.12 + buzz),
        'LeftUpperArm': (1.12 + buzz, 0, 0.42)})))
clip('Drill', drill_frames)

weld = mix(squat(1.12, 0.14), {'UpperTorso': (-0.34, 0, 0), 'LeftUpperArm': (0.95, 0, 0.05), 'LeftLowerArm': (0.35, 0, 0), 'RightLowerArm': (0.18, 0, 0)})
clip('Weld', [
    (0, mix(weld, {'RightUpperArm': (0.98, 0, -0.22), 'Head': (-0.12, 0.1, 0.05)})),
    (20, mix(weld, {'RightUpperArm': (1.08, 0, 0.02), 'Head': (-0.1, -0.02, 0.05), 'UpperTorso': (-0.36, -0.06, 0)})),
    (40, mix(weld, {'RightUpperArm': (0.94, 0, 0.16), 'Head': (-0.14, -0.1, 0.02), 'UpperTorso': (-0.34, -0.1, 0)})),
    (60, mix(weld, {'RightUpperArm': (0.98, 0, -0.22), 'Head': (-0.12, 0.1, 0.05)})),
])

roll_l = {'LeftUpperArm': (0.1, 0, -0.45), 'LeftLowerArm': (0.95, 0, 0.5)}
roll_up = mix(squat(0.12), roll_l, {'RightUpperArm': (2.35, 0, 0.02), 'RightLowerArm': (0.12, 0, 0), 'UpperTorso': (0.06, 0.1, 0), 'Head': (0.2, 0, 0)})
roll_down = mix(squat(0.72), roll_l, {'RightUpperArm': (0.95, 0, 0.05), 'RightLowerArm': (0.35, 0, 0), 'UpperTorso': (-0.18, 0.02, 0), 'Head': (-0.12, 0, 0)})
clip('Roll', [(0, roll_up), (14, roll_down), (18, roll_down), (32, roll_up), (36, roll_up)])

carry_arms = {'RightUpperArm': (0.62, 0, -0.02), 'LeftUpperArm': (0.62, 0, 0.02), 'RightLowerArm': (0.88, 0, 0), 'LeftLowerArm': (0.88, 0, 0),
              'UpperTorso': (0.1, 0, 0), 'Head': (0.02, 0, 0)}
clip('Carry', [(0, mix(walk_a, carry_arms)), (6, mix(walk_pass, carry_arms, {'UpperTorso': (0.1, 0, 0.04)})), (12, mix(mirror(walk_a), carry_arms)),
               (18, mix(mirror(walk_pass), carry_arms, {'UpperTorso': (0.1, 0, -0.04)})), (24, mix(walk_a, carry_arms))])
place_down = mix(squat(1.05, 0.14), carry_arms, {'UpperTorso': (-0.62, 0, 0), 'Head': (0.2, 0, 0), 'RightUpperArm': (0.75, 0, -0.02), 'LeftUpperArm': (0.75, 0, 0.02),
                                                 'RightLowerArm': (0.8, 0, 0), 'LeftLowerArm': (0.8, 0, 0)})
clip('Place', [(0, mix(squat(0.05), carry_arms)), (12, place_down), (16, place_down)], loop=False)

cast_l = {'LeftUpperArm': (0.4, 0, -0.65), 'LeftLowerArm': (0.3, 0, 0)}
clip('Cast', [
    (0, mix(DANGLE, cast_l, {'RightUpperArm': (1.5, 0, 0.05), 'RightLowerArm': (0.2, 0, 0), 'Head': (-0.05, 0, 0)})),
    (8, mix(DANGLE2, cast_l, {'RightUpperArm': (1.85, 0, 0.3), 'RightLowerArm': (0.1, 0, 0), 'Head': (0.02, 0.05, 0)})),
    (15, mix(DANGLE, cast_l, {'RightUpperArm': (1.6, 0, 0.45), 'RightLowerArm': (0.3, 0, 0), 'Head': (0, 0.08, 0)})),
    (22, mix(DANGLE2, cast_l, {'RightUpperArm': (1.3, 0, 0.25), 'RightLowerArm': (0.35, 0, 0), 'Head': (-0.06, 0.02, 0)})),
    (30, mix(DANGLE, cast_l, {'RightUpperArm': (1.5, 0, 0.05), 'RightLowerArm': (0.2, 0, 0), 'Head': (-0.05, 0, 0)})),
])

type_a = {'LeftUpperArm': (1.05, 0, 0.12), 'LeftLowerArm': (0.85, 0, 0), 'RightUpperArm': (1.12, 0, -0.1), 'RightLowerArm': (0.75, 0, 0), 'Head': (-0.28, 0, 0)}
type_b = mix(type_a, {'RightUpperArm': (1.22, 0, -0.16), 'RightLowerArm': (0.95, 0, 0), 'LeftLowerArm': (0.8, 0, 0)})
type_c = mix(type_a, {'RightUpperArm': (1.1, 0, -0.04), 'RightLowerArm': (0.7, 0, 0), 'Head': (-0.25, 0.04, 0)})
clip('Type', [(0, mix(DANGLE, type_a)), (4, mix(DANGLE, type_b)), (8, mix(DANGLE, type_c)), (12, mix(DANGLE, type_a))])

paint_l = {'LeftUpperArm': (0.2, 0, -0.2), 'LeftLowerArm': (0.4, 0, 0)}
clip('Paint', [
    (0, mix(DANGLE, paint_l, {'RightUpperArm': (1.4, 0, -0.15), 'RightLowerArm': (0.4, 0, 0), 'UpperTorso': (0, 0.12, 0)})),
    (15, mix(DANGLE2, paint_l, {'RightUpperArm': (1.55, 0, 0.6), 'RightLowerArm': (0.3, 0, 0), 'UpperTorso': (0, -0.12, 0)})),
    (30, mix(DANGLE, paint_l, {'RightUpperArm': (1.4, 0, -0.15), 'RightLowerArm': (0.4, 0, 0), 'UpperTorso': (0, 0.12, 0)})),
])

wave_up = {'RightUpperArm': (0.1, 0, 2.7), 'LeftUpperArm': (0, 0, -0.06), 'LeftLowerArm': (0.08, 0, 0), 'Head': (0.05, 0, 0.08)}
clip('Wave', [(f, mix(wave_up, {'RightLowerArm': (0, 0, 0.4 if i % 2 == 0 else -0.4)})) for i, f in enumerate((0, 9, 18, 27, 36))])

cheer_down = {'RightUpperArm': (0.4, 0, 2.45), 'LeftUpperArm': (0.4, 0, -2.45), 'RightLowerArm': (0.3, 0, 0), 'LeftLowerArm': (0.3, 0, 0), 'Head': (0.1, 0, 0), 'Lift': 0}
cheer_up = {'RightUpperArm': (0.2, 0, 2.9), 'LeftUpperArm': (0.2, 0, -2.9), 'RightLowerArm': (0.05, 0, 0), 'LeftLowerArm': (0.05, 0, 0), 'Head': (0.2, 0, 0), 'Lift': 0.75,
            'RightUpperLeg': (0.6, 0, 0.05), 'RightLowerLeg': (-1.0, 0, 0), 'LeftUpperLeg': (0.6, 0, -0.05), 'LeftLowerLeg': (-1.0, 0, 0)}
clip('Cheer', [(0, cheer_down), (8, cheer_up), (16, cheer_down), (24, cheer_down)])

dance_a = {'Shift': 0.22, 'Lift': -0.08, 'LowerTorso': (0, 0.18, 0.05), 'UpperTorso': (0, -0.22, 0), 'Head': (0, 0.1, 0.12),
           'RightUpperArm': (1.25, 0, 0.25), 'RightLowerArm': (1.5, 0, 0), 'LeftUpperArm': (0.3, 0, -0.45), 'LeftLowerArm': (0.6, 0, 0),
           'RightUpperLeg': (0.05, 0, 0.1), 'RightLowerLeg': (-0.3, 0, 0), 'LeftUpperLeg': (0.25, 0, -0.05), 'LeftLowerLeg': (-0.55, 0, 0)}
dance_mid = {'Shift': 0, 'Lift': 0.05, 'LowerTorso': (0, 0, 0), 'UpperTorso': (0, 0, 0), 'Head': (0.08, 0, 0),
             'RightUpperArm': (0.6, 0, 0.6), 'RightLowerArm': (1.0, 0, 0), 'LeftUpperArm': (0.6, 0, -0.6), 'LeftLowerArm': (1.0, 0, 0)}
clip('Dance', [(0, dance_a), (12, dance_mid), (24, mirror(dance_a)), (36, dance_mid), (48, dance_a)])

think = {'RightUpperArm': (0.75, 0, -0.18), 'RightLowerArm': (2.25, 0, 0), 'LeftUpperArm': (0.55, 0, 0.3), 'LeftLowerArm': (1.45, 0, 0)}
clip('Think', [
    (0, mix(DANGLE, think, {'Head': (0.12, 0.14, 0.06)})),
    (30, mix(DANGLE2, think, {'Head': (0.16, -0.14, -0.04), 'RightLowerArm': (2.35, 0, 0)})),
    (60, mix(DANGLE, think, {'Head': (0.12, 0.14, 0.06)})),
])

point = {'RightUpperArm': (1.55, 0, 0.05), 'RightLowerArm': (0.02, 0, 0), 'LeftUpperArm': (0.1, 0, -0.12), 'LeftLowerArm': (0.2, 0, 0)}
clip('Point', [
    (0, mix(DANGLE, point, {'UpperTorso': (0, 0.05, 0), 'Head': (-0.04, 0, 0)})),
    (20, mix(DANGLE2, point, {'UpperTorso': (0, -0.05, 0), 'Head': (0.02, 0.05, 0)})),
    (40, mix(DANGLE, point, {'UpperTorso': (0, 0.05, 0), 'Head': (-0.04, 0, 0)})),
])

clip('Sit', [(0, {'RightUpperLeg': (1.57, 0, 0.05), 'LeftUpperLeg': (1.57, 0, -0.05), 'RightLowerLeg': (-1.5, 0, 0), 'LeftLowerLeg': (-1.5, 0, 0),
                  'RightUpperArm': (0.4, 0, 0.05), 'LeftUpperArm': (0.4, 0, -0.05), 'Lift': -1.0}),
             (30, {'RightUpperLeg': (1.57, 0, 0.05), 'LeftUpperLeg': (1.57, 0, -0.05), 'RightLowerLeg': (-1.5, 0, 0), 'LeftLowerLeg': (-1.5, 0, 0),
                   'RightUpperArm': (0.4, 0, 0.05), 'LeftUpperArm': (0.4, 0, -0.05), 'Lift': -1.0})])

# Rest pose for export.
for pb in rig.pose.bones:
    pb.rotation_euler = (0, 0, 0)
    pb.location = (0, 0, 0)
scene.frame_set(0)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_force_sampling=True,
    export_frame_step=2,
    export_optimize_animation_size=True,
    export_anim_single_armature=True,
    export_def_bones=False,
    export_skins=True,
    export_image_format='NONE',
    export_lights=False,
    export_cameras=False,
    export_extras=False,
)
print('wrote', OUT, os.path.getsize(OUT), 'bytes', file=sys.stderr)
