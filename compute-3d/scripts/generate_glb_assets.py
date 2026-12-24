"""
Blender 5.3 headless generator & CC0 open-source asset harmonizer for OPL Ops Portal `#compute` 3D Diorama.

Art Direction — Unified Architectural Cleanroom & Cool-Slate Scale-Model Diorama:
- Eliminates 100% of warm-orange / walnut / terracotta / yellow-brass vs. cold-cyan color clashes.
- Unifies all architectural housings, furniture, pedestals, and props into a single low-saturation
  Nordic Architectural Cleanroom palette:
    * Satin Alabaster Polymer   `(0.945, 0.958, 0.975)`
    * Cool Dove-Slate           `(0.51, 0.57, 0.65)`
    * Pale Nordic White-Ash     `(0.83, 0.85, 0.88)`
    * Anodized Graphite-Slate   `(0.19, 0.23, 0.29)`
    * Brushed Titanium-Silver   `(0.79, 0.83, 0.88)` (`metallic=0.80, roughness=0.23`)
    * Architectural Eucalyptus  `(0.27, 0.47, 0.39)`
- Directly integrates public-domain CC0 1.0 3D models from KayKit (Kay Lousberg) and Kenney
  (`compute-3d/assets-src/cc0/`, documented in `compute-3d/THIRD_PARTY_NOTICES.md`) instead of
  hand-rolling primitive vehicles, furniture, monitors, appliances, lamps, or trees.

Coordinate convention:
- Build each asset resting on Blender Z = 0, facing -Y (front), +Z up.
- Export with `export_yup=True` so in Three.js it rests on Y = 0, faces +Z, +Y up.
"""
import colorsys
import math
import os
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CC0_DIR = os.path.join(ROOT_DIR, "assets-src", "cc0")
OUT_DIR = os.path.join(ROOT_DIR, "public", "models")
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


def bake_vertex_ao(obj, strength=0.28, max_dist=0.52):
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
    if n_verts == 0:
        return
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
        ao_vals[i] = max(0.64, 1.0 - occ * strength)

    while len(mesh.color_attributes) > 0:
        mesh.color_attributes.remove(mesh.color_attributes[0])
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


def make_mat(name, color, roughness=0.50, metallic=0.0, emission=None, emission_strength=0.0, coat=0.0):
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


def studio_palette():
    """Unified neutral architectural studio PBR materials shared across hardware & CC0 props."""
    return {
        "alabaster": make_mat("StudioCeramic", (0.945, 0.958, 0.975), roughness=0.46, coat=0.18),
        "porcelain": make_mat("StudioPorcelain", (0.97, 0.98, 0.99), roughness=0.30, coat=0.35),
        "cool_stone": make_mat("StudioStone", (0.85, 0.88, 0.92), roughness=0.52, coat=0.10),
        "pale_ash": make_mat("StudioPaleAsh", (0.83, 0.85, 0.88), roughness=0.52),
        "dove_slate": make_mat("StudioDoveSlate", (0.50, 0.56, 0.64), roughness=0.50, metallic=0.08),
        "slate_metal": make_mat("StudioSlateMetal", (0.40, 0.46, 0.54), roughness=0.34, metallic=0.58),
        "graphite": make_mat("StudioGraphite", (0.19, 0.23, 0.29), roughness=0.46, metallic=0.18),
        "obsidian": make_mat("StudioObsidian", (0.12, 0.15, 0.20), roughness=0.42, metallic=0.15),
        "tire": make_mat("StudioTire", (0.14, 0.16, 0.20), roughness=0.76),
        "smoked_glass": make_mat("StudioSmokedGlass", (0.13, 0.18, 0.25), roughness=0.12, coat=0.82),
        "frosted_glass": make_mat("StudioFrostedGlass", (0.78, 0.84, 0.90), roughness=0.16, coat=0.75),
        "titanium": make_mat("StudioTitanium", (0.79, 0.83, 0.88), roughness=0.23, metallic=0.80),
        "rotor": make_mat("RotorMetal", (0.84, 0.87, 0.91), roughness=0.24, metallic=0.72),
        "upholstery": make_mat("StudioUpholstery", (0.31, 0.37, 0.45), roughness=0.74),
        "pillow_teal": make_mat("StudioPillowTeal", (0.32, 0.52, 0.49), roughness=0.72),
        "bark": make_mat("StudioSilverBark", (0.35, 0.34, 0.33), roughness=0.78),
        "soil": make_mat("StudioSoil", (0.20, 0.22, 0.25), roughness=0.88),
        "foliage_deep": make_mat("LeafDeep", (0.21, 0.40, 0.33), roughness=0.70),
        "foliage_mid": make_mat("LeafMid", (0.28, 0.50, 0.40), roughness=0.68),
        "foliage_light": make_mat("LeafLight", (0.37, 0.58, 0.47), roughness=0.66),
    }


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
    objs = [o for o in objs if o is not None and o.type == "MESH"]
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


def purge_images_and_unused_materials():
    """Ensure exported GLBs use pure PBR materials + vertex AO with zero embedded texture bloat."""
    for img in list(bpy.data.images):
        bpy.data.images.remove(img)
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)


def export_glb(filename):
    purge_images_and_unused_materials()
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


def import_cc0_meshes(rel_path):
    """Import a CC0 `.glb` from `compute-3d/assets-src/cc0/` and bake world transforms onto its meshes."""
    before_objs = set(bpy.data.objects)
    before_imgs = set(bpy.data.images)
    full_path = os.path.join(CC0_DIR, rel_path)
    bpy.ops.import_scene.gltf(filepath=full_path)
    bpy.context.view_layer.update()

    new_objs = [o for o in bpy.data.objects if o not in before_objs]
    new_imgs = [im for im in bpy.data.images if im not in before_imgs and im.size[0] > 0]
    atlas_img = new_imgs[0] if new_imgs else None

    meshes = []
    empties = []
    for o in new_objs:
        if o.type == "MESH":
            mw = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = mw
            meshes.append(o)
        else:
            empties.append(o)

    for e in empties:
        bpy.data.objects.remove(e, do_unlink=True)

    if meshes:
        bpy.ops.object.select_all(action="DESELECT")
        for m in meshes:
            m.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    return meshes, atlas_img


def transform_meshes(meshes, scale=(1.0, 1.0, 1.0), rot=(0.0, 0.0, 0.0), loc=(0.0, 0.0, 0.0), center_xy=False, ground_z=False):
    """Deterministically center/ground, scale, rotate, and place imported CC0 mesh groups."""
    if not meshes:
        return
    if isinstance(scale, (int, float)):
        scale = (float(scale), float(scale), float(scale))

    pts = [m.matrix_world @ Vector(c) for m in meshes for c in m.bound_box]
    min_x = min(p.x for p in pts)
    max_x = max(p.x for p in pts)
    min_y = min(p.y for p in pts)
    max_y = max(p.y for p in pts)
    min_z = min(p.z for p in pts)

    dx = -0.5 * (min_x + max_x) if center_xy else 0.0
    dy = -0.5 * (min_y + max_y) if center_xy else 0.0
    dz = -min_z if ground_z else 0.0

    mat_shift = Matrix.Translation(Vector((dx, dy, dz)))
    mat_scale = Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    mat_rot = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat_loc = Matrix.Translation(Vector(loc))
    xform = mat_loc @ mat_rot @ mat_scale @ mat_shift

    for m in meshes:
        m.data.transform(xform)
        m.data.update()


def remap_kenney_materials(meshes, pal, custom_overrides=None):
    """Replace Kenney's warm-orange wood & red carpet slots with our unified architectural studio palette."""
    slot_map = {
        "wood": pal["pale_ash"],
        "woodDark": pal["dove_slate"],
        "woodBark": pal["bark"],
        "metal": pal["titanium"],
        "metalLight": pal["alabaster"],
        "metalMedium": pal["slate_metal"],
        "metalDark": pal["graphite"],
        "glass": pal["frosted_glass"],
        "carpet": pal["upholstery"],
        "carpetWhite": pal["porcelain"],
        "plant": pal["foliage_mid"],
        "leafsGreen": pal["foliage_mid"],
    }
    if custom_overrides:
        slot_map.update(custom_overrides)

    for m in meshes:
        for i, mat in enumerate(m.data.materials):
            if mat is None:
                m.data.materials[i] = pal["alabaster"]
                continue
            base_name = mat.name.split(".")[0]
            m.data.materials[i] = slot_map.get(base_name, pal["alabaster"])


def remap_kaykit_uv_to_pbr(meshes, atlas_img, classifier_fn):
    """
    Sample each polygon's UV centroid from the KayKit palette atlas, assign exact PBR materials
    via `classifier_fn(obj, poly, r, g, b, h, s, v)`, and strip UVs so zero PNG textures remain.
    """
    px = list(atlas_img.pixels) if atlas_img is not None else None
    w = atlas_img.size[0] if atlas_img is not None else 0
    h_px = atlas_img.size[1] if atlas_img is not None else 0

    for obj in meshes:
        mesh = obj.data
        uv_layer = mesh.uv_layers.active
        chosen_mats = []
        mat_to_slot = {}
        poly_slot_indices = []

        for poly in mesh.polygons:
            r, g, b = 0.75, 0.78, 0.82
            if px is not None and uv_layer is not None and len(poly.loop_indices) > 0:
                u = sum(uv_layer.data[li].uv.x for li in poly.loop_indices) / len(poly.loop_indices)
                v_uv = sum(uv_layer.data[li].uv.y for li in poly.loop_indices) / len(poly.loop_indices)
                ix = max(0, min(w - 1, int((u % 1.0) * w)))
                iy = max(0, min(h_px - 1, int((v_uv % 1.0) * h_px)))
                idx = (iy * w + ix) * 4
                r, g, b = px[idx], px[idx + 1], px[idx + 2]

            hue, sat, val = colorsys.rgb_to_hsv(r, g, b)
            target_mat = classifier_fn(obj, poly, r, g, b, hue, sat, val)
            if target_mat.name not in mat_to_slot:
                mat_to_slot[target_mat.name] = len(chosen_mats)
                chosen_mats.append(target_mat)
            poly_slot_indices.append(mat_to_slot[target_mat.name])

        mesh.materials.clear()
        for cm in chosen_mats:
            mesh.materials.append(cm)
        for poly, slot_idx in zip(mesh.polygons, poly_slot_indices):
            poly.material_index = slot_idx

        while len(mesh.uv_layers) > 0:
            mesh.uv_layers.remove(mesh.uv_layers[0])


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


# ==============================================================================
# 1. CHARACTERS & MASCOTS (Crisp Cleanroom Lab Coats + Titanium Hardware)
# ==============================================================================

def build_researcher():
    """
    Soft-Touch Matte Vinyl 2.1-head chibi researcher figurine in clean architectural lab coat & titanium specs.
    Dyeable materials: `ResearcherShirt`, `ResearcherAccent`, `IdBadge`.
    """
    reset_scene()
    m_shirt = make_mat("ResearcherShirt", (0.20, 0.58, 0.86), roughness=0.66, coat=0.06)
    m_accent = make_mat("ResearcherAccent", (0.20, 0.58, 0.86), roughness=0.62, coat=0.08)
    m_coat = make_mat("LabCoat", (0.955, 0.965, 0.98), roughness=0.66, coat=0.06)
    m_badge = make_mat("IdBadge", (0.26, 0.78, 0.96), roughness=0.26, emission=(0.22, 0.72, 0.95), emission_strength=0.45)
    m_skin = make_mat("ResearcherSkin", (0.97, 0.85, 0.77), roughness=0.66, coat=0.06)
    m_hair = make_mat("ResearcherHair", (0.19, 0.21, 0.25), roughness=0.72)
    m_pants = make_mat("ResearcherPants", (0.22, 0.26, 0.33), roughness=0.72)
    m_shoe = make_mat("ResearcherShoe", (0.93, 0.95, 0.97), roughness=0.52)
    m_sole = make_mat("ResearcherSole", (0.34, 0.39, 0.46), roughness=0.68)
    m_eye = make_mat("ResearcherEye", (0.09, 0.10, 0.13), roughness=0.08, coat=0.85)
    m_spark = make_mat("EyeCatch", (1.0, 1.0, 1.0), roughness=0.05, emission=(1.0, 1.0, 1.0), emission_strength=0.65)
    m_cheek = make_mat("ResearcherCheek", (0.93, 0.63, 0.63), roughness=0.74)
    m_frame = make_mat("GlassesFrame", (0.78, 0.83, 0.88), roughness=0.22, metallic=0.84)
    m_pocket = make_mat("CoatTrim", (0.83, 0.86, 0.90), roughness=0.62)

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
    bake_vertex_ao(torso, strength=0.20, max_dist=0.28)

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
    bake_vertex_ao(hair, strength=0.18, max_dist=0.25)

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


def build_ledger_owl():
    """Snowy-Slate Ledger Owl mascot with brushed titanium spectacles and cool teal scarf."""
    reset_scene()
    m_plumage = make_mat("OwlPlumage", (0.42, 0.46, 0.52), roughness=0.72)
    m_wing = make_mat("OwlWing", (0.29, 0.33, 0.39), roughness=0.70)
    m_belly = make_mat("OwlBelly", (0.93, 0.95, 0.97), roughness=0.74)
    m_scarf = make_mat("OwlScarf", (0.18, 0.54, 0.62), roughness=0.66)
    m_gold = make_mat("OwlEyeGold", (0.96, 0.78, 0.28), roughness=0.14, emission=(0.96, 0.76, 0.22), emission_strength=0.42)
    m_pupil = make_mat("OwlPupil", (0.09, 0.10, 0.12), roughness=0.08)
    m_beak = make_mat("OwlBeak", (0.36, 0.40, 0.46), roughness=0.38, metallic=0.20)
    m_titanium = make_mat("OwlSpecs", (0.80, 0.84, 0.89), roughness=0.22, metallic=0.84)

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
        add_torus("SpecL", 0.044, 0.005, loc=(-0.054, -0.122, 0.386), rot=(math.radians(90), 0, 0), major_segs=18, minor_segs=6, mat=m_titanium),
        add_torus("SpecR", 0.044, 0.005, loc=(0.054, -0.122, 0.386), rot=(math.radians(90), 0, 0), major_segs=18, minor_segs=6, mat=m_titanium),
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
    """Crisp Snow-Alabaster matte vinyl Courier Rabbit mascot with cool sage-teal neckerchief."""
    reset_scene()
    m_fur = make_mat("BunnyFur", (0.955, 0.965, 0.98), roughness=0.72)
    m_ear_in = make_mat("BunnyPink", (0.92, 0.68, 0.72), roughness=0.74)
    m_scarf = make_mat("BunnyScarf", (0.20, 0.60, 0.55), roughness=0.66)
    m_eye = make_mat("BunnyEye", (0.09, 0.10, 0.12), roughness=0.08, coat=0.8)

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


# ==============================================================================
# 2. COMPUTE & STORAGE HARDWARE (Unified Cleanroom Alabaster + Slate + Titanium)
# ==============================================================================

def build_accel_pod_base():
    """
    Satin Alabaster, Anodized Graphite & Brushed Titanium GPU / PPU docking pod (`0.58 x 0.66`).
    Center cylindrical glass well stays open for the dynamic glowing VRAM liquid cylinder.
    """
    reset_scene()
    pal = studio_palette()
    m_ceramic = pal["alabaster"]
    m_slate = pal["dove_slate"]
    m_graphite = pal["graphite"]
    m_titanium = pal["titanium"]
    m_blade = pal["rotor"]

    parts = [
        add_box("PodPlinth", (0.58, 0.66, 0.12), loc=(0, 0.02, 0.06), mat=m_ceramic, bevel=0.036, segs=3),
        add_box("PlinthBand", (0.54, 0.62, 0.030), loc=(0, 0.02, 0.126), mat=m_graphite, bevel=0.010),
        add_cyl("WellBase", 0.220, 0.046, loc=(0, 0.04, 0.155), verts=28, mat=m_slate, bevel=0.008),
        add_torus("WellCollar", 0.210, 0.021, loc=(0, 0.04, 0.175), major_segs=28, minor_segs=10, mat=m_titanium),
        add_cyl("PostFL", 0.019, 0.67, loc=(-0.19, -0.14, 0.505), verts=14, mat=m_titanium),
        add_cyl("PostFR", 0.019, 0.67, loc=(0.19, -0.14, 0.505), verts=14, mat=m_titanium),
        add_cyl("PostBL", 0.022, 0.67, loc=(-0.19, 0.22, 0.505), verts=14, mat=m_slate),
        add_cyl("PostBR", 0.022, 0.67, loc=(0.19, 0.22, 0.505), verts=14, mat=m_slate),
        add_box("RearSpine", (0.34, 0.078, 0.62), loc=(0, 0.25, 0.49), mat=m_ceramic, bevel=0.018),
        add_cyl("TopCapRim", 0.232, 0.055, loc=(0, 0.04, 0.855), verts=28, mat=m_ceramic, bevel=0.016),
        add_torus("TopShroud", 0.205, 0.022, loc=(0, 0.04, 0.888), major_segs=28, minor_segs=10, mat=m_slate),
        add_box("ConsolePedestal", (0.28, 0.09, 0.22), loc=(0, -0.245, 0.17), mat=m_slate, bevel=0.014),
        add_box("ConsoleDesk", (0.43, 0.175, 0.038), loc=(0, -0.26, 0.295), rot=(0.24, 0, 0), mat=m_graphite, bevel=0.012),
    ]
    for fi in range(5):
        parts.append(
            add_box(f"RearFin{fi}", (0.28, 0.034, 0.024), loc=(0, 0.295, 0.28 + fi * 0.10), mat=m_titanium, bevel=0.004)
        )

    pod_body = join_objects(parts, "PodBody")
    bake_vertex_ao(pod_body, strength=0.28, max_dist=0.45)
    rotor = _make_fan_rotor("PodRotor", 0.0, 0.04, 0.892, 0.172, m_titanium, m_blade, blade_count=6)
    ring = add_torus("PodRotorRing", 0.168, 0.010, loc=(0, 0.04, 0.898), major_segs=24, minor_segs=6, mat=m_titanium)
    rotor_all = join_objects([rotor, ring], "PodRotor")
    set_origin(rotor_all, (0.0, 0.04, 0.892))
    export_glb("accel_pod_base.glb")


def build_llm_reactor_dome():
    """
    Hero LLM Inference Observatory Pedestal built on KayKit CC0 `landingpad_large.glb`
    (harmonized to Architectural Alabaster, Anodized Graphite & Brushed Titanium) + animated ReactorCore.
    """
    reset_scene()
    pal = studio_palette()
    m_stone = pal["alabaster"]
    m_slate = pal["dove_slate"]
    m_graphite = pal["graphite"]
    m_titanium = pal["titanium"]
    m_cobalt = make_mat(
        "ReactorCobalt",
        (0.10, 0.58, 0.92),
        roughness=0.18,
        emission=(0.10, 0.62, 0.96),
        emission_strength=1.55,
    )

    # Import genuine KayKit CC0 octagonal sci-fi landing pad as the outer precision tech deck
    pad_meshes, pad_img = import_cc0_meshes("kaykit/landingpad_large.glb")
    remap_kaykit_uv_to_pbr(
        pad_meshes,
        pad_img,
        lambda _obj, _poly, _r, _g, _b, _h, sat, val: (
            m_titanium if sat > 0.25 else (m_graphite if val < 0.31 else pal["cool_stone"])
        ),
    )
    # Original dims [2.5, 2.5, 0.5] -> scale XY by 1.10 (2.75m octagonal deck, r~1.38m) and Z by 0.42 (0.21m tall)
    transform_meshes(pad_meshes, scale=(1.10, 1.10, 0.42), center_xy=True, ground_z=True)

    parts = list(pad_meshes) + [
        add_cyl("InnerStage", 1.08, 0.09, loc=(0, 0, 0.225), verts=32, mat=m_stone, bevel=0.018),
        add_torus("DomeFlange", 1.045, 0.042, loc=(0, 0, 0.272), major_segs=36, minor_segs=10, mat=m_titanium),
        add_cyl("CorePedestal", 0.34, 0.28, loc=(0, 0, 0.38), verts=24, mat=m_graphite, bevel=0.020),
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
                mat=m_titanium,
                bevel=0.010,
            )
        )

    reactor_base = join_objects(parts, "ReactorBase")
    bake_vertex_ao(reactor_base, strength=0.26, max_dist=0.58)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.26, location=(0, 0, 1.00))
    core = bpy.context.active_object
    core.name = "ReactorCore"
    assign_mat(core, m_cobalt)
    set_origin(core, (0, 0, 1.00))

    ring_outer = add_torus(
        "FluxRingOuter", 0.50, 0.024, loc=(0, 0, 1.00), rot=(0.45, 0.2, 0), major_segs=32, minor_segs=10, mat=m_titanium
    )
    set_origin(ring_outer, (0, 0, 1.00))

    ring_inner = add_torus(
        "FluxRingInner", 0.37, 0.020, loc=(0, 0, 1.00), rot=(-0.4, 0.5, 0), major_segs=28, minor_segs=8, mat=m_slate
    )
    set_origin(ring_inner, (0, 0, 1.00))

    export_glb("llm_reactor_dome.glb")


def build_bigmem_tower():
    """Satin Alabaster, Anodized Graphite & Brushed Titanium BigMem showcase pavilion (`1.12 x 0.90 x 1.66`)."""
    reset_scene()
    pal = studio_palette()
    m_ceramic = pal["alabaster"]
    m_graphite = pal["graphite"]
    m_slate = pal["dove_slate"]
    m_dark = pal["obsidian"]
    m_titanium = pal["titanium"]
    m_blade = pal["rotor"]

    parts = [
        add_box("BasePlinth", (1.14, 0.92, 0.12), loc=(0, 0, 0.06), mat=m_graphite, bevel=0.026, segs=3),
        add_box("RearCore", (1.02, 0.42, 1.46), loc=(0, 0.20, 0.85), mat=m_ceramic, bevel=0.032, segs=3),
        add_box("SideFinL", (0.11, 0.82, 1.46), loc=(-0.47, 0.01, 0.85), mat=m_ceramic, bevel=0.024, segs=3),
        add_box("SideFinR", (0.11, 0.82, 1.46), loc=(0.47, 0.01, 0.85), mat=m_ceramic, bevel=0.024, segs=3),
        add_box("RoofCap", (1.10, 0.88, 0.12), loc=(0, 0.01, 1.56), mat=m_ceramic, bevel=0.028, segs=3),
        add_box("RoofTrim", (1.12, 0.90, 0.034), loc=(0, 0.01, 1.62), mat=m_slate, bevel=0.010),
        add_box("BayFloor", (0.84, 0.40, 0.06), loc=(0, -0.17, 0.14), mat=m_dark, bevel=0.008),
        add_box("BayBack", (0.84, 0.04, 1.32), loc=(0, 0.01, 0.84), mat=m_dark, bevel=0.006),
        add_cyl("PipeL", 0.022, 1.36, loc=(-0.39, -0.34, 0.84), verts=14, mat=m_titanium),
        add_cyl("PipeR", 0.022, 1.36, loc=(0.39, -0.34, 0.84), verts=14, mat=m_titanium),
        add_torus("ShroudL", 0.19, 0.024, loc=(-0.25, 0.04, 1.645), major_segs=24, minor_segs=8, mat=m_slate),
        add_torus("ShroudR", 0.19, 0.024, loc=(0.25, 0.04, 1.645), major_segs=24, minor_segs=8, mat=m_slate),
    ]
    bm_body = join_objects(parts, "BigMemBody")
    bake_vertex_ao(bm_body, strength=0.30, max_dist=0.56)
    _make_fan_rotor("FanL", -0.25, 0.04, 1.645, 0.16, m_titanium, m_blade, blade_count=6)
    _make_fan_rotor("FanR", 0.25, 0.04, 1.645, 0.16, m_titanium, m_blade, blade_count=6)
    export_glb("bigmem_tower.glb")


def build_cpu_blade_rack():
    """Satin Alabaster, Cool Slate & Brushed Titanium compute blade cabinet (`0.84 x 0.78 x 1.38`)."""
    reset_scene()
    pal = studio_palette()
    m_ceramic = pal["alabaster"]
    m_graphite = pal["graphite"]
    m_inset = pal["obsidian"]
    m_titanium = pal["titanium"]
    m_slate = pal["dove_slate"]
    m_blade = pal["rotor"]

    parts = [
        add_box("RackPlinth", (0.86, 0.80, 0.10), loc=(0, 0, 0.05), mat=m_graphite, bevel=0.022),
        add_box("RackShell", (0.80, 0.74, 1.24), loc=(0, 0.02, 0.72), mat=m_ceramic, bevel=0.032, segs=3),
        add_box("RackRecess", (0.68, 0.08, 1.12), loc=(0, -0.325, 0.72), mat=m_inset, bevel=0.010),
        add_box("RackCrown", (0.84, 0.78, 0.055), loc=(0, 0.02, 1.35), mat=m_slate, bevel=0.014),
        add_torus("TopShroud", 0.20, 0.024, loc=(0, 0.02, 1.385), major_segs=24, minor_segs=8, mat=m_titanium),
    ]
    for bi in range(8):
        bz = 0.22 + bi * 0.132
        parts.append(add_box(f"Handle_{bi}", (0.068, 0.028, 0.048), loc=(-0.28, -0.37, bz), mat=m_titanium, bevel=0.005))

    rack_body = join_objects(parts, "CpuRackBody")
    bake_vertex_ao(rack_body, strength=0.28, max_dist=0.48)
    _make_fan_rotor("RackFan", 0.0, 0.02, 1.385, 0.17, m_titanium, m_blade, blade_count=6)
    export_glb("cpu_blade_rack.glb")


def build_storage_silo():
    """Satin Alabaster, Cool Dove-Slate & Brushed Titanium transparent data silo (`r ~ 0.62, h ~ 1.72`)."""
    reset_scene()
    pal = studio_palette()
    m_ceramic = pal["alabaster"]
    m_graphite = pal["graphite"]
    m_slate = pal["dove_slate"]
    m_titanium = pal["titanium"]

    parts = [
        add_cyl("SiloPlinth", 0.72, 0.12, loc=(0, 0, 0.06), verts=28, mat=m_graphite, bevel=0.024),
        add_cyl("SiloRingBase", 0.60, 0.12, loc=(0, 0, 0.17), verts=28, mat=m_ceramic, bevel=0.018),
        add_cyl("CapTop", 0.60, 0.12, loc=(0, 0, 1.38), verts=28, mat=m_ceramic, bevel=0.020),
        add_sphere("SiloDome", 0.58, loc=(0, 0, 1.44), scale=(1.0, 1.0, 0.40), segs=28, rings=12, mat=m_slate),
        add_cyl("BeaconMast", 0.04, 0.22, loc=(0, 0, 1.72), verts=14, mat=m_titanium),
        add_torus("BandLow", 0.57, 0.022, loc=(0, 0, 0.24), major_segs=28, minor_segs=8, mat=m_titanium),
        add_torus("BandMid", 0.57, 0.018, loc=(0, 0, 0.78), major_segs=28, minor_segs=8, mat=m_slate),
        add_torus("BandHigh", 0.57, 0.022, loc=(0, 0, 1.32), major_segs=28, minor_segs=8, mat=m_titanium),
    ]
    for ci in range(4):
        ang = ci * (math.pi / 2.0) + math.pi / 4.0
        parts.append(
            add_cyl(f"Strut_{ci}", 0.044, 1.16, loc=(math.cos(ang) * 0.55, math.sin(ang) * 0.55, 0.78), verts=14, mat=m_ceramic)
        )
    parts.append(add_cyl("ValvePipe", 0.036, 0.90, loc=(0.62, -0.05, 0.62), verts=14, mat=m_titanium))
    parts.append(
        add_torus("ValveWheel", 0.09, 0.016, loc=(0.68, -0.10, 0.68), rot=(0, math.radians(90), 0), major_segs=18, minor_segs=6, mat=m_titanium)
    )
    silo = join_objects(parts, "StorageSilo")
    bake_vertex_ao(silo, strength=0.28, max_dist=0.55)
    export_glb("storage_silo.glb")


def build_cold_vault():
    """Architectural archive bank-vault cabinet in Satin Alabaster, Cool Slate & Brushed Titanium."""
    reset_scene()
    pal = studio_palette()
    m_ceramic = pal["alabaster"]
    m_graphite = pal["graphite"]
    m_roof = pal["slate_metal"]
    m_ice = make_mat("VaultIcePanel", (0.72, 0.79, 0.87), roughness=0.30, coat=0.28)
    m_titanium = pal["titanium"]

    parts = [
        add_box("VaultPlinth", (1.10, 0.80, 0.11), loc=(0, 0, 0.055), mat=m_graphite, bevel=0.024),
        add_box("VaultBody", (1.02, 0.72, 1.18), loc=(0, 0.02, 0.69), mat=m_ceramic, bevel=0.032, segs=3),
        add_box("RoofL", (0.64, 0.82, 0.10), loc=(-0.27, 0.02, 1.38), rot=(0, 0.34, 0), mat=m_roof, bevel=0.016),
        add_box("RoofR", (0.64, 0.82, 0.10), loc=(0.27, 0.02, 1.38), rot=(0, -0.34, 0), mat=m_roof, bevel=0.016),
        add_box("RoofRidge", (0.14, 0.84, 0.11), loc=(0, 0.02, 1.48), mat=m_titanium, bevel=0.018),
        add_box("DoorL", (0.41, 0.05, 0.98), loc=(-0.225, -0.345, 0.67), mat=m_ice, bevel=0.016),
        add_box("DoorR", (0.41, 0.05, 0.98), loc=(0.225, -0.345, 0.67), mat=m_ice, bevel=0.016),
        add_cyl("HingeL1", 0.022, 0.12, loc=(-0.45, -0.36, 0.92), verts=12, mat=m_titanium),
        add_cyl("HingeL2", 0.022, 0.12, loc=(-0.45, -0.36, 0.42), verts=12, mat=m_titanium),
        add_cyl("HingeR1", 0.022, 0.12, loc=(0.45, -0.36, 0.92), verts=12, mat=m_titanium),
        add_cyl("HingeR2", 0.022, 0.12, loc=(0.45, -0.36, 0.42), verts=12, mat=m_titanium),
        add_cyl("PerchPostL", 0.018, 0.10, loc=(-0.22, -0.10, 1.54), verts=10, mat=m_titanium),
        add_cyl("PerchPostR", 0.018, 0.10, loc=(0.22, -0.10, 1.54), verts=10, mat=m_titanium),
        add_cyl("PerchBar", 0.022, 0.54, loc=(0, -0.10, 1.59), rot=(0, math.radians(90), 0), verts=12, mat=m_titanium),
    ]
    vault_body = join_objects(parts, "ColdVaultBody")
    bake_vertex_ao(vault_body, strength=0.28, max_dist=0.54)

    wheel_parts = [
        add_torus("WheelRim", 0.12, 0.020, loc=(0.12, -0.385, 0.68), rot=(math.radians(90), 0, 0), major_segs=22, minor_segs=8, mat=m_titanium),
        add_cyl("WheelHub", 0.038, 0.045, loc=(0.12, -0.38, 0.68), rot=(math.radians(90), 0, 0), verts=14, mat=m_titanium),
    ]
    for si in range(3):
        ang = si * (math.pi / 3.0)
        wheel_parts.append(
            add_box(f"WheelSpoke_{si}", (0.21, 0.018, 0.020), loc=(0.12, -0.385, 0.68), rot=(0, ang, 0), mat=m_titanium, bevel=0.003)
        )
    wheel = join_objects(wheel_parts, "VaultWheel")
    set_origin(wheel, (0.12, -0.385, 0.68))
    export_glb("cold_vault.glb")


def build_museum_stanchion_ring():
    """
    Architectural Gallery Brushed Titanium Stanchions, Deep Slate-Navy Ropes & Graphite Exhibit Lectern
    encircling the DeepSeek LLM Crystal Observatory Dome (`r = 1.60m`, open front entrance facing -Y -> +Z).
    """
    reset_scene()
    pal = studio_palette()
    m_titanium = pal["titanium"]
    m_cord = make_mat("GalleryCord", (0.22, 0.28, 0.38), roughness=0.72, coat=0.06)
    m_graphite = pal["graphite"]
    m_plate = pal["alabaster"]

    radius = 1.60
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
                add_cyl(f"StanchionBase_{idx}", 0.088, 0.026, loc=(px, py, 0.013), verts=18, mat=m_titanium, bevel=0.006),
                add_cone(f"StanchionBell_{idx}", 0.072, 0.022, 0.036, loc=(px, py, 0.042), verts=16, mat=m_titanium),
                add_cyl(f"StanchionShaft_{idx}", 0.018, 0.44, loc=(px, py, 0.27), verts=12, mat=m_titanium),
                add_torus(f"StanchionCollar_{idx}", 0.026, 0.007, loc=(px, py, 0.44), major_segs=16, minor_segs=6, mat=m_titanium),
                add_sphere(f"StanchionFinial_{idx}", 0.032, loc=(px, py, 0.505), segs=14, rings=10, mat=m_titanium),
            ]
        )

    rope_segs = 7
    for idx in range(n_posts - 1):
        x0, y0 = post_tops[idx]
        x1, y1 = post_tops[idx + 1]
        for s in range(rope_segs):
            t0 = s / rope_segs
            t1 = (s + 1) / rope_segs
            sag0 = math.sin(t0 * math.pi) * 0.11
            sag1 = math.sin(t1 * math.pi) * 0.11
            p0 = Vector((x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0, 0.44 - sag0))
            p1 = Vector((x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1, 0.44 - sag1))
            diff = p1 - p0
            seg_len = diff.length
            mid = (p0 + p1) * 0.5
            rot_euler = Vector((0, 0, 1)).rotation_difference(diff.normalized()).to_euler()
            mat_seg = m_titanium if (s == 0 or s == rope_segs - 1) else m_cord
            r_seg = 0.017 if (s == 0 or s == rope_segs - 1) else 0.015
            parts.append(
                add_cyl(
                    f"GalleryRope_{idx}_{s}",
                    r_seg,
                    seg_len * 1.08,
                    loc=(mid.x, mid.y, mid.z),
                    rot=(rot_euler.x, rot_euler.y, rot_euler.z),
                    verts=10,
                    mat=mat_seg,
                )
            )

    lx, ly = -1.16, -1.08
    parts.extend(
        [
            add_box("LecternBase", (0.24, 0.20, 0.032), loc=(lx, ly, 0.016), rot=(0, 0, -0.35), mat=m_titanium, bevel=0.008),
            add_cyl("LecternPedestal", 0.022, 0.46, loc=(lx, ly, 0.25), verts=12, mat=m_titanium),
            add_box("LecternBoard", (0.32, 0.22, 0.028), loc=(lx, ly, 0.49), rot=(0.55, 0.0, -0.35), mat=m_graphite, bevel=0.008),
            add_box("LecternPlate", (0.26, 0.16, 0.012), loc=(lx - 0.004, ly - 0.008, 0.504), rot=(0.55, 0.0, -0.35), mat=m_plate, bevel=0.003),
        ]
    )

    ring_all = join_objects(parts, "MuseumStanchionRing")
    bake_vertex_ao(ring_all, strength=0.22, max_dist=0.36)
    export_glb("museum_stanchion_ring.glb")


# ==============================================================================
# 3. CC0 1.0 OPEN-SOURCE ASSET ENSEMBLES (KayKit + Kenney Palette-Harmonized)
# ==============================================================================

def build_data_shuttle():
    """
    CC0 KayKit `spacetruck.glb` 4-wheeled sci-fi flatbed courier rover + KayKit `containers_A.glb`
    data module dyed dynamically via `ShuttleAccent` to each researcher's faction color.
    """
    reset_scene()
    pal = studio_palette()
    m_accent = make_mat(
        "ShuttleAccent",
        (0.16, 0.58, 0.92),
        roughness=0.24,
        emission=(0.16, 0.58, 0.92),
        emission_strength=0.95,
    )

    truck_meshes, truck_img = import_cc0_meshes("kaykit/spacetruck.glb")

    def classify_truck(obj, poly, r, _g, b, _h, sat, val):
        is_wheel = "wheel" in obj.name.lower()
        if is_wheel:
            return pal["titanium"] if val > 0.36 else pal["tire"]
        if val < 0.24 or (poly.center.y < -0.02 and poly.center.z > 0.22 and poly.normal.y < -0.35):
            return pal["smoked_glass"]
        if sat > 0.22 or (r - b) > 0.07:
            return m_accent
        if val > 0.50:
            return pal["alabaster"]
        return pal["graphite"]

    remap_kaykit_uv_to_pbr(truck_meshes, truck_img, classify_truck)
    transform_meshes(truck_meshes, scale=0.55, center_xy=True, ground_z=True)

    pod_meshes, pod_img = import_cc0_meshes("kaykit/containers_A.glb")
    remap_kaykit_uv_to_pbr(
        pod_meshes,
        pod_img,
        lambda _o, _p, _r, _g, _b, _h, sat, _v: m_accent if sat > 0.20 else pal["titanium"],
    )
    transform_meshes(pod_meshes, scale=(0.35, 0.38, 0.56), loc=(0.0, 0.105, 0.145), center_xy=True, ground_z=True)

    shuttle = join_objects(truck_meshes + pod_meshes, "DataShuttle")
    bake_vertex_ao(shuttle, strength=0.22, max_dist=0.32)
    export_glb("data_shuttle.glb")


def build_campus_tree():
    """
    Dual-stem CC0 Kenney `tree_small.glb` botanical cluster + 3 KayKit `bush.glb` shrubs seated inside
    a cohesive Architectural Light-Stone & Anodized Graphite planter box (zero terracotta).
    """
    reset_scene()
    pal = studio_palette()

    planter_parts = [
        add_box("PlanterBase", (0.70, 0.70, 0.055), loc=(0, 0, 0.028), mat=pal["graphite"], bevel=0.016, segs=2),
        add_box("PlanterBody", (0.64, 0.64, 0.155), loc=(0, 0, 0.128), mat=pal["cool_stone"], bevel=0.028, segs=3),
        add_box("PlanterLip", (0.68, 0.68, 0.036), loc=(0, 0, 0.208), mat=pal["alabaster"], bevel=0.012, segs=2),
        add_box("PlanterSoil", (0.54, 0.54, 0.032), loc=(0, 0, 0.214), mat=pal["soil"], bevel=0.008),
    ]

    t1_meshes, _ = import_cc0_meshes("kenney/tree_small.glb")
    remap_kenney_materials(t1_meshes, pal, {"leafsGreen": pal["foliage_mid"], "woodBark": pal["bark"]})
    transform_meshes(t1_meshes, scale=(1.44, 1.44, 1.06), rot=(0, -0.04, 0.2), loc=(-0.06, -0.03, 0.21), center_xy=True, ground_z=True)

    t2_meshes, _ = import_cc0_meshes("kenney/tree_small.glb")
    remap_kenney_materials(t2_meshes, pal, {"leafsGreen": pal["foliage_light"], "woodBark": pal["bark"]})
    transform_meshes(t2_meshes, scale=(1.02, 1.02, 0.80), rot=(0.05, 0.06, 1.9), loc=(0.13, 0.09, 0.21), center_xy=True, ground_z=True)

    for bx, by, bscale, rot_z in ((-0.17, 0.14, 0.66, 0.3), (0.16, -0.15, 0.60, 1.4), (-0.15, -0.16, 0.52, 2.5)):
        bush_meshes, bush_img = import_cc0_meshes("kaykit/bush.glb")
        remap_kaykit_uv_to_pbr(
            bush_meshes,
            bush_img,
            lambda _o, _p, r, g, _b, _h, _s, _v: pal["foliage_deep"] if g >= r else pal["soil"],
        )
        transform_meshes(bush_meshes, scale=bscale, rot=(0, 0, rot_z), loc=(bx, by, 0.215), center_xy=True, ground_z=True)
        planter_parts.extend(bush_meshes)

    tree_all = join_objects(planter_parts + t1_meshes + t2_meshes, "CampusTree")
    bake_vertex_ao(tree_all, strength=0.28, max_dist=0.45)
    export_glb("campus_tree.glb")


def build_wall_lab_console():
    """
    CC0 Kenney Ops & Lab Workstation Ensemble placed along the West Cutaway Wall:
    - Kenney `desk.glb` + dual angled Kenney `computerScreen.glb` widescreen Studio Displays
    - Kenney `chairDesk.glb` ergonomic swivel chair (facing the dual monitors)
    - Kenney `bookcaseClosedWide.glb` storage credenza + KayKit `containers_A.glb` instrument case + Kenney `plantSmall1.glb`
    """
    reset_scene()
    pal = studio_palette()
    m_trace_mint = make_mat("TraceMint", (0.16, 0.80, 0.62), roughness=0.20, emission=(0.14, 0.78, 0.60), emission_strength=1.05)
    m_trace_sky = make_mat("TraceSky", (0.18, 0.64, 0.96), roughness=0.20, emission=(0.16, 0.62, 0.94), emission_strength=1.05)

    all_parts = []

    # 1. Kenney Desk at x = -0.34, backed near +Y wall
    desk_m, _ = import_cc0_meshes("kenney/desk.glb")
    remap_kenney_materials(desk_m, pal)
    transform_meshes(desk_m, scale=(1.42, 1.36, 1.44), loc=(-0.34, 0.0, 0.0), center_xy=True, ground_z=True)
    all_parts.extend(desk_m)

    # 2. Dual Kenney Widescreen Studio Monitors on desk top (z = 0.553; Kenney `metal` slot = LCD screen face!)
    for sx, rx, trace_mat in ((-0.57, -0.16, m_trace_mint), (-0.11, 0.16, m_trace_sky)):
        scr_m, _ = import_cc0_meshes("kenney/computerScreen.glb")
        remap_kenney_materials(scr_m, pal, {"metal": pal["smoked_glass"], "metalDark": pal["titanium"]})
        transform_meshes(scr_m, scale=1.08, rot=(0, 0, rx), loc=(sx, 0.08, 0.553), center_xy=True, ground_z=True)
        all_parts.extend(scr_m)
        all_parts.append(
            add_box(f"MonitorTraceA_{sx}", (0.24, 0.012, 0.024), loc=(sx, 0.018, 0.76), rot=(0, 0, rx), mat=trace_mat, bevel=0.002)
        )
        all_parts.append(
            add_box(f"MonitorTraceB_{sx}", (0.16, 0.012, 0.018), loc=(sx - 0.03, 0.018, 0.71), rot=(0, 0, rx), mat=trace_mat, bevel=0.002)
        )

    # 3. Kenney Ergonomic Desk Chair rotated 180 deg around Z to face the desk (+Y)
    chair_m, _ = import_cc0_meshes("kenney/chairDesk.glb")
    remap_kenney_materials(chair_m, pal)
    transform_meshes(chair_m, scale=1.16, rot=(0, 0, math.pi), loc=(-0.34, -0.35, 0.0), center_xy=True, ground_z=True)
    all_parts.extend(chair_m)

    # 4. Kenney Wide Lab Cabinet at x = +0.58 backed flush with desk (+Y)
    cab_m, _ = import_cc0_meshes("kenney/bookcaseClosedWide.glb")
    remap_kenney_materials(cab_m, pal, {"wood": pal["alabaster"]})
    transform_meshes(cab_m, scale=(0.82, 1.32, 1.24), loc=(0.58, 0.08, 0.0), center_xy=True, ground_z=True)
    all_parts.extend(cab_m)

    # 5. KayKit Sci-Fi Instrument Case & Kenney Small Plant on top of the lab cabinet (z = 0.98)
    case_m, case_img = import_cc0_meshes("kaykit/containers_A.glb")
    remap_kaykit_uv_to_pbr(
        case_m,
        case_img,
        lambda _o, _p, _r, _g, _b, _h, sat, _v: pal["dove_slate"] if sat > 0.20 else pal["titanium"],
    )
    transform_meshes(case_m, scale=0.44, loc=(0.47, 0.07, 0.98), center_xy=True, ground_z=True)
    all_parts.extend(case_m)

    plant_m, _ = import_cc0_meshes("kenney/plantSmall1.glb")
    remap_kenney_materials(plant_m, pal, {"wood": pal["cool_stone"]})
    transform_meshes(plant_m, scale=1.45, loc=(0.76, 0.07, 0.98), center_xy=True, ground_z=True)
    all_parts.extend(plant_m)

    console_all = join_objects(all_parts, "WallLabConsole")
    bake_vertex_ao(console_all, strength=0.26, max_dist=0.45)
    export_glb("wall_lab_console.glb")


def build_campus_lounge_props():
    """
    CC0 Lounge Pantry & Queue Display Ensemble along the West Cutaway Wall by Slurm Lounge:
    - Kenney `kitchenFridgeSmall.glb` glass-door beverage fridge
    - Kenney `bookcaseClosedDoors.glb` espresso counter + Kenney `kitchenCoffeeMachine.glb` (with porcelain mug)
    - Wall-mounted Kenney `televisionModern.glb` obsidian-screen queue monitor
    - KayKit `cactus_medium_A.glb` architectural plant in Satin Stone planter
    """
    reset_scene()
    pal = studio_palette()
    m_screen_glow = make_mat("QueueScreenBar", (0.16, 0.64, 0.96), roughness=0.20, emission=(0.16, 0.62, 0.94), emission_strength=1.05)
    m_screen_mint = make_mat("QueueScreenMint", (0.16, 0.80, 0.62), roughness=0.20, emission=(0.16, 0.78, 0.60), emission_strength=1.05)

    parts = []

    # 1. Kenney Glass-Door Beverage Mini-Fridge (`x = -0.62`)
    fridge_m, _ = import_cc0_meshes("kenney/kitchenFridgeSmall.glb")
    remap_kenney_materials(fridge_m, pal)
    transform_meshes(fridge_m, scale=1.45, loc=(-0.62, 0.04, 0.0), center_xy=True, ground_z=True)
    parts.extend(fridge_m)

    # 2. Kenney Pantry Counter (`bookcaseClosedDoors.glb`) + Kenney Espresso Machine (`x = +0.05`)
    counter_m, _ = import_cc0_meshes("kenney/bookcaseClosedDoors.glb")
    remap_kenney_materials(counter_m, pal)
    transform_meshes(counter_m, scale=(1.42, 1.42, 0.80), loc=(0.05, 0.05, 0.0), center_xy=True, ground_z=True)
    parts.extend(counter_m)

    coffee_m, _ = import_cc0_meshes("kenney/kitchenCoffeeMachine.glb")
    remap_kenney_materials(coffee_m, pal)
    transform_meshes(coffee_m, scale=1.62, loc=(0.04, 0.04, 0.68), center_xy=True, ground_z=True)
    parts.extend(coffee_m)

    # 3. Wall-mounted Kenney `televisionModern.glb` Queue Monitor above pantry (`metal` = LCD screen face!)
    tv_m, _ = import_cc0_meshes("kenney/televisionModern.glb")
    remap_kenney_materials(tv_m, pal, {"metal": pal["smoked_glass"], "metalDark": pal["titanium"]})
    transform_meshes(tv_m, scale=1.08, loc=(0.05, 0.17, 0.84), center_xy=True, ground_z=True)
    parts.extend(tv_m)
    parts.append(add_box("TvStatus1", (0.34, 0.014, 0.032), loc=(-0.03, 0.142, 1.16), mat=m_screen_glow, bevel=0.002))
    parts.append(add_box("TvStatus2", (0.24, 0.014, 0.032), loc=(-0.08, 0.142, 1.08), mat=m_screen_mint, bevel=0.002))

    # 4. KayKit Sculpted Architectural Succulent / Plant (`x = +0.68`)
    cactus_m, cactus_img = import_cc0_meshes("kaykit/cactus_medium_A.glb")
    remap_kaykit_uv_to_pbr(
        cactus_m,
        cactus_img,
        lambda _o, _p, r, g, _b, _h, _s, val: (
            pal["foliage_mid"]
            if g >= r * 0.95
            else (pal["soil"] if val < 0.45 else pal["cool_stone"])
        ),
    )
    transform_meshes(cactus_m, scale=0.72, loc=(0.68, 0.02, 0.0), center_xy=True, ground_z=True)
    parts.extend(cactus_m)

    lounge_all = join_objects(parts, "CampusLoungeProps")
    bake_vertex_ao(lounge_all, strength=0.26, max_dist=0.46)
    export_glb("campus_lounge_props.glb")


def build_lounge_sofa():
    """
    CC0 KayKit `couch_pillows.glb` modern architectural lounge sofa with throw pillows,
    harmonized from bright orange into Cool Dove-Slate upholstery, Pale-Ash frame & Slate-Teal pillows.
    """
    reset_scene()
    pal = studio_palette()

    couch_m, couch_img = import_cc0_meshes("kaykit/couch_pillows.glb")

    def classify_couch(_o, _p, r, g, _b, _h, _s, val):
        if val < 0.45:
            return pal["graphite"]
        ratio = g / max(r, 1e-4)
        if ratio < 0.67:
            return pal["pillow_teal"]
        return pal["upholstery"]

    remap_kaykit_uv_to_pbr(couch_m, couch_img, classify_couch)
    transform_meshes(couch_m, scale=(0.54, 0.36, 0.44), center_xy=True, ground_z=True)
    sofa = join_objects(couch_m, "LoungeSofa")
    bake_vertex_ao(sofa, strength=0.26, max_dist=0.42)
    export_glb("lounge_sofa.glb")


def build_courtyard_lamp():
    """
    CC0 KayKit `streetlight.glb` cantilevered architectural gallery lamp in Anodized Graphite & Titanium.
    """
    reset_scene()
    pal = studio_palette()
    m_bulb = make_mat(
        "LampBulb",
        (0.96, 0.98, 1.0),
        roughness=0.12,
        emission=(0.94, 0.97, 1.0),
        emission_strength=1.45,
    )

    lamp_m, lamp_img = import_cc0_meshes("kaykit/streetlight.glb")
    remap_kaykit_uv_to_pbr(
        lamp_m,
        lamp_img,
        lambda _o, _p, _r, _g, _b, _h, _s, val: pal["titanium"] if val > 0.50 else pal["graphite"],
    )
    # Rotate -90 deg around Z so cantilevered lamp head (-X -> +Y/-Y) faces cleanly forward (-Y -> +Z in Three.js)
    transform_meshes(lamp_m, scale=1.05, rot=(0, 0, math.pi / 2), loc=(0.0, 0.10, 0.0), center_xy=True, ground_z=True)

    # Flush architectural LED diffuser lens under the cantilevered head
    lens = add_box("LampDiffuser", (0.065, 0.14, 0.022), loc=(0.0, -0.02, 0.95), mat=m_bulb, bevel=0.006)

    lamp_all = join_objects(lamp_m + [lens], "CourtyardLamp")
    bake_vertex_ao(lamp_all, strength=0.22, max_dist=0.35)
    export_glb("courtyard_lamp.glb")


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
    build_lounge_sofa()
    build_courtyard_lamp()
    print("ALL_16_COHESIVE_CC0_DIORAMA_GLB_READY")
