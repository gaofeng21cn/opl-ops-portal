"""
Blender 5.3 headless generator for OPL Ops Portal `#compute` 3D Research Commons `.glb` assets.

Coordinate convention:
- Build each asset resting on Blender Z = 0, facing -Y (front), +Z up.
- Export with `export_yup=True` so in Three.js it rests on Y = 0, faces +Z, +Y up.
- Look up Principled BSDF by `node.type == 'BSDF_PRINCIPLED'` and set inputs via
  `input.identifier` (Blender 5.3 locale-safe).
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_bsdf(mat):
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    return bsdf


def make_mat(name, color, roughness=0.55, metallic=0.0, emission=None, emission_strength=0.0, coat=0.0):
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


def add_bevel(obj, width=0.014, segments=2):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(32)


def add_box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, bevel=0.012, segs=2, smooth=False):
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


def add_cyl(name, radius, depth, loc=(0, 0, 0), rot=(0, 0, 0), verts=22, mat=None, bevel=0.0):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    if mat:
        assign_mat(obj, mat)
    smooth_shade(obj)
    return obj


def add_cone(name, r1, r2, depth, loc=(0, 0, 0), rot=(0, 0, 0), verts=18, mat=None):
    bpy.ops.mesh.primitive_cone_add(
        vertices=verts, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot
    )
    obj = bpy.context.active_object
    obj.name = name
    if mat:
        assign_mat(obj, mat)
    smooth_shade(obj)
    return obj


def add_sphere(name, radius, loc=(0, 0, 0), scale=(1, 1, 1), rot=(0, 0, 0), segs=20, rings=14, mat=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=radius, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if mat:
        assign_mat(obj, mat)
    smooth_shade(obj)
    return obj


def add_torus(name, major_r, minor_r, loc=(0, 0, 0), rot=(0, 0, 0), major_segs=26, minor_segs=10, mat=None):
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
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=False,
    )
    size_kb = os.path.getsize(path) / 1024
    print(f"EXPORTED {filename}: {size_kb:.1f} KB")


def _make_fan_rotor(name, cx, cy, cz, radius, m_hub, m_blade, blade_count=6):
    parts = [
        add_cyl(f"{name}_Hub", radius * 0.34, 0.036, loc=(cx, cy, cz), verts=14, mat=m_hub, bevel=0.004),
    ]
    for bi in range(blade_count):
        ang = bi * (2.0 * math.pi / blade_count)
        bx = cx + math.cos(ang) * radius * 0.56
        by = cy + math.sin(ang) * radius * 0.56
        parts.append(
            add_box(
                f"{name}_B{bi}",
                (radius * 0.62, radius * 0.22, 0.014),
                loc=(bx, by, cz),
                rot=(0.28, 0.0, ang),
                mat=m_blade,
                bevel=0.002,
            )
        )
    rotor = join_objects(parts, name)
    set_origin(rotor, (cx, cy, cz))
    return rotor


def build_researcher():
    """Articulated HPC researcher avatar (supports active tuning, sleeping hold, and queued stances)."""
    reset_scene()
    m_shirt = make_mat("ResearcherShirt", (0.14, 0.46, 0.72), roughness=0.62, coat=0.10)
    m_coat = make_mat("LabCoat", (0.94, 0.95, 0.97), roughness=0.72)
    m_badge = make_mat("IdBadge", (0.22, 0.74, 0.96), roughness=0.28, emission=(0.18, 0.68, 0.94), emission_strength=0.35)
    m_skin = make_mat("ResearcherSkin", (0.96, 0.82, 0.70), roughness=0.70)
    m_hair = make_mat("ResearcherHair", (0.18, 0.15, 0.14), roughness=0.80)
    m_pants = make_mat("ResearcherPants", (0.19, 0.22, 0.28), roughness=0.78)
    m_shoe = make_mat("ResearcherShoe", (0.26, 0.29, 0.35), roughness=0.58)
    m_eye = make_mat("ResearcherEye", (0.09, 0.09, 0.11), roughness=0.16)
    m_spark = make_mat("EyeCatch", (1.0, 1.0, 1.0), roughness=0.12, emission=(1.0, 1.0, 1.0), emission_strength=0.4)
    m_cheek = make_mat("ResearcherCheek", (0.94, 0.62, 0.58), roughness=0.76)
    m_frame = make_mat("GlassesFrame", (0.28, 0.34, 0.42), roughness=0.28, metallic=0.78)

    left_leg = join_objects(
        [
            add_cyl("LegLMesh", 0.054, 0.18, loc=(-0.070, 0.0, 0.13), verts=14, mat=m_pants),
            add_sphere("ShoeL", 0.060, loc=(-0.070, -0.030, 0.035), scale=(0.95, 1.30, 0.58), segs=14, rings=10, mat=m_shoe),
        ],
        "LeftLeg",
    )
    set_origin(left_leg, (-0.070, 0.0, 0.21))

    right_leg = join_objects(
        [
            add_cyl("LegRMesh", 0.054, 0.18, loc=(0.070, 0.0, 0.13), verts=14, mat=m_pants),
            add_sphere("ShoeR", 0.060, loc=(0.070, -0.030, 0.035), scale=(0.95, 1.30, 0.58), segs=14, rings=10, mat=m_shoe),
        ],
        "RightLeg",
    )
    set_origin(right_leg, (0.070, 0.0, 0.21))

    # Crisp lab coat open over ResearcherShirt hoodie core + glowing lanyard ID badge
    t_parts = [
        add_sphere("HoodieCore", 0.148, loc=(0.0, 0.0, 0.35), scale=(0.98, 0.86, 1.14), segs=18, rings=14, mat=m_shirt),
        add_box("CoatSideL", (0.095, 0.20, 0.23), loc=(-0.095, -0.01, 0.33), mat=m_coat, bevel=0.016),
        add_box("CoatSideR", (0.095, 0.20, 0.23), loc=(0.095, -0.01, 0.33), mat=m_coat, bevel=0.016),
        add_box("CoatBack", (0.24, 0.07, 0.24), loc=(0.0, 0.095, 0.335), mat=m_coat, bevel=0.016),
        add_box("LanyardBadge", (0.048, 0.018, 0.062), loc=(0.075, -0.125, 0.37), mat=m_badge, bevel=0.004),
        add_cyl("HoodCollar", 0.094, 0.052, loc=(0.0, 0.01, 0.49), verts=16, mat=m_shirt),
    ]
    torso = join_objects(t_parts, "Torso")
    set_origin(torso, (0.0, 0.0, 0.21))

    h_parts = [
        add_sphere("HeadBall", 0.146, loc=(0.0, 0.0, 0.64), scale=(1.04, 1.0, 0.98), segs=22, rings=16, mat=m_skin),
        add_sphere("EarL", 0.031, loc=(-0.146, 0.01, 0.635), scale=(0.55, 0.85, 1.0), segs=10, rings=8, mat=m_skin),
        add_sphere("EarR", 0.031, loc=(0.146, 0.01, 0.635), scale=(0.55, 0.85, 1.0), segs=10, rings=8, mat=m_skin),
        add_sphere("Nose", 0.017, loc=(0.0, -0.145, 0.626), scale=(0.9, 0.8, 0.75), segs=10, rings=8, mat=m_skin),
        add_sphere("CheekL", 0.024, loc=(-0.085, -0.120, 0.612), scale=(1.0, 0.35, 0.65), segs=10, rings=8, mat=m_cheek),
        add_sphere("CheekR", 0.024, loc=(0.085, -0.120, 0.612), scale=(1.0, 0.35, 0.65), segs=10, rings=8, mat=m_cheek),
    ]
    head = join_objects(h_parts, "Head")
    set_origin(head, (0.0, 0.0, 0.51))

    eyes = join_objects(
        [
            add_sphere("EyeL", 0.0185, loc=(-0.052, -0.136, 0.648), segs=12, rings=10, mat=m_eye),
            add_sphere("EyeR", 0.0185, loc=(0.052, -0.136, 0.648), segs=12, rings=10, mat=m_eye),
            add_sphere("CatchL", 0.006, loc=(-0.046, -0.150, 0.655), segs=8, rings=6, mat=m_spark),
            add_sphere("CatchR", 0.006, loc=(0.058, -0.150, 0.655), segs=8, rings=6, mat=m_spark),
        ],
        "Eyes",
    )
    set_origin(eyes, (0.0, -0.137, 0.648))

    hair = join_objects(
        [
            add_sphere("HairMain", 0.156, loc=(0.0, 0.026, 0.695), scale=(1.05, 1.03, 0.74), segs=18, rings=12, mat=m_hair),
            add_sphere("HairFringe", 0.082, loc=(-0.044, -0.098, 0.735), scale=(1.32, 0.64, 0.55), segs=12, rings=8, mat=m_hair),
            add_sphere("HairCowlick", 0.040, loc=(0.035, 0.015, 0.795), scale=(0.60, 0.85, 1.20), segs=10, rings=8, mat=m_hair),
        ],
        "Hair",
    )
    set_origin(hair, (0.0, 0.0, 0.64))

    glasses = join_objects(
        [
            add_torus("RimL", 0.036, 0.0045, loc=(-0.054, -0.142, 0.648), rot=(math.radians(90), 0, 0), major_segs=18, minor_segs=6, mat=m_frame),
            add_torus("RimR", 0.036, 0.0045, loc=(0.054, -0.142, 0.648), rot=(math.radians(90), 0, 0), major_segs=18, minor_segs=6, mat=m_frame),
            add_box("Bridge", (0.036, 0.006, 0.006), loc=(0.0, -0.144, 0.652), mat=m_frame, bevel=0.001),
        ],
        "Glasses",
    )
    set_origin(glasses, (0.0, -0.142, 0.648))

    left_arm = join_objects(
        [
            add_cyl("SleeveL", 0.046, 0.18, loc=(-0.182, -0.02, 0.35), rot=(0.25, 0.0, 0.12), verts=12, mat=m_coat),
            add_cyl("CuffL", 0.042, 0.035, loc=(-0.192, -0.042, 0.275), rot=(0.25, 0.0, 0.12), verts=12, mat=m_shirt),
            add_sphere("HandL", 0.041, loc=(-0.196, -0.052, 0.252), segs=12, rings=10, mat=m_skin),
        ],
        "LeftArm",
    )
    set_origin(left_arm, (-0.178, 0.0, 0.42))

    right_arm = join_objects(
        [
            add_cyl("SleeveR", 0.046, 0.18, loc=(0.182, -0.02, 0.35), rot=(0.25, 0.0, -0.12), verts=12, mat=m_coat),
            add_cyl("CuffR", 0.042, 0.035, loc=(0.192, -0.042, 0.275), rot=(0.25, 0.0, -0.12), verts=12, mat=m_shirt),
            add_sphere("HandR", 0.041, loc=(0.196, -0.052, 0.252), segs=12, rings=10, mat=m_skin),
        ],
        "RightArm",
    )
    set_origin(right_arm, (0.178, 0.0, 0.42))

    parent_keep_transform(eyes, head)
    parent_keep_transform(hair, head)
    parent_keep_transform(glasses, head)
    parent_keep_transform(head, torso)
    parent_keep_transform(left_arm, torso)
    parent_keep_transform(right_arm, torso)

    export_glb("researcher.glb")


def build_accel_pod_base():
    """
    Precision single-card GPU / PPU docking pod base (`0.58 x 0.66` footprint).
    Leaves center cylindrical well (`r=0.19, z=0.16..0.78`) cleanly open for the
    dynamic R3F glowing VRAM liquid cylinder, and hosts an articulated top turbine rotor (`PodRotor`).
    """
    reset_scene()
    m_chassis = make_mat("PodChassis", (0.20, 0.24, 0.30), roughness=0.36, metallic=0.52)
    m_trim = make_mat("PodTrim", (0.13, 0.16, 0.21), roughness=0.32, metallic=0.68)
    m_copper = make_mat("PodCopper", (0.82, 0.49, 0.28), roughness=0.26, metallic=0.88)
    m_blade = make_mat("RotorMetal", (0.64, 0.72, 0.82), roughness=0.24, metallic=0.82)

    parts = [
        # Chamfered docking socket base
        add_box("PodPlinth", (0.56, 0.64, 0.13), loc=(0, 0.02, 0.065), mat=m_chassis, bevel=0.024, segs=2),
        # Recessed PCIe / SXM dock collar ring
        add_cyl("WellBase", 0.215, 0.05, loc=(0, 0.04, 0.145), verts=24, mat=m_trim, bevel=0.006),
        add_torus("WellCollar", 0.205, 0.020, loc=(0, 0.04, 0.17), major_segs=24, minor_segs=8, mat=m_copper),
        # 4 precision corner pillars framing the glass VRAM column (up to Z = 0.84)
        add_cyl("PostFL", 0.022, 0.68, loc=(-0.185, -0.145, 0.50), verts=12, mat=m_trim),
        add_cyl("PostFR", 0.022, 0.68, loc=(0.185, -0.145, 0.50), verts=12, mat=m_trim),
        add_cyl("PostBL", 0.024, 0.68, loc=(-0.185, 0.225, 0.50), verts=12, mat=m_chassis),
        add_cyl("PostBR", 0.024, 0.68, loc=(0.185, 0.225, 0.50), verts=12, mat=m_chassis),
        # Rear copper heatsink spine
        add_box("RearSpine", (0.34, 0.08, 0.62), loc=(0, 0.255, 0.48), mat=m_trim, bevel=0.01),
        # Top turbine shroud crown at Z = 0.85
        add_cyl("TopCapRim", 0.225, 0.055, loc=(0, 0.04, 0.855), verts=24, mat=m_chassis, bevel=0.008),
        add_torus("TopShroud", 0.195, 0.022, loc=(0, 0.04, 0.885), major_segs=24, minor_segs=8, mat=m_trim),
        # Front micro-console rail (facing -Y) where active researchers tune or sleeping researchers doze!
        add_box("ConsolePedestal", (0.34, 0.10, 0.24), loc=(0, -0.255, 0.18), mat=m_trim, bevel=0.012),
        add_box("ConsoleDesk", (0.40, 0.16, 0.04), loc=(0, -0.265, 0.31), rot=(0.24, 0, 0), mat=m_chassis, bevel=0.008),
    ]
    for fi in range(5):
        parts.append(
            add_box(f"RearFin{fi}", (0.28, 0.035, 0.026), loc=(0, 0.30, 0.26 + fi * 0.105), mat=m_copper, bevel=0.003)
        )

    join_objects(parts, "PodBody")
    _make_fan_rotor("PodRotor", 0.0, 0.04, 0.885, 0.165, m_copper, m_blade, blade_count=6)
    export_glb("accel_pod_base.glb")


def build_llm_reactor_dome():
    """
    Public LLM Inference Service Reactor Pedestal & Articulated Core (`nodeMode === 'inference_service'`).
    The outer translucent Sky-Cobalt glass hemisphere is rendered with physical transmission/fresnel in R3F
    for crystal-clear depth sorting, while Blender provides the machined octagonal plinth, 8 radial tensor
    conduits, articulated gimbal rings (`FluxRingOuter`, `FluxRingInner`), and levitating core (`ReactorCore`).
    """
    reset_scene()
    m_base = make_mat("ReactorPlinth", (0.17, 0.21, 0.27), roughness=0.34, metallic=0.58)
    m_metal = make_mat("ReactorTitanium", (0.48, 0.56, 0.66), roughness=0.28, metallic=0.78)
    m_copper = make_mat("ReactorCopper", (0.84, 0.54, 0.30), roughness=0.26, metallic=0.88)
    m_cobalt = make_mat(
        "ReactorCobalt",
        (0.16, 0.68, 0.96),
        roughness=0.18,
        emission=(0.14, 0.64, 0.96),
        emission_strength=1.5,
    )

    parts = [
        add_cyl("OctaPlinth", 1.38, 0.16, loc=(0, 0, 0.08), verts=8, mat=m_base, bevel=0.024),
        add_cyl("InnerStage", 1.12, 0.10, loc=(0, 0, 0.20), verts=16, mat=m_metal, bevel=0.015),
        add_torus("DomeFlange", 1.06, 0.042, loc=(0, 0, 0.26), major_segs=32, minor_segs=10, mat=m_copper),
        add_cyl("CorePedestal", 0.34, 0.26, loc=(0, 0, 0.36), verts=16, mat=m_base, bevel=0.014),
    ]
    # 8 radial tensor card blades feeding the central inference core
    for i in range(8):
        ang = i * (math.pi / 4.0)
        rx = math.cos(ang) * 0.72
        ry = math.sin(ang) * 0.72
        parts.append(
            add_box(
                f"TensorUnit_{i}",
                (0.42, 0.18, 0.24),
                loc=(rx, ry, 0.36),
                rot=(0, 0, ang),
                mat=m_base,
                bevel=0.012,
            )
        )
        parts.append(
            add_box(
                f"TensorBus_{i}",
                (0.38, 0.045, 0.04),
                loc=(rx * 0.88, ry * 0.88, 0.49),
                rot=(0, 0, ang),
                mat=m_cobalt,
                bevel=0.005,
            )
        )

    join_objects(parts, "ReactorBase")

    # Articulated levitating octa-crystal core at Z = 0.96
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.25, location=(0, 0, 0.96))
    core = bpy.context.active_object
    core.name = "ReactorCore"
    assign_mat(core, m_cobalt)
    set_origin(core, (0, 0, 0.96))

    ring_outer = add_torus(
        "FluxRingOuter", 0.48, 0.022, loc=(0, 0, 0.96), rot=(0.45, 0.2, 0), major_segs=28, minor_segs=8, mat=m_copper
    )
    set_origin(ring_outer, (0, 0, 0.96))

    ring_inner = add_torus(
        "FluxRingInner", 0.36, 0.018, loc=(0, 0, 0.96), rot=(-0.4, 0.5, 0), major_segs=24, minor_segs=8, mat=m_metal
    )
    set_origin(ring_inner, (0, 0, 0.96))

    export_glb("llm_reactor_dome.glb")


def build_bigmem_tower():
    """
    High-Memory (`>= 512 GiB` / `1 TB`) Liquid-Cooled Monolith Chassis (`1.06 x 0.86 x 1.58`).
    Left front recess (`x = -0.24, y = -0.39, z = 0.22..1.34`) frames the glowing Sapphire RAM column;
    Right front recess (`x = +0.18, y = -0.39, z = 0.26..1.30`) frames the live 3D CPU core matrix;
    Top hosts dual articulated cooling fans (`FanL`, `FanR`).
    """
    reset_scene()
    m_chassis = make_mat("BigMemChassis", (0.21, 0.26, 0.33), roughness=0.36, metallic=0.48)
    m_dark = make_mat("BigMemInset", (0.12, 0.15, 0.20), roughness=0.42, metallic=0.55)
    m_copper = make_mat("BigMemCopper", (0.82, 0.50, 0.29), roughness=0.26, metallic=0.88)
    m_blade = make_mat("BigMemBlade", (0.64, 0.72, 0.82), roughness=0.25, metallic=0.80)

    parts = [
        add_box("BasePlinth", (1.08, 0.88, 0.12), loc=(0, 0, 0.06), mat=m_dark, bevel=0.02),
        add_box("MainTower", (1.02, 0.80, 1.42), loc=(0, 0.02, 0.83), mat=m_chassis, bevel=0.032, segs=3),
        # Left Sapphire RAM sight-channel frame
        add_box("RamWellBack", (0.28, 0.08, 1.16), loc=(-0.26, -0.36, 0.80), mat=m_dark, bevel=0.01),
        add_cyl("CoolantPipeL", 0.024, 1.24, loc=(-0.43, -0.37, 0.82), verts=12, mat=m_copper),
        add_cyl("CoolantPipeMid", 0.020, 1.24, loc=(-0.09, -0.37, 0.82), verts=12, mat=m_copper),
        # Right CPU Core Matrix recessed bezel
        add_box("CoreMatrixWell", (0.46, 0.06, 1.16), loc=(0.21, -0.37, 0.80), mat=m_dark, bevel=0.012),
        # Top dual fan shrouds at Z = 1.55
        add_torus("ShroudL", 0.19, 0.024, loc=(-0.24, 0.02, 1.55), major_segs=22, minor_segs=8, mat=m_dark),
        add_torus("ShroudR", 0.19, 0.024, loc=(0.24, 0.02, 1.55), major_segs=22, minor_segs=8, mat=m_dark),
    ]
    join_objects(parts, "BigMemBody")
    _make_fan_rotor("FanL", -0.24, 0.02, 1.55, 0.16, m_copper, m_blade, blade_count=6)
    _make_fan_rotor("FanR", 0.24, 0.02, 1.55, 0.16, m_copper, m_blade, blade_count=6)
    export_glb("bigmem_tower.glb")


def build_cpu_blade_rack():
    """
    Standard / High-Density Slurm Parallel CPU Blade Rack (`0.82 x 0.76 x 1.36`).
    8 crisp horizontal compute blades facing -Y + articulated top exhaust fan (`RackFan`).
    """
    reset_scene()
    m_frame = make_mat("RackFrame", (0.19, 0.23, 0.29), roughness=0.38, metallic=0.52)
    m_sled = make_mat("BladeSled", (0.28, 0.33, 0.41), roughness=0.34, metallic=0.62)
    m_copper = make_mat("RackCopper", (0.80, 0.48, 0.28), roughness=0.28, metallic=0.86)
    m_blade = make_mat("RackFanMetal", (0.62, 0.70, 0.80), roughness=0.26, metallic=0.80)

    parts = [
        add_box("RackPlinth", (0.84, 0.78, 0.10), loc=(0, 0, 0.05), mat=m_frame, bevel=0.018),
        add_box("RackShell", (0.78, 0.72, 1.22), loc=(0, 0.02, 0.71), mat=m_frame, bevel=0.024),
        add_torus("TopShroud", 0.20, 0.024, loc=(0, 0.02, 1.33), major_segs=22, minor_segs=8, mat=m_frame),
    ]
    for bi in range(8):
        bz = 0.20 + bi * 0.135
        parts.append(
            add_box(f"Blade_{bi}", (0.66, 0.08, 0.098), loc=(0, -0.325, bz), mat=m_sled, bevel=0.01)
        )
        parts.append(
            add_box(f"Handle_{bi}", (0.08, 0.03, 0.06), loc=(-0.27, -0.365, bz), mat=m_copper, bevel=0.004)
        )

    join_objects(parts, "CpuRackBody")
    _make_fan_rotor("RackFan", 0.0, 0.02, 1.33, 0.17, m_copper, m_blade, blade_count=6)
    export_glb("cpu_blade_rack.glb")


def build_storage_silo():
    """
    Writable Shared Storage Cylindrical Silo (`r ~ 0.66, h ~ 1.62`).
    Features structural rings, brass manifold valves, and an open front sight-window recess
    where R3F renders the live glowing storage capacity liquid column & I/O pulse rings.
    """
    reset_scene()
    m_shell = make_mat("SiloShell", (0.23, 0.28, 0.35), roughness=0.35, metallic=0.56)
    m_dark = make_mat("SiloInset", (0.12, 0.15, 0.20), roughness=0.42, metallic=0.52)
    m_brass = make_mat("SiloBrass", (0.83, 0.65, 0.33), roughness=0.26, metallic=0.88)

    parts = [
        add_cyl("SiloPlinth", 0.72, 0.12, loc=(0, 0, 0.06), verts=28, mat=m_dark, bevel=0.02),
        add_cyl("SiloCore", 0.58, 1.32, loc=(0, 0.04, 0.78), verts=28, mat=m_shell, bevel=0.016),
        add_sphere("SiloDome", 0.58, loc=(0, 0.04, 1.44), scale=(1.0, 1.0, 0.36), segs=28, rings=12, mat=m_shell),
        # Structural compression rings
        add_torus("BandLow", 0.59, 0.024, loc=(0, 0.04, 0.34), major_segs=28, minor_segs=8, mat=m_dark),
        add_torus("BandMid", 0.59, 0.024, loc=(0, 0.04, 0.82), major_segs=28, minor_segs=8, mat=m_dark),
        add_torus("BandHigh", 0.59, 0.024, loc=(0, 0.04, 1.28), major_segs=28, minor_segs=8, mat=m_dark),
        # Front vertical sight-glass housing frame (facing -Y at y = -0.54)
        add_box("SightFrameL", (0.045, 0.08, 1.08), loc=(-0.18, -0.52, 0.80), mat=m_brass, bevel=0.006),
        add_box("SightFrameR", (0.045, 0.08, 1.08), loc=(0.18, -0.52, 0.80), mat=m_brass, bevel=0.006),
        add_box("SightWellBack", (0.31, 0.05, 1.04), loc=(0.0, -0.51, 0.80), mat=m_dark, bevel=0.006),
        # Side brass pressure manifold pipe
        add_cyl("ManifoldPipe", 0.036, 1.12, loc=(0.61, -0.08, 0.72), verts=14, mat=m_brass),
        add_torus("ValveWheel", 0.085, 0.016, loc=(0.66, -0.14, 0.78), rot=(0, math.radians(90), 0), major_segs=18, minor_segs=6, mat=m_brass),
    ]
    join_objects(parts, "StorageSilo")
    export_glb("storage_silo.glb")


def build_cold_vault():
    """
    Read-Only Cold Archive Vault (`1.04 x 0.76 x 1.38`) with frosted ice-blue armored doors,
    articulated brass vault handwheel (`VaultWheel`), and top brass perch rail for the Ledger Owl!
    """
    reset_scene()
    m_vault = make_mat("VaultArmor", (0.20, 0.25, 0.32), roughness=0.38, metallic=0.60)
    m_ice = make_mat("VaultIcePanel", (0.56, 0.74, 0.88), roughness=0.22, metallic=0.20, coat=0.35)
    m_brass = make_mat("VaultBrass", (0.83, 0.65, 0.34), roughness=0.26, metallic=0.88)

    parts = [
        add_box("VaultPlinth", (1.06, 0.78, 0.10), loc=(0, 0, 0.05), mat=m_vault, bevel=0.018),
        add_box("VaultBody", (1.00, 0.70, 1.24), loc=(0, 0.02, 0.72), mat=m_vault, bevel=0.028, segs=3),
        # Twin armored ice-blue cold archive doors
        add_box("DoorL", (0.41, 0.05, 1.04), loc=(-0.225, -0.335, 0.72), mat=m_ice, bevel=0.012),
        add_box("DoorR", (0.41, 0.05, 1.04), loc=(0.225, -0.335, 0.72), mat=m_ice, bevel=0.012),
        add_cyl("HingeL1", 0.022, 0.12, loc=(-0.45, -0.35, 0.98), verts=12, mat=m_brass),
        add_cyl("HingeL2", 0.022, 0.12, loc=(-0.45, -0.35, 0.46), verts=12, mat=m_brass),
        add_cyl("HingeR1", 0.022, 0.12, loc=(0.45, -0.35, 0.98), verts=12, mat=m_brass),
        add_cyl("HingeR2", 0.022, 0.12, loc=(0.45, -0.35, 0.46), verts=12, mat=m_brass),
        # Top brass perch bar at Z = 1.40 for Ledger Owl
        add_cyl("PerchPostL", 0.018, 0.08, loc=(-0.22, -0.10, 1.37), verts=10, mat=m_brass),
        add_cyl("PerchPostR", 0.018, 0.08, loc=(0.22, -0.10, 1.37), verts=10, mat=m_brass),
        add_cyl("PerchBar", 0.020, 0.52, loc=(0, -0.10, 1.41), rot=(0, math.radians(90), 0), verts=12, mat=m_brass),
    ]
    join_objects(parts, "ColdVaultBody")

    wheel_parts = [
        add_torus("WheelRim", 0.11, 0.018, loc=(0.12, -0.375, 0.72), rot=(math.radians(90), 0, 0), major_segs=20, minor_segs=8, mat=m_brass),
        add_cyl("WheelHub", 0.036, 0.04, loc=(0.12, -0.37, 0.72), rot=(math.radians(90), 0, 0), verts=14, mat=m_brass),
    ]
    for si in range(3):
        ang = si * (math.pi / 3.0)
        wheel_parts.append(
            add_box(f"WheelSpoke_{si}", (0.20, 0.016, 0.018), loc=(0.12, -0.375, 0.72), rot=(0, ang, 0), mat=m_brass, bevel=0.002)
        )
    wheel = join_objects(wheel_parts, "VaultWheel")
    set_origin(wheel, (0.12, -0.375, 0.72))

    export_glb("cold_vault.glb")


def build_ledger_owl():
    """Articulated OPL Ledger Owl guardian mascot (perches on Cold Archive Vault)."""
    reset_scene()
    m_plumage = make_mat("OwlPlumage", (0.36, 0.31, 0.28), roughness=0.72)
    m_wing = make_mat("OwlWing", (0.28, 0.24, 0.22), roughness=0.70)
    m_belly = make_mat("OwlBelly", (0.93, 0.87, 0.76), roughness=0.78)
    m_scarf = make_mat("OwlScarf", (0.08, 0.48, 0.70), roughness=0.62)
    m_gold = make_mat("OwlEyeGold", (0.98, 0.78, 0.22), roughness=0.22, emission=(0.98, 0.74, 0.18), emission_strength=0.45)
    m_pupil = make_mat("OwlPupil", (0.08, 0.08, 0.10), roughness=0.15)
    m_beak = make_mat("OwlBeak", (0.86, 0.62, 0.26), roughness=0.38, metallic=0.25)

    talons = [
        add_sphere(f"Talon_{sx}", 0.036, loc=(sx, -0.025, 0.024), scale=(0.8, 1.35, 0.55), segs=10, rings=8, mat=m_beak)
        for sx in (-0.055, 0.055)
    ]
    body_parts = talons + [
        add_sphere("BodyMain", 0.145, loc=(0.0, 0.0, 0.165), scale=(1.0, 0.92, 1.15), segs=18, rings=14, mat=m_plumage),
        add_sphere("BellyPatch", 0.118, loc=(0.0, -0.042, 0.155), scale=(0.88, 0.75, 1.04), segs=16, rings=12, mat=m_belly),
        add_box("TailFeathers", (0.11, 0.10, 0.035), loc=(0.0, 0.13, 0.08), rot=(-0.38, 0, 0), mat=m_wing, bevel=0.008),
        add_cyl("CollarRing", 0.112, 0.036, loc=(0.0, -0.005, 0.275), verts=16, mat=m_scarf, bevel=0.006),
    ]
    owl_body = join_objects(body_parts, "OwlBody")
    set_origin(owl_body, (0.0, 0.0, 0.0))

    wing_l = join_objects(
        [add_sphere("WingLMesh", 0.105, loc=(-0.148, 0.01, 0.165), scale=(0.34, 0.78, 1.22), rot=(0.12, 0.0, 0.16), segs=14, rings=10, mat=m_wing)],
        "OwlWingL",
    )
    set_origin(wing_l, (-0.125, 0.01, 0.245))

    wing_r = join_objects(
        [add_sphere("WingRMesh", 0.105, loc=(0.148, 0.01, 0.165), scale=(0.34, 0.78, 1.22), rot=(0.12, 0.0, -0.16), segs=14, rings=10, mat=m_wing)],
        "OwlWingR",
    )
    set_origin(wing_r, (0.125, 0.01, 0.245))

    head_parts = [
        add_sphere("HeadDome", 0.132, loc=(0.0, -0.005, 0.375), scale=(1.08, 0.96, 0.94), segs=18, rings=14, mat=m_plumage),
        add_sphere("FaceDiscL", 0.062, loc=(-0.052, -0.088, 0.378), scale=(1.0, 0.45, 0.95), segs=14, rings=10, mat=m_belly),
        add_sphere("FaceDiscR", 0.062, loc=(0.052, -0.088, 0.378), scale=(1.0, 0.45, 0.95), segs=14, rings=10, mat=m_belly),
        add_cone("TuftL", 0.036, 0.006, 0.095, loc=(-0.098, -0.01, 0.485), rot=(0.12, -0.38, 0), verts=10, mat=m_wing),
        add_cone("TuftR", 0.036, 0.006, 0.095, loc=(0.098, -0.01, 0.485), rot=(0.12, 0.38, 0), verts=10, mat=m_wing),
        add_cone("Beak", 0.026, 0.004, 0.062, loc=(0.0, -0.136, 0.352), rot=(math.radians(102), 0, 0), verts=10, mat=m_beak),
    ]
    owl_head = join_objects(head_parts, "OwlHead")
    set_origin(owl_head, (0.0, 0.0, 0.285))

    owl_eyes = join_objects(
        [
            add_sphere("OwlIrisL", 0.034, loc=(-0.052, -0.112, 0.382), scale=(1.0, 0.55, 1.0), segs=12, rings=10, mat=m_gold),
            add_sphere("OwlIrisR", 0.034, loc=(0.052, -0.112, 0.382), scale=(1.0, 0.55, 1.0), segs=12, rings=10, mat=m_gold),
            add_sphere("OwlPupilL", 0.018, loc=(-0.052, -0.126, 0.382), scale=(1.0, 0.5, 1.0), segs=10, rings=8, mat=m_pupil),
            add_sphere("OwlPupilR", 0.018, loc=(0.052, -0.126, 0.382), scale=(1.0, 0.5, 1.0), segs=10, rings=8, mat=m_pupil),
        ],
        "OwlEyes",
    )
    set_origin(owl_eyes, (0.0, -0.115, 0.382))

    parent_keep_transform(owl_eyes, owl_head)
    parent_keep_transform(owl_head, owl_body)
    parent_keep_transform(wing_l, owl_body)
    parent_keep_transform(wing_r, owl_body)

    export_glb("ledger_owl.glb")


def build_xunxun_rabbit():
    """Articulated Xunxun Rabbit mascot (patrols the central optical corridor)."""
    reset_scene()
    m_fur = make_mat("BunnyFur", (0.97, 0.95, 0.91), roughness=0.74)
    m_ear_in = make_mat("BunnyPink", (0.95, 0.68, 0.68), roughness=0.76)
    m_scarf = make_mat("BunnyScarf", (0.06, 0.54, 0.78), roughness=0.64)
    m_eye = make_mat("BunnyEye", (0.11, 0.09, 0.10), roughness=0.16)

    body = join_objects(
        [
            add_sphere("TorsoOval", 0.118, loc=(0.0, 0.02, 0.135), scale=(0.90, 1.28, 0.88), segs=18, rings=14, mat=m_fur),
            add_sphere("CottonTail", 0.044, loc=(0.0, 0.175, 0.155), segs=12, rings=10, mat=m_fur),
            add_cyl("Neckerchief", 0.078, 0.028, loc=(0.0, -0.085, 0.175), rot=(0.45, 0, 0), verts=14, mat=m_scarf, bevel=0.005),
        ],
        "RabbitBody",
    )
    set_origin(body, (0.0, 0.02, 0.12))

    fore_legs = join_objects(
        [
            add_cyl("ForeL", 0.028, 0.10, loc=(-0.052, -0.078, 0.052), verts=10, mat=m_fur),
            add_cyl("ForeR", 0.028, 0.10, loc=(0.052, -0.078, 0.052), verts=10, mat=m_fur),
            add_sphere("PawFL", 0.030, loc=(-0.052, -0.088, 0.018), scale=(0.9, 1.2, 0.55), segs=10, rings=8, mat=m_fur),
            add_sphere("PawFR", 0.030, loc=(0.052, -0.088, 0.018), scale=(0.9, 1.2, 0.55), segs=10, rings=8, mat=m_fur),
        ],
        "ForeLegs",
    )
    set_origin(fore_legs, (0.0, -0.078, 0.10))

    hind_legs = join_objects(
        [
            add_sphere("HaunchL", 0.052, loc=(-0.064, 0.085, 0.078), scale=(0.75, 1.1, 0.95), segs=12, rings=10, mat=m_fur),
            add_sphere("HaunchR", 0.052, loc=(0.064, 0.085, 0.078), scale=(0.75, 1.1, 0.95), segs=12, rings=10, mat=m_fur),
            add_sphere("PawHL", 0.036, loc=(-0.064, 0.065, 0.020), scale=(0.85, 1.45, 0.5), segs=10, rings=8, mat=m_fur),
            add_sphere("PawHR", 0.036, loc=(0.064, 0.065, 0.020), scale=(0.85, 1.45, 0.5), segs=10, rings=8, mat=m_fur),
        ],
        "HindLegs",
    )
    set_origin(hind_legs, (0.0, 0.085, 0.10))

    head = join_objects(
        [
            add_sphere("BunnySkull", 0.096, loc=(0.0, -0.115, 0.235), scale=(1.02, 1.06, 0.95), segs=18, rings=14, mat=m_fur),
            add_sphere("BunnyCheekL", 0.036, loc=(-0.065, -0.155, 0.212), scale=(0.9, 0.8, 0.75), segs=10, rings=8, mat=m_fur),
            add_sphere("BunnyCheekR", 0.036, loc=(0.065, -0.155, 0.212), scale=(0.9, 0.8, 0.75), segs=10, rings=8, mat=m_fur),
            add_sphere("BunnyNose", 0.016, loc=(0.0, -0.212, 0.228), scale=(1.0, 0.7, 0.75), segs=10, rings=8, mat=m_ear_in),
            add_sphere("BunnyEyeL", 0.017, loc=(-0.056, -0.185, 0.252), segs=10, rings=8, mat=m_eye),
            add_sphere("BunnyEyeR", 0.017, loc=(0.056, -0.185, 0.252), segs=10, rings=8, mat=m_eye),
        ],
        "RabbitHead",
    )
    set_origin(head, (0.0, -0.095, 0.19))

    ear_l = join_objects(
        [
            add_sphere("EarLOuter", 0.036, loc=(-0.044, -0.095, 0.385), scale=(0.68, 0.42, 2.35), rot=(-0.12, -0.14, 0), segs=14, rings=10, mat=m_fur),
            add_sphere("EarLInner", 0.022, loc=(-0.044, -0.104, 0.382), scale=(0.62, 0.28, 1.95), rot=(-0.12, -0.14, 0), segs=10, rings=8, mat=m_ear_in),
        ],
        "EarL",
    )
    set_origin(ear_l, (-0.042, -0.095, 0.305))

    ear_r = join_objects(
        [
            add_sphere("EarROuter", 0.036, loc=(0.044, -0.095, 0.385), scale=(0.68, 0.42, 2.35), rot=(-0.12, 0.14, 0), segs=14, rings=10, mat=m_fur),
            add_sphere("EarRInner", 0.022, loc=(0.044, -0.104, 0.382), scale=(0.62, 0.28, 1.95), rot=(-0.12, 0.14, 0), segs=10, rings=8, mat=m_ear_in),
        ],
        "EarR",
    )
    set_origin(ear_r, (0.042, -0.095, 0.305))

    parent_keep_transform(ear_l, head)
    parent_keep_transform(ear_r, head)
    parent_keep_transform(head, body)
    parent_keep_transform(fore_legs, body)
    parent_keep_transform(hind_legs, body)

    export_glb("xunxun_rabbit.glb")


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
    print("ALL_9_HPC_COMMONS_GLB_READY")
