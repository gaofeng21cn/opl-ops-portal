"""
Blender headless generator for OPL Ops Portal `#compute` 3D Fresh Research Campus `.glb` assets.

Visual direction: Sunlit Campus Diorama — soft ceramic whites, light oak, sage green,
brushed brass, rounded bevels, smooth shading, and open showcase windows so real-time
faction-colored energy stacks and telemetry animations pop cleanly in an orthographic view.

Coordinate convention:
- Build each asset resting on Blender Z = 0, facing -Y (front), +Z up.
- Export with `export_yup=True` so in Three.js it rests on Y = 0, faces +Z, +Y up.
- Look up Principled BSDF by `node.type == 'BSDF_PRINCIPLED'` and set inputs via
  `input.identifier` (Blender 5.3 locale-safe).
"""
import math
import os
import bpy
from mathutils import Vector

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


def make_mat(name, color, roughness=0.52, metallic=0.0, emission=None, emission_strength=0.0, coat=0.0):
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


def add_bevel(obj, width=0.016, segments=2):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(32)


def add_box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, bevel=0.014, segs=2, smooth=True):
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
    2.1-head chibi ceramic-vinyl researcher avatar for instant isometric silhouette readability.
    Dyeable materials: `ResearcherShirt` (inner hoodie), `ResearcherAccent` (campus beret cap + brim),
    and `IdBadge` (glowing lanyard). Articulated pivots match ResearcherAvatar.tsx.
    """
    reset_scene()
    m_shirt = make_mat("ResearcherShirt", (0.20, 0.58, 0.86), roughness=0.52, coat=0.14)
    m_accent = make_mat("ResearcherAccent", (0.20, 0.58, 0.86), roughness=0.46, coat=0.16)
    m_coat = make_mat("LabCoat", (0.97, 0.98, 0.99), roughness=0.58, coat=0.08)
    m_badge = make_mat("IdBadge", (0.26, 0.78, 0.96), roughness=0.28, emission=(0.22, 0.72, 0.95), emission_strength=0.4)
    m_skin = make_mat("ResearcherSkin", (0.98, 0.85, 0.75), roughness=0.62, coat=0.08)
    m_hair = make_mat("ResearcherHair", (0.24, 0.18, 0.16), roughness=0.70)
    m_pants = make_mat("ResearcherPants", (0.26, 0.31, 0.39), roughness=0.68)
    m_shoe = make_mat("ResearcherShoe", (0.94, 0.95, 0.97), roughness=0.48)
    m_sole = make_mat("ResearcherSole", (0.74, 0.62, 0.48), roughness=0.66)
    m_eye = make_mat("ResearcherEye", (0.12, 0.11, 0.13), roughness=0.12)
    m_spark = make_mat("EyeCatch", (1.0, 1.0, 1.0), roughness=0.08, emission=(1.0, 1.0, 1.0), emission_strength=0.6)
    m_cheek = make_mat("ResearcherCheek", (0.96, 0.62, 0.60), roughness=0.72)
    m_frame = make_mat("GlassesFrame", (0.58, 0.46, 0.34), roughness=0.28, metallic=0.72)
    m_pocket = make_mat("CoatTrim", (0.86, 0.90, 0.94), roughness=0.55)

    left_leg = join_objects(
        [
            add_cyl("LegLMesh", 0.056, 0.165, loc=(-0.068, 0.0, 0.125), verts=16, mat=m_pants),
            add_sphere("ShoeL", 0.064, loc=(-0.068, -0.026, 0.042), scale=(0.95, 1.28, 0.56), segs=16, rings=10, mat=m_shoe),
            add_cyl("SoleL", 0.060, 0.022, loc=(-0.068, -0.024, 0.014), verts=14, mat=m_sole),
        ],
        "LeftLeg",
    )
    set_origin(left_leg, (-0.068, 0.0, 0.20))

    right_leg = join_objects(
        [
            add_cyl("LegRMesh", 0.056, 0.165, loc=(0.068, 0.0, 0.125), verts=16, mat=m_pants),
            add_sphere("ShoeR", 0.064, loc=(0.068, -0.026, 0.042), scale=(0.95, 1.28, 0.56), segs=16, rings=10, mat=m_shoe),
            add_cyl("SoleR", 0.060, 0.022, loc=(0.068, -0.024, 0.014), verts=14, mat=m_sole),
        ],
        "RightLeg",
    )
    set_origin(right_leg, (0.068, 0.0, 0.20))

    # Crisp open ceramic-white lab coat over dyed campus hoodie + pocket + lanyard badge
    t_parts = [
        add_sphere("HoodieCore", 0.150, loc=(0.0, 0.0, 0.34), scale=(1.02, 0.88, 1.12), segs=22, rings=14, mat=m_shirt),
        add_box("CoatSideL", (0.105, 0.205, 0.245), loc=(-0.095, -0.008, 0.325), mat=m_coat, bevel=0.022, segs=3),
        add_box("CoatSideR", (0.105, 0.205, 0.245), loc=(0.095, -0.008, 0.325), mat=m_coat, bevel=0.022, segs=3),
        add_box("CoatBack", (0.255, 0.085, 0.25), loc=(0.0, 0.095, 0.33), mat=m_coat, bevel=0.022, segs=3),
        add_box("CoatLapelL", (0.052, 0.032, 0.11), loc=(-0.068, -0.108, 0.395), rot=(0.0, 0.34, 0.12), mat=m_pocket, bevel=0.008),
        add_box("CoatLapelR", (0.052, 0.032, 0.11), loc=(0.068, -0.108, 0.395), rot=(0.0, -0.34, -0.12), mat=m_pocket, bevel=0.008),
        add_box("PocketL", (0.062, 0.020, 0.055), loc=(-0.10, -0.112, 0.275), mat=m_pocket, bevel=0.006),
        add_box("LanyardBadge", (0.054, 0.020, 0.068), loc=(0.072, -0.130, 0.355), mat=m_badge, bevel=0.005),
        add_cyl("HoodCollar", 0.102, 0.056, loc=(0.0, 0.008, 0.475), verts=18, mat=m_shirt, bevel=0.01),
    ]
    torso = join_objects(t_parts, "Torso")
    set_origin(torso, (0.0, 0.0, 0.20))

    # Larger, cuter 2.1-head chibi silhouette for high readability from isometric camera
    h_parts = [
        add_sphere("HeadBall", 0.188, loc=(0.0, 0.0, 0.655), scale=(1.06, 1.0, 0.96), segs=26, rings=18, mat=m_skin),
        add_sphere("EarL", 0.038, loc=(-0.192, 0.01, 0.648), scale=(0.55, 0.85, 1.0), segs=12, rings=8, mat=m_skin),
        add_sphere("EarR", 0.038, loc=(0.192, 0.01, 0.648), scale=(0.55, 0.85, 1.0), segs=12, rings=8, mat=m_skin),
        add_sphere("Nose", 0.020, loc=(0.0, -0.185, 0.638), scale=(0.9, 0.8, 0.72), segs=12, rings=8, mat=m_skin),
        add_sphere("CheekL", 0.034, loc=(-0.112, -0.152, 0.620), scale=(1.0, 0.35, 0.62), segs=12, rings=8, mat=m_cheek),
        add_sphere("CheekR", 0.034, loc=(0.112, -0.152, 0.620), scale=(1.0, 0.35, 0.62), segs=12, rings=8, mat=m_cheek),
    ]
    head = join_objects(h_parts, "Head")
    set_origin(head, (0.0, 0.0, 0.495))

    eyes = join_objects(
        [
            add_sphere("EyeL", 0.026, loc=(-0.068, -0.172, 0.665), segs=14, rings=10, mat=m_eye),
            add_sphere("EyeR", 0.026, loc=(0.068, -0.172, 0.665), segs=14, rings=10, mat=m_eye),
            add_sphere("CatchL", 0.009, loc=(-0.060, -0.192, 0.675), segs=10, rings=6, mat=m_spark),
            add_sphere("CatchR", 0.009, loc=(0.076, -0.192, 0.675), segs=10, rings=6, mat=m_spark),
        ],
        "Eyes",
    )
    set_origin(eyes, (0.0, -0.174, 0.665))

    # Layered bangs + faction-colored campus beret hat (pops sharply from above!)
    hair = join_objects(
        [
            add_sphere("HairBack", 0.198, loc=(0.0, 0.032, 0.695), scale=(1.05, 1.02, 0.78), segs=22, rings=14, mat=m_hair),
            add_sphere("FringeL", 0.095, loc=(-0.078, -0.125, 0.755), scale=(1.15, 0.62, 0.56), rot=(0.1, 0, -0.22), segs=14, rings=10, mat=m_hair),
            add_sphere("FringeR", 0.092, loc=(0.074, -0.126, 0.755), scale=(1.15, 0.62, 0.56), rot=(0.1, 0, 0.24), segs=14, rings=10, mat=m_hair),
            add_sphere("SideLockL", 0.055, loc=(-0.168, -0.05, 0.66), scale=(0.55, 0.85, 1.45), segs=12, rings=8, mat=m_hair),
            add_sphere("SideLockR", 0.055, loc=(0.168, -0.05, 0.66), scale=(0.55, 0.85, 1.45), segs=12, rings=8, mat=m_hair),
            # Campus beret tilted slightly to the right in faction accent color
            add_torus("BeretBand", 0.178, 0.022, loc=(0.0, 0.01, 0.775), rot=(0.12, 0.10, 0), major_segs=28, minor_segs=10, mat=m_accent),
            add_sphere("BeretCrown", 0.205, loc=(0.022, 0.02, 0.825), scale=(1.08, 1.04, 0.36), rot=(0.12, 0.14, 0), segs=24, rings=12, mat=m_accent),
            add_sphere("BeretPip", 0.024, loc=(0.032, 0.022, 0.895), segs=12, rings=8, mat=m_coat),
        ],
        "Hair",
    )
    set_origin(hair, (0.0, 0.0, 0.655))

    glasses = join_objects(
        [
            add_torus("RimL", 0.044, 0.0055, loc=(-0.068, -0.180, 0.665), rot=(math.radians(90), 0, 0), major_segs=20, minor_segs=8, mat=m_frame),
            add_torus("RimR", 0.044, 0.0055, loc=(0.068, -0.180, 0.665), rot=(math.radians(90), 0, 0), major_segs=20, minor_segs=8, mat=m_frame),
            add_box("Bridge", (0.044, 0.007, 0.007), loc=(0.0, -0.182, 0.670), mat=m_frame, bevel=0.001),
        ],
        "Glasses",
    )
    set_origin(glasses, (0.0, -0.180, 0.665))

    left_arm = join_objects(
        [
            add_cyl("SleeveL", 0.048, 0.175, loc=(-0.188, -0.02, 0.345), rot=(0.25, 0.0, 0.14), verts=14, mat=m_coat),
            add_cyl("CuffL", 0.045, 0.036, loc=(-0.198, -0.042, 0.270), rot=(0.25, 0.0, 0.14), verts=14, mat=m_shirt),
            add_sphere("HandL", 0.044, loc=(-0.202, -0.052, 0.244), segs=14, rings=10, mat=m_skin),
        ],
        "LeftArm",
    )
    set_origin(left_arm, (-0.182, 0.0, 0.415))

    right_arm = join_objects(
        [
            add_cyl("SleeveR", 0.048, 0.175, loc=(0.188, -0.02, 0.345), rot=(0.25, 0.0, -0.14), verts=14, mat=m_coat),
            add_cyl("CuffR", 0.045, 0.036, loc=(0.198, -0.042, 0.270), rot=(0.25, 0.0, -0.14), verts=14, mat=m_shirt),
            add_sphere("HandR", 0.044, loc=(0.202, -0.052, 0.244), segs=14, rings=10, mat=m_skin),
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
    Modern ceramic-white rounded GPU / PPU campus docking pod (`0.58 x 0.66`).
    Center cylindrical glass well (`r=0.195, z=0.16..0.80`) stays cleanly open for the dynamic
    faction-colored VRAM liquid cylinder, crowned with a crisp dual-ring rotor (`PodRotor`).
    """
    reset_scene()
    m_ceramic = make_mat("PodCeramic", (0.94, 0.96, 0.98), roughness=0.38, coat=0.22)
    m_sage = make_mat("PodTrimSage", (0.52, 0.66, 0.63), roughness=0.42, metallic=0.18)
    m_oak = make_mat("PodOak", (0.80, 0.68, 0.52), roughness=0.52)
    m_brass = make_mat("PodBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.86)
    m_blade = make_mat("RotorMetal", (0.88, 0.92, 0.96), roughness=0.22, metallic=0.68)

    parts = [
        add_box("PodPlinth", (0.58, 0.66, 0.12), loc=(0, 0.02, 0.06), mat=m_ceramic, bevel=0.032, segs=3),
        add_box("PlinthBand", (0.54, 0.62, 0.028), loc=(0, 0.02, 0.125), mat=m_oak, bevel=0.008),
        add_cyl("WellBase", 0.220, 0.046, loc=(0, 0.04, 0.155), verts=28, mat=m_sage, bevel=0.008),
        add_torus("WellCollar", 0.210, 0.020, loc=(0, 0.04, 0.175), major_segs=28, minor_segs=10, mat=m_brass),
        # Slender ceramic corner mullions
        add_cyl("PostFL", 0.019, 0.67, loc=(-0.19, -0.14, 0.505), verts=14, mat=m_ceramic),
        add_cyl("PostFR", 0.019, 0.67, loc=(0.19, -0.14, 0.505), verts=14, mat=m_ceramic),
        add_cyl("PostBL", 0.022, 0.67, loc=(-0.19, 0.22, 0.505), verts=14, mat=m_sage),
        add_cyl("PostBR", 0.022, 0.67, loc=(0.19, 0.22, 0.505), verts=14, mat=m_sage),
        # Rear brushed-brass cooling fin radiator
        add_box("RearSpine", (0.34, 0.075, 0.62), loc=(0, 0.25, 0.49), mat=m_ceramic, bevel=0.016),
        # Rounded turbine crown ring at Z = 0.855
        add_cyl("TopCapRim", 0.232, 0.055, loc=(0, 0.04, 0.855), verts=28, mat=m_ceramic, bevel=0.014),
        add_torus("TopShroud", 0.205, 0.022, loc=(0, 0.04, 0.888), major_segs=28, minor_segs=10, mat=m_sage),
        # Compact oak study console desk on front (-Y)
        add_box("ConsolePedestal", (0.28, 0.09, 0.22), loc=(0, -0.245, 0.17), mat=m_sage, bevel=0.012),
        add_box("ConsoleDesk", (0.42, 0.17, 0.036), loc=(0, -0.26, 0.295), rot=(0.24, 0, 0), mat=m_oak, bevel=0.010),
    ]
    for fi in range(5):
        parts.append(
            add_box(f"RearFin{fi}", (0.28, 0.034, 0.024), loc=(0, 0.295, 0.28 + fi * 0.10), mat=m_brass, bevel=0.004)
        )

    join_objects(parts, "PodBody")
    rotor = _make_fan_rotor("PodRotor", 0.0, 0.04, 0.892, 0.172, m_brass, m_blade, blade_count=6)
    # Add outer spinning accent ring to make fan rotation crisp even zoomed out
    ring = add_torus("PodRotorRing", 0.168, 0.010, loc=(0, 0.04, 0.898), major_segs=24, minor_segs=6, mat=m_brass)
    rotor_all = join_objects([rotor, ring], "PodRotor")
    set_origin(rotor_all, (0.0, 0.04, 0.892))
    export_glb("accel_pod_base.glb")


def build_llm_reactor_dome():
    """
    Fresh campus white geodesic observatory dome pedestal for public LLM inference service.
    Outer translucent glass dome is rendered in R3F for crisp sorting; Blender supplies the
    tiered stone plinth, radial tensor fins, dual brass gimbal rings, and glowing octa core.
    """
    reset_scene()
    m_stone = make_mat("ObsStone", (0.94, 0.96, 0.98), roughness=0.46, coat=0.14)
    m_sage = make_mat("ObsSage", (0.44, 0.64, 0.60), roughness=0.42, metallic=0.16)
    m_oak = make_mat("ObsOak", (0.80, 0.68, 0.52), roughness=0.52)
    m_brass = make_mat("ObsBrass", (0.86, 0.68, 0.36), roughness=0.22, metallic=0.88)
    m_cobalt = make_mat(
        "ReactorCobalt",
        (0.14, 0.64, 0.94),
        roughness=0.18,
        emission=(0.14, 0.66, 0.98),
        emission_strength=1.55,
    )

    parts = [
        add_cyl("OctaPlinth", 1.38, 0.14, loc=(0, 0, 0.07), verts=16, mat=m_stone, bevel=0.028),
        add_cyl("OakDeck", 1.24, 0.06, loc=(0, 0, 0.165), verts=24, mat=m_oak, bevel=0.012),
        add_cyl("InnerStage", 1.08, 0.09, loc=(0, 0, 0.23), verts=24, mat=m_stone, bevel=0.016),
        add_torus("DomeFlange", 1.04, 0.045, loc=(0, 0, 0.275), major_segs=36, minor_segs=10, mat=m_brass),
        add_cyl("CorePedestal", 0.34, 0.28, loc=(0, 0, 0.38), verts=20, mat=m_sage, bevel=0.018),
    ]
    # 6 slender arched observatory meridian ribs framing the glass dome
    for i in range(6):
        ang = i * (math.pi / 3.0)
        rx = math.cos(ang) * 0.72
        ry = math.sin(ang) * 0.72
        parts.append(
            add_box(f"TensorUnit_{i}", (0.38, 0.16, 0.22), loc=(rx, ry, 0.37), rot=(0, 0, ang), mat=m_stone, bevel=0.016)
        )
        parts.append(
            add_box(f"TensorBus_{i}", (0.34, 0.05, 0.042), loc=(rx * 0.88, ry * 0.88, 0.49), rot=(0, 0, ang), mat=m_cobalt, bevel=0.006)
        )
        # Short decorative vertical dome buttress ribs around the flange
        bx = math.cos(ang + math.pi / 6.0) * 1.02
        by = math.sin(ang + math.pi / 6.0) * 1.02
        parts.append(
            add_box(
                f"Buttress_{i}",
                (0.06, 0.08, 0.32),
                loc=(bx, by, 0.40),
                rot=(0.0, 0.0, ang + math.pi / 6.0),
                mat=m_brass,
                bevel=0.008,
            )
        )

    join_objects(parts, "ReactorBase")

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
    """
    Open glass-pavilion style BigMem research tower (`1.12 x 0.90 x 1.66`).
    The front face features a large crisp recessed display bay (`x in [-0.38, +0.38], z in [0.22, 1.38]`)
    so R3F can stack colorful per-user resource floors clearly visible from the isometric camera!
    """
    reset_scene()
    m_ceramic = make_mat("BigMemCeramic", (0.95, 0.96, 0.98), roughness=0.40, coat=0.18)
    m_oak = make_mat("BigMemOak", (0.80, 0.67, 0.50), roughness=0.52)
    m_sage = make_mat("BigMemSage", (0.48, 0.65, 0.60), roughness=0.44, metallic=0.14)
    m_dark = make_mat("BigMemInset", (0.16, 0.22, 0.30), roughness=0.48)
    m_brass = make_mat("BigMemBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.86)
    m_blade = make_mat("BigMemBlade", (0.88, 0.92, 0.96), roughness=0.24, metallic=0.68)

    parts = [
        add_box("BasePlinth", (1.14, 0.92, 0.12), loc=(0, 0, 0.06), mat=m_oak, bevel=0.024, segs=3),
        # Solid rear half + slender architectural white frame around open front bay
        add_box("RearCore", (1.02, 0.42, 1.46), loc=(0, 0.20, 0.85), mat=m_ceramic, bevel=0.030, segs=3),
        add_box("SideFinL", (0.11, 0.82, 1.46), loc=(-0.47, 0.01, 0.85), mat=m_ceramic, bevel=0.022, segs=3),
        add_box("SideFinR", (0.11, 0.82, 1.46), loc=(0.47, 0.01, 0.85), mat=m_ceramic, bevel=0.022, segs=3),
        add_box("RoofCap", (1.10, 0.88, 0.12), loc=(0, 0.01, 1.56), mat=m_ceramic, bevel=0.026, segs=3),
        add_box("RoofTrim", (1.12, 0.90, 0.032), loc=(0, 0.01, 1.62), mat=m_sage, bevel=0.008),
        # Inner floor shelf backing for high contrast of colored user stacks
        add_box("BayFloor", (0.84, 0.40, 0.06), loc=(0, -0.17, 0.14), mat=m_dark, bevel=0.008),
        add_box("BayBack", (0.84, 0.04, 1.32), loc=(0, 0.01, 0.84), mat=m_dark, bevel=0.006),
        # Slim brass side coolant risers
        add_cyl("PipeL", 0.022, 1.36, loc=(-0.39, -0.34, 0.84), verts=14, mat=m_brass),
        add_cyl("PipeR", 0.022, 1.36, loc=(0.39, -0.34, 0.84), verts=14, mat=m_brass),
        # Twin top cooling shrouds at Z = 1.64
        add_torus("ShroudL", 0.19, 0.024, loc=(-0.25, 0.04, 1.645), major_segs=24, minor_segs=8, mat=m_sage),
        add_torus("ShroudR", 0.19, 0.024, loc=(0.25, 0.04, 1.645), major_segs=24, minor_segs=8, mat=m_sage),
    ]
    join_objects(parts, "BigMemBody")
    _make_fan_rotor("FanL", -0.25, 0.04, 1.645, 0.16, m_brass, m_blade, blade_count=6)
    _make_fan_rotor("FanR", 0.25, 0.04, 1.645, 0.16, m_brass, m_blade, blade_count=6)
    export_glb("bigmem_tower.glb")


def build_cpu_blade_rack():
    """Fresh white campus compute blade cabinet (`0.84 x 0.78 x 1.38`) with oak plinth and brass handles."""
    reset_scene()
    m_ceramic = make_mat("RackCeramic", (0.94, 0.96, 0.98), roughness=0.40, coat=0.18)
    m_oak = make_mat("RackOak", (0.80, 0.67, 0.50), roughness=0.52)
    m_inset = make_mat("RackInset", (0.20, 0.26, 0.34), roughness=0.45)
    m_brass = make_mat("RackBrass", (0.86, 0.68, 0.36), roughness=0.25, metallic=0.85)
    m_sage = make_mat("RackSage", (0.48, 0.65, 0.60), roughness=0.42, metallic=0.16)
    m_blade = make_mat("RackFanMetal", (0.88, 0.92, 0.96), roughness=0.24, metallic=0.68)

    parts = [
        add_box("RackPlinth", (0.86, 0.80, 0.10), loc=(0, 0, 0.05), mat=m_oak, bevel=0.020),
        add_box("RackShell", (0.80, 0.74, 1.24), loc=(0, 0.02, 0.72), mat=m_ceramic, bevel=0.028, segs=3),
        add_box("RackRecess", (0.68, 0.08, 1.12), loc=(0, -0.325, 0.72), mat=m_inset, bevel=0.010),
        add_box("RackCrown", (0.84, 0.78, 0.05), loc=(0, 0.02, 1.35), mat=m_sage, bevel=0.012),
        add_torus("TopShroud", 0.20, 0.024, loc=(0, 0.02, 1.385), major_segs=24, minor_segs=8, mat=m_ceramic),
    ]
    for bi in range(8):
        bz = 0.22 + bi * 0.132
        parts.append(add_box(f"Handle_{bi}", (0.065, 0.026, 0.046), loc=(-0.28, -0.37, bz), mat=m_brass, bevel=0.004))

    join_objects(parts, "CpuRackBody")
    _make_fan_rotor("RackFan", 0.0, 0.02, 1.385, 0.17, m_brass, m_blade, blade_count=6)
    export_glb("cpu_blade_rack.glb")


def build_storage_silo():
    """Campus elevated transparent water-tower style data silo (`r ~ 0.62, h ~ 1.72`)."""
    reset_scene()
    m_ceramic = make_mat("SiloCeramic", (0.95, 0.96, 0.98), roughness=0.38, coat=0.20)
    m_oak = make_mat("SiloOak", (0.80, 0.67, 0.50), roughness=0.52)
    m_sage = make_mat("SiloSage", (0.48, 0.65, 0.60), roughness=0.42)
    m_brass = make_mat("SiloBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.88)

    parts = [
        add_cyl("SiloPlinth", 0.72, 0.12, loc=(0, 0, 0.06), verts=28, mat=m_oak, bevel=0.022),
        add_cyl("SiloRingBase", 0.60, 0.12, loc=(0, 0, 0.17), verts=28, mat=m_ceramic, bevel=0.016),
        # Four white exterior structural columns framing the open translucent liquid drum rendered in R3F
        add_cyl("CapTop", 0.60, 0.12, loc=(0, 0, 1.38), verts=28, mat=m_ceramic, bevel=0.018),
        add_sphere("SiloDome", 0.58, loc=(0, 0, 1.44), scale=(1.0, 1.0, 0.38), segs=28, rings=12, mat=m_sage),
        add_cyl("BeaconMast", 0.04, 0.22, loc=(0, 0, 1.72), verts=14, mat=m_brass),
        add_torus("BandLow", 0.57, 0.022, loc=(0, 0, 0.24), major_segs=28, minor_segs=8, mat=m_brass),
        add_torus("BandMid", 0.57, 0.016, loc=(0, 0, 0.78), major_segs=28, minor_segs=8, mat=m_ceramic),
        add_torus("BandHigh", 0.57, 0.022, loc=(0, 0, 1.32), major_segs=28, minor_segs=8, mat=m_brass),
    ]
    for ci in range(4):
        ang = ci * (math.pi / 2.0) + math.pi / 4.0
        parts.append(
            add_cyl(f"Strut_{ci}", 0.042, 1.16, loc=(math.cos(ang) * 0.55, math.sin(ang) * 0.55, 0.78), verts=14, mat=m_ceramic)
        )
    # Brass valve detail
    parts.append(add_cyl("ValvePipe", 0.036, 0.90, loc=(0.62, -0.05, 0.62), verts=14, mat=m_brass))
    parts.append(
        add_torus("ValveWheel", 0.09, 0.016, loc=(0.68, -0.10, 0.68), rot=(0, math.radians(90), 0), major_segs=18, minor_segs=6, mat=m_brass)
    )
    join_objects(parts, "StorageSilo")
    export_glb("storage_silo.glb")


def build_cold_vault():
    """Campus clock-archive style read-only cold vault with frosted sky-blue doors & owl perch."""
    reset_scene()
    m_ceramic = make_mat("VaultCeramic", (0.94, 0.96, 0.98), roughness=0.40, coat=0.16)
    m_oak = make_mat("VaultOak", (0.80, 0.67, 0.50), roughness=0.52)
    m_roof = make_mat("VaultRoof", (0.36, 0.54, 0.66), roughness=0.46)
    m_ice = make_mat("VaultIcePanel", (0.68, 0.84, 0.95), roughness=0.22, coat=0.35)
    m_brass = make_mat("VaultBrass", (0.86, 0.68, 0.36), roughness=0.24, metallic=0.88)

    parts = [
        add_box("VaultPlinth", (1.10, 0.80, 0.11), loc=(0, 0, 0.055), mat=m_oak, bevel=0.022),
        add_box("VaultBody", (1.02, 0.72, 1.18), loc=(0, 0.02, 0.69), mat=m_ceramic, bevel=0.030, segs=3),
        # Subtle gable pitched campus roof cap
        add_box("RoofL", (0.64, 0.82, 0.10), loc=(-0.27, 0.02, 1.38), rot=(0, 0.34, 0), mat=m_roof, bevel=0.014),
        add_box("RoofR", (0.64, 0.82, 0.10), loc=(0.27, 0.02, 1.38), rot=(0, -0.34, 0), mat=m_roof, bevel=0.014),
        add_box("RoofRidge", (0.14, 0.84, 0.11), loc=(0, 0.02, 1.48), mat=m_brass, bevel=0.016),
        # Twin frosted sky-blue archive doors
        add_box("DoorL", (0.41, 0.05, 0.98), loc=(-0.225, -0.345, 0.67), mat=m_ice, bevel=0.014),
        add_box("DoorR", (0.41, 0.05, 0.98), loc=(0.225, -0.345, 0.67), mat=m_ice, bevel=0.014),
        # Brass hinges + Owl perch rail
        add_cyl("HingeL1", 0.022, 0.12, loc=(-0.45, -0.36, 0.92), verts=12, mat=m_brass),
        add_cyl("HingeL2", 0.022, 0.12, loc=(-0.45, -0.36, 0.42), verts=12, mat=m_brass),
        add_cyl("HingeR1", 0.022, 0.12, loc=(0.45, -0.36, 0.92), verts=12, mat=m_brass),
        add_cyl("HingeR2", 0.022, 0.12, loc=(0.45, -0.36, 0.42), verts=12, mat=m_brass),
        add_cyl("PerchPostL", 0.018, 0.10, loc=(-0.22, -0.10, 1.54), verts=10, mat=m_brass),
        add_cyl("PerchPostR", 0.018, 0.10, loc=(0.22, -0.10, 1.54), verts=10, mat=m_brass),
        add_cyl("PerchBar", 0.022, 0.54, loc=(0, -0.10, 1.59), rot=(0, math.radians(90), 0), verts=12, mat=m_brass),
    ]
    join_objects(parts, "ColdVaultBody")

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
    """Articulated Campus Ledger Owl mascot with brass spectacles and scarf."""
    reset_scene()
    m_plumage = make_mat("OwlPlumage", (0.44, 0.36, 0.30), roughness=0.68)
    m_wing = make_mat("OwlWing", (0.34, 0.27, 0.23), roughness=0.66)
    m_belly = make_mat("OwlBelly", (0.96, 0.92, 0.84), roughness=0.72)
    m_scarf = make_mat("OwlScarf", (0.14, 0.58, 0.72), roughness=0.58)
    m_gold = make_mat("OwlEyeGold", (0.98, 0.80, 0.26), roughness=0.20, emission=(0.98, 0.76, 0.20), emission_strength=0.45)
    m_pupil = make_mat("OwlPupil", (0.10, 0.09, 0.11), roughness=0.14)
    m_beak = make_mat("OwlBeak", (0.90, 0.66, 0.28), roughness=0.34, metallic=0.22)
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
    """Articulated Campus Courier Rabbit mascot with mint-blue campus neckerchief."""
    reset_scene()
    m_fur = make_mat("BunnyFur", (0.98, 0.96, 0.93), roughness=0.68)
    m_ear_in = make_mat("BunnyPink", (0.96, 0.70, 0.72), roughness=0.72)
    m_scarf = make_mat("BunnyScarf", (0.14, 0.66, 0.60), roughness=0.58)
    m_eye = make_mat("BunnyEye", (0.12, 0.10, 0.12), roughness=0.14)

    body = join_objects(
        [
            add_sphere("TorsoOval", 0.122, loc=(0.0, 0.02, 0.138), scale=(0.92, 1.28, 0.90), segs=20, rings=14, mat=m_fur),
            add_sphere("CottonTail", 0.048, loc=(0.0, 0.178, 0.158), segs=14, rings=10, mat=m_fur),
            add_cyl("Neckerchief", 0.080, 0.032, loc=(0.0, -0.086, 0.178), rot=(0.45, 0, 0), verts=16, mat=m_scarf, bevel=0.006),
        ],
        "RabbitBody",
    )
    set_origin(body, (0.0, 0.02, 0.12))

    fore_legs = join_objects(
        [
            add_cyl("ForeL", 0.029, 0.10, loc=(-0.052, -0.078, 0.052), verts=12, mat=m_fur),
            add_cyl("ForeR", 0.029, 0.10, loc=(0.052, -0.078, 0.052), verts=12, mat=m_fur),
            add_sphere("PawFL", 0.032, loc=(-0.052, -0.088, 0.018), scale=(0.9, 1.2, 0.55), segs=12, rings=8, mat=m_fur),
            add_sphere("PawFR", 0.032, loc=(0.052, -0.088, 0.018), scale=(0.9, 1.2, 0.55), segs=12, rings=8, mat=m_fur),
        ],
        "ForeLegs",
    )
    set_origin(fore_legs, (0.0, -0.078, 0.10))

    hind_legs = join_objects(
        [
            add_sphere("HaunchL", 0.054, loc=(-0.064, 0.085, 0.078), scale=(0.75, 1.1, 0.95), segs=14, rings=10, mat=m_fur),
            add_sphere("HaunchR", 0.054, loc=(0.064, 0.085, 0.078), scale=(0.75, 1.1, 0.95), segs=14, rings=10, mat=m_fur),
            add_sphere("PawHL", 0.038, loc=(-0.064, 0.065, 0.020), scale=(0.85, 1.45, 0.5), segs=12, rings=8, mat=m_fur),
            add_sphere("PawHR", 0.038, loc=(0.064, 0.065, 0.020), scale=(0.85, 1.45, 0.5), segs=12, rings=8, mat=m_fur),
        ],
        "HindLegs",
    )
    set_origin(hind_legs, (0.0, 0.085, 0.10))

    head = join_objects(
        [
            add_sphere("BunnySkull", 0.102, loc=(0.0, -0.115, 0.238), scale=(1.04, 1.06, 0.96), segs=20, rings=14, mat=m_fur),
            add_sphere("BunnyCheekL", 0.038, loc=(-0.068, -0.158, 0.214), scale=(0.9, 0.8, 0.75), segs=12, rings=8, mat=m_fur),
            add_sphere("BunnyCheekR", 0.038, loc=(0.068, -0.158, 0.214), scale=(0.9, 0.8, 0.75), segs=12, rings=8, mat=m_fur),
            add_sphere("BunnyNose", 0.017, loc=(0.0, -0.218, 0.232), scale=(1.0, 0.7, 0.75), segs=10, rings=8, mat=m_ear_in),
            add_sphere("BunnyEyeL", 0.018, loc=(-0.058, -0.190, 0.256), segs=12, rings=8, mat=m_eye),
            add_sphere("BunnyEyeR", 0.018, loc=(0.058, -0.190, 0.256), segs=12, rings=8, mat=m_eye),
        ],
        "RabbitHead",
    )
    set_origin(head, (0.0, -0.095, 0.19))

    ear_l = join_objects(
        [
            add_sphere("EarLOuter", 0.038, loc=(-0.046, -0.095, 0.390), scale=(0.68, 0.42, 2.35), rot=(-0.12, -0.14, 0), segs=14, rings=10, mat=m_fur),
            add_sphere("EarLInner", 0.023, loc=(-0.046, -0.105, 0.388), scale=(0.62, 0.28, 1.95), rot=(-0.12, -0.14, 0), segs=10, rings=8, mat=m_ear_in),
        ],
        "EarL",
    )
    set_origin(ear_l, (-0.044, -0.095, 0.310))

    ear_r = join_objects(
        [
            add_sphere("EarROuter", 0.038, loc=(0.046, -0.095, 0.390), scale=(0.68, 0.42, 2.35), rot=(-0.12, 0.14, 0), segs=14, rings=10, mat=m_fur),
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
    """Stylized multi-puff miniature campus tree resting inside a warm oak planter box."""
    reset_scene()
    m_oak = make_mat("PlanterOak", (0.76, 0.61, 0.44), roughness=0.58)
    m_soil = make_mat("PlanterSoil", (0.44, 0.34, 0.26), roughness=0.88)
    m_trunk = make_mat("TreeTrunk", (0.56, 0.42, 0.30), roughness=0.76)
    m_leaf_a = make_mat("LeafLight", (0.46, 0.76, 0.56), roughness=0.68)
    m_leaf_b = make_mat("LeafMid", (0.34, 0.66, 0.48), roughness=0.70)
    m_leaf_c = make_mat("LeafWarm", (0.58, 0.82, 0.54), roughness=0.66)

    parts = [
        add_box("Planter", (0.64, 0.64, 0.20), loc=(0, 0, 0.10), mat=m_oak, bevel=0.025, segs=3),
        add_box("Soil", (0.52, 0.52, 0.04), loc=(0, 0, 0.19), mat=m_soil, bevel=0.01),
        add_cyl("Trunk", 0.058, 0.52, loc=(0, 0, 0.42), verts=14, mat=m_trunk),
        add_sphere("CrownBase", 0.29, loc=(0.0, 0.0, 0.78), scale=(1.06, 1.0, 0.92), segs=18, rings=12, mat=m_leaf_b),
        add_sphere("CrownTop", 0.24, loc=(-0.05, 0.04, 1.02), scale=(1.0, 0.95, 0.92), segs=18, rings=12, mat=m_leaf_a),
        add_sphere("CrownSide", 0.19, loc=(0.18, -0.06, 0.86), scale=(1.0, 0.96, 0.90), segs=16, rings=10, mat=m_leaf_c),
        add_sphere("CrownFront", 0.17, loc=(-0.15, -0.14, 0.74), scale=(1.0, 0.94, 0.88), segs=16, rings=10, mat=m_leaf_a),
    ]
    join_objects(parts, "CampusTree")
    export_glb("campus_tree.glb")


def build_data_shuttle():
    """
    Rounded maglev campus data shuttle (`0.28 x 0.44 x 0.22`) carrying a glowing data crate.
    Material `ShuttleAccent` is dynamically tinted to the owner researcher's faction color in R3F.
    """
    reset_scene()
    m_shell = make_mat("ShuttleShell", (0.97, 0.98, 0.99), roughness=0.30, coat=0.35)
    m_dark = make_mat("ShuttleGlass", (0.18, 0.25, 0.34), roughness=0.16, coat=0.55)
    m_accent = make_mat(
        "ShuttleAccent",
        (0.20, 0.62, 0.92),
        roughness=0.22,
        emission=(0.20, 0.62, 0.92),
        emission_strength=0.95,
    )
    m_brass = make_mat("ShuttleBrass", (0.86, 0.68, 0.36), roughness=0.26, metallic=0.86)

    parts = [
        add_box("Skid", (0.25, 0.38, 0.04), loc=(0, 0, 0.03), mat=m_brass, bevel=0.014, segs=2),
        add_box("Hull", (0.28, 0.44, 0.12), loc=(0, 0, 0.10), mat=m_shell, bevel=0.042, segs=3),
        add_box("CabGlass", (0.22, 0.14, 0.07), loc=(0, -0.10, 0.17), mat=m_dark, bevel=0.022, segs=2),
        add_box("DataStripe", (0.295, 0.22, 0.038), loc=(0, 0.06, 0.12), mat=m_accent, bevel=0.010, segs=2),
        add_box("DataCrate", (0.19, 0.19, 0.13), loc=(0, 0.08, 0.21), mat=m_accent, bevel=0.024, segs=2),
    ]
    join_objects(parts, "DataShuttle")
    export_glb("data_shuttle.glb")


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
    print("ALL_11_CAMPUS_COMMONS_GLB_READY")
