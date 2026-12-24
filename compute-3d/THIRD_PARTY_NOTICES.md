# Third-Party Open-Source 3D Assets (`compute-3d`)

The `#compute` 3D miniature diorama (`compute-3d`) incorporates and palette-harmonizes
public-domain **CC0 1.0 Universal** 3D models from the following open-source asset packs.
All bundled source meshes under `compute-3d/assets-src/cc0/` and derived `.glb` bundles
under `compute-3d/public/models/` are compatible with `opl-ops-portal`'s `Apache-2.0` license.

## 1. KayKit 3D Asset Packs — Kay Lousberg (`CC0-1.0`)

- **Author**: Kay Lousberg (KayKit)
- **License**: Creative Commons Zero v1.0 Universal (`CC0-1.0`, Public Domain Dedication)
- **Upstream Packs Used**:
  - `KayKit-Space-Base-Bits-1.0`: `spacetruck`, `landingpad_large`, `containers_A`
  - `KayKit-Furniture-Bits-1.0`: `couch_pillows`, `cactus_medium_A`
  - `KayKit-City-Builder-Bits-1.0`: `streetlight`, `bush`
- **Harmonization**: Re-materialized in `compute-3d/scripts/generate_glb_assets.py` into
  the unified Architectural Alabaster, Cool Dove-Slate, Anodized Graphite, and Brushed
  Titanium-Silver PBR material system with baked raycast Vertex-Color AO (`COLOR_0`).

## 2. Kenney 3D Asset Kits — Kenney Vleugels (`CC0-1.0`)

- **Author**: Kenney (Kenney Vleugels)
- **License**: Creative Commons Zero v1.0 Universal (`CC0-1.0`, Public Domain Dedication)
- **Upstream Kits Used**:
  - `Kenney Furniture Kit`: `desk`, `computerScreen`, `chairDesk`, `bookcaseClosedWide`,
    `bookcaseClosedDoors`, `kitchenCoffeeMachine`, `kitchenFridgeSmall`, `televisionModern`,
    `pottedPlant`, `plantSmall1`, `tableCoffee`, `loungeSofa`
  - `Kenney Nature Kit`: `tree_small`
- **Harmonization**: Assembled and re-materialized in `compute-3d/scripts/generate_glb_assets.py`
  for `wall_lab_console.glb`, `campus_lounge_props.glb`, `lounge_sofa.glb`, and `campus_tree.glb`.
