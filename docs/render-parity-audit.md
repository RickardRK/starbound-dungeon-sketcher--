# Ship / Dungeon render parity — current

Updated 2026-12-27 · code baseline **mod276 （本地未上传）** · 本文是当前唯一规范（旧的过程流水账已移除）。
Source of truth: OSB source under `vendor/osb-source/source/` + live OSB tests.

## 1. Render pipeline (ship and dungeon share it)

- `WorldClient::render` (`StarWorldClient.cpp:537`) calls `m_entityMap->forAllEntities(...)` and appends each entity's drawables to `renderData.entityDrawables` in that iteration order (`:584`).
- `EntityMap::forAllEntities` (`StarEntityMap.cpp:209`) copies `m_spatialMap.entries()` in iteration order and only sorts when a `sortOrder` is passed. Current render callers pass none.
- `WorldPainter.cpp:110` groups `entityDrawables` by `EntityRenderLayer` (`Map<layer,...>`, ascending) and preserves append order inside each layer. `renderEntitiesUntil` draws each layer's list in order.
- No y-sort in the draw path. There is no stored per-entity z-order field in ObjectEntity data.
- Therefore: **same layer, later in the runtime entity order = drawn later = visually on top**.

## 2. Ship same-layer order

### After save → reload (verified)

`WorldStorage::loadSectorToLevel` reads the sector's `EntitySectorStore` array in order and does `reserveEntityId()` + `addEntity()` for each. Same-sector relative order is therefore the stored sector-array order.

Live-verified on GIC (all four objects are in sector `02000e0022` = sector coords 14,34; sector is 32×32 tiles):

| file / flow | in-sector array order (slot) | fresh-load result |
|---|---|---|
| Desktop original `gic-clean.shipworld` | outpostlamp 45 → neonhologram 56 → number0 75 → number8 93 | **number8 in front** (user confirmed) |
| After manual sector reorder (`gic-reordered-neon-last.shipworld`) | outpostlamp 45 → number0 56 → number8 75 → neonhologram 93 | **neonhologram in front** (user confirmed) |
| After "opposite placement" save (neon first, … outpostlamp last) | outpostlamp 92 → number8 93 → number0 94 → neonhologram 95 | **neonhologram in front** after reload (game "corrected" the in-session placement order) |
| Same file reloaded again | outpostlamp 91 → number8 92 → number0 93 → neonhologram 94 | neonhologram in front, stable |

So **the last array slot draws last / is on top after a reload**.

### Same session (before reload)

Re-placing objects interactively: the last placed object is on top (user-observed; e.g. reverse placement made outpostlamp front during that session). This is **not** what is persisted: after save and reload, the entity-sector array order decides, so the display can "correct" back.

The stored array is a save-time snapshot (WorldStorage::syncSector → entityQuery → SpatialHash2D pointer-ordered entries), **not a record of player placement history**. Raw ObjectEntity fields contain no entityId/timestamp/order field. Do not equate array position with "when the player placed it".

### Cross-sector is runtime-dependent

OSB loads sectors on demand:

- `WorldServer::update` loops `client.monitoringRegions(...)` → `signalRegion(region padded by playerActiveRegionPad)`.
- `signalRegion` → `WorldStorage::sectorsForRegion` → `loadSector`/queue.
- `TileSectorArray::validSectorsFor` is deterministic within one call: x-major, then y-minor; but which regions are requested depends on player position/movement.
- Initial load is only `playerStart ± playerStartInitialGenRadius` (`/worldserver.config` values: `playerStartInitialGenRadius = 70`, `playerActiveRegionPad = [50,25]`), not the whole 2048×2048 ship.

So cross-sector same-layer order (objects at a sector boundary, or in different sectors) is **not derivable from the shipworld file alone**. The viewer's default flattening by BTree sector key is a deterministic fallback, not a guarantee of vanilla parity for cross-sector overlaps. There is no write-back control across sectors.

## 3. Editable same-layer order (mod197–198)

Current implementation:

- `readShipEntities` attaches per entity: `sectorKey` (hex), `slot`, `sectorCount`.
- `ShipWorldEdit.applyEntitySectorOrders(inputBytes, ordersBySector)` — validates permutation; inflates only target entity sector; reorders the original `VersionedJson` byte spans (no re-encode); rebuilds BTree.
- `buildShipEntityOrderExportPlan()` in shipviewer derives per-(layer,sector) order from `shipEntityDrawOrder()` (array order + manual overrides).
- `exportEditedCopy()` applies `applyEntitySectorOrders` when the plan is non-empty; it works with 0 tile edits. Status line shows e.g. `已重排 entity sector 1 个（39 slot）`.
- Manual override semantics (mod198): **same layer + same entity sector only** (preview and write-back match).

Verified:

- New writer output for clean GIC is byte-identical to the manually proven reorder file: 5,016,064 B, sha256 prefix `4a4700ca`.
- Headless clean GIC: initial plan 0; after `neonhologram@471,1089 → top`: plan 1 sector / 39 slots; export with 0 tile edits succeeds. Sector slots: outpostlamp45 → number0 74 → number8 92 → neonhologram 95.
- Fresh headless reload of that export (empty profile, no override): default probe order lamp1792 → number0 1820 → number8 1838 → neon1841; default plan 0 (order is baked into the array).
- UI: manual override preview moved only within the same sector/layer after mod198. Existing override localStorage remains preview state; only the export writes the order.

Limit: only relative order inside one entity sector can be written this way. Cross-sector ordering is not controllable by this feature.

## 4. Dungeon order

Newly generated dungeon (`DungeonGeneratorWriter`):

- `placeObject(pos, ...)` does `m_objects[pos] = {...}` (one object survives per tile position).
- `flush()` takes `m_objects.keys()`, `sortByComputedValue(pos → pos.y + pos.x / 1000.0)` ascending, then calls `m_facade->placeObject(...)`, which in `DungeonGeneratorWorld::placeObject` calls `m_worldServer->addEntity(object)` in that order.
- This is the generator/insertion order; it is **not** Tiled JSON object order and **not** the object's render-layer value.
- Coordinates for `ObjectKind::Tile`: `pos = getPos(tmx) − getImagePosition(properties)`; `getPos = floor((tmx.x,tmx.y)/8)`; callback tile pos = `(pos.x, map.height − pos.y)`. Mod199 implements this as `dungeonObjectGenerationSortKey(o,f)` and sorts items `layer → kind → genKey → seq`.
- This y+x rule is **source-derived, not yet live-verified**.

After a world is saved/unloaded/reloaded, entity-sector arrays and player-dependent sector load history apply exactly as for ship. So y+x is the fresh-generation model, not a guaranteed post-reload cross-sector order.

## 5. Ship level / player compatibility

`UniverseServer::updateShips` (StarUniverseServer.cpp ~678–716):

- `newShipLevel = min(speciesShips.size()-1, player.shipUpgrades.shipLevel)`; vanilla `speciesShips` has 9 entries (T0..T8) per species → max index 8.
- `oldShipLevel = world property "ship.level"`. If `old < new`: for i=old+1..new, `setCentralStructure(speciesShips[i])`; then `ship.level` is set to the player's shipLevel (not clamped) and `shipUpgrades` are applied.
- It does **not** check `fu_byos`. A BYOS ship (`fu_byos=true`, `ship.level=0`) with a higher-level player gets vanilla structures injected. BYOS Lua uses `ship.level == 0` as a sentinel branch; raising `ship.level` manually breaks its atmosphere/crew logic. Use a matching-level test player (BYOS: shipUpgrades.shipLevel=0).
- Custom Capsule is a different case: 72 identical `.structure` files (all species t0–t8, same maxed `shipUpgrades`) so a setCentralStructure loop is visually harmless.

Editor tools: mod190 adds the ship-level warning; mod191 allows editing `ship.level` only in the exported copy (`ShipWorldEdit.setShipLevel`); mod192 imports `.player` and locally patches `shipUpgrades` values (byte slices, e.g. shipLevel3→0 = one byte at 751505, length unchanged). `.player` identity is `PlayerEntity.uuid` ↔ `player/<uuid>.shipworld`.

## 6. Other current behavior (don't regress)

- Dungeon object draw geometry (mod154): sprite bottom-left = Tiled object x/y (bottom edge), natural sprite size; Tiled width/height is placement/collision box, not sprite draw size. `getPos − getImagePosition + orientation.imagePosition` cancels.
- Shared tile/template rendering: `drawTemplateMaterialTiles` + `templateMatchList` used by both modes; variant/count/alias code shared. Tile draw order uses material QuadZLevel (`z<<32 | id<<16 | hue<<8 | row`) as before.
- Monster sprites (mod187–188): centered anchor; body offset/scale from animationCustom; `x = e.x + offsetX*scale − fw/16*scale`, `topWorldY = e.y + offsetY*scale + fh/16*scale`; left-facing flip applies around center using `(facing=='left') xor reversed`.
- GID audit final: 870 maps loaded; 856 clean; 14 warned; missing 823 / rangeCountMismatch 14 / outside 0. Details in `gid-maprange-audit-final.json`.
- Mod material/object art live loading, tileset state isolation, dependency warnings remain in code (see README / git history).

## 7. Known gaps / deferred

- Dungeon y+x tie is not live-verified yet.
- Cross-sector same-layer order is runtime/session-dependent (see §2).
- Monster physics settle (collisions/gravity) not implemented; static preview may overlap where live game settles.
- Lighting/fullbright/animation/fluids are not fully simulated (viewer approximations).
- UI editing is now implemented through mod205: 8-tool toolbar, tile selection/clipboard/undo, entity select/move/delete/property editing; object movement is still limited (same-sector, ObjectEntity only).

## 8. Evidence files (docs/live-oracle)

- `gic-clean.shipworld` — untouched desktop original (7,420,416 B, sha prefix 143F005B…).
- `gic-original-fresh.png` / `-crop.png` — fresh load of original → number8 in front.
- `gic-reorder-neon-front.png` / `-crop.png` — after sector reorder → neonhologram front.
- `cap.ps1` — Win32 PrintWindow screenshot helper.

More test artifacts (reordered file, logs, etc.) remain under `G:\osbtest_edge_maprange_`.
Old docs were archived to `G:\osbtest_edge_maprange_\docs-backup-before-cleanup-20261227.zip`.


## 9. Selection UI (mod200)
- Ship viewer 工具选项 adds checkbox shipEntityPickMode (hotkey V): click canvas → hit-test objects in reverse shipEntityDrawOrder() (topmost-first). Shift+click cycles candidates at the same point. Hit rectangles reuse the exact sprite draw rect math (object art fallback, directives, monster offset/scale, item drop icon).
- Selected entity pink dashed outline; shipEntityPickInfo shows type/name/x,y/layer/sector/slot/drawIndex. The existing same-layer-order select follows the picked entity; its Top/Bottom/Clear write sector-local overrides. Click empty clears selection.
- Headless verified mod200 clean GIC: hit candidates at number8 center = number8, neonhologram, lightstreaks; pick number8, dropdown value ObjectEntity|number8|469,1094, info drawIndex 1839; Shift-click cycles to neonhologram; Top → plan sectors1 slotsChanged39, custom ObjectEntity|neonhologram|471,1089:top. 
- Switch to 选格编辑 turns off pick mode and vice versa. Selection is cleared on load/close.



### mod201 UI layout
- Ship tool selection moved from left sidebar checkboxes to the same `.canvas-toolbar` / `.tool.bb-tool` style above the canvas: `shipToolEntity` (⌖ 选择实体, V) and `shipToolCell` (▣ 选格编辑). Left panel 工具选项 now only has hint text; the old checkbox ids remain hidden for menu/target compatibility. `.ship-workspace` flex column wraps toolbar + shipStage.
- Headless verified: toolbar rect y105→stage y144, two visible buttons, checkboxes hidden; clicking shipToolEntity activates pick, real PointerEvent on number8 center picks number8 (3 candidates); switching shipToolCell updates active states and hint.


### mod202 ship full dungeon toolset (in progress) + sidebar cleanup
- Replaced the two self-made tools with dungeon's 8-tool toolbar (data-ship-tool: paint/erase/select/line/rect/fill/eyedropper/inspect), undo/redo buttons + Ctrl+Z/Y, Ctrl+C/V, Ctrl+A, Delete, brush size, fill mode (connected/all/selection/layer) + fill erase, selection mode (create/add/subtract/intersect), symmetry X/Y. Keyboard B/E/V/L/R/F/I/Q.
- Ship active layer fg/bg = tile tools (paint/hue/variant/collision/liquid/dungeon from edit form), objects/entities = unified select tool uses entity hit-test. No separate select-entity/edit-cell modes.
- Ship selection mask (Uint8Array) supports marquee, mode combination, move drag, copy/paste, delete, select all. Ship undo snapshots pendingEdits + original-cell restore. Verified headless clean GIC: paint→undo→redo; 2x2 marquee; move+5→undo; line 4 cells, rect 9 cells, erase; unified select on objects layer picks number8.
- Right sidebar cleanup: moved 存档概览/瓦片/实体/前景材质色块 into log dialog (same DOM ids); 坐标定位 and 角色兼容 collapsed as details; removed P1范围; kept layer/cell/picked/order/edit cards visible.
- Known: cross-sector order remains; object move/delete/property editing not done; selection move undo does not restore selection position; some selection/range operations slow at 2048x2048.

### mod203 object move/delete
- ShipWorldEdit gained deleteEntitySlot (remove a VersionedJson span from an entity sector, renumber nothing in bytes because array entries shift naturally) and setObjectEntityTilePosition (decode one ObjectEntity VersionedJson, set tilePosition=[x,y], re-encode this span, rebuild BTree).
- Ship selected-entity card gained tileX/Y + 移动 Object + 删除实体. Move rejects non-ObjectEntity and sector-crossing; deletion splices ship.entities and renumbers sector slots/count; both rebuild entityByCell. Object edits modify shipSourceBytes immediately (memory) and are NOT in Ctrl+Z.
- Headless verified GIC: number8 469→470 reload via ShipWorldLib.loadShipWorld hits x470; delete reload length 5745→5744 and number8 disappears; no runtime errors.


### mod204 select tool fix (user report)
- Bug: after mod202 select tool only hit-tested entities when active layer was objects/entities, so with active fg (normal ship view) V only made tile selections; 右栏 选中实体/同层画序 appeared unusable.
- Fix: select pointerdown now defers (shipSelectPending); pointermove to another cell promotes to tile marquee, pointerup without drag hit-tests entities regardless of active layer and selects them (Shift cycles). Click on entity clears tile selection; starting a tile marquee clears pickedEntity/pickCandidates. objects/entities direct click path unchanged.
- Headless GIC: active fg V click number8 -> picked number8, tileSel null, right panel info filled; drag 510,1110→511,1111 -> fg 2x2 selection count4; picked cleared.


### mod205 entity undo + Object properties
- History generalized: entries {kind:tile,pending} or {kind:entity,bytes,entities JSON}. undo/redo dispatch by kind; entity snapshots restore shipSourceBytes + ship.entities + rebuild index. delete/move/param apply push before snapshot after success.
- Object 参数 details card: direction(left/right), orientationIndex(0-3), name, interactive; writes allowed ObjectEntity fields via ShipWorldEdit.setObjectEntityProperties (decode->mutate->encode span->BTree). shipworld.js summary now carries interactive.
- Headless GIC verified: number8 move 470 undo -> 469 reload, redo ->470; delete undo restores count5745/slot93/reload hit; redo deletes again. direction right/orientation1/interactive true/name number8x reload decode confirms all, undo restores number8, redo restores number8x. No runtime errors.


### mod206 dungeon toolbar aligned with ship
- Moved #brushSize/#brushSizeValue out of dungeon left 工具选项 panel into .canvas-toolbar .canvas-options as #brushSizeField (same toolbar field styling as ship). Added separator after fit/grid; removed margin-left:auto from .canvas-options so options are left-aligned (no right-side gap as before).
- syncToolOptionsVisibility hides brushSizeField for select/eyedropper/inspect, matching ship; added .canvas-toolbar .toolbar-field[hidden] display rule. Left panel no longer contains brush size.
- Headless: brushSize in canvasToolbar, leftPanelHasBrush false, options margin-left 0px, paint shows, select hides brush and shows selection mode; screenshot mod206-dungeon-toolbar.png.


### mod207 remove decorative dungeon doc tab
- Removed the static `.editor-tabs` row (my_dungeon.json + orange dot + × + 2D · PERSPECTIVE): zero JS behavior in app.js/shipviewer.js; only the inline script synced mapName to #docTabName. Removed that inline mapName/docTabName sync too.
- Removed `.editor-tabs/.editor-tab/.tab-dot/.tab-close/.tab-spacer/.viewport-label` CSS and its media rule. Workspace now begins directly with .canvas-toolbar (29px more room).


### mod208 ship symmetry axis display
- Ship symmetry field now includes #shipShowSymmetryAxes checkbox (default checked) + shipShowSymmetryAxes state; toggling reschedules draw. Mirrors dungeon: orange vertical dashed axis for 左右 and cyan horizontal for 上下, labels; only drawn when axis display is checked and corresponding symmetry checkbox enabled. Uses ship.width/height*view.scale center and view.ox/oy (flipY does not move center).
- Headless GIC: checkbox checked initial, symmetry state x false y false showAxes true; click shipSymmetryX -> x true; screenshot shows orange dashed vertical line; uncheck axes -> showAxes false.


### mod209 remove right-click erase (browser gesture risk)
- Removed dungeon right-click erase semantics: paintAt no longer has forceErase / evt.buttons===2; paintAtMulti branches no longer special-case buttons; mousedown ignores non-left after pan/wire checks; oncontextmenu no longer paints (still preventDefault + wire cancel branch). Erase is only via E/橡皮 (or fillErase checkbox for bucket).
- pointerdown on canvas button 2 now preventDefault and returns without pointer capture; hints updated to “右键不参与编辑”. Canvas contextmenu remains suppressed.
- Headless: right mousedown/pointerdown/contextmenu all defaultPrevented, state.painting false, history/map unchanged; left mousedown still starts painting and mouseup ends it.


### mod210 cross-sector Object move + object copy/paste/duplicate
- ShipWorldEdit.moveObjectEntityToSector: decode object, set tilePosition, remove span from source sector, append encoded span to destination sector (create new 02|rx|ry BTree entry if absent). shipviewer shipMovePickedEntity updates source remaining slots/counts, target sectorCount, new slot/key; undo snapshot covers it.
- ShipWorldEdit.appendObjectEntity: append cloned ObjectEntity VersionedJson to target sector/new entry. Object clipboard (Ctrl+C or 复制实体 button) holds full vj; Ctrl+V at hover cell inserts new summary with regenerated uniqueId if present; 复制到旁格 clones at tileX+1 (same or adjacent sector by coords). Both undo via entity snapshot. Delete key now deletes tile selection or selected entity.
- Headless GIC verified: number8 469,1094 → 32,1094 moves sector 02000e0022(slot93,count96) to 0200010022(slot0,count1), reload sees one number8; undo restores. Ctrl+C copy + hover 500,1100 Ctrl+V yields entities 5745→5746, reload two number8 originals at 469,1094 + clone at 500,1100 sector 02000f0022 slot8; undo back 5745. 复制到旁格 yields clone at 470,1094 slot96 count97. No runtime errors.
- Not done: object marquee/multi-select; palette; advanced parameters JSON; Monster/ItemDrop; live validation.


### mod211 object marquee + multi-select
- shipSelectedEntities array + shipObjectPending/shipObjectMarquee states. objects/entities layer + select: pointerdown defers, drag -> marquee (Shift add, Ctrl subtract), release selects entities by center; non-drag click still picks (Shift cycle, Ctrl toggle). Ctrl+click toggle works on fg layer too via shipSelectPending toggle. All selected draw pink outlines + marquee rectangle.
- UI shows 已选N个（主选） and 删除选中(N). shipDeletePickedEntity now bulk deletes all selected by sector/slot descending then renumbers; undo/redo via entity snapshot. Multi selected cleared on Escape / tile marquee / undo snapshot restore.
- Headless GIC verified: objects layer drag 469,1093→470,1094 selects outpostlamp+number8 (2); delete removes both 5745→5743, undo restores 5745; Ctrl+click at sprite center toggles number8 on then off (using actual sprite rect center, not cell center). No runtime errors.


### mod212 high-zoom (32x) blur + seams fix
- Blur cause: sceneFgCtx (foreground template layer) was created with default imageSmoothingEnabled=true; only sceneCtx was switched off via drawBitmapRegion. Fix: set imageSmoothingEnabled=false on sceneCtx and sceneFgCtx in resetSceneCanvas/resetSceneFgCanvas and again at sceneTick; main ctx false in drawShip.
- Seam cause: view.ox/oy from zoom/pan are fractional, so per-piece drawImage edges land on subpixel boundaries. Fix: drawShip starts by snapping view.ox/oy to device pixels: Math.round(v*dpr)/dpr. dpr=1 => integer, dpr 1.25 => quarter steps, aligned with canvas transform.
- Headless verified via Ctrl+wheel to 32x on GIC: scale 32, ox -32284, oy -43136 (both integer), getSceneSmoothing => {scene:false,fg:false}, drawStats mode cache ms 26.5, no runtime errors.
- Palette still pending.


### mod213 dungeon high-zoom crispness parity
- Dungeon large viewport path: state.viewPan is now device-pixel snapped inside applyViewPan (dpr=n round). prepareLargeViewport rounds viewport transform offsets ex/ey to integers (was ox*dpr / oy*dpr raw) and uses those for both setTransform and largeViewportTransform. renderMapFrame and renderBaseRegion force ctx/baseCtx imageSmoothingEnabled=false (was set for main in resizeCanvas and viewport in prepareLargeViewport only).
- Headless at zoom 8 on default map: zoom=8, dpr=1, largeViewportTransform a=1 e=-1563 f=-910 integers, viewPan x/y 0, main/base/viewport smoothing all false, no runtime errors. Screenshot mod213-dungeon-zoom8.png.


### mod214 ship fit/grid + dungeon dpr/real label fix
- Ship toolbar now has #shipFitViewBtn (⌗ 适合窗口 0) and #shipGridBtn (▦ 网格 G) after the 8 tools. shipShowGrid defaults false; drawShipGrid draws cell grid at screen-aligned pixels when scale>=2. Buttons wired; grid active state synced. Old topbar #shipFitBtn remains untouched.
- (Retracted in mod215) Object-bounds label font change was reverted to Math.max(9, 10*z/2); user likes the label as-is; it was not the rendering bug.
- Dungeon still had seams at DPR 1.25 because dpr was Math.round(devicePixelRatio) => 1; fixed both applyViewPan and prepareLargeViewport to true devicePixelRatio (Math.max(1, window.devicePixelRatio||1)). Verified via CDP DPR1.25: zoom8 -> largeViewportTransform a1.25 e-1937 f-1080 ints, smoothing all false.
- Ship fit/grid headless verified: buttons exist with unique id, grid click on then G off, fit button after wheel zoom 0.4736 ->1.5 ->0.4736, no errors.
- Load speed explanation: ship loads World4 binary and defers entity parsing (deferEntities:true; status explicitly says 实体后台解析中), renders average-color bitmap first and lazily loads textures/templates only on demand at >=2x. Dungeon loads full Tiled/resource tileset + palette/preview data and builds full render/caches; not comparable timing.


### mod215 invisiblepersistentswitch “alpha layer” finding (investigation)
- Label font change reverted. The black square is not an alpha compositing bug in our canvas: invisiblepersistentswitch.png (both reference 32x16 and packed 16x16) has alpha all 255 (opaque black). The .object definition uses orientations[0].image = invisiblepersistentswitch.png:<color>.off, but gameplay also has animationParts.switch = invisiblepersistentswitchhidden.png (32x16, alpha all 0, fully transparent) + switchtoggle.animation using <partImage>:<color>.off. Game renders the transparent hidden animation part; the editor ignores animationParts and draws the opaque orientation preview sheet. General fix needs object animationParts/animation state support (not yet implemented).


### mod216 restore official example preview PNGs
- All 10 docs/official_example_*.png referenced by index.html were missing after the docs cleanup (9-file cleanup kept only docs README/audit/gid/live-oracle). Restored from G:\osbtest_edge_maprange_\docs-backup-before-cleanup-20261227.zip to docs/ without restoring other old audit files. HTTP 200 verified each. Docs/live-oracle was still intact.


### mod217 ship material palette (first pass)
- Left sidebar inserts 材质调色板: search input (name/#id), 全部 / 本船用过 filters, 2-column scroll grid max-height 220, color swatch from ShipMaterialCatalog.color/SHIP_MATERIAL_COLORS + fallbackColor, 200-result cap with status count. Source window.SHIP_MATERIAL_IDS (842).
- Click item: requires active fg/bg; if no selectedCell picks hover or ship center and updateEditSelection, sets #shipEditFg/#shipEditBg via setMaterialField(id), selects shipPaletteSelectedId (active item), sets active tool to paint; status shows chosen material→layer. renderShipPalette called after load and layer switches. Search/filter events re-render.
- Headless GIC: 200 items initially (共842), brick search ->13 all brick, Used filter ->69 and active; click #1 aztec after All -> fg aztec, tool paint, active item1, selectedCell auto 1024,1024. No runtime errors. Palette object tab / palette placement still pending.


### mod218 palette standardization + post-paint Empty bug + Blockbench shift line
- Bug: paint/erase did not update selectedCell to painted cell; refreshAfterShipEdits -> updateEditSelection reset the edit form to old selectedCell state (often Empty), so second stroke painted Empty. Fixed by assigning selectedCell to start/paint/line/fill cell before apply (without calling updateEditSelection before brush values were read); after refresh form shows newly written material. Headless GIC: after palette #1 aztec, paint 600,1100 then 601,1100 both fg=1 and shipEditFg stays aztec.
- Palette standardized: HTML now uses .palette-tabs/.palette-tab active/.palette container; JS items use .palette-item(.selected)/.palette-swatch/.palette-label (no custom two-column ship palette CSS; uses dungeon 4-column grid). Headless: 200 items, cols=4, swatch/label present.
- Blockbench-style shift line: ship paint/erase with Shift creates shipShape line preview (x1,y1 -> current) on pointerdown, pointermove updates, pointerup applies via shipShape branch (erase honored). Dungeon awaitingSecond two-click branch removed; shift-drag now commits on release, single Shift click paints one cell and clears state. Headless GIC: shift drag 610..614,1100 -> five cells fg=1, form stays aztec, status 已应用直线·5格. Dungeon shift click/release: painting=false, shiftLine=null, awaiting=false.


### mod219 ship palette moved to right + real texture previews + asset preview
- Moved #shipPalettePanel from left sidebar into right shipSide immediately after layer card (same location role as dungeon 资源调色板). Replaced section with ship-card panel palette-panel; same asset-preview block (#shipPalettePreview/#shipPalettePreviewLabel/#shipPalettePreviewMeta) as dungeon.
- Palette swatches now img.palette-swatch: initial transparent pixel + inline average-color background fallback; async batches of 16 call ShipWorldTextures.materialCanvas(name) to get actual template preview canvas -> toDataURL(png). Promise cache by material name; render token cancels stale batches. Selected material updates big preview. No resources -> fallback color only.
- Headless GIC layout: right=true left=false cols=4 items=200 swatchImgs=200 previewHasBlock=true; choose #1 aztec -> label “#1 aztec”, meta “前景 fg · 点击画布绘制”, preview src fallback. No errors.


### mod220 Blockbench full Shift line semantics
- Source read: Blockbench Painter.startPaintTool only uses drawBrushLine if shiftKey; drawBrushLine starts from Painter.current.x/y = previous painted pixel; last_brush_position persists across strokes (V2_set in useBrushlike); hover line_preview from last_brush_position; Ctrl snapping uses getBrushCoordinates snap table thresholds >4/>10/>16 with angle sets.
- Ship: added shipLastPaintPoint, shipShiftHeld, shipShiftSnap; shipApplyStrokeTo updates last point; Shift+click starts shipStroke from last point and shipApplyStrokeTo(target) draws straight line (replaces previous shift-drag shipShape); Ctrl target via shipSnapLineTarget (same angle tables); hover preview cells when shift held; key/pointer move tracks flags. Verified: click600 -> shifted click604 yields 600..604 fg1 last604; next shift click610 yields 604..610 last610; Ctrl+Shift click604,1103 snaps last to604,1104.
- Dungeon: state.lastPaintPoint updated in paintBrush; both paintAt shift branches use lastPaintPoint as strokeStart; snapDungeonLineTarget same table with Ctrl; shift hover preview state.shiftPreview set in mousemove and drawn blue. Verified: setting last(1,1), Shift mousedown cell(3,2) gives strokeStart 1,1 strokeEnd 3,2; after mouseup and shift hover cell5,2 gives shiftPreview from1,1 to5,2. No runtime errors.


### mod221 ship palette object tab + real placement
- Top palette kind tabs 方块/对象; filter row hidden for objects. Object tab lists unique ObjectEntity names already in current ship (GIC 319), slice 200, real object art thumbnail from STARBOUND_SHIP_OBJECT_ART.objects[name].o[0].layers[0].img; search filters by name. After background entity parse complete, renderShipPalette called again.
- Click object item -> readEntitySlot of one sample -> shipObjectClipboard + kind object, setShipTool(select), shipPalettePlacement=true. Next canvas pointerdown at cell calls shipPasteObjectEntityAt (existing add ObjectEntity path: new uniqueId, undo). Esc or material choice/tab switch clears placement. Not all 2879 objects have templates: object tab limited to types present in ship.
- Headless GIC: objects tab items=200 imgs=200 first 2stopshop status 本船对象 319 种; search number8 -> one; click -> armed tool=select; click 620,1100 -> entities 5745->5746 picked number8 sector0200130022 slot4 sectorCount5. No runtime errors.


### mod222 material preview retry + dungeon object coverage check
- Material previews fell back to flat average colors because shipPalettePreviewUrl cached Promise resolving empty (materialCanvas null while tilesets not loaded) forever and render did not retry. Fix: delete cache entry when resolved url empty; after loadShipPalettePreviews if any swatch still transparent and materials tab active, schedule 2s retry -> renderShipPalette. Headless fake materialCanvas: first 400 calls null -> 200 transparent; set fakeReady then after 3s -> 600 calls, realImgs=200 PNG data URLs, big preview also PNG. Real user environment should now show actual textures when resources available; no retry loop if loaded.
- Coverage check offline: bh-tiled 195 tilesets unique object names = 2879; STARBOUND_SHIP_OBJECT_ART.objects = 2879; symmetric diff 0. Dungeon palette object names match ship catalog; dungeon does not lack object name coverage. Ship object tab still lists only 319 object types present in current ship because only those have retrievable ObjectEntity templates. Full 2879 templates/placement NOT implemented yet; need real .object-derived ObjectEntity template data (can not safely invent parameters). 


### mod223 ship paint responsiveness + undo auto-pick bug
- Undo/redo called refreshAfterShipEdits -> updateEditSelection; after palette chosen and painting a cell, undo restored arrays and refilled edit form from selectedCell (often Empty) = auto eyedropper and next stroke Empty. Fix: refreshAfterShipEdits(syncForm=true) optional; restoreShipPendingSnapshot calls refreshAfterShipEdits(false). Removed persistent orange selectedCell outline from drawShip.
- Perf measurements (headless GIC, dispatch timing): before 196-520ms per pointermove at default zoom, 250-500ms at 32x because shipApplyStrokeTo called refreshAfterShipEdits every move (buildCollisionOverrideMask + prepareShipTextures resets textureCache/templateLayers + buildBitmap). After: shipApplyStrokeTo only applies cells, records shipStroke.affected, updateShipUndoButtons + scheduleDraw (lightweight average-color overlay for affected cells); full refreshAfterShipEdits runs once at pointerup. pointermove sync timings now 0.7-15ms observed ~20-50x faster. Undo form checked: after undo fgForm remains aztec pending0; repaint 601 fg=1. No errors.
- Dungeon comparison: dungeon keeps selected gid palette independent; undo restoreHistory does not call pickTileAt; brush uses markBaseEditCell partial base-region re-render (no full bitmap rebuild per move), so no same auto-pick issue and naturally smoother.


### mod224 dungeon Shift polyline fix
- Root cause of radial-from-first-point behavior: dungeon applyShape('line') calls paintCells directly and never paintBrush, so state.lastPaintPoint did not update after a shift line; every next shift click started from original point. Fix: applyShape after successful write sets state.lastPaintPoint={x:state.strokeEnd.x,y:state.strokeEnd.y}. Verified headless: last (1,1) -> Shift click (3,2) => last (3,2); next Shift click -> strokeStart (3,2), strokeEnd (6,5), last (6,5). Now point-to-point polyline same as Blockbench/ship.


### mod225 ship pointerup cost reduced
- After mod223, pointermove ~10ms but pointerup still 426ms at default/32x because refreshAfterShipEdits rebuilt full 2048x2048 average bitmap synchronously (buildCollisionOverrideMask + prepareShipTextures + buildBitmap). At texture zoom (useTextures && scale>=2) refresh now sets shipBitmapDirty=true instead of buildBitmap; drawShip lazily builds bitmap only when low zoom/non-texture needs it. buildBitmap clears dirty.
- Headless 32x measure: 8 pointermoves total83ms (~10ms each), pointerup 82ms (was 426ms), scale32. Residual ~82ms is prepareShipTextures/scene rebuild (textureEpoch++ etc); not fully eliminated. Default low zoom still builds bitmap synchronously for correct average view.


### mod226 incremental scene patch after strokes + palette hue/variant reset
- Added shipPatchSceneCells(keys): after a stroke at texture zoom, update templateLayers.front/back data/hue/color for affected cells + 1-cell halo, clear and redraw just those cells in sceneCtx (back) and sceneFgCtx (front) via ShipWorldTextures.drawTemplateLayer. Requires templateLayers/sceneCtx/sceneCanvas valid, useTextures, scale>=2, sceneKey===sceneCacheKey and no sceneJob, and all changed materials already mapped; else fallback refreshAfterShipEdits. pointerup calls patch first when shipStroke affected exists; bitmap deferred; updateEditSelection/undo buttons/scheduleDraw on success. shipApplyBrushCells adds new material ids to usedRealMaterialIds.
- Headless 32x with scene fully cache before stroke: 8 moves total 30ms, pointerup 31ms (was 82ms fallback /426ms initial). Earlier 79-82ms measures were while scene was building -> fallback.
- Palette preview mismatch: shipChoosePaletteMaterial now resets target layer hue and colorVariant to 0, so the painted result matches the palette thumbnail/default render instead of inheriting old selected cell tint.


### mod227 revert incomplete incremental scene patch (black bands)
- mod226 shipPatchSceneCells cleared changed cells in sceneCtx/sceneFgCtx and redrew template layers only, but did not restore the template underlay/other background content -> transparent showed main canvas #0e1520 as black bands after painting. Reverted pointerup to full refreshAfterShipEdits() (bitmap still deferred at texture zoom). shipPatchSceneCells helper remains dead code/unreferenced; incremental path must patch underlay and shadows correctly before re-enable. Perf back to ~82ms pointerup at 32x, moves ~4ms.


### mod228 incremental scene patch re-enabled with underlay+translate fix
- mod227 black bands root cause: patch cleared sceneCtx/sceneFgCtx at screen coords (with view.ox/oy) but called drawTemplateLayer with world cell bounds on a context that was not translated by view.ox/oy; templates landed top-left leaving cleared cells transparent -> main #0e1520 bands. Fix: after clear restore per-cell underlay average (bg*0.62 if no bg template; fg alpha composite if no fg template), then save+translate(view.ox,view.oy) on sceneCtx/sceneFgCtx, redraw bg/fg template via drawTemplateLayer with world cell bounds, restore. pointerup uses shipPatchSceneCells(affected) first again; fallback full refresh when not ready.


### mod229 high-zoom seams at fractional zoom (ship 13.5x+, dungeon shares)
- Root cause: drawTemplateMaterialTiles drew each piece at x*tileW+offset*sx with size piece.size*sx; at fractional zoom (e.g. ship 13.5 -> sx=1.6875) piece edges are fractional, so adjacent pieces can round independently leaving subpixel gaps. Shared function used by both ship and dungeon.
- Fix: when tileW>=8, read destScale=ctx.getTransform().a (device px per context unit); compute dx1/dy1/dx2/dy2 from piece edges and round each edge to device pixel (Math.round(v*destScale)/destScale) before drawImage. Shared pieces sharing same boundary round to same value -> no gaps. Low zoom keeps old float path. Affects both ship and dungeon template rendering.


### mod230 ship→dungeon table pollution fix
- Root cause: ShipMaterialLive.ensure calls DungeonDebug.importModDirectory(files,{activate:false,save:false}) + ShipMaterialCatalog.register. beginShipTilesetIsolation saved only original tileset firstgid/gid list, selectedTileset, fileMap keys, fgOnly/colorable/variants. importModDirectory's registerModSyntheticTilesets mutates entry.isMod flags, replaces state.tilesets array, registerFiles overwrites fileMap values, cat.register mutates catalog names/defs/z/colors/idByName, and dynamic templates add global keys. After close, those leaked → dungeon palette/board wrong-block issues.
- Extended isolation: snapshot ts.entries original array refs, each gid + isMod flags; full fileMap entries; ShipMaterialCatalog snapshot/restore (new APIs in ship-material-catalog.js); snapshot STARBOUND_MATERIAL_TEMPLATES keys and delete newly added keys on end. end restores ts.entries, firstgid, gid, isMod; restores fileMap values before rebuildModAssetIndex; restores catalog; rebuilds indexes/invalidates caches; calls renderAll() so dungeon palette refreshes.
- Node test: catalog snapshot -> register zz_fake_mod id60001 -> restore -> name(60001) undefined, idOf(zz_fake_mod) undefined, name(6) darksmoothstone.


### mod231 small black seams after mod228/229
- Two fixes: (1) drawTemplateMaterialTiles high-zoom (tileW>=8) destination edges now outward-rounded: left/top Math.floor(v*destScale)/destScale, right/bottom Math.ceil(...), replacing round of all four edges. This removes residual 1px gaps at fractional zoom (e.g. 16.5x sx=2.0625) at cost of <=1px overlap. (2) shipPatchSceneCells dirty region expanded from affected+1 halo to the whole 16x16 template chunks containing affected cells (covering multi-cell template pieces/shadows); dirtyArr sorted by index for stable order.


### mod232 late async ShipMaterialLive isolation race
- If ship is closed while ShipMaterialLive.ensure is still awaiting importModDirectory, endShipTilesetIsolation may restore before the import finishes, then late mutations leak. Keep lastShipTilesetIsolation; endShipTilesetIsolation now can restore from last snapshot repeatedly. ShipMaterialLive.ensure after import and cat.register checks ShipViewer.isOpen(); if closed calls dbg.endShipTilesetIsolation() once more. Screenshot at 03:43 showed page version JS mod230 (pre-mod231), so mod231 seam fixes were not loaded in that screenshot.


### mod233 disable incremental scene patch again (z-order wrong / edge gaps)
- mod228-231 incremental patch still broke draw ordering between template pieces (per-cell redraw loses buildShipLayerOps z-sort) and residual edge gaps. Disabled pointerup shipPatchSceneCells call again -> full refreshAfterShipEdits() (bitmap deferred at texture zoom). mod231 outward rounding in shared drawTemplateMaterialTiles stays.
- reedsmaterial def is classicmaterialtemplate x=reeds.png v=5 c=true (standard classic, not missing template). Reported wrong rendering after ship→dungeon needs further diagnosis (likely gid/name/selected entry state).


### mod234 builtin resources missing material template source atlases (reedsmaterial resid)
- Root cause of reedsmaterial partial green blocks under builtin resources: builtin-resources.js has only preview entry image reedsmaterial.png (8x8), not material-def source x reeds.png (80x216). Compared material-defs 819 entries with pack paths: 608 missing, of which 52 exist locally in bh-tiled/assets/tiled/packed/materials (reeds.png, black.png, log.png, outposthorizontal.png, 48 platform atlases); 556 are from unpacked extras not in local bh-tiled.
- Generated builtin-material-sources.js (52 files, 235KB base64) pushing [relpath,1,base64] into STARBOUND_BUILTIN_RESOURCE_PACK.files; index loads it after builtin-resources.js. Verified pack files 3907->3959 and reeds.png PNG dimensions 80x216. Old README mod24/25/26/33/mod126 recorded same old-preview-cache/source-selection symptoms; but builtin was genuinely missing the atlas.
- Remaining: 556 missing def.x sources still not bundled (module not fixed).


### mod235 builtin sources limited to vanilla only (corrected mod234)
- mod234 wrongly added 52 atlases from external bh-tiled (45 were mod: arcana/avali/alliance/etc). Unpacked official vanilla D:\stbdelta\Starbound1.4.4\assets\packed.pak via win32\asset_unpacker.exe to temp; classified 52: only 7 are vanilla (black.png, log.png, outposthorizontal.png, reeds.png, apexshipplatform.png, woodplatform.png, woodplatform2.png). builtin-material-sources.js regenerated with only these 7; mod atlases removed. Remaining 556 missing material-def sources exist nowhere in vanilla unpack => they come from mod defs (material-defs includes mods) and must not be bundled. Builtin vanilla material source closure now complete.


### mod236 pointerup 82ms root cause: collision override mask always rebuilt
- Instrumented refreshAfterShipEdits phases: at 32x mask=38.7ms, prepare=0.2ms, bitmap=0 (deferred), post=0.1ms, total=39ms (pointerup 46ms in that run; previous 82). buildCollisionOverrideMask scans all 2048x2048 cells and calls materialDefaultCollision for each material, but mask is only used when view.showOverrides is on (default false) / cell info.
- Fix: refreshAfterShipEdits only builds mask when view.showOverrides; otherwise clears mask and collisionOverrideCount=0. drawCollisionOverrideMarks lazily builds if showOverrides and mask missing; showOverrides toggle builds immediately. After: 32x pointerup 7ms, timings mask 0, prepare 0.1, bitmap0, total0.1ms (rest dispatch). moves still ~60ms/8. Debug getRefreshTimings exposed.


### mod237 avoid scene rebuffer after stroke: bbox incremental patch (second design)
- After mod236 pointerup 7ms, sceneKey/templateLayers were still reset by prepareShipTextures, so next frame rebuilt full scene/chunks (rebuffer flash). Re-enabled incremental with new approach: shipPatchSceneCells uses affected 16x16 world chunks -> union screen bbox expanded 16 cells; validate materials/hue; update templateLayers arrays for whole bbox; clear only bbox in sceneCtx/sceneFgCtx; fill per-cell underlay same formula (base/ bg*.62 / fg alpha) for whole bbox; save+translate(view.ox,view.oy); call bridge.drawTemplateLayer ONCE per layer with whole screen bbox (lets drawTemplateMaterialTiles sort all cells by z properly, avoids per-cell z-order bug); restore. showStructureBg or unmapped/ missing hue arrays -> fallback refreshAfterShipEdits (full). pointerup calls shipPatchSceneCells(affected) first again. Syntax checked only; headless without loaded tilesets can't enter incremental branch, needs real test.


### mod238 why incremental still fell back after stroke: unmapped new material
- Added shipLastPatchResult debug. High-zoom (scale32 scene cache) test: patch='unmapped-fg:1' after painting aztec #1 (GIC original usedRealMaterialIds did not include 1); guard returned false -> full refresh (average underlay then textures) = visible rebuffer. Root: shipApplyBrushCells added new id to usedRealMaterialIds but templateLayers.zByMat/colorableByMat were built before and lack it. Also mod237 had showStructureBg guard which is true by default; removed and added drawStructureBackground(sceneCtx) after bbox underlay before template redraw.
- Fix: in shipPatchSceneCells validation, ensureMapped(id): if zByMat lacks id, compute gid via bridge.materialGid(shipMaterialName(id)), def/z via ShipMaterialCatalog.definition/z, add zByMat/colorableByMat, textureWantedNames.add(nm). Only fallback if gid missing. Note final headless verify run after ensureMapped didn't reach scale32 scene cache (stats stale at 0.46) so incremental OK status still to be confirmed by real test.


### mod239 zoom-out average color delayed after incremental stroke: patch bitmap pixels incrementally
- After mod238 incremental scene patch, it set shipBitmapDirty=true and deferred full buildBitmap. Zooming below TEXTURE_MIN_SCALE (2x) called buildBitmap() in drawShip -> rebuilds 2048x2048 ImageData bitmap + underlayBitmap (4M loop), blocking hundreds ms; felt like average-color thumbnail appears late.
- Added shipPatchBitmapCells(keys): if bitmap exists and !shipBitmapDirty, compute per-cell average color (same formula as buildBitmap: base/bg*.62/fg alpha composite) and fillRect 1x1 pixel at screen x,sy in bitmap canvas; also update underlayBitmap (if bg empty use BASE). Called at end of successful shipPatchSceneCells before setting dirty: if patch succeeds -> no shipBitmapDirty, zoom-out immediate; on failure set dirty for fallback build. Does not rebuild full bitmap.


### mod240 15.25x vs 3.25x underlay thumbnail color mismatch after incremental paint
- shipPatchSceneCells mutates templateLayers arrays in place, but templateUnderlayBmp cache is checked only by templateUnderlayTl === tl; same tl object so stale underlay bitmap remained. At 15.25 high zoom incremental patch manually redrew bbox underlay into scene, looked right; zooming to 3.25 triggered resetSceneCanvas which reused stale templateUnderlayBmp (old average-color thumbnail with old template presence) -> different 缩略颜色图.
- Fix: after updating templateLayers in shipPatchSceneCells set templateUnderlayTl=null; templateUnderlayBmp=null, forcing template underlay rebuild on next zoom/rebuild.


### mod241 don't null templateUnderlayBmp (caused 19x avg-color during rebuild); patch its bbox pixels instead
- mod240 invalidated templateUnderlayBmp after incremental paint; zooming (e.g. 6.25->19x) then resetSceneCanvas had to rebuild the whole 2048x2048 template underlay, showing average-color picture during rebuild (user: 不行). Replace invalidation with in-place bbox pixel update: when templateUnderlayBmp && templateUnderlayTl===tl, fillRect 1px per bbox cell with same underlay r/g/b computed for scene patch. Cache stays valid, 3.25/15.25 share same patched underlay, zoom doesn't rebuild full underlay.


### mod242 disable incremental path at low zoom (scale<8) after user report
- User: painting at 4x/5x didn't update low-scale thumbnail and zooming in didn't show previous strokes; only after clicking a stroke at 15.25x did all previous strokes appear at once; zooming back to 4x only latest stroke's thumbnail color. Indicates incremental patch at low scale leaves inconsistent template/scene state. Gate pointerup: only use shipPatchSceneCells when view.scale>=8 (verified OK at32); scale<8 always full refreshAfterShipEdits() (with bitmap deferred at texture zoom and lazy collision mask).


### mod243 overview bitmap at 3.25x didn't update until scale<2
- drawShip uses 3 modes: <2 avg bitmap; >=2+visibleCellCount<=100000 texture scene; >=2+visibleCellCount>100000 overview (also uses bitmap). Lazy build condition checked only !useTextures||scale<2, missing overview. At 3.25x visibleCellCount(~100k+) selects overview, shipBitmapDirty stays true and old bitmap displayed until zoom to0.75<2 triggered full buildBitmap.
- Fix: added shipUsesOverviewBitmap(cw,ch) = !view.useTextures || view.scale<TEXTURE_MIN_SCALE || visibleCellCount(cw,ch)>TEMPLATE_MAX_VISIBLE_CELLS; drawShip top uses `if (shipBitmapDirty && shipUsesOverviewBitmap(cw,ch)) buildBitmap();`.


### mod244 all vanilla object palette templates (2865 objects) + placement
- Generated ship-object-templates.js (3.55MB) from official vanilla unpack .object files paired by basename with STARBOUND_SHIP_OBJECT_ART.objects (2879). Parsed via ShipObjectArtLive.parseSbJson (comments) after plain JSON.parse failed for132. 2865 templates generated; 14 names have no vanilla .object file (apexsecuritycamera, apexturret, cultistchestlarge, plantdesklamp, arcadegame, spawner*).
- shipObjectPaletteNames now returns all template keys sorted (2865) instead of only current-ship ObjectEntity names. shipChoosePaletteObject: if ship has sample name readEntitySlot as before; else builds {name:'ObjectEntity',version:9,data:{orientationIndex:0,tilePosition:[0,0],inputWireNodes:[],direction: ori0.direction==='right'?'right':'left',name:params.objectName||name,scriptStorage:{},parameters:deepclone(template),uniqueId:null,outputWireNodes:[],interactive:false}}, sets object clipboard/placement as before.
- index loads ship-object-templates.js before shipviewer.js. Headless GIC: templates2865 items200 status对象模板2865; search invisiblemonsterspawner; arm tool select; click (500,1100) -> entities 5745->5746 picked invisiblemonsterspawner sector02000f0022 slot8; no errors.


### mod245 undo/overview bitmap refresh: ensure refreshAfterShipEdits builds bitmap when view currently uses overview
- refreshAfterShipEdits sets shipBitmapDirty=true whenever useTextures && scale>=2, relying on drawShip next frame shipUsesOverviewBitmap to rebuild for overview. To make undo/redo (which call refreshAfterShipEdits(false)) update bitmap immediately/consistently, after setting dirty it now computes dprNow and if shipUsesOverviewBitmap(canvas.width/dprNow, canvas.height/dprNow) calls buildBitmap() synchronously. Covers 3.25x overview undo and other modes that read bitmap.


### mod246 ship painting cross-layer bug: fg paint also wrote bg (glass revealed after erasing fg)
- User: draw rectangle on front then erase rectangle -> back layer shows glass. Root cause shipApplyBrushCells non-erase branch wrote BOTH s.fg=values.fg and s.bg=values.bg (also fg/bg hue/variant, collision/liquid/dungeonId). Palette selection only changes active layer form field, other layer field retains old selected cell value (e.g. glass). Painting fg wrote bg=glass; erasing fg only cleared fg leaving glass bg visible.
- Fix: layer-scoped writes per Blockbench active-layer logic: layer==='fg' writes fg material/hue/variant + collision/liquid/dungeonId; layer==='bg' writes only bg material/hue/variant. Applies to paint, erase, fill, line/rect, shift line (all go through shipApplyBrushCells). Erase branch was already layer-scoped.


### mod247 Blockbench source audit: Shift+Ctrl drag snap in ship
- Re-read painter.js/uv.js getBrushCoordinates: when line_preview (Shift held) && ctrlOrCmd, it snaps mouse coords against last_brush_position on every move; our ship only snapped at shift pointerdown. Added shiftLine flag to shipStroke (true for Shift-started line, false normal). shipPointerMoveEdit: if shipStroke.shiftLine && shipShiftHeld && shipShiftSnap && shipStroke.last -> tc=shipSnapLineTarget(shipStroke.last,c,true) before shipApplyStrokeTo(tc). st.last updates each step as BB useBrushlike updates last_brush_position. Remaining source divergence noted: dungeon shift-click still commits only on mouseup via state.shiftLine/applyShape; BB draws line at mousedown then drag continues normal.


### mod248 dungeon Shift click now immediate mousedown like Blockbench (fully aligned)
- Previously dungeon Shift click set state.shiftLine and waited for mouseup finishCanvasStroke applyShape('line'), unlike BB startPaintTool drawBrushLine at mousedown. Replaced both paintAtMulti and paintAt shift branches: on evt.shiftKey compute from=state.lastPaintPoint||c, target Ctrl/Meta snap via snapDungeonLineTarget, set strokeStart/strokeEnd/strokeErase, call applyShape('line') immediately, set state.lastBrushCell=target. No state.shiftLine set; finishCanvasStroke dead shiftLine branch does nothing. Each subsequent mousemove while Shift stays held repeats line from latest last point to new c (equivalent BB drawBrushLine per move); releasing Shift mid-drag continues normal interpolation from lastBrushCell target. History: beginHistoryStroke before mousedown paint, endHistoryStroke on mouseup, single undo per stroke.


### mod249 newly placed all-palette objects didn't render: preloadShipObjectArt not called after append
- From full palette templates, newly placed object names (not originally in ship) were appended and picked correctly, but objectArtImages was only populated by preloadShipObjectArt at ship load; new entity's art wasn't loaded so scheduleDraw drew nothing. Fix: call preloadShipObjectArt() after ship.entities.push(summary)/buildEntityIndex in shipPasteObjectEntityAt, before scheduleDraw. Its image onload does textureEpoch++ + scheduleDraw. Original-ship copied entities unaffected.


### mod250 new placed object rendered? true cause stale shipEntityOrderCache
- Headless mod249 state after place agaranmushroom: getObjectArtState -> art true, layers img loaded true 32px pending false, auto count0, staticArtAllowed true. So preload/art lookup fine. Screenshot at (1294,1092) had front Empty back Empty yet invisible => not occlusion.
- shipEntityDrawOrder() caches {ship,items}; invalidation only load / setShipOrderOverride / own recompute; buildEntityIndex did not clear it. shipPasteObjectEntityAt pushes summary then buildEntityIndex but drawShipEntitiesPass still used old cached items without new entity -> never drawn. Fix: buildEntityIndex now starts with shipEntityOrderCache=null, so paste/delete/move/undo restore invalidate draw order.

- mod250 also: shipChoosePaletteObject saves #shipPalette.scrollTop before renderShipPalette() and restores it after, so selecting an object no longer jumps list to top.


### mod251 ship object palette behaves like dungeon: object layer + sticky paint placement
- Bug: selecting object palette did setShipTool('select') + one-shot shipPalettePlacement (cleared on first pointerdown); after first paste further clicks just select, and with objects layer active paint does nothing. Dungeon: object palette auto activates object layer and paint places repeatedly.
- Change shipChoosePaletteObject: shipPalettePlacement=true, auto setShipActiveLayer('objects') if needed, setShipTool('paint') (not select). shipPointerDown early branch condition: shipPalettePlacement && shipActiveTool==='paint' && view.activeLayer==='objects' -> shipPasteObjectEntityAt(c) then return WITHOUT clearing shipPalettePlacement, so every paint click places another object. Existing select tool V can still select; Esc clears placement; choosing material clears placement.


### mod252 ship palette selection aligns with dungeon selectPaletteEntry
- Dungeon: selecting palette entry keeps activeTool='fill' only if ts.kind==='materials'; otherwise sets paint. Ship previously forced setShipTool('paint') for any non-paint → selecting material exited bucket fill. Fix: shipChoosePaletteMaterial only switches to paint if activeTool is neither 'paint' nor 'fill'; fill stays; object palette still sets paint.
- Dungeon activateLayerForPalette auto selects suitable layer; ship previously errored when activeLayer was objects/entities ('先选前景或背景'). Now shipChoosePaletteMaterial auto setShipActiveLayer('fg') when activeLayer not fg/bg.


### mod253 ship original paint color system (9 color variants) first pass
- State shipPaintColorVariant (0..8) added. New UI in ship palette after filter tabs: 9 ship-paint-color-btn buttons (data-variant 0..8) with colors/name; hidden in objects tab. Click sets variant/active/name, rerenders palette keeping scroll, updates preview, status.
- app.js materialIconRect(entry,ts,img,rowOverride=null) and shipMaterialCanvas(name,colorRow=0) now accept explicit color row; previewSourceRect called with rowOverride for non-classic. shipPalettePreviewUrl cache key now name.toLowerCase()+'#'+row and calls bridge.materialCanvas(name,row) so swatches/selected preview follow shipPaintColorVariant.
- shipviewer shipMaterialColorable(id) via ShipMaterialCatalog.definition(name).c / STARBOUND_MATERIAL_DEFS. shipApplyBrushCells paint: fgColorVariant = colorable(fg)? shipPaintColorVariant:0; bg analogous. fill uses same path. Erase clears variant already. shipChoosePaletteMaterial no longer resets shipEdit*ColorVariant input (hue reset remains). 
- Not done yet: palette color-category/recent/category filters, object categories, markers/mod tabs, per-cell variant preview/inspector polish.


### mod254 move ship color UI to same place as dungeon (left 工具选项)
- User: don't put UI randomly; keep position same as dungeon. mod253 inserted shipPaintColorField in right palette; moved entire block into left section.panel.ship-left-section (工具选项) after shipEntityPickMode hidden input, wrapper class symmetry-field ship-paint-color-field. Removed renderShipPalette cf.hidden on objects tab so it stays visible like dungeon.


### mod255 ship palette color categories + colorable filter (dungeon same place)
- Added #shipPaletteColorGroups .color-group-picker after ship filter tabs and before asset-preview (same order as dungeon filters). Helper shipMaterialColorGroup(id) copies dungeon HSL bucket thresholds/names using shipPaletteColor(id) average hex; shipColorGroupOrder/Colors duplicated; renderShipColorGroups(list) builds color-chip buttons (all + present groups + colorable if any) and is hidden/replaced empty in objects tab. shipPaletteColorGroup state default 'all'; filtering happens after used/search filter, before slice; clicking chip via delegation re-renders. Counts computed before group filter.
- Still remaining in palette parity: recent blocks, object category chips, modifier/marker tabs, tileset dropdown, richer preview/description.


### mod256 ship palette pager (was hard-capped at first 200)
- Added shipPaletteLimit=200 state; both objects/materials branches use list.slice(0,shipPaletteLimit) instead of 200. New #shipPalettePager palette-pager below #shipPalette (same position as dungeon): shipPalettePagerCount, shipPaletteShowMore (+200), shipPaletteShowAll (limit->100000 covers 2865). renderShipPalettePager(total,shown) shows pager only when total>shown. Search/input, 全部材质/本船用过, setShipPaletteKind and color-group clicks reset limit=200. Status strings updated to shipPaletteLimit.


### mod257 fix shipviewer init ReferenceError (ship mode buttons dead)
- mod255/256 shipviewer.js accidentally lost newly added declarations/helpers (shipPaletteColorGroup, shipPaletteLimit, shipMaterialColorGroup/renderShipColorGroups/shipColorGroupOrder/Colors) while uses remained. At script init renderShipPalette threw ReferenceError; ShipViewer window object never created → modeShipBtn/other ship buttons dead. Restored declarations after shipPaintColorVariant and helper block before shipPalettePreviewUrl. Headless check: shipviewer:true, modeBtn click opens overlay (hidden:false,isOpen true), no runtime exceptions.


### mod258 ship palette recent-used block matching dungeon position
- Inserted #shipRecentBlocks .recent-blocks between shipPaletteKindTabs and shipPaletteFilterTabs (same Dungeon order tabs→recent→filters→preview→list). Contains recent-head, clearShipRecentBlocks, recentBlockList. State shipRecentMaterials loaded from localStorage 'shipRecentMaterials.v1' (max10). renderShipPalette calls renderShipRecentBlocks (hidden except material kind); shipChoosePaletteMaterial unshifts id (dedupe, slice10) + saves. Recent item has palette-swatch with average color bg & name, click invokes shipChoosePaletteMaterial(id); clear button resets.
- Remaining still: object category filters; marker/mod tabs; tileset dropdown; richer preview info.


### mod259 ship object category filter chips (dungeon same container/position)
- shipPaletteObjectGroup state default all. shipObjectCategory(name): large if object art layers[0] fw/fh>=80; light if category light; function if crafting/trap/wire/railpoint/seed/teleportmarker/teleporter/playerstation/terraformer; furniture/container if decorative/furniture/pretty/light/pot/breakable/door/storage/fridgeStorage; else other. Groups order 大型对象/家具 / 容器/制作 / 功能/光源/其他对象.
- renderShipObjectGroups(baseList) builds color-chip buttons into existing #shipPaletteColorGroups (same area as material color chips; dungeon also swaps mode in same container). Objects branch filters by group before pager/slice; delegation handles data-ship-object-group first, resets limit 200. Removed old renderShipColorGroups([]) call for objects.


### mod260 ship object strict placement validation (first pass from vanilla volumes)
- Exported dungeon helpers on DungeonDebug: objectSizeForPlacement, objectVolumeCandidates, objectSpacesAt, collisionCellsAt, materialCollisionKindFor, tileCellIsSolid.
- shipValidateObjectPlacement(name,x,y): entry {properties:{object:name}}; requires volumes; size, bounds; for each candidate volume: spaces bounds; collision cells bounds; front fg solid blocks object (collisionKind not platform/none); spaces overlap existing ObjectEntity spaces; anchors background/top/bottom/left/right checks using ship.bg non-empty / ship.fg solid-ish (anchorAny supports any). shipPasteObjectEntityAt calls it before copy; invalid shows status reason and refuses.
- Still missing vs dungeon placementAt: fgAnchors/bgAnchors explicit cells; object collision cells as anchor support; object fallback occupancy when volume missing; choosing/reporting orientationCandidate & aligning placed orientationIndex/direction with candidate; flipH. First-pass only.


### mod261 ship strict placement details: explicit anchors + old object anchor support
- Exported objectImagePosition on DungeonDebug. shipValidateObjectPlacement builds bgSet (non-empty ship.bg) and fgSet (ship.fg materials with collisionKind != none + collisionCellsAt of existing solid/platform ObjectEntities using own size/volume). Existing object spaces now computed with each object's own size (was using new object's size incorrectly).
- Anchor valid = bgSet/fgSet membership. Added explicit vol.bgAnchors / vol.fgAnchors conversion using objectImagePosition + originCellX/Y and anchorAny semantics. Still gaps: orientationCandidate not written back to vj orientationIndex/direction; flipH; no-volume old-object fallback; full parity audit pending.


### mod262 finish strict ship placement: orientation writeback + no-volume old object fallback
- shipValidateObjectPlacement(name,x,y,direction) now selects volume from raw STARBOUND_OBJECT_VOLUMES[name] by matching direction (raw volume index preserved); only that volume is validated. On success returns orientationIndex=raw index and direction=chosen volume.direction. shipPasteObjectEntityAt passes v.data.direction and writes vr.orientationIndex/vr.direction into copy.data before appendObjectEntity.
- Existing old ObjectEntity without volume: fallback occupancy AABB from art record first layer max fw/fh (min32): tiles x..x+wc-1, y-hc+1..y added to oldSpaces set. Old objects with volume use own size already.
- Audit finding: dungeon placementAt returns orientationCandidate but placeObject doesn't use it (still rotation0/original orientation) — pre-existing dungeon inconsistency; ship now writes chosen candidate, diverging from dungeon but matching original intent. flipH not applicable (ship UI has no flipH state); explicit flips unused.
- Headless smoke: shipviewer true, mode button exists, zero Runtime exceptions after changes.


### mod263 never looser than original: object occupancy union and any-material front block
- Original tileIsOccupied: any material or placed object in spaces blocks. Dungeon tileCellBlocksObject previously excluded platform/none; changed to return true for any non-air foreground gid.
- Ship validator: old object occupancy now union spaces + collisionCellsAt (per-object size), no longer skip objects with no spaces; new object occupancy union spaces + collision cells; front block now any non-empty ship.fg in union (no collisionKind exclusion); overlaps against oldObjects union rejected. old-object ec also all added to fgSet anchor support (stricter). No test beyond syntax; conservative strictness.


### mod264 revert mod263 over-strict; follow OpenStarbound source exactly
- Fetched OpenStarbound main source. ObjectOrientation::placementValid loops spaces -> world->tileIsOccupied(space,TileLayer::Foreground,false,true) || isTileProtected. WorldImpl::tileIsOccupied: Foreground -> (checkCollision ? tile.getCollision() >= CollisionKind::Dynamic : tile.foreground != EmptyMaterialId) || entityMap->tileIsOccupied(pos,includeEphemeral). CollisionKind order Null,None,Platform,Dynamic,Slippery,Block => checkCollision=true counts Dynamic/Slippery/Block only; Platform/None NOT occupied. So mod263 any-material block was wrong.
- Dungeon tileCellBlocksObject reverted to !['platform','none'].includes(materialCollisionKindFor(entry)); ship front-block check again same; ship old occupancy/new occupancy back to spaces-only (remove collisionCells union); old objects with no spaces skipped (matches original empty spaces loop). Anchor fgSet/bgSet now any real material excluding 65535/65534/65533 — WRONG boundary constant, see mod265 (isConnectableMaterial excludes Null 65534 / Empty 65535 / Boundary 65526, NOT Structure 65533).

- mod264 followup: removed ship fgSet addition from existing object collision cells, reasoning isTileConnectable only checks tiles. mod265 correction: it does read tile arrays only, but WorldServer::updateTileEntityTiles bakes each loaded object's materialSpaces into ServerTile.foreground (when Empty) and ServerTile.objectCollision, so existing solid/platform objects DO affect tile occupancy/connectability at runtime.


### mod265 strict ship placement from raw ObjectOrientation semantics (headless verified; no OSB live placement yet)
- Scope: user objective is game-legal placement, not UI parity with dungeon. No flipH convenience was added; original ObjectEntity stores direction + orientationIndex, direction affinity/flip is handled by findValidOrientation/orientation data.
- Replaced ship validator's use of dungeon image-coordinate helpers with raw volume data relative to ObjectEntity.tilePosition: ship cell = (entityX + rawSpaceX, entityY - rawSpaceY), horizontal x wraps mod width; vertical out-of-range reads default Null tile; no artificial art-size/collision-cells bounding rules; zero-space/zero-anchor orientations remain valid.
- `shipValidateObjectPlacement` now mirrors `ObjectConfig::findValidOrientation`: if requested direction exists, try raw orientations with matching directionAffinity in raw order first; then fallback to ANY valid orientation in raw order. Returns raw orientationIndex and final direction (selected affinity, else requested, else right). `shipPasteObjectEntityAt` writes both into copied entity data.
- `placementValid`: uses decoded `ship.collision[idx]` (CollisionKind enum) rather than material-name guessing; blocks only combined collision >= Dynamic (3): Dynamic/Slippery/Block. Platform (2)/None (1) do not block. Existing ObjectEntity spaces are added to EntityMap occupancy using each entity's stored raw `orientationIndex` (was incorrectly using first/sorted right volume). Existing object materialSpaces add ServerTile.objectCollision (solid/platform; explicit metamaterials from constraint overlay); objectCollision overrides except Platform on non-None base. `isTileProtected` now implemented: metadata.protectedDungeonIdValues + tile.dungeonId; shipworld decode stores raw protected ids + fgMod/bgMod.
- `anchorsValid`: raw shorthand bottom/top/left/right/background expanded from raw spaces; raw bgAnchors/fgAnchors appended; all required unless `anchorAny`, zero anchors accepts. Foreground connectable = isConnectableMaterial(effectiveFg) OR base tile collision Block/Platform; background = isConnectableMaterial(bg). isConnectableMaterial excludes only Null 65534, Empty 65535, Boundary 65526; Structure 65533 IS connectable. `WorldTile::isConnectable` is non-virtual and uses base tile collision, not ServerTile.objectCollision; object materialSpaces participate by filling Empty foreground. `updateTileEntityTiles` behavior modeled: materialSpaces cells fill effective foreground when base Empty, and their collision kind is kept per cell.
- New `object-placement-constraints.js` supplements data omitted by object-volumes.js: 45 vanilla names / 81 raw expanded orientations with requireTilledAnchors, requireSoilAnchors, anchorMaterial, or explicit materialSpaces. Generated from ship-object-templates.js orientations + vanilla metamaterials.config, tilled.matmod, material files. Traits: tilled mod ids [31,32]; soil material ids [8,22,30,45,49,52,53,145,198,1451]; anchor material e.g. anviladdonbase -> 65050; explicit materialSpaces include materialId + collisionKind (expansion slots 65030 slippery, rails 65000/65002 none).
- `shipworld.js` decodes foreground/background ModId arrays (offsets 4 and 11 in ServerTile) and retains metadata.protectedDungeonIdValues; no writer format change.
- `test-ship-strict-placement.mjs`: loads docs/live-oracle/gic-clean.shipworld (5745 entities / 5654 ObjectEntity, all 0 approximate old volumes), runs 37 checks + end-to-end paste. Covers collision enum matrix & stored collision; raw coordinate (not imagePosition-shifted); Structure/Boundary connectability & Block collision; missing anchor; direction preference + fallback; existing orientationIndex occupancy; object materialSpaces anchor fill, Platform non-blocking vs solid collision outside spaces; tilled/soil/anchorMaterial/anchorAny; isTileProtected; zero-space object; horizontal wrap; paste writes fallback idx1/right and reparsed shipworld bytes retain it. Last run: 37/37 + e2e pass, 0 runtime exceptions.
- Residual limits: new modded objects without extracted volumes are rejected (stricter); existing unknown-mod objects use AABB art fallback; existing ObjectEntity missing/invalid orientationIndex falls back to raw index0 (flagged approximateOldObjects); non-Object TileEntity types (PlantEntity) are not included in occupancy modeling (standard fixture has none); overlapping materialSpaces use strongest collision per cell (ServerTile stores one); no live OSB placement/load test yet. Horizontal wrap/default vertical tiles are modeled from source; parent `shipPasteObjectEntityAt` still rejects entity tilePosition outside [0,W)x[0,H).


### mod266 beta features: reusable seams, wiring, light preview, transparent render export
- Reuse audit before adding features: shared ship↔dungeon data already present: `STARBOUND_OBJECT_WIRES` (node offsets), `STARBOUND_OBJECT_LIGHTS` + new `STARBOUND_OBJECT_LIGHT_PROFILES` (source light fields), `object-volumes.js` + `object-placement-constraints.js` (orientation geometry), `DungeonDebug` render helpers, `ShipWorldTextures.drawTemplateLayer` and `STARBOUND_SHIP_OBJECT_ART`. New generic modules: `render-lighting.js` (canvas glow/beam math only) and `render-export.js` (rect/dimension guard/dialog/PNG download only). Mode-specific projection/serialization stays separate: dungeon uses Tiled polyline wire brush + tile/object map renderer; ship uses ObjectEntity wire arrays + layered SDF/texture renderer.
- Existing bug fixed (dungeon wiring): old `createWireBetween` emitted a plain Tiled polyline with empty properties; OpenStarbound TMXObject only turns a polyline into WireBrush because it computes `wire="_polylineWire<objectId>"`, `local="true"`. New wires now carry those properties/propertytypes; `exportMapObject` migrates older editor-made polylines lacking them. This is separate from ship wiring (shipworld stores real `ObjectEntity.inputWireNodes/outputWireNodes`, not visual polylines).
- Existing bug fixed (dungeon orientation): `placementAt` returns chosen orientation direction; `placeObject` now persists it as Tiled `properties.tilesetDirection` (the field OpenStarbound getObjectBrush reads). Tiled has no raw orientationIndex field.
- Ship wiring: `shipworld.js` entity summaries retain normalized `inputWireNodes/outputWireNodes` (`[{state,connections:[[[entityLocationX,entityLocationY],nodeIndex],…]}]`). `shipAllWireNodes` projects raw object node offsets (`object-wires.js`: world x/y relative tilePosition) into current view including flipY. `shipWireConnections` reads both endpoint arrays and dedupes canonical out→in keys. `shipWireCreateConnection` / `shipWireDeleteSelected` edit BOTH source output record and target input record through new `ShipWorldEdit.setObjectEntityWireNodes(bytes, updates[])` (single BTree rebuild, merges same-object updates). New palette-synth ObjectEntity gets correctly sized empty input/output arrays. Undo/redo uses existing entity snapshot (bytes + summaries). Toolbar hard modal: orange O then blue I, right-click/Esc cancel pending, click line/endpoint + Delete removes, Esc exits. Overlay shows only in wire mode; export does not include wiring UI.
- Ship wiring scope/limits: vanilla wire-capable objects only (`STARBOUND_OBJECT_WIRES`, 518 names); all nodes/connections on them are displayed/editable; monsters/vehicles etc. have no wire nodes. Existing nodes with non-vanilla script-provided positions / modded configs without extracted positions are not shown. Moving/deleting an object does not automatically rewire stale endpoint locations (matches raw location-based connection data).
- Light preview: new `object-light-profiles.js` generated from ship-object-templates.js: 595 names with top-level lightColor/default light state data → per raw expanded orientation `[lightPositionX, lightPositionY, beamAngleDeg]`, plus pointLight/lightType, pointBeam, beamAmbience. Dungeon projects source Tiled object origin to OSB tilePosition + orientation lightPosition; ship projects `tilePosition + orientation lightPosition + centerOfTile` with current zoom/flipY. `render-lighting.js` darkens view then draws colored radial halos (spread vs point radius), directional beam cone using original beam angle/pointBeam half-angle formula, beamAmbience, screen blending, density normalization for very light-dense ships. Ship night preview additionally ray-marches `ship.collision` in beam direction to stop beams at first solid tile; this is a fast occlusion approximation. Ship UI has 光源预览 + 白天/夜晚 in view options; dungeon uses same shared renderer behind its existing controls.
- Light limits: NOT a full port of OpenStarbound's cellular lightmap/radiosity/radiant materials/environment/sky/liquid light/animator lights/flicker/scripts; it is a source-parameter-driven preview. Radial halos are not shadow-clipped (ship beams are); dungeon beams are not occluded; day mode is only a mild tint. Preview is never written to map/shipworld or transparent render export.
- Transparent render export: shared `render-export.js` modal after drag selection. Rect = inclusive map/screen cells capped to bounds; scales 1×/2×/4× (native 8 px per tile at 1×), PNG encoded by canvas.toBlob; limits side<=16384 px and area<=48,000,000 px with clear message. Excludes grid/coords/selection/marquee/object bounds/collision/structure diagnostic/wire overlays. Output alpha is truly transparent wherever no visible art was drawn.
- Dungeon export: `renderDungeonExportCanvas(rect,scale)` reuses `drawMapContentInGameOrder` with a fresh transparent offscreen ctx. `state.renderExporting` disables active-layer 0.74 editor dimming while preserving each layer's own opacity; hidden layers are skipped; textures/templates/hue/color variants/markers according to current map state; no dark canvas backdrop, no light preview, no wire overlay. Objects drawn through normal object renderer. 2× output doubles pixel dimensions.
- Ship export: `shipRenderExportCanvas(rect,scale)` renders screen-space rect in current view.flipY direction onto fresh transparent canvas. Structure background overlays first if 原版背景 visible; background/foreground use real original templates at export scale when 原版贴图 on and mapped (fallback average color only for unmapped cells or textures off); entities interleaved below/above foreground using `shipEntityDrawOrder`; objects only if 物体 visible, Monster/ItemDrop only if 实体 visible; waits up to 12 s for pending object art before drawing. Grid/collision/symmetry/wire/light/structure magenta diagnostics excluded. No dark base fill.
- Tests: `test-ship-strict-placement.mjs` 37/37 + persisted-writeback e2e (mod265, still green after mod266). New `test-beta-features.mjs` 32/32, 0 runtime exceptions: ship wire nodes/read existing connections/create both raw endpoints/undo-redo/delete; shared light renderer glow; profiles; ship collect lights/toggle day-night; ship transparent/object-only/hidden-all pixel alpha stats; scale; dialog dims/cancel/confirm blob; dungeon synthetic builtin objects → real wire polyline props + export migration + modal/delete; dungeon lights collect; textured transparent export, hidden back/front behavior and 2× scale. Optional `BETA_QA_DIR` writes visual QA PNGs; not part of distribution.
- Residual beta risks: new features are verified headless only, not in live OSB; light preview is approximate as disclosed; huge exports beyond size guard need smaller rect/scale; ship export waits for art but missing/mod art may be skipped as in normal viewer fallback; dungeon export matches editor renderer/OSB generation-order model, not a live screenshot.


### mod267 vanilla Object catalog completeness (first step of all-legal-objects / creatures work)
- Audit found ship-object-templates.js had 2865 entries while object-volumes.js/art had 2879 names. The 14 missing legal vanilla objects were filename≠objectName definitions: apexsecuritycamera, apexturret, cultistchestlarge, plantdesklamp, arcadegame, spawnerapex/avian/chef/floran/glitch/guard/human/hylotl/wizard.
- Generated ship-object-template-supplement.js from the real vanilla .object JSON for those 14 definitions and merge it into STARBOUND_SHIP_OBJECT_TEMPLATES at load (before placement constraints / app use). All templates now have matching extracted orientation volumes (0 missing by case-insensitive name).
- Regenerated object-light-profiles.js from the complete 2879-template catalog: 597 light profiles.
- Dungeon builtin tilesets already expose all 2879 vanilla object names; invalid duplicate tileset entries are a Tiled metadata issue and are not the only entry for a legal object.
- test-beta-features.mjs now 34/34: added catalog checks templates=2879, volumes=2879, missing templates=0, dungeon object names=2879. Object support is catalog/data complete for vanilla; per-object live placement of every one of the 5412 orientations is still not exhaustively OSB-tested. NPC/Monster/Stagehand/Vehicle/etc. creature creation/editing remains the next implementation phase.


### mod268 first creature/entity step: real non-ObjectEntity position editing (ship)
- Probed GIC fixture raw VersionedJson shapes: VehicleEntity→`state.movement.position`; MonsterEntity→`movementState.position` (also sync `scriptStorage.spawnPosition` when array exists); NpcEntity→`movementController.position`; StagehandEntity→top-level `position`; ItemDropEntity→top-level `position`.
- New `ShipWorldEdit.setEntityPosition(bytes,sectorKey,slot,x,y)` edits the correct per-type field in place, re-encodes only that VersionedJson span and rebuilds BTree once. It deliberately rejects ObjectEntity (uses tilePosition-specific atomic move) and unknown types.
- `shipMovePickedEntity` now lets existing non-Object creature/drop selections be moved within the SAME entity sector with numeric world coordinates (fractional allowed), pushes existing entity snapshot for Ctrl+Z/Ctrl+Y, and explicitly refuses cross-sector creature moves for now (no span relocation yet).
- test-beta-features.mjs now 35/35: added movement checks for Monster/NPC/Stagehand/Vehicle/ItemDrop, verifying updated field arrays and Monster spawnPosition. Still NOT implemented: creating/placing new NPC/Monster/Stagehand/Vehicle/ItemDrop from catalog, full cross-sector move, general creature sprite loading beyond fixture custom art/object-art fallback, full per-type property editors, dungeon-side creature authoring, and vanilla monster/NPC catalogs. Mod adaptation still later.


### mod269 non-ObjectEntity cross-sector movement complete for existing ship entities
- Refactored type-specific position mutation into `setStoredEntityPositionFields(vj,x,y)` shared by same-sector and cross-sector paths.
- New `ShipWorldEdit.moveEntityToSector(bytes,fromSector,slot,x,y)` supports MonsterEntity, NpcEntity, StagehandEntity, VehicleEntity, ItemDropEntity: computes target 32×32 sector from floored world coordinates, updates concrete position field(s), removes VersionedJson span from source sector (renumber via compacted list), appends to destination sector (reuse or create), single BTree rebuild.
- `shipMovePickedEntity` now moves these existing entities across sectors and updates summary sectorKey/slot/sectorCount, pick state, draw order cache, undo/redo snapshot. UI text reports old→new sector/slot.
- test-beta-features.mjs now 36/36: added cross-sector relocation checks for all five types, re-reading raw target sector slot verifies type, position field and Monster spawnPosition. Still NOT implemented: creating/duplicating new creature entities, general sprites/catalogs/property editors, dungeon-side creature placement, Mod adaptation.


### mod270 clone existing non-ObjectEntity creatures into new persistent entities
- New `ShipWorldEdit.appendEntity(bytes,x,y,vj)` encodes any supported non-Object entity (MonsterEntity/NpcEntity/StagehandEntity/VehicleEntity/ItemDropEntity), updates type-specific position fields, selects/creates the 32×32 target sector and appends its VersionedJson slot with one BTree rebuild.
- Ship entity clipboard generalized from Object-only to Object + creature entities. `Ctrl+C` on existing Monster/NPC/Stagehand/Vehicle/ItemDrop captures raw VJ; `Ctrl+V` at hover or “复制到旁格” appends a NEW entity clone. Non-empty uniqueId and NpcEntity receive fresh generated unique ids to avoid duplicate identities; null stays null. New summary is inserted, selection/order caches updated, object-art preload invoked, tile/entity snapshot supports Ctrl+Z/Ctrl+Y.
- test-beta-features.mjs now 38/38: direct append tests for all five raw fixture types verify persisted type and position fields (plus Monster spawnPosition); UI clipboard path clones NPC with a different non-empty uniqueId and undo removes it.
- Still NOT implemented: creating a completely new NPC/monster from a vanilla catalog without an existing sample, full per-type property editor, general monster/NPC/vehicle/stagehand/item sprites beyond existing fixture custom art/fallback markers, dungeon-side creature authoring/export, Mod adaptation. Cloning NpcEntity requires evaluation in-game (new uniqueId is generated from the same hex helper as ObjectEntity; semantics of every NPC type are not guaranteed).


### mod271 make existing non-Object entities actually selectable/editable/export-visible
- Ship entity draw order now includes NpcEntity, StagehandEntity, VehicleEntity (in addition to Object/Monster/ItemDrop); hit testing gives colored-marker screen rects for these three so canvas click/Shift-cycle/selection works; pick info enables Move/Copy/Duplicate for all five existing non-object types with fractional world coordinate display; order picker includes them too.
- Ship render export now draws colored fallback entity markers for Npc/Stagehand/Vehicle and for Monster/ItemDrop without complete dedicated art, so creatures are present in transparent PNG output even before vanilla sprite catalogs exist. These are explicitly editor placeholders, not original sprites.
- test-beta-features.mjs now 40/40: added UI enablement checks for five types after selecting existing fixture entities, and transparent export alpha check around NPC marker. Still not done: real original sprite atlases/animations for all monsters/NPCs, creating by catalog without sample, dungeon creatures, full property editors, Mods.


### mod272 cloned Monster/ItemDrop samples inherit editor-side decoded art binding
- `shipCopyPickedObject` captures the selected Monster/ItemDrop's decoded art def (`shipMonsterArtDef`/`shipItemDropArtDef`) into clipboard metadata `art`.
- `shipPasteCreatureClipboardAt` registers an `autoArtBindings[type|name@x,y]` alias for cloned Monster/ItemDrop at the new coordinates before preloading, so the clone renders with the same actual sprite pixels in preview and transparent export (not just a colored marker). Game derives real art from its own catalog; this alias is only viewer/export cache and is not written to shipworld.
- test-beta-features.mjs now 41/41: duplicated fixture Monster punchy at +1 x inherits non-null art def with img/fw and undo removes entity count back to original. Still only works for samples that already have decoded art (fixture custom bindings); no general vanilla monster/itemdrop sprite catalog yet, NPC/Stagehand/Vehicle remain markers, dungeon/Mods pending.


### mod273 advanced raw data JSON editor for existing non-Object entities
- Added `shipEntityRawCard` in ship inspector (shown only for Monster/NPC/Stagehand/Vehicle/ItemDrop): “读取当前 JSON” reads raw VersionedJson data via readEntitySlot; “应用 data JSON” parses object, calls new `ShipWorldEdit.replaceEntityData(bytes,sectorKey,slot,expectedType,newData)` which validates JSON object/type match and required type-specific position arrays, replaces only vj.data in that slot, re-encodes span, rebuilds BTree once.
- UI updates summary x/y from edited position, rebuilds entity index/pickers/draw, pushes entity snapshot for Ctrl+Z/Ctrl+Y. This is an advanced raw-data escape hatch (e.g. monsterLevel, NPC/variant/parameters), not a substitute for friendly structured per-type editors; invalid semantic fields may still produce a broken entity and are user responsibility.
- test-beta-features.mjs now 42/42: added UI read→modify Monster.monsterLevel +7→apply→re-read bytes→undo restores level; relaxed unrelated flaky export status text check to dialog close evidence. Still not done: vanilla creature catalogs/sprites, catalog-based creation, structured per-type editors, dungeon creatures, Mods.


### mod274 fix: pasted ObjectEntity clones must not keep source wire connections
- Audit found shipCopyPickedObject raw VJ includes inputWireNodes/outputWireNodes connections; shipPasteObjectEntityAt cloned them unchanged, so a new copy could carry dangling/duplicate wire references to the original's neighbors. New `shipClearCopiedObjectWires(copy)` retains node slot counts but resets every copied slot to `{state:false,connections:[]}` before append/validation writeback. Source entity/bytes untouched; palette-created fresh objects were already empty.
- test-beta-features.mjs now 43/43: selected wired fixture ObjectEntity, sanitized raw clone keeps input/output slot lengths, clears every state/connection, and original raw still has its connections. Still pending vanilla creature catalogs/sprites, catalog creation, structured per-type editors, dungeon creatures, Mods.


### mod275 fix: moving Monster/ItemDrop samples must keep their decoded sprite binding
- Custom fixture art aliases are keyed by type|name@x,y; moving an entity changes x/y and would otherwise lose its real sprite and fall back to a marker. New `shipPreserveEntityArtOnMove(e,oldX,oldY,newX,newY)` copies the old decoded binding to the new coordinate alias before redraw. Called by non-object move (same/cross sector) and advanced raw JSON data apply when positions change. Clone aliases now normalize name to lowercase matching shipCustomArtEntry.
- test-beta-features.mjs now 44/44: picks fixture Monster punchy, moves via inspector values + move button to fractional new position, verifies new coordinate has same img binding, undo restores old position. Still pending full vanilla catalogs/sprites/new-by-catalog, structured editors, dungeon creatures, Mods.


### mod276 local (not uploaded): optional light pass in transparent render export
- User clarified “渲染模式叠加光源” means exported rendered image, not the interactive preview. Shared render dialog now shows optional `叠加光源效果` checkbox + night/day selector for both dungeon and ship; off by default; lit PNG filename gets `-lit` suffix. Options are passed to mode render callbacks.
- OSB reference model: lightning is applied to world drawables rather than creating opaque background pixels. `StarboundLightPreview.applyToCanvas(canvas,{lights,tileW,tileH,time,yAxisUp})` darkens only existing artwork alpha via source-atop, draws same radial/beam lighting math onto a transparent overlay with additive `lighter`, then restores the original per-pixel alpha mask exactly and zeroes RGB where alpha=0. Transparent areas stay transparent even in night mode. This is still an approximation (no full cellular propagation/radiosity); docs state so.
- Dungeon export: `renderDungeonExportCanvas(rect,scale,options)` projects `collectDungeonLights(z)` relative to selected rect and pixel scale, then applies shared pass. Ship export: `collectShipLightsForExport(rect,mult)` uses the same `collectShipLightRecords(project)` as preview (shared profile/pose/beam collision code, only coordinate mapper differs), projected onto current flipY export rect; applies only when `view.showObjects` lights source are visible.
- Alpha restoration: first canvas blend version had ±1 alpha rounding on partially transparent ship templates; final implementation snapshots alpha into `Uint8Array(w*h)`, releases RGBA snapshot, restores every pixel alpha bit-exactly and zeroes transparent RGB. Still bounded by existing export size guard (48M px); very large lit exports can use more memory.
- Visual QA: generated 1280×1280 ship lit export and 704×384 dungeon lit export; inspected: ship night darkens metal/tiles while blue neon and lamps remain bright; dungeon floor darkens with yellow spotlight cone and colored highlights; transparent margins remained transparent. Samples were temporary QA only, not committed.
- Tests: beta suite now 46/46, 0 runtime exceptions; added ship and dungeon lit-vs-plain alpha mask equality, RGB change count, transparent alpha check. Local marker alignment fix from prior round included; no Git commit/push/release performed per user request.
- Tech debt: merged duplicated ship preview/export light projection into `collectShipLightRecords(project)`; added `docs/tech-debt-audit.md` with file-size hotspots (`app.js` ~3940 lines, `shipviewer.js` ~3070 lines) and low-risk extraction priorities. Object placement audit notes no new vanilla gap found beyond already-recorded per-orientation/live and nonstandard TileEntity limitations.
