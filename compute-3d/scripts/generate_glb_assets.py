"""
Blender 5.3 headless generator for OPL Ops Portal `#compute` 3D Tactile Science Museum Diorama `.glb` assets.

Art Direction (Plan B — Two Point Museum × Precision Science Scale-Model Diorama):
- Warm Museum Ivory & Soft Cream Ceramic housings `(0.97, 0.945, 0.90)` instead of cold hospital blue-white.
- Natural Honey Oak plinths, desks & frames `(0.80, 0.62, 0.42)` + Warm Terracotta accents `(0.80, 0.47, 0.34)`.
- Two Point Museum Sage-Celadon trims `(0.44, 0.63, 0.55)` & Satin Champagne Brass hardware `(0.86, 0.68, 0.36)`.
- Soft-Touch Matte Vinyl / Claymation character & mascot finish (`roughness 0.64..0.74`) contrasted with glossy
  `0.08` resin eyes and analytical raycast Vertex Color AO (`COLOR_0`) for tactile miniature tabletop depth.

Coordinate convention:
- Build each asset resting on Blender Z = 0, facing -Y (front), +Z up.
- Export with `export_yup=True` so in Three.js it rests on Y = 0, faces +Z, +Y up.
"""
import math
import os
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def _hemisphere_samples(count=16):
    """Deterministic golden-angle hemisphere directions in tangent space (+Z up)."""
    dirs = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(count):
        z = (i + 0.5) / count
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z)).normalized())
    return dirs


_HEMI_DIRS = _hemisphere_samples(16)


def bake_vertex_ao(obj, strength=0.32, max_dist=0.54):
    """
    Bake analytical raycast Vertex Color AO (`Color` attribute -> glTF `COLOR_0`)
    directly into mesh vertices for zero-texture-overhead miniature crevice depth.
    """
    if obj is None or obj.type != "MESH":
        return
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(obj, depsgraph)
    mesh = obj.data
    n_verts = len(mesh.vertices)
    ao_vals = [1.0] * n_verts

    for i, v in enumerate(mesh.vertices):
        n = v.normal.normalized()
        if n.length_squared < 1e-6:
            continue
        up = Vector((0.0, 0.0, 1.0)) if abs(n.z) < 0.92 else Vector((1.0, 0.0, 0.0))
        t1 = n.cross(up).normalized()
        t2 = n.cross(t1).normalized()
        origin = v.co + n * 0.0045
        hits = 0.0
        for d in _HEMI_DIRS:
            wdir = (t1 * d.x + t2 * d.y + n * d.z).normalized()
            loc, _norm, _idx, dist = bvh.ray_cast(origin, wdir, max_dist)
            if loc is not None and dist is not None:
                hits += 1.0 - (dist / max_dist) * 0.65
        occ = min(1.0, hits / len(_HEMI_DIRS))
        ao_vals[i] = max(0.60, 1.0 - occ * strength)

    if "Color" in mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes["Color"])
    attr = mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v_idx = mesh.loops[loop_idx].vertex_index
            c = ao_vals[v_idx]
            attr.data[loop_idx].color = (c, c, c, 1.0)
    mesh.color_attributes.active_color = attr
    mesh.color_attributes.render_color_index = 0


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_bsdf(mat):
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    return bsdf


def make_mat(name, color, roughness=0.56, metallic=0.0, emission=None, emission_strength=0.0, coat=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    bsdf = get_bsdf(mat)
    rgba = (color[0], color[1], color[2], color[3] if len(color) > 3 else 1.0)
    for inp in bsdf.inputs:
        if inp.identifier == "Base Color":
            inp.default_value = rgba
        elif inp.identifier == "Roughness":
            inp.default_value = roughness
        elif inp.identifier == "Metallic":
            inp.default_value = metallic
        elif inp.identifier == "Coat Weight":
            inp.default_value = coat
        elif inp.identifier == "Emission Color" and emission is not None:
            inp.default_value = (emission[0], emission[1], emission[2], 1.0)
        elif inp.identifier == "Emission Strength" and emission is not None:
            inp.default_value = emission_strength
    return mat


def assign_mat(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def smooth_shade(obj):
    if obj.type != "MESH":
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True


def add_bevel(obj, width=0.018, segments=3):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)


def add_box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, bevel=0.016, segs=3, smooth=True):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=segs)
    if mat:
        assign_mat(obj, mat)
    if smooth:
        smooth_shade(obj)
    return obj


def add_cyl(name, radius, depth, loc=(0, 0, 0), rot=(0, 0, 0), verts=24, mat=None, bevel=0.0):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    if mat:
        assign_mat(obj, mat)
    smooth_shade(obj)
    return obj


def add_cone(name, r1, r2, depth, loc=(0, 0, 0), rot=(0, 0, 0), verts=20, mat=None):
    bpy.ops.mesh.primitive_cone_add(
        vertices=verts, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot
    )
    obj = bpy.context.active_object
    obj.name = name
    if mat:
        assign_mat(obj, mat)
    smooth_shade(obj)
    return obj


def add_sphere(name, radius, loc=(0, 0, 0), scale=(1, 1, 1), rot=(0, 0, 0), segs=22, rings=14, mat=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=radius, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if mat:
        assign_mat(obj, mat)
    smooth_shade(obj)
    return obj


def add_torus(name, major_r, minor_r, loc=(0, 0, 0), rot=(0, 0, 0), major_segs=28, minor_segs=10, mat=None):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r,
        minor_radius=minor_r,
        major_segments=major_segs,
        minor_segments=minor_segs,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    if mat:
        assign_mat(obj, mat)
    smooth_shade(obj)
    return obj


def join_objects(objs, name):
    objs = [o for o in objs if o is not None]
    if not objs:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        bpy.context.view_layer.objects.active = o
        for m in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=m.name)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    res = bpy.context.active_object
    res.name = name
    return res


def set_origin(obj, world_pt):
    saved = bpy.context.scene.cursor.location.copy()
    bpy.context.scene.cursor.location = Vector(world_pt)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    bpy.context.scene.cursor.location = saved


def parent_keep_transform(child, parent):
    if child is None or parent is None:
        return
    bpy.ops.object.select_all(action="DESELECT")
    child.select_set(True)
    parent.select_set(True)
    bpy.context.view_layer.objects.active = parent
    bpy.ops.object.parent_set(type="OBJECT", keep_transform=True)


def export_glb(filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_vertex_color="ACTIVE",
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=False,
    )
    size_kb = os.path.getsize(path) / 1024
    print(f"EXPORTED {filename}: {size_kb:.1f} KB")


def _make_fan_rotor(name, cx, cy, cz, radius, m_hub, m_blade, blade_count=6):
    parts = [
        add_cyl(f"{name}_Hub", radius * 0.34, 0.04, loc=(cx, cy, cz), verts=16, mat=m_hub, bevel=0.005),
    ]
    for bi in range(blade_count):
        ang = bi * (2.0 * math.pi / blade_count)
        bx = cx + math.cos(ang) * radius * 0.56
        by = cy + math.sin(ang) * radius * 0.56
        parts.append(
            add_box(
                f"{name}_B{bi}",
                (radius * 0.62, radius * 0.24, 0.018),
                loc=(bx, by, cz),
                rot=(0.30, 0.0, ang),
                mat=m_blade,
                bevel=0.003,
            )
        )
    rotor = join_objects(parts, name)
    set_origin(rotor, (cx, cy, cz))
    return rotor


def build_researcher():
    """
    Two Point × POP MART Soft-Touch Matte Vinyl 2.1-head chibi researcher figurine.
    Dyeable materials: `ResearcherShirt`, `ResearcherAccent`, `IdBadge`.
    """
    reset_scene()
    m_shirt = make_mat("ResearcherShirt", (0.20, 0.58, 0.86), roughness=0.66, coat=0.06)
    m_accent = make_mat("ResearcherAccent", (0.20, 0.58, 0.86), roughness=0.62, coat=0.08)
    m_coat = make_mat("LabCoat", (0.98, 0.96, 0.92), roughness=0.68, coat=0.05)
    m_badge = make_mat("IdBadge", (0.26, 0.78, 0.96), roughness=0.26, emission=(0.22, 0.72, 0.95), emission_strength=0.45)
    m_skin = make_mat("ResearcherSkin", (0.99, 0.85, 0.74), roughness=0.66, coat=0.06)
    m_hair = make_mat("ResearcherHair", (0.27, 0.19, 0.15), roughness=0.72)
    m_pants = make_mat("ResearcherPants", (0.25, 0.29, 0.36), roughness=0.72)
    m_shoe = make_mat("ResearcherShoe", (0.96, 0.93, 0.88), roughness=0.56)
    m_sole = make_mat("ResearcherSole", (0.76, 0.58, 0.40), roughness=0.68)
    m_eye = make_mat("ResearcherEye", (0.10, 0.09, 0.11), roughness=0.08, coat=0.85)
    m_spark = make_mat("EyeCatch", (1.0, 1.0, 1.0), roughness=0.05, emission=(1.0, 1.0, 1.0), emission_strength=0.65)
    m_cheek = make_mat("ResearcherCheek", (0.97, 0.60, 0.56), roughness=0.74)
    m_frame = make_mat("GlassesFrame", (0.82, 0.65, 0.36), roughness=0.24, metallic=0.84)
    m_pocket = make_mat("CoatTrim", (0.89, 0.86, 0.80), roughness=0.64)

    left_leg = join_objects(
        [
            add_cyl("LegLMesh", 0.058, 0.165, loc=(-0.068, 0.0, 0.125), verts=16, mat=m_pants),
            add_sphere("ShoeL", 0.066, loc=(-0.068, -0.026, 0.042), scale=(0.96, 1.28, 0.58), segs=16, rings=10, mat=m_shoe),
            add_cyl("SoleL", 0.062, 0.022, loc=(-0.068, -0.024, 0.014), verts=14, mat=m_sole),
        ],
        "LeftLeg",
    )
    set_origin(left_leg, (-0.068, 0.0, 0.20))

    right_leg = join_objects(
        [
            add_cyl("LegRMesh", 0.058, 0.165, loc=(0.068, 0.0, 0.125), verts=16, mat=m_pants),
            add_sphere("ShoeR", 0.066, loc=(0.068, -0.026, 0.042), scale=(0.96, 1.28, 0.58), segs=16, rings=10, mat=m_shoe),
            add_cyl("SoleR", 0.062, 0.022, loc=(0.068, -0.024, 0.014), verts=14, mat=m_sole),
        ],
        "RightLeg",
    )
    set_origin(right_leg, (0.068, 0.0, 0.20))

    t_parts = [
        add_sphere("HoodieCore", 0.152, loc=(0.0, 0.0, 0.34), scale=(1.03, 0.89, 1.12), segs=22, rings=14, mat=m_shirt),
        add_box("CoatSideL", (0.108, 0.208, 0.245), loc=(-0.095, -0.008, 0.325), mat=m_coat, bevel=0.026, segs=3),
        add_box("CoatSideR", (0.108, 0.208, 0.245), loc=(0.095, -0.008, 0.325), mat=m_coat, bevel=0.026, segs=3),
        add_box("CoatBack", (0.258, 0.088, 0.25), loc=(0.0, 0.095, 0.33), mat=m_coat, bevel=0.026, segs=3),
        add_box("CoatLapelL", (0.054, 0.034, 0.11), loc=(-0.068, -0.108, 0.395), rot=(0.0, 0.34, 0.12), mat=m_pocket, bevel=0.010),
        add_box("CoatLapelR", (0.054, 0.034, 0.11), loc=(0.068, -0.108, 0.395), rot=(0.0, -0.34, -0.12), mat=m_pocket, bevel=0.010),
        add_box("PocketL", (0.062, 0.020, 0.055), loc=(-0.10, -0.112, 0.275), mat=m_pocket, bevel=0.007),
        add_box("LanyardBadge", (0.055, 0.020, 0.068), loc=(0.072, -0.130, 0.355), mat=m_badge, bevel=0.006),
        add_cyl("HoodCollar", 0.104, 0.056, loc=(0.0, 0.008, 0.475), verts=18, mat=m_shirt, bevel=0.012),
    ]
    torso = join_objects(t_parts, "Torso")
    set_origin(torso, (0.0, 0.0, 0.20))
    bake_vertex_ao(torso, strength=0.22, max_dist=0.28)

    h_parts = [
        add_sphere("HeadBall", 0.190, loc=(0.0, 0.0, 0.655), scale=(1.06, 1.0, 0.96), segs=26, rings=18, mat=m_skin),
        add_sphere("EarL", 0.040, loc=(-0.194, 0.01, 0.648), scale=(0.56, 0.86, 1.0), segs=12, rings=8, mat=m_skin),
        add_sphere("EarR", 0.040, loc=(0.194, 0.01, 0.648), scale=(0.56, 0.86, 1.0), segs=12, rings=8, mat=m_skin),
        add_sphere("Nose", 0.022, loc=(0.0, -0.186, 0.638), scale=(0.95, 0.85, 0.78), segs=12, rings=8, mat=m_skin),
        add_sphere("CheekL", 0.036, loc=(-0.112, -0.152, 0.620), scale=(1.0, 0.35, 0.62), segs=12, rings=8, mat=m_cheek),
        add_sphere("CheekR", 0.036, loc=(0.112, -0.152, 0.620), scale=(1.0, 0.35, 0.62), segs=12, rings=8, mat=m_cheek),
    ]
    head = join_objects(h_parts, "Head")
    set_origin(head, (0.0, 0.0, 0.495))

    eyes = join_objects(
        [
            add_sphere("EyeL", 0.027, loc=(-0.068, -0.172, 0.665), segs=14, rings=10, mat=m_eye),
            add_sphere("EyeR", 0.027, loc=(0.068, -0.172, 0.665), segs=14, rings=10, mat=m_eye),
            add_sphere("CatchL", 0.0095, loc=(-0.060, -0.192, 0.675), segs=10, rings=6, mat=m_spark),
            add_sphere("CatchR", 0.0095, loc=(0.076, -0.192, 0.675), segs=10, rings=6, mat=m_spark),
        ],
        "Eyes",
    )
    set_origin(eyes, (0.0, -0.174, 0.665))

    hair = join_objects(
        [
            add_sphere("HairBack", 0.200, loc=(0.0, 0.032, 0.695), scale=(1.05, 1.02, 0.78), segs=22, rings=14, mat=m_hair),
            add_sphere("FringeL", 0.096, loc=(-0.078, -0.125, 0.755), scale=(1.15, 0.62, 0.56), rot=(0.1, 0, -0.22), segs=14, rings=10, mat=m_hair),
            add_sphere("FringeR", 0.093, loc=(0.074, -0.126, 0.755), scale=(1.15, 0.62, 0.56), rot=(0.1, 0, 0.24), segs=14, rings=10, mat=m_hair),
            add_sphere("SideLockL", 0.056, loc=(-0.168, -0.05, 0.66), scale=(0.55, 0.85, 1.45), segs=12, rings=8, mat=m_hair),
            add_sphere("SideLockR", 0.056, loc=(0.168, -0.05, 0.66), scale=(0.55, 0.85, 1.45), segs=12, rings=8, mat=m_hair),
            add_torus("BeretBand", 0.178, 0.024, loc=(0.0, 0.01, 0.775), rot=(0.12, 0.10, 0), major_segs=28, minor_segs=10, mat=m_accent),
            add_sphere("BeretCrown", 0.208, loc=(0.022, 0.02, 0.826), scale=(1.08, 1.04, 0.38), rot=(0.12, 0.14, 0), segs=24, rings=12, mat=m_accent),
            add_sphere("BeretPip", 0.025, loc=(0.032, 0.022, 0.898), segs=12, rings=8, mat=m_coat),
        ],
        "Hair",
    )
    set_origin(hair, (0.0, 0.0, 0.655))
    bake_vertex_ao(hair, strength=0.20, max_dist=0.25)

    glasses = join_objects(
        [
            add_torus("RimL", 0.045, 0.006, loc=(-0.068, -0.180, 0.665), rot=(math.radians(90), 0, 0), major_segs=20, minor_segs=8, mat=m_frame),
            add_torus("RimR", 0.045, 0.006, loc=(0.068, -0.180, 0.665), rot=(math.radians(90), 0, 0), major_segs=20, minor_segs=8, mat=m_frame),
            add_box("Bridge", (0.044, 0.007, 0.007), loc=(0.0, -0.182, 0.670), mat=m_frame, bevel=0.001),
        ],
        "Glasses",
    )
    set_origin(glasses, (0.0, -0.180, 0.665))

    left_arm = join_objects(
        [
            add_cyl("SleeveL", 0.049, 0.175, loc=(-0.188, -0.02, 0.345), rot=(0.25, 0.0, 0.14), verts=14, mat=m_coat),
            add_cyl("CuffL", 0.046, 0.036, loc=(-0.198, -0.042, 0.270), rot=(0.25, 0.0, 0.14), verts=14, mat=m_shirt),
            add_sphere("HandL", 0.045, loc=(-0.202, -0.052, 0.244), segs=14, rings=10, mat=m_skin),
        ],
        "LeftArm",
    )
    set_origin(left_arm, (-0.182, 0.0, 0.415))

    right_arm = join_objects(
        [
            add_cyl("SleeveR", 0.049, 0.175, loc=(0.188, -0.02, 0.345), rot=(0.25, 0.0, -0.14), verts=14, mat=m_coat),
            add_cyl("CuffR", 0.046, 0.036, loc=(0.198, -0.042, 0.270), rot=(0.25, 0.0, -0.14), verts=14, mat=m_shirt),
            add_sphere("HandR", 0.045, loc=(0.202, -0.052, 0.244), segs=14, rings=10, mat=m_skin),
        ],
        "RightArm",
    )
    set_origin(right_arm, (0.182, 0.0, 0.415))

    parent_keep_transform(eyes, head)
    parent_keep_transform(hair, head)
    parent_keep_transform(glasses, head)
    parent_keep_transform(head, torso)
    parent_keep_transform(left_arm, torso)
    parent_keep_transform(right_arm, torso)

    export_glb("researcher.glb")


def build_accel_pod_base():
    """
    Warm Museum Ivory & Natural Honey Oak GPU / PPU docking pod (`0.58 x 0.66`).
    Center cylindrical glass well stays open for the dynamic glowing VRAM liquid cylinder.
    """
    reset_scene()
    m_ceramic = make_mat("PodCeramic", (0.97, 0.945, 0.90), roughness=0.50, coat=0.18)
    m_sage = make_mat("PodTrimSage", (0.45, 0.63, 0.56), roughness=0.52, metallic=0.08)
    m_oak = make_mat("PodOak", (0.80, 0.62, 0.42), roughness=0.56)
    m_brass = make_mat("PodBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.86)
    m_blade = make_mat("RotorMetal", (0.90, 0.88, 0.84), roughness=0.24, metallic=0.65)

    parts = [
        add_box("PodPlinth", (0.58, 0.66, 0.12), loc=(0, 0.02, 0.06), mat=m_ceramic, bevel=0.036, segs=3),
        add_box("PlinthBand", (0.54, 0.62, 0.030), loc=(0, 0.02, 0.126), mat=m_oak, bevel=0.010),
        add_cyl("WellBase", 0.220, 0.046, loc=(0, 0.04, 0.155), verts=28, mat=m_sage, bevel=0.008),
        add_torus("WellCollar", 0.210, 0.021, loc=(0, 0.04, 0.175), major_segs=28, minor_segs=10, mat=m_brass),
        add_cyl("PostFL", 0.019, 0.67, loc=(-0.19, -0.14, 0.505), verts=14, mat=m_ceramic),
        add_cyl("PostFR", 0.019, 0.67, loc=(0.19, -0.14, 0.505), verts=14, mat=m_ceramic),
        add_cyl("PostBL", 0.022, 0.67, loc=(-0.19, 0.22, 0.505), verts=14, mat=m_sage),
        add_cyl("PostBR", 0.022, 0.67, loc=(0.19, 0.22, 0.505), verts=14, mat=m_sage),
        add_box("RearSpine", (0.34, 0.078, 0.62), loc=(0, 0.25, 0.49), mat=m_ceramic, bevel=0.018),
        add_cyl("TopCapRim", 0.232, 0.055, loc=(0, 0.04, 0.855), verts=28, mat=m_ceramic, bevel=0.016),
        add_torus("TopShroud", 0.205, 0.022, loc=(0, 0.04, 0.888), major_segs=28, minor_segs=10, mat=m_sage),
        add_box("ConsolePedestal", (0.28, 0.09, 0.22), loc=(0, -0.245, 0.17), mat=m_sage, bevel=0.014),
        add_box("ConsoleDesk", (0.43, 0.175, 0.038), loc=(0, -0.26, 0.295), rot=(0.24, 0, 0), mat=m_oak, bevel=0.012),
    ]
    for fi in range(5):
        parts.append(
            add_box(f"RearFin{fi}", (0.28, 0.034, 0.024), loc=(0, 0.295, 0.28 + fi * 0.10), mat=m_brass, bevel=0.004)
        )

    pod_body = join_objects(parts, "PodBody")
    bake_vertex_ao(pod_body, strength=0.32, max_dist=0.45)
    rotor = _make_fan_rotor("PodRotor", 0.0, 0.04, 0.892, 0.172, m_brass, m_blade, blade_count=6)
    ring = add_torus("PodRotorRing", 0.168, 0.010, loc=(0, 0.04, 0.898), major_segs=24, minor_segs=6, mat=m_brass)
    rotor_all = join_objects([rotor, ring], "PodRotor")
    set_origin(rotor_all, (0.0, 0.04, 0.892))
    export_glb("accel_pod_base.glb")


def build_llm_reactor_dome():
    """
    Two Point Museum Hero Rotunda Exhibit Pedestal for public LLM inference service.
    Warm travertine stone, honey-oak circular parquet deck, satin brass buttresses & dual gimbal rings.
    """
    reset_scene()
    m_stone = make_mat("ObsStone", (0.965, 0.94, 0.89), roughness=0.52, coat=0.14)
    m_sage = make_mat("ObsSage", (0.43, 0.62, 0.55), roughness=0.50, metallic=0.10)
    m_oak = make_mat("ObsOak", (0.79, 0.61, 0.41), roughness=0.55)
    m_brass = make_mat("ObsBrass", (0.86, 0.68, 0.36), roughness=0.22, metallic=0.88)
    m_cobalt = make_mat(
        "ReactorCobalt",
        (0.14, 0.64, 0.94),
        roughness=0.18,
        emission=(0.14, 0.66, 0.98),
        emission_strength=1.55,
    )

    parts = [
        add_cyl("OctaPlinth", 1.38, 0.14, loc=(0, 0, 0.07), verts=24, mat=m_stone, bevel=0.030),
        add_torus("PlinthBrassTrim", 1.37, 0.018, loc=(0, 0, 0.135), major_segs=36, minor_segs=8, mat=m_brass),
        add_cyl("OakDeck", 1.24, 0.06, loc=(0, 0, 0.165), verts=28, mat=m_oak, bevel=0.014),
        add_cyl("InnerStage", 1.08, 0.09, loc=(0, 0, 0.23), verts=28, mat=m_stone, bevel=0.018),
        add_torus("DomeFlange", 1.04, 0.045, loc=(0, 0, 0.275), major_segs=36, minor_segs=10, mat=m_brass),
        add_cyl("CorePedestal", 0.34, 0.28, loc=(0, 0, 0.38), verts=20, mat=m_sage, bevel=0.020),
    ]
    for i in range(6):
        ang = i * (math.pi / 3.0)
        rx = math.cos(ang) * 0.72
        ry = math.sin(ang) * 0.72
        parts.append(
            add_box(f"TensorUnit_{i}", (0.38, 0.16, 0.22), loc=(rx, ry, 0.37), rot=(0, 0, ang), mat=m_stone, bevel=0.018)
        )
        parts.append(
            add_box(f"TensorBus_{i}", (0.34, 0.05, 0.042), loc=(rx * 0.88, ry * 0.88, 0.49), rot=(0, 0, ang), mat=m_cobalt, bevel=0.006)
        )
        bx = math.cos(ang + math.pi / 6.0) * 1.02
        by = math.sin(ang + math.pi / 6.0) * 1.02
        parts.append(
            add_box(
                f"Buttress_{i}",
                (0.065, 0.085, 0.32),
                loc=(bx, by, 0.40),
                rot=(0.0, 0.0, ang + math.pi / 6.0),
                mat=m_brass,
                bevel=0.010,
            )
        )

    reactor_base = join_objects(parts, "ReactorBase")
    bake_vertex_ao(reactor_base, strength=0.30, max_dist=0.58)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.26, location=(0, 0, 1.00))
    core = bpy.context.active_object
    core.name = "ReactorCore"
    assign_mat(core, m_cobalt)
    set_origin(core, (0, 0, 1.00))

    ring_outer = add_torus(
        "FluxRingOuter", 0.50, 0.025, loc=(0, 0, 1.00), rot=(0.45, 0.2, 0), major_segs=32, minor_segs=10, mat=m_brass
    )
    set_origin(ring_outer, (0, 0, 1.00))

    ring_inner = add_torus(
        "FluxRingInner", 0.37, 0.020, loc=(0, 0, 1.00), rot=(-0.4, 0.5, 0), major_segs=28, minor_segs=8, mat=m_sage
    )
    set_origin(ring_inner, (0, 0, 1.00))

    export_glb("llm_reactor_dome.glb")


def build_bigmem_tower():
    """Warm Museum Ivory & Honey Oak BigMem showcase pavilion (`1.12 x 0.90 x 1.66`)."""
    reset_scene()
    m_ceramic = make_mat("BigMemCeramic", (0.97, 0.945, 0.90), roughness=0.50, coat=0.16)
    m_oak = make_mat("BigMemOak", (0.80, 0.62, 0.42), roughness=0.56)
    m_sage = make_mat("BigMemSage", (0.45, 0.63, 0.56), roughness=0.52, metallic=0.08)
    m_dark = make_mat("BigMemInset", (0.18, 0.21, 0.28), roughness=0.56)
    m_brass = make_mat("BigMemBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.86)
    m_blade = make_mat("BigMemBlade", (0.90, 0.88, 0.84), roughness=0.24, metallic=0.68)

    parts = [
        add_box("BasePlinth", (1.14, 0.92, 0.12), loc=(0, 0, 0.06), mat=m_oak, bevel=0.026, segs=3),
        add_box("RearCore", (1.02, 0.42, 1.46), loc=(0, 0.20, 0.85), mat=m_ceramic, bevel=0.032, segs=3),
        add_box("SideFinL", (0.11, 0.82, 1.46), loc=(-0.47, 0.01, 0.85), mat=m_ceramic, bevel=0.024, segs=3),
        add_box("SideFinR", (0.11, 0.82, 1.46), loc=(0.47, 0.01, 0.85), mat=m_ceramic, bevel=0.024, segs=3),
        add_box("RoofCap", (1.10, 0.88, 0.12), loc=(0, 0.01, 1.56), mat=m_ceramic, bevel=0.028, segs=3),
        add_box("RoofTrim", (1.12, 0.90, 0.034), loc=(0, 0.01, 1.62), mat=m_oak, bevel=0.010),
        add_box("BayFloor", (0.84, 0.40, 0.06), loc=(0, -0.17, 0.14), mat=m_dark, bevel=0.008),
        add_box("BayBack", (0.84, 0.04, 1.32), loc=(0, 0.01, 0.84), mat=m_dark, bevel=0.006),
        add_cyl("PipeL", 0.022, 1.36, loc=(-0.39, -0.34, 0.84), verts=14, mat=m_brass),
        add_cyl("PipeR", 0.022, 1.36, loc=(0.39, -0.34, 0.84), verts=14, mat=m_brass),
        add_torus("ShroudL", 0.19, 0.024, loc=(-0.25, 0.04, 1.645), major_segs=24, minor_segs=8, mat=m_sage),
        add_torus("ShroudR", 0.19, 0.024, loc=(0.25, 0.04, 1.645), major_segs=24, minor_segs=8, mat=m_sage),
    ]
    bm_body = join_objects(parts, "BigMemBody")
    bake_vertex_ao(bm_body, strength=0.34, max_dist=0.56)
    _make_fan_rotor("FanL", -0.25, 0.04, 1.645, 0.16, m_brass, m_blade, blade_count=6)
    _make_fan_rotor("FanR", 0.25, 0.04, 1.645, 0.16, m_brass, m_blade, blade_count=6)
    export_glb("bigmem_tower.glb")


def build_cpu_blade_rack():
    """Warm Ivory & Honey Oak campus compute blade cabinet (`0.84 x 0.78 x 1.38`)."""
    reset_scene()
    m_ceramic = make_mat("RackCeramic", (0.97, 0.945, 0.90), roughness=0.50, coat=0.16)
    m_oak = make_mat("RackOak", (0.80, 0.62, 0.42), roughness=0.56)
    m_inset = make_mat("RackInset", (0.20, 0.24, 0.31), roughness=0.54)
    m_brass = make_mat("RackBrass", (0.86, 0.68, 0.36), roughness=0.25, metallic=0.85)
    m_sage = make_mat("RackSage", (0.45, 0.63, 0.56), roughness=0.50, metallic=0.08)
    m_blade = make_mat("RackFanMetal", (0.90, 0.88, 0.84), roughness=0.24, metallic=0.68)

    parts = [
        add_box("RackPlinth", (0.86, 0.80, 0.10), loc=(0, 0, 0.05), mat=m_oak, bevel=0.022),
        add_box("RackShell", (0.80, 0.74, 1.24), loc=(0, 0.02, 0.72), mat=m_ceramic, bevel=0.032, segs=3),
        add_box("RackRecess", (0.68, 0.08, 1.12), loc=(0, -0.325, 0.72), mat=m_inset, bevel=0.010),
        add_box("RackCrown", (0.84, 0.78, 0.055), loc=(0, 0.02, 1.35), mat=m_sage, bevel=0.014),
        add_torus("TopShroud", 0.20, 0.024, loc=(0, 0.02, 1.385), major_segs=24, minor_segs=8, mat=m_oak),
    ]
    for bi in range(8):
        bz = 0.22 + bi * 0.132
        parts.append(add_box(f"Handle_{bi}", (0.068, 0.028, 0.048), loc=(-0.28, -0.37, bz), mat=m_brass, bevel=0.005))

    rack_body = join_objects(parts, "CpuRackBody")
    bake_vertex_ao(rack_body, strength=0.32, max_dist=0.48)
    _make_fan_rotor("RackFan", 0.0, 0.02, 1.385, 0.17, m_brass, m_blade, blade_count=6)
    export_glb("cpu_blade_rack.glb")


def build_storage_silo():
    """Warm Ivory, Sage Dome & Honey Oak transparent data silo (`r ~ 0.62, h ~ 1.72`)."""
    reset_scene()
    m_ceramic = make_mat("SiloCeramic", (0.97, 0.945, 0.90), roughness=0.48, coat=0.18)
    m_oak = make_mat("SiloOak", (0.80, 0.62, 0.42), roughness=0.56)
    m_sage = make_mat("SiloSage", (0.45, 0.63, 0.56), roughness=0.52)
    m_brass = make_mat("SiloBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.88)

    parts = [
        add_cyl("SiloPlinth", 0.72, 0.12, loc=(0, 0, 0.06), verts=28, mat=m_oak, bevel=0.024),
        add_cyl("SiloRingBase", 0.60, 0.12, loc=(0, 0, 0.17), verts=28, mat=m_ceramic, bevel=0.018),
        add_cyl("CapTop", 0.60, 0.12, loc=(0, 0, 1.38), verts=28, mat=m_ceramic, bevel=0.020),
        add_sphere("SiloDome", 0.58, loc=(0, 0, 1.44), scale=(1.0, 1.0, 0.40), segs=28, rings=12, mat=m_sage),
        add_cyl("BeaconMast", 0.04, 0.22, loc=(0, 0, 1.72), verts=14, mat=m_brass),
        add_torus("BandLow", 0.57, 0.022, loc=(0, 0, 0.24), major_segs=28, minor_segs=8, mat=m_brass),
        add_torus("BandMid", 0.57, 0.018, loc=(0, 0, 0.78), major_segs=28, minor_segs=8, mat=m_oak),
        add_torus("BandHigh", 0.57, 0.022, loc=(0, 0, 1.32), major_segs=28, minor_segs=8, mat=m_brass),
    ]
    for ci in range(4):
        ang = ci * (math.pi / 2.0) + math.pi / 4.0
        parts.append(
            add_cyl(f"Strut_{ci}", 0.044, 1.16, loc=(math.cos(ang) * 0.55, math.sin(ang) * 0.55, 0.78), verts=14, mat=m_ceramic)
        )
    parts.append(add_cyl("ValvePipe", 0.036, 0.90, loc=(0.62, -0.05, 0.62), verts=14, mat=m_brass))
    parts.append(
        add_torus("ValveWheel", 0.09, 0.016, loc=(0.68, -0.10, 0.68), rot=(0, math.radians(90), 0), major_segs=18, minor_segs=6, mat=m_brass)
    )
    silo = join_objects(parts, "StorageSilo")
    bake_vertex_ao(silo, strength=0.30, max_dist=0.55)
    export_glb("storage_silo.glb")


def build_cold_vault():
    """Museum archive bank-vault cabinet with warm ivory body, oak plinth, slate roof & locked brass wheel."""
    reset_scene()
    m_ceramic = make_mat("VaultCeramic", (0.965, 0.94, 0.895), roughness=0.52, coat=0.14)
    m_oak = make_mat("VaultOak", (0.80, 0.62, 0.42), roughness=0.56)
    m_roof = make_mat("VaultRoof", (0.35, 0.50, 0.58), roughness=0.56)
    m_ice = make_mat("VaultIcePanel", (0.64, 0.78, 0.86), roughness=0.32, coat=0.30)
    m_brass = make_mat("VaultBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.88)

    parts = [
        add_box("VaultPlinth", (1.10, 0.80, 0.11), loc=(0, 0, 0.055), mat=m_oak, bevel=0.024),
        add_box("VaultBody", (1.02, 0.72, 1.18), loc=(0, 0.02, 0.69), mat=m_ceramic, bevel=0.032, segs=3),
        add_box("RoofL", (0.64, 0.82, 0.10), loc=(-0.27, 0.02, 1.38), rot=(0, 0.34, 0), mat=m_roof, bevel=0.016),
        add_box("RoofR", (0.64, 0.82, 0.10), loc=(0.27, 0.02, 1.38), rot=(0, -0.34, 0), mat=m_roof, bevel=0.016),
        add_box("RoofRidge", (0.14, 0.84, 0.11), loc=(0, 0.02, 1.48), mat=m_brass, bevel=0.018),
        add_box("DoorL", (0.41, 0.05, 0.98), loc=(-0.225, -0.345, 0.67), mat=m_ice, bevel=0.016),
        add_box("DoorR", (0.41, 0.05, 0.98), loc=(0.225, -0.345, 0.67), mat=m_ice, bevel=0.016),
        add_cyl("HingeL1", 0.022, 0.12, loc=(-0.45, -0.36, 0.92), verts=12, mat=m_brass),
        add_cyl("HingeL2", 0.022, 0.12, loc=(-0.45, -0.36, 0.42), verts=12, mat=m_brass),
        add_cyl("HingeR1", 0.022, 0.12, loc=(0.45, -0.36, 0.92), verts=12, mat=m_brass),
        add_cyl("HingeR2", 0.022, 0.12, loc=(0.45, -0.36, 0.42), verts=12, mat=m_brass),
        add_cyl("PerchPostL", 0.018, 0.10, loc=(-0.22, -0.10, 1.54), verts=10, mat=m_brass),
        add_cyl("PerchPostR", 0.018, 0.10, loc=(0.22, -0.10, 1.54), verts=10, mat=m_brass),
        add_cyl("PerchBar", 0.022, 0.54, loc=(0, -0.10, 1.59), rot=(0, math.radians(90), 0), verts=12, mat=m_brass),
    ]
    vault_body = join_objects(parts, "ColdVaultBody")
    bake_vertex_ao(vault_body, strength=0.32, max_dist=0.54)

    wheel_parts = [
        add_torus("WheelRim", 0.12, 0.020, loc=(0.12, -0.385, 0.68), rot=(math.radians(90), 0, 0), major_segs=22, minor_segs=8, mat=m_brass),
        add_cyl("WheelHub", 0.038, 0.045, loc=(0.12, -0.38, 0.68), rot=(math.radians(90), 0, 0), verts=14, mat=m_brass),
    ]
    for si in range(3):
        ang = si * (math.pi / 3.0)
        wheel_parts.append(
            add_box(f"WheelSpoke_{si}", (0.21, 0.018, 0.020), loc=(0.12, -0.385, 0.68), rot=(0, ang, 0), mat=m_brass, bevel=0.003)
        )
    wheel = join_objects(wheel_parts, "VaultWheel")
    set_origin(wheel, (0.12, -0.385, 0.68))
    export_glb("cold_vault.glb")


def build_ledger_owl():
    """Soft-touch vinyl Campus Ledger Owl mascot with brass spectacles and teal scarf."""
    reset_scene()
    m_plumage = make_mat("OwlPlumage", (0.48, 0.37, 0.29), roughness=0.72)
    m_wing = make_mat("OwlWing", (0.37, 0.28, 0.22), roughness=0.70)
    m_belly = make_mat("OwlBelly", (0.97, 0.93, 0.85), roughness=0.74)
    m_scarf = make_mat("OwlScarf", (0.18, 0.56, 0.64), roughness=0.66)
    m_gold = make_mat("OwlEyeGold", (0.98, 0.80, 0.26), roughness=0.14, emission=(0.98, 0.76, 0.20), emission_strength=0.45)
    m_pupil = make_mat("OwlPupil", (0.10, 0.09, 0.11), roughness=0.08)
    m_beak = make_mat("OwlBeak", (0.90, 0.66, 0.28), roughness=0.38, metallic=0.15)
    m_brass = make_mat("OwlSpecs", (0.86, 0.68, 0.34), roughness=0.24, metallic=0.88)

    talons = [
        add_sphere(f"Talon_{sx}", 0.036, loc=(sx, -0.025, 0.024), scale=(0.8, 1.35, 0.55), segs=12, rings=8, mat=m_beak)
        for sx in (-0.055, 0.055)
    ]
    body_parts = talons + [
        add_sphere("BodyMain", 0.150, loc=(0.0, 0.0, 0.170), scale=(1.02, 0.94, 1.15), segs=20, rings=14, mat=m_plumage),
        add_sphere("BellyPatch", 0.122, loc=(0.0, -0.044, 0.160), scale=(0.88, 0.75, 1.04), segs=18, rings=12, mat=m_belly),
        add_box("TailFeathers", (0.11, 0.10, 0.035), loc=(0.0, 0.135, 0.08), rot=(-0.38, 0, 0), mat=m_wing, bevel=0.008),
        add_cyl("CollarRing", 0.118, 0.038, loc=(0.0, -0.005, 0.280), verts=18, mat=m_scarf, bevel=0.008),
    ]
    owl_body = join_objects(body_parts, "OwlBody")
    set_origin(owl_body, (0.0, 0.0, 0.0))
    bake_vertex_ao(owl_body, strength=0.22, max_dist=0.25)

    wing_l = join_objects(
        [add_sphere("WingLMesh", 0.108, loc=(-0.152, 0.01, 0.168), scale=(0.34, 0.78, 1.22), rot=(0.12, 0.0, 0.16), segs=14, rings=10, mat=m_wing)],
        "OwlWingL",
    )
    set_origin(wing_l, (-0.128, 0.01, 0.250))

    wing_r = join_objects(
        [add_sphere("WingRMesh", 0.108, loc=(0.152, 0.01, 0.168), scale=(0.34, 0.78, 1.22), rot=(0.12, 0.0, -0.16), segs=14, rings=10, mat=m_wing)],
        "OwlWingR",
    )
    set_origin(wing_r, (0.128, 0.01, 0.250))

    head_parts = [
        add_sphere("HeadDome", 0.138, loc=(0.0, -0.005, 0.382), scale=(1.08, 0.96, 0.94), segs=20, rings=14, mat=m_plumage),
        add_sphere("FaceDiscL", 0.064, loc=(-0.054, -0.090, 0.384), scale=(1.0, 0.45, 0.95), segs=14, rings=10, mat=m_belly),
        add_sphere("FaceDiscR", 0.064, loc=(0.054, -0.090, 0.384), scale=(1.0, 0.45, 0.95), segs=14, rings=10, mat=m_belly),
        add_cone("TuftL", 0.036, 0.006, 0.095, loc=(-0.100, -0.01, 0.492), rot=(0.12, -0.38, 0), verts=12, mat=m_wing),
        add_cone("TuftR", 0.036, 0.006, 0.095, loc=(0.100, -0.01, 0.492), rot=(0.12, 0.38, 0), verts=12, mat=m_wing),
        add_cone("Beak", 0.026, 0.004, 0.064, loc=(0.0, -0.138, 0.358), rot=(math.radians(102), 0, 0), verts=12, mat=m_beak),
        add_torus("SpecL", 0.044, 0.005, loc=(-0.054, -0.122, 0.386), rot=(math.radians(90), 0, 0), major_segs=18, minor_segs=6, mat=m_brass),
        add_torus("SpecR", 0.044, 0.005, loc=(0.054, -0.122, 0.386), rot=(math.radians(90), 0, 0), major_segs=18, minor_segs=6, mat=m_brass),
    ]
    owl_head = join_objects(head_parts, "OwlHead")
    set_origin(owl_head, (0.0, 0.0, 0.290))

    owl_eyes = join_objects(
        [
            add_sphere("OwlIrisL", 0.034, loc=(-0.054, -0.114, 0.386), scale=(1.0, 0.55, 1.0), segs=12, rings=10, mat=m_gold),
            add_sphere("OwlIrisR", 0.034, loc=(0.054, -0.114, 0.386), scale=(1.0, 0.55, 1.0), segs=12, rings=10, mat=m_gold),
            add_sphere("OwlPupilL", 0.018, loc=(-0.054, -0.128, 0.386), scale=(1.0, 0.5, 1.0), segs=10, rings=8, mat=m_pupil),
            add_sphere("OwlPupilR", 0.018, loc=(0.054, -0.128, 0.386), scale=(1.0, 0.5, 1.0), segs=10, rings=8, mat=m_pupil),
        ],
        "OwlEyes",
    )
    set_origin(owl_eyes, (0.0, -0.116, 0.386))

    parent_keep_transform(owl_eyes, owl_head)
    parent_keep_transform(owl_head, owl_body)
    parent_keep_transform(wing_l, owl_body)
    parent_keep_transform(wing_r, owl_body)
    export_glb("ledger_owl.glb")


def build_xunxun_rabbit():
    """Soft-touch matte vinyl Courier Rabbit mascot with sage-mint neckerchief."""
    reset_scene()
    m_fur = make_mat("BunnyFur", (0.985, 0.96, 0.915), roughness=0.72)
    m_ear_in = make_mat("BunnyPink", (0.96, 0.68, 0.68), roughness=0.74)
    m_scarf = make_mat("BunnyScarf", (0.20, 0.66, 0.56), roughness=0.66)
    m_eye = make_mat("BunnyEye", (0.10, 0.09, 0.11), roughness=0.08, coat=0.8)

    body = join_objects(
        [
            add_sphere("TorsoOval", 0.124, loc=(0.0, 0.02, 0.138), scale=(0.94, 1.28, 0.92), segs=20, rings=14, mat=m_fur),
            add_sphere("CottonTail", 0.050, loc=(0.0, 0.178, 0.158), segs=14, rings=10, mat=m_fur),
            add_cyl("Neckerchief", 0.082, 0.034, loc=(0.0, -0.086, 0.178), rot=(0.45, 0, 0), verts=16, mat=m_scarf, bevel=0.008),
        ],
        "RabbitBody",
    )
    set_origin(body, (0.0, 0.02, 0.12))

    fore_legs = join_objects(
        [
            add_cyl("ForeL", 0.030, 0.10, loc=(-0.052, -0.078, 0.052), verts=12, mat=m_fur),
            add_cyl("ForeR", 0.030, 0.10, loc=(0.052, -0.078, 0.052), verts=12, mat=m_fur),
            add_sphere("PawFL", 0.033, loc=(-0.052, -0.088, 0.018), scale=(0.9, 1.2, 0.55), segs=12, rings=8, mat=m_fur),
            add_sphere("PawFR", 0.033, loc=(0.052, -0.088, 0.018), scale=(0.9, 1.2, 0.55), segs=12, rings=8, mat=m_fur),
        ],
        "ForeLegs",
    )
    set_origin(fore_legs, (0.0, -0.078, 0.10))

    hind_legs = join_objects(
        [
            add_sphere("HaunchL", 0.055, loc=(-0.064, 0.085, 0.078), scale=(0.75, 1.1, 0.95), segs=14, rings=10, mat=m_fur),
            add_sphere("HaunchR", 0.055, loc=(0.064, 0.085, 0.078), scale=(0.75, 1.1, 0.95), segs=14, rings=10, mat=m_fur),
            add_sphere("PawHL", 0.039, loc=(-0.064, 0.065, 0.020), scale=(0.85, 1.45, 0.5), segs=12, rings=8, mat=m_fur),
            add_sphere("PawHR", 0.039, loc=(0.064, 0.065, 0.020), scale=(0.85, 1.45, 0.5), segs=12, rings=8, mat=m_fur),
        ],
        "HindLegs",
    )
    set_origin(hind_legs, (0.0, 0.085, 0.10))

    head = join_objects(
        [
            add_sphere("BunnySkull", 0.104, loc=(0.0, -0.115, 0.238), scale=(1.04, 1.06, 0.96), segs=20, rings=14, mat=m_fur),
            add_sphere("BunnyCheekL", 0.039, loc=(-0.068, -0.158, 0.214), scale=(0.9, 0.8, 0.75), segs=12, rings=8, mat=m_fur),
            add_sphere("BunnyCheekR", 0.039, loc=(0.068, -0.158, 0.214), scale=(0.9, 0.8, 0.75), segs=12, rings=8, mat=m_fur),
            add_sphere("BunnyNose", 0.018, loc=(0.0, -0.218, 0.232), scale=(1.0, 0.7, 0.75), segs=10, rings=8, mat=m_ear_in),
            add_sphere("BunnyEyeL", 0.019, loc=(-0.058, -0.190, 0.256), segs=12, rings=8, mat=m_eye),
            add_sphere("BunnyEyeR", 0.019, loc=(0.058, -0.190, 0.256), segs=12, rings=8, mat=m_eye),
        ],
        "RabbitHead",
    )
    set_origin(head, (0.0, -0.095, 0.19))

    ear_l = join_objects(
        [
            add_sphere("EarLOuter", 0.039, loc=(-0.046, -0.095, 0.390), scale=(0.68, 0.42, 2.35), rot=(-0.12, -0.14, 0), segs=14, rings=10, mat=m_fur),
            add_sphere("EarLInner", 0.023, loc=(-0.046, -0.105, 0.388), scale=(0.62, 0.28, 1.95), rot=(-0.12, -0.14, 0), segs=10, rings=8, mat=m_ear_in),
        ],
        "EarL",
    )
    set_origin(ear_l, (-0.044, -0.095, 0.310))

    ear_r = join_objects(
        [
            add_sphere("EarROuter", 0.039, loc=(0.046, -0.095, 0.390), scale=(0.68, 0.42, 2.35), rot=(-0.12, 0.14, 0), segs=14, rings=10, mat=m_fur),
            add_sphere("EarRInner", 0.023, loc=(0.046, -0.105, 0.388), scale=(0.62, 0.28, 1.95), rot=(-0.12, 0.14, 0), segs=10, rings=8, mat=m_ear_in),
        ],
        "EarR",
    )
    set_origin(ear_r, (0.044, -0.095, 0.310))

    parent_keep_transform(ear_l, head)
    parent_keep_transform(ear_r, head)
    parent_keep_transform(head, body)
    parent_keep_transform(fore_legs, body)
    parent_keep_transform(hind_legs, body)
    export_glb("xunxun_rabbit.glb")


def build_campus_tree():
    """Two Point Museum sculpted topiary tree in warm terracotta & honey-oak planter box."""
    reset_scene()
    m_oak = make_mat("PlanterOak", (0.79, 0.61, 0.40), roughness=0.56)
    m_terra = make_mat("PlanterTerracotta", (0.81, 0.49, 0.36), roughness=0.66)
    m_rim = make_mat("PlanterCeramic", (0.96, 0.935, 0.88), roughness=0.54, coat=0.12)
    m_soil = make_mat("PlanterSoil", (0.36, 0.28, 0.22), roughness=0.88)
    m_pebble = make_mat("PlanterPebble", (0.84, 0.81, 0.75), roughness=0.62)
    m_trunk = make_mat("TreeTrunk", (0.49, 0.35, 0.24), roughness=0.76)
    m_leaf_deep = make_mat("LeafDeep", (0.25, 0.54, 0.39), roughness=0.70)
    m_leaf_mid = make_mat("LeafMid", (0.36, 0.67, 0.46), roughness=0.68)
    m_leaf_light = make_mat("LeafLight", (0.50, 0.77, 0.51), roughness=0.66)
    m_leaf_warm = make_mat("LeafWarm", (0.64, 0.83, 0.49), roughness=0.64)

    planter_parts = [
        add_box("PlanterBase", (0.70, 0.70, 0.055), loc=(0, 0, 0.028), mat=m_oak, bevel=0.016, segs=2),
        add_box("PlanterBody", (0.64, 0.64, 0.16), loc=(0, 0, 0.13), mat=m_terra, bevel=0.032, segs=3),
        add_box("PlanterLip", (0.69, 0.69, 0.040), loc=(0, 0, 0.21), mat=m_rim, bevel=0.014, segs=2),
        add_box("Soil", (0.54, 0.54, 0.036), loc=(0, 0, 0.216), mat=m_soil, bevel=0.008),
        add_sphere("Pebble1", 0.044, loc=(-0.15, -0.14, 0.235), scale=(1.2, 0.9, 0.55), segs=10, rings=6, mat=m_pebble),
        add_sphere("Pebble2", 0.038, loc=(0.16, -0.11, 0.235), scale=(1.1, 1.0, 0.52), segs=10, rings=6, mat=m_pebble),
        add_sphere("Pebble3", 0.040, loc=(0.08, 0.16, 0.235), scale=(1.0, 1.2, 0.52), segs=10, rings=6, mat=m_pebble),
    ]
    planter = join_objects(planter_parts, "TreePlanter")
    bake_vertex_ao(planter, strength=0.30, max_dist=0.38)

    canopy_parts = [
        add_cone("TrunkMain", 0.072, 0.042, 0.58, loc=(0, 0, 0.47), verts=14, mat=m_trunk),
        add_cone("BranchL", 0.035, 0.018, 0.26, loc=(-0.09, -0.02, 0.66), rot=(0.08, -0.58, 0.0), verts=10, mat=m_trunk),
        add_cone("BranchR", 0.033, 0.016, 0.24, loc=(0.09, 0.03, 0.70), rot=(-0.10, 0.52, 0.0), verts=10, mat=m_trunk),
        add_sphere("CrownCore", 0.27, loc=(0.0, 0.0, 0.83), scale=(1.10, 1.04, 0.88), segs=18, rings=12, mat=m_leaf_deep),
        add_sphere("CrownUpper", 0.24, loc=(-0.04, 0.03, 1.07), scale=(1.05, 0.98, 0.90), segs=18, rings=12, mat=m_leaf_light),
        add_sphere("CrownApex", 0.17, loc=(0.03, -0.02, 1.25), scale=(1.06, 0.98, 0.86), segs=16, rings=10, mat=m_leaf_warm),
        add_sphere("CrownEast", 0.20, loc=(0.22, -0.04, 0.90), scale=(1.06, 0.96, 0.88), segs=16, rings=10, mat=m_leaf_mid),
        add_sphere("CrownWest", 0.19, loc=(-0.22, 0.04, 0.86), scale=(1.04, 0.98, 0.86), segs=16, rings=10, mat=m_leaf_mid),
        add_sphere("CrownFront", 0.17, loc=(-0.11, -0.19, 0.79), scale=(1.05, 0.95, 0.86), segs=14, rings=10, mat=m_leaf_light),
        add_sphere("CrownBack", 0.18, loc=(0.11, 0.18, 0.85), scale=(1.02, 0.96, 0.88), segs=14, rings=10, mat=m_leaf_deep),
        add_sphere("CrownSunL", 0.15, loc=(-0.16, -0.08, 1.02), scale=(1.06, 0.96, 0.84), segs=14, rings=10, mat=m_leaf_warm),
        add_sphere("CrownSunR", 0.14, loc=(0.17, 0.06, 1.04), scale=(1.04, 0.96, 0.84), segs=14, rings=10, mat=m_leaf_light),
    ]
    canopy = join_objects(canopy_parts, "TreeCanopy")
    set_origin(canopy, (0.0, 0.0, 0.22))
    bake_vertex_ao(canopy, strength=0.34, max_dist=0.46)
    export_glb("campus_tree.glb")


def build_data_shuttle():
    """Tactile warm-ivory & brass miniature courier pod carrying faction-dyed `ShuttleAccent` data crate."""
    reset_scene()
    m_shell = make_mat("ShuttleShell", (0.97, 0.95, 0.90), roughness=0.44, coat=0.28)
    m_dark = make_mat("ShuttleGlass", (0.18, 0.23, 0.30), roughness=0.14, coat=0.65)
    m_accent = make_mat(
        "ShuttleAccent",
        (0.20, 0.62, 0.92),
        roughness=0.24,
        emission=(0.20, 0.62, 0.92),
        emission_strength=0.95,
    )
    m_brass = make_mat("ShuttleBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.86)

    parts = [
        add_box("Skid", (0.25, 0.38, 0.04), loc=(0, 0, 0.03), mat=m_brass, bevel=0.014, segs=2),
        add_box("Hull", (0.28, 0.44, 0.12), loc=(0, 0, 0.10), mat=m_shell, bevel=0.044, segs=3),
        add_box("CabGlass", (0.22, 0.14, 0.07), loc=(0, -0.10, 0.17), mat=m_dark, bevel=0.022, segs=2),
        add_box("DataStripe", (0.295, 0.22, 0.038), loc=(0, 0.06, 0.12), mat=m_accent, bevel=0.010, segs=2),
        add_box("DataCrate", (0.19, 0.19, 0.13), loc=(0, 0.08, 0.21), mat=m_accent, bevel=0.026, segs=2),
    ]
    shuttle = join_objects(parts, "DataShuttle")
    bake_vertex_ao(shuttle, strength=0.24, max_dist=0.30)
    export_glb("data_shuttle.glb")


def build_campus_lounge_props():
    """
    Two Point Campus Storytelling Lounge Ensemble (placed against West Cutaway Wall by Slurm Lounge):
    1) Retro-modern Sage & Cream Espresso / Energy-Drink Vending Machine (`x = -0.62`)
    2) Wall-mounted Honey-Oak Research Kanban Whiteboard with sticky notes (`x = +0.44, z = 0.72..1.42`)
    3) Sculpted Terracotta & Cream Monstera Plant (`x = +1.18`)
    Built facing -Y (front -> +Z in Three.js; rotate +90 deg around Y in Three.js to face +X into room!).
    """
    reset_scene()
    m_cream = make_mat("LoungeCream", (0.97, 0.945, 0.89), roughness=0.56, coat=0.14)
    m_sage = make_mat("LoungeSage", (0.43, 0.64, 0.56), roughness=0.54)
    m_oak = make_mat("PlanterOak", (0.80, 0.62, 0.42), roughness=0.56)
    m_terra = make_mat("LoungeTerracotta", (0.81, 0.48, 0.35), roughness=0.64)
    m_brass = make_mat("LoungeBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.86)
    m_dark = make_mat("LoungeInset", (0.16, 0.20, 0.26), roughness=0.46)
    m_glow = make_mat("VendingGlow", (1.0, 0.95, 0.84), roughness=0.20, emission=(1.0, 0.92, 0.74), emission_strength=0.65)
    m_board = make_mat("WhiteboardSurface", (0.99, 0.985, 0.97), roughness=0.32, coat=0.40)
    m_note_amber = make_mat("NoteAmber", (0.98, 0.76, 0.28), roughness=0.66)
    m_note_coral = make_mat("NoteCoral", (0.96, 0.46, 0.38), roughness=0.66)
    m_note_mint = make_mat("NoteMint", (0.26, 0.78, 0.62), roughness=0.66)
    m_note_sky = make_mat("NoteSky", (0.28, 0.64, 0.94), roughness=0.66)
    m_leaf = make_mat("LeafMid", (0.32, 0.64, 0.44), roughness=0.64)

    parts = [
        # 1. Retro-Modern Vending & Espresso Kiosk at x = -0.62
        add_box("VendPlinth", (0.64, 0.46, 0.08), loc=(-0.62, 0.0, 0.04), mat=m_oak, bevel=0.018),
        add_box("VendBody", (0.62, 0.44, 1.12), loc=(-0.62, 0.01, 0.63), mat=m_sage, bevel=0.042, segs=3),
        add_box("VendRoof", (0.65, 0.47, 0.06), loc=(-0.62, 0.01, 1.21), mat=m_cream, bevel=0.022),
        add_box("VendWindowFrame", (0.40, 0.04, 0.56), loc=(-0.69, -0.205, 0.80), mat=m_cream, bevel=0.012),
        add_box("VendWindowBack", (0.35, 0.02, 0.50), loc=(-0.69, -0.195, 0.80), mat=m_glow, bevel=0.006),
        add_box("VendPayPanel", (0.11, 0.04, 0.42), loc=(-0.40, -0.205, 0.80), mat=m_cream, bevel=0.010),
        add_box("VendCoinSlot", (0.06, 0.045, 0.09), loc=(-0.40, -0.215, 0.88), mat=m_brass, bevel=0.004),
        add_box("VendPickup", (0.46, 0.06, 0.16), loc=(-0.62, -0.195, 0.28), mat=m_dark, bevel=0.014),
    ]
    # Tiny colorful drink cans inside vending showcase
    can_mats = [m_note_coral, m_note_sky, m_note_mint, m_note_amber]
    for row_i, sz in enumerate((0.92, 0.69)):
        for col_i in range(3):
            parts.append(
                add_cyl(
                    f"VendCan_{row_i}_{col_i}",
                    0.028,
                    0.095,
                    loc=(-0.79 + col_i * 0.10, -0.202, sz),
                    verts=12,
                    mat=can_mats[(row_i * 3 + col_i) % 4],
                )
            )

    # 2. Wall-Mounted Kanban Research Whiteboard at x = +0.36, hanging against wall (y = +0.16)
    wb_y = 0.16
    parts.extend(
        [
            add_box("WbFrame", (1.06, 0.055, 0.66), loc=(0.36, wb_y, 0.96), mat=m_oak, bevel=0.014),
            add_box("WbBoard", (0.98, 0.035, 0.58), loc=(0.36, wb_y - 0.016, 0.96), mat=m_board, bevel=0.006),
            add_box("WbTray", (0.92, 0.085, 0.028), loc=(0.36, wb_y - 0.045, 0.64), mat=m_brass, bevel=0.006),
            # Sticky notes & mini chart bars on the whiteboard
            add_box("Sticky1", (0.11, 0.014, 0.11), loc=(0.02, wb_y - 0.034, 1.09), rot=(0, 0.08, 0), mat=m_note_amber, bevel=0.003),
            add_box("Sticky2", (0.11, 0.014, 0.11), loc=(0.17, wb_y - 0.034, 1.08), rot=(0, -0.06, 0), mat=m_note_mint, bevel=0.003),
            add_box("Sticky3", (0.11, 0.014, 0.11), loc=(0.04, wb_y - 0.034, 0.92), rot=(0, -0.05, 0), mat=m_note_coral, bevel=0.003),
            add_box("Sticky4", (0.11, 0.014, 0.11), loc=(0.19, wb_y - 0.034, 0.93), rot=(0, 0.07, 0), mat=m_note_sky, bevel=0.003),
            add_box("ChartBar1", (0.065, 0.014, 0.16), loc=(0.48, wb_y - 0.034, 0.88), mat=m_note_sky, bevel=0.003),
            add_box("ChartBar2", (0.065, 0.014, 0.28), loc=(0.58, wb_y - 0.034, 0.94), mat=m_note_mint, bevel=0.003),
            add_box("ChartBar3", (0.065, 0.014, 0.22), loc=(0.68, wb_y - 0.034, 0.91), mat=m_note_amber, bevel=0.003),
        ]
    )

    # 3. Potted Monstera / Fiddle-Leaf Plant at x = +1.12
    px = 1.12
    parts.extend(
        [
            add_cyl("PotStand", 0.16, 0.06, loc=(px, -0.02, 0.03), verts=18, mat=m_oak, bevel=0.008),
            add_cone("PotBody", 0.145, 0.185, 0.28, loc=(px, -0.02, 0.19), verts=20, mat=m_terra),
            add_torus("PotRim", 0.182, 0.020, loc=(px, -0.02, 0.33), major_segs=22, minor_segs=8, mat=m_cream),
        ]
    )
    for li in range(5):
        ang = li * (2.0 * math.pi / 5.0) + 0.35
        lx = px + math.cos(ang) * 0.12
        ly = -0.02 + math.sin(ang) * 0.12
        parts.append(
            add_cyl(f"PlantStem_{li}", 0.012, 0.26, loc=(lx * 0.4 + px * 0.6, ly * 0.4 - 0.012, 0.43), rot=(math.sin(ang) * 0.32, -math.cos(ang) * 0.32, 0), verts=8, mat=m_sage)
        )
        parts.append(
            add_sphere(
                f"PlantLeaf_{li}",
                0.115,
                loc=(lx, ly, 0.56 + (li % 2) * 0.07),
                scale=(1.18, 0.86, 0.22),
                rot=(math.sin(ang) * 0.42, -math.cos(ang) * 0.42, ang),
                segs=14,
                rings=8,
                mat=m_leaf,
            )
        )

    lounge_all = join_objects(parts, "CampusLoungeProps")
    bake_vertex_ao(lounge_all, strength=0.30, max_dist=0.46)
    export_glb("campus_lounge_props.glb")


def build_museum_stanchion_ring():
    """
    Two Point Museum Ceremonial Brass Stanchions, Draped Burgundy Velvet Ropes & Brass Exhibit Lectern
    encircling the DeepSeek LLM Crystal Observatory Dome (`r = 1.62m`, open front entrance facing -Y -> +Z).
    """
    reset_scene()
    m_brass = make_mat("MuseumBrass", (0.87, 0.69, 0.37), roughness=0.22, metallic=0.88)
    m_velvet = make_mat("MuseumVelvet", (0.58, 0.16, 0.24), roughness=0.76, coat=0.06)
    m_walnut = make_mat("MuseumWalnut", (0.42, 0.28, 0.19), roughness=0.52)
    m_ivory = make_mat("MuseumPlaqueIvory", (0.97, 0.94, 0.88), roughness=0.42)

    radius = 1.60
    # 8 posts spanning 132 deg -> 408 deg (open front entrance centered at -Y = 270 deg = -90 deg!)
    # Wait: in Blender XY plane, -Y is angle -90 deg (270 deg).
    # So to leave the front gap centered at -Y (270 deg), start at -38 deg (322 deg) going CCW around +Y (90 deg) to 218 deg!
    start_deg = -36.0
    end_deg = 216.0
    n_posts = 8
    post_angles = [
        math.radians(start_deg + i * ((end_deg - start_deg) / (n_posts - 1)))
        for i in range(n_posts)
    ]

    parts = []
    post_tops = []
    for idx, ang in enumerate(post_angles):
        px = math.cos(ang) * radius
        py = math.sin(ang) * radius
        post_tops.append((px, py))
        parts.extend(
            [
                add_cyl(f"StanchionBase_{idx}", 0.088, 0.026, loc=(px, py, 0.013), verts=18, mat=m_brass, bevel=0.006),
                add_cone(f"StanchionBell_{idx}", 0.072, 0.022, 0.036, loc=(px, py, 0.042), verts=16, mat=m_brass),
                add_cyl(f"StanchionShaft_{idx}", 0.018, 0.44, loc=(px, py, 0.27), verts=12, mat=m_brass),
                add_torus(f"StanchionCollar_{idx}", 0.026, 0.007, loc=(px, py, 0.44), major_segs=16, minor_segs=6, mat=m_brass),
                add_sphere(f"StanchionFinial_{idx}", 0.032, loc=(px, py, 0.505), segs=14, rings=10, mat=m_brass),
            ]
        )

    # Catenary-draped velvet rope segments between consecutive stanchions
    rope_segs = 7
    for idx in range(n_posts - 1):
        x0, y0 = post_tops[idx]
        x1, y1 = post_tops[idx + 1]
        for s in range(rope_segs):
            t0 = s / rope_segs
            t1 = (s + 1) / rope_segs
            tm = 0.5 * (t0 + t1)
            sag0 = math.sin(t0 * math.pi) * 0.11
            sag1 = math.sin(t1 * math.pi) * 0.11
            p0 = Vector((x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0, 0.44 - sag0))
            p1 = Vector((x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1, 0.44 - sag1))
            diff = p1 - p0
            seg_len = diff.length
            mid = (p0 + p1) * 0.5
            rot_quat = Vector((0, 0, 1)).rotation_difference(diff.normalized())
            rot_euler = rot_quat.to_euler()
            mat_seg = m_brass if (s == 0 or s == rope_segs - 1) else m_velvet
            r_seg = 0.017 if (s == 0 or s == rope_segs - 1) else 0.015
            parts.append(
                add_cyl(
                    f"VelvetRope_{idx}_{s}",
                    r_seg,
                    seg_len * 1.08,
                    loc=(mid.x, mid.y, mid.z),
                    rot=(rot_euler.x, rot_euler.y, rot_euler.z),
                    verts=10,
                    mat=mat_seg,
                )
            )

    # Miniature Angled Walnut & Brass Museum Lectern beside left front entrance (-1.12, -1.16)
    lx, ly = -1.16, -1.08
    parts.extend(
        [
            add_box("LecternBase", (0.24, 0.20, 0.032), loc=(lx, ly, 0.016), rot=(0, 0, -0.35), mat=m_brass, bevel=0.008),
            add_cyl("LecternPedestal", 0.022, 0.46, loc=(lx, ly, 0.25), verts=12, mat=m_brass),
            add_box("LecternBoard", (0.32, 0.22, 0.028), loc=(lx, ly, 0.49), rot=(0.55, 0.0, -0.35), mat=m_walnut, bevel=0.008),
            add_box("LecternPlate", (0.26, 0.16, 0.012), loc=(lx - 0.004, ly - 0.008, 0.504), rot=(0.55, 0.0, -0.35), mat=m_ivory, bevel=0.003),
        ]
    )

    ring_all = join_objects(parts, "MuseumStanchionRing")
    bake_vertex_ao(ring_all, strength=0.24, max_dist=0.36)
    export_glb("museum_stanchion_ring.glb")


def build_wall_lab_console():
    """
    Two Point Campus Science Lab Wall Diagnostic Console & Patch Panel (`1.34 x 0.42 x 1.24`).
    Placed against the inside face of the West Cutaway Wall behind BigMem/CPU racks.
    """
    reset_scene()
    m_ivory = make_mat("ConsoleIvory", (0.97, 0.945, 0.895), roughness=0.52, coat=0.14)
    m_oak = make_mat("PlanterOak", (0.80, 0.62, 0.42), roughness=0.56)
    m_sage = make_mat("ConsoleSage", (0.44, 0.63, 0.55), roughness=0.52)
    m_brass = make_mat("ConsoleBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.86)
    m_dark = make_mat("ConsoleScreenBg", (0.12, 0.17, 0.23), roughness=0.22, coat=0.55)
    m_trace_mint = make_mat("TraceMint", (0.20, 0.86, 0.64), roughness=0.18, emission=(0.18, 0.85, 0.62), emission_strength=0.95)
    m_trace_amber = make_mat("TraceAmber", (0.98, 0.74, 0.24), roughness=0.18, emission=(0.98, 0.72, 0.20), emission_strength=0.85)

    parts = [
        # Lower Credenza Cabinet + Honey-Oak Worktop
        add_box("CredenzaPlinth", (1.30, 0.38, 0.07), loc=(0, 0.02, 0.035), mat=m_oak, bevel=0.014),
        add_box("CredenzaBody", (1.26, 0.35, 0.52), loc=(0, 0.03, 0.32), mat=m_ivory, bevel=0.024, segs=3),
        add_box("DoorLeft", (0.56, 0.03, 0.42), loc=(-0.31, -0.15, 0.32), mat=m_sage, bevel=0.010),
        add_box("DoorRight", (0.56, 0.03, 0.42), loc=(0.31, -0.15, 0.32), mat=m_sage, bevel=0.010),
        add_box("HandleL", (0.025, 0.03, 0.10), loc=(-0.08, -0.17, 0.34), mat=m_brass, bevel=0.004),
        add_box("HandleR", (0.025, 0.03, 0.10), loc=(0.08, -0.17, 0.34), mat=m_brass, bevel=0.004),
        add_box("OakCounter", (1.34, 0.42, 0.046), loc=(0, 0.01, 0.60), mat=m_oak, bevel=0.014),
        # Dual Retro-Modern Oscilloscope / Telemetry Monitors sitting on the Oak Worktop
        add_box("ScopeHousingL", (0.38, 0.24, 0.27), loc=(-0.34, 0.01, 0.76), rot=(0, 0, -0.12), mat=m_ivory, bevel=0.022),
        add_box("ScopeScreenL", (0.28, 0.03, 0.18), loc=(-0.35, -0.105, 0.77), rot=(0, 0, -0.12), mat=m_dark, bevel=0.008),
        add_box("ScopeWaveL", (0.22, 0.034, 0.024), loc=(-0.35, -0.11, 0.77), rot=(0, 0.18, -0.12), mat=m_trace_mint, bevel=0.003),
        add_box("ScopeHousingR", (0.34, 0.22, 0.24), loc=(0.24, 0.02, 0.74), rot=(0, 0, 0.10), mat=m_ivory, bevel=0.020),
        add_box("ScopeScreenR", (0.24, 0.03, 0.15), loc=(0.25, -0.085, 0.75), rot=(0, 0, 0.10), mat=m_dark, bevel=0.008),
        add_box("ScopeWaveR", (0.18, 0.034, 0.022), loc=(0.25, -0.09, 0.75), rot=(0, -0.14, 0.10), mat=m_trace_amber, bevel=0.003),
        # Wall-Mounted Fiber Patch Panel & Brass Conduit Risers at rear (+Y)
        add_box("PatchPanelFrame", (0.94, 0.06, 0.22), loc=(-0.05, 0.17, 1.05), mat=m_dark, bevel=0.010),
        add_box("PatchPanelTrim", (0.98, 0.04, 0.25), loc=(-0.05, 0.185, 1.05), mat=m_brass, bevel=0.008),
        add_cyl("ConduitRiser1", 0.018, 0.64, loc=(0.52, 0.17, 0.92), verts=12, mat=m_brass),
        add_cyl("ConduitRiser2", 0.018, 0.64, loc=(0.59, 0.17, 0.92), verts=12, mat=m_brass),
    ]
    for pi in range(6):
        parts.append(
            add_sphere(
                f"PatchLed_{pi}",
                0.016,
                loc=(-0.38 + pi * 0.13, 0.135, 1.05),
                segs=10,
                rings=8,
                mat=m_trace_mint if pi != 4 else m_trace_amber,
            )
        )

    console_all = join_objects(parts, "WallLabConsole")
    bake_vertex_ao(console_all, strength=0.30, max_dist=0.45)
    export_glb("wall_lab_console.glb")


if __name__ == "__main__":
    build_researcher()
    build_accel_pod_base()
    build_llm_reactor_dome()
    build_bigmem_tower()
    build_cpu_blade_rack()
    build_storage_silo()
    build_cold_vault()
    build_ledger_owl()
    build_xunxun_rabbit()
    build_campus_tree()
    build_data_shuttle()
    build_campus_lounge_props()
    build_museum_stanchion_ring()
    build_wall_lab_console()
    print("ALL_14_MUSEUM_DIORAMA_GLB_READY")
