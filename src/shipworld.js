/* P0 read-only .shipworld (BTreeDB5 / World4) reader. No writing functions here. */
(function (global) {
  'use strict';
  const utf8 = new TextDecoder('utf-8');

  function ascii(bytes, start, length) { let s = ''; for (let i = 0; i < length; i++) s += String.fromCharCode(bytes[start + i]); return s; }
  function compareBytes(a, b) { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) { if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; } return a.length - b.length; }
  function keyFor(layer, x, y) { return Uint8Array.of(layer & 255, (x >> 8) & 255, x & 255, (y >> 8) & 255, y & 255); }

  class Reader {
    constructor(bytes, pos = 0) { this.bytes = bytes; this.pos = pos; this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
    u8() { if (this.pos >= this.bytes.length) throw new Error('SBON 越界'); return this.bytes[this.pos++]; }
    i32() { if (this.pos + 4 > this.bytes.length) throw new Error('SBON 越界 int32'); const v = this.dv.getInt32(this.pos, false); this.pos += 4; return v; }
    f64() { if (this.pos + 8 > this.bytes.length) throw new Error('SBON 越界 double'); const v = this.dv.getFloat64(this.pos, false); this.pos += 8; return v; }
    bytesN(n) { if (n < 0 || this.pos + n > this.bytes.length) throw new Error('SBON 越界 bytes'); const v = this.bytes.subarray(this.pos, this.pos + n); this.pos += n; return v; }
    string() { const n = this.varint(); return utf8.decode(this.bytesN(n)); }
    varint() { let v = 0, guard = 0; while (true) { const b = this.u8(); v = v * 128 + (b & 127); if (!(b & 128)) return v; if (++guard > 10) throw new Error('SBON varint 过长'); } }
    svarint() { const v = this.varint(); const half = Math.floor(v / 2); return (v % 2) ? -half - 1 : half; }
    dynamic() {
      const t = this.u8();
      if (t === 1) return null;
      if (t === 2) return this.f64();
      if (t === 3) return this.u8() !== 0;
      if (t === 4) return this.svarint();
      if (t === 5) return this.string();
      if (t === 6) { const n = this.varint(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = this.dynamic(); return a; }
      if (t === 7) { const n = this.varint(); const o = {}; for (let i = 0; i < n; i++) { const k = this.string(); o[k] = this.dynamic(); } return o; }
      throw new Error(`未知 SBON 类型 0x${t.toString(16)}（位置 ${this.pos - 1}）`);
    }
  }

  function readVersionedJSON(reader) {
    const name = reader.string();
    let version = null;
    if (reader.u8() !== 0) version = reader.i32();
    const data = reader.dynamic();
    return { name, version, data };
  }

  // Yield to the browser task queue without the timer clamp used by setTimeout(0).
  let shipYieldChannel = null, shipYieldResolvers = [];
  function yieldToUI() {
    try { if (global.scheduler && typeof global.scheduler.yield === 'function') return global.scheduler.yield(); } catch (_) {}
    if (typeof MessageChannel === 'function') {
      if (!shipYieldChannel) {
        shipYieldChannel = new MessageChannel();
        shipYieldChannel.port1.onmessage = () => { const q = shipYieldResolvers; shipYieldResolvers = []; for (const r of q) r(); };
      }
      return new Promise((resolve) => { shipYieldResolvers.push(resolve); shipYieldChannel.port2.postMessage(0); });
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  // Stream-like cursor over a leaf chain. Keys, varints and values may cross into the next leaf block.
  class BTreeLeafCursor {
    constructor(db, block) { this.db = db; this.block = block; this.pos = db.blockOffset(block) + 2; }
    boundary() { return this.db.blockOffset(this.block) + this.db.blockSize - 4; }
    nextBlock() {
      const end = this.boundary(); const next = this.db.dv.getInt32(end, false); const off = this.db.blockOffset(next);
      if (this.db.blockType(off) !== 'LL') throw new Error('BTreeDB5 叶链指到了非 leaf block');
      this.block = next; this.pos = off + 2;
    }
    read(size) {
      if (size === 0) return new Uint8Array(0);
      let left = size, chunks = null, total = 0;
      while (left > 0) {
        const end = this.boundary();
        if (this.pos >= end) { this.nextBlock(); continue; }
        const take = Math.min(left, end - this.pos);
        const part = this.db.bytes.subarray(this.pos, this.pos + take); this.pos += take; left -= take; total += take;
        if (!chunks) { if (left === 0) return part; chunks = []; }
        chunks.push(part);
      }
      const out = new Uint8Array(total); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; } return out;
    }
    skip(size) {
      let left = size;
      while (left > 0) {
        const end = this.boundary();
        if (this.pos >= end) { this.nextBlock(); continue; }
        const take = Math.min(left, end - this.pos); this.pos += take; left -= take;
      }
    }
    readVarint() {
      let v = 0;
      for (let i = 0; i < 10; i++) { const b = this.read(1)[0]; v = v * 128 + (b & 127); if (!(b & 128)) return v; }
      throw new Error('BTreeDB5 varint 过长');
    }
    readInt32() { const b = this.read(4); return new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(0, false); }
  }

  // Starbound BTreeDB5: 512-byte header, fixed-size blocks, leaf values may chain to following leaf blocks.
  class BTreeDB5 {
    constructor(bytes) {
      this.bytes = bytes; this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.headerSize = 512;
      if (bytes.length < 512 || ascii(bytes, 0, 8) !== 'BTreeDB5') throw new Error('不是 BTreeDB5（文件头不匹配）');
      this.blockSize = this.dv.getInt32(8, false);
      this.name = utf8.decode(bytes.subarray(12, 28)).replace(/\0+$/, '');
      this.keySize = this.dv.getInt32(28, false);
      this.useOtherRoot = bytes[32] !== 0;
      this.rootBlock1 = this.dv.getInt32(45, false);
      this.rootBlock1IsLeaf = bytes[49] !== 0;
      this.rootBlock2 = this.dv.getInt32(62, false);
      this.rootBlock2IsLeaf = bytes[66] !== 0;
      if (!this.blockSize || !this.keySize) throw new Error('BTreeDB5 header 无效');
      if (this.blockSize * 2 + this.headerSize > bytes.length) throw new Error('BTreeDB5 文件小于一个 block');
      this.rootBlock = this.useOtherRoot ? this.rootBlock2 : this.rootBlock1;
    }
    blockOffset(block) { if (!Number.isInteger(block) || block < 0 || block * this.blockSize + this.headerSize + this.blockSize > this.bytes.length) throw new Error(`BTreeDB5 非法 block ${block}`); return this.headerSize + this.blockSize * block; }
    blockType(offset) { return ascii(this.bytes, offset, 2); }
    getBytes(key) {
      if (!key || key.length !== this.keySize) throw new Error('BTreeDB5 key 长度错误');
      const entrySize = this.keySize + 4; let block = this.rootBlock;
      while (true) {
        const off = this.blockOffset(block), type = this.blockType(off);
        if (type === 'LL') break;
        if (type !== 'II') throw new Error(`BTreeDB5 找不到 leaf block（type=${type}）`);
        // Index node: 2-byte type, 1-byte unused, int32 count, int32 firstChild (entry area starts at +11).
        let lo = 0, hi = this.dv.getInt32(off + 3, false), child = this.dv.getInt32(off + 7, false);
        const entries = off + 11;
        while (lo < hi) { const mid = Math.floor((lo + hi) / 2); const kpos = entries + entrySize * mid; const cmp = compareBytes(key, this.bytes.subarray(kpos, kpos + this.keySize)); if (cmp < 0) hi = mid; else lo = mid + 1; }
        if (lo > 0) child = this.dv.getInt32(entries + entrySize * (lo - 1) + this.keySize, false);
        block = child;
      }
      const cur = new BTreeLeafCursor(this, block); const numKeys = cur.readInt32();
      for (let i = 0; i < numKeys; i++) {
        const curKey = cur.read(this.keySize), len = cur.readVarint();
        if (compareBytes(curKey, key) === 0) return cur.read(len);
        cur.skip(len);
      }
      throw new Error(`BTreeDB5 找不到 key ${Array.from(key).map((v) => v.toString(16).padStart(2, '0')).join('')}`);
    }
    getAllKeys() {
      const out = [], seen = new Set();
      const walk = (block) => {
        if (seen.has(block)) throw new Error('BTreeDB5 索引出现环'); seen.add(block);
        const off = this.blockOffset(block), type = this.blockType(off);
        if (type === 'FF') return;
        if (type === 'LL') {
          const cur = new BTreeLeafCursor(this, block); const numKeys = cur.readInt32();
          for (let i = 0; i < numKeys; i++) {
            out.push(cur.read(this.keySize).slice()); const len = cur.readVarint(); cur.skip(len);
          }
        } else if (type === 'II') {
          const numKeys = this.dv.getInt32(off + 3, false); const children = [this.dv.getInt32(off + 7, false)]; let pos = off + 11;
          for (let i = 0; i < numKeys; i++) { pos += this.keySize; children.push(this.dv.getInt32(pos, false)); pos += 4; }
          for (const child of children) walk(child);
        } else throw new Error(`BTreeDB5 未识别 block type ${type}`);
      };
      walk(this.rootBlock); return out;
    }
  }

  async function inflateZlib(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  const MATERIAL_IDS = global.SHIP_MATERIAL_IDS || {};
  const ENGINE_META = { 65535: 'Empty', 65534: 'Null', 65533: 'Structure', 65532: 'Biome5', 65531: 'Biome4', 65530: 'Biome3', 65529: 'Biome2', 65528: 'Biome1', 65527: 'Biome', 65526: 'Boundary', 65500: 'ObjectSolid', 65501: 'ObjectPlatform' };
  function materialName(id) { return (global.ShipMaterialCatalog && global.ShipMaterialCatalog.name(id)) || MATERIAL_IDS[id] || ENGINE_META[id] || `? #${id}`; }
  function materialKnown(id) { return !!(global.ShipMaterialCatalog && global.ShipMaterialCatalog.name(id)) || !!(MATERIAL_IDS[id] || ENGINE_META[id]); }
  function isRealMaterial(id) { return id < 65000; }
  function isVisibleMaterial(id) { return id !== 65535 && id !== 65534; }

  function topEntries(counts, limit = 12, includeUnknown = true) {
    const list = [];
    for (let id = 0; id < 65536; id++) if (counts[id]) list.push({ id, name: materialName(id), known: materialKnown(id), count: counts[id] });
    list.sort((a, b) => b.count - a.count);
    return limit ? list.slice(0, limit) : list;
  }

  async function loadShipWorld(input, options = {}) {
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const db = new BTreeDB5(bytes);
    if (db.name !== 'World4') throw new Error(`不是 World4（BTree 名字是 ${db.name}）`);
    const rawKeys = db.getAllKeys();
    const keyCounts = new Array(256).fill(0); for (const k of rawKeys) keyCounts[k[0]]++;
    const tileKeys = [], entityKeys = [];
    for (const k of rawKeys) { const layer = k[0]; if (layer === 1 || layer === 2) { const item = { layer, rx: (k[1] << 8) | k[2], ry: (k[3] << 8) | k[4], key: k }; if (layer === 1) tileKeys.push(item); else entityKeys.push(item); } }

    onProgress({ phase: 'metadata', value: 0, total: 1, text: '读取 metadata…' });
    const metaBytes = await inflateZlib(db.getBytes(keyFor(0, 0, 0)));
    const mdv = new DataView(metaBytes.buffer, metaBytes.byteOffset, metaBytes.byteLength);
    const width = mdv.getInt32(0, false), height = mdv.getInt32(4, false);
    if (!(width > 0 && height > 0 && width <= 16384 && height <= 16384)) throw new Error(`World4 尺寸无效: ${width}×${height}`);
    const metaRead = new Reader(metaBytes, 8); const metaVJ = readVersionedJSON(metaRead);
    if (metaVJ.name !== 'WorldMetadata') throw new Error(`metadata 不是 WorldMetadata（是 ${metaVJ.name}）`);
    const md = metaVJ.data || {};
    const cs = md.centralStructure || {};
    const summary = {
      keys: Object.keys(md).length,
      worldPropertiesKeys: md.worldProperties && typeof md.worldProperties === 'object' ? Object.keys(md.worldProperties).length : null,
      playerStart: Array.isArray(md.playerStart) && md.playerStart.length === 2 && md.playerStart.every((v) => typeof v === 'number') ? [md.playerStart[0], md.playerStart[1]] : null,
      spawningEnabled: md.spawningEnabled === true,
      protectedDungeonIds: Array.isArray(md.protectedDungeonIds) ? md.protectedDungeonIds.length : 0,
      protectedDungeonIdValues: Array.isArray(md.protectedDungeonIds) ? md.protectedDungeonIds.map((v) => Number(v)) : [],
      dungeonIdGravity: Array.isArray(md.dungeonIdGravity) ? md.dungeonIdGravity.slice() : null,
      worldTemplateSize: md.worldTemplate && Array.isArray(md.worldTemplate.size) ? md.worldTemplate.size.slice() : null,
      centralStructure: cs && Array.isArray(cs.region) ? { region: cs.region.slice(), foregroundBlocks: Array.isArray(cs.foregroundBlocks) ? cs.foregroundBlocks.length : 0, backgroundBlocks: Array.isArray(cs.backgroundBlocks) ? cs.backgroundBlocks.length : 0, objects: Array.isArray(cs.objects) ? cs.objects.length : 0, anchorPosition: Array.isArray(cs.anchorPosition) ? cs.anchorPosition.slice() : null, shipUpgrades: cs.config && cs.config.shipUpgrades ? cs.config.shipUpgrades : null } : null,
      shipProps: (() => { const wp = md.worldProperties || {}; return { fu_byos: wp.fu_byos === true, species: typeof wp['ship.species'] === 'string' ? wp['ship.species'] : null, level: Number.isFinite(Number(wp['ship.level'])) ? Number(wp['ship.level']) : null }; })()
    };
    if (summary.centralStructure && Array.isArray(cs.backgroundOverlays)) summary.centralStructure.backgroundOverlays = cs.backgroundOverlays.map(o => ({ image:o.image, min:Array.isArray(o.min) ? o.min.slice() : null, fullbright:!!o.fullbright }));
    // Do not retain the giant worldProperties / metadata object after summarizing.
    const metadataVersion = metaVJ.version;

    const total = width * height;
    const fg = new Uint16Array(total); fg.fill(65535);
    const bg = new Uint16Array(total); bg.fill(65535);
    const collision = new Uint8Array(total), liquid = new Uint8Array(total), dungeonId = new Uint16Array(total); dungeonId.fill(65535);
    const fgHue = new Uint8Array(total), fgColorVariant = new Uint8Array(total), bgHue = new Uint8Array(total), bgColorVariant = new Uint8Array(total);
    const fgMod = new Uint16Array(total), bgMod = new Uint16Array(total); fgMod.fill(65535); bgMod.fill(65535);
    const fgCounts = new Uint32Array(65536), bgCounts = new Uint32Array(65536), collCounts = new Uint32Array(256);
    let fgNonEmpty = 0, bgNonEmpty = 0, fgReal = 0, bgReal = 0, visibleCells = 0, liquidCells = 0;
    const bounds = { minX: width, minY: height, maxX: -1, maxY: -1 }, realBounds = { minX: width, minY: height, maxX: -1, maxY: -1 };
    let tileCellsDecoded = 0, badRegions = [], rootSourceCount = 0;
    const tileGenerationCounts = {}, tileVersionCounts = {};
    const TILE_BATCH = 16;
    for (let batchStart = 0; batchStart < tileKeys.length; batchStart += TILE_BATCH) {
      const batchKeys = tileKeys.slice(batchStart, batchStart + TILE_BATCH);
      const batchData = await Promise.all(batchKeys.map(async (rk) => { try { return await inflateZlib(db.getBytes(rk.key)); } catch (e) { return e; } }));
      for (let bi = 0; bi < batchKeys.length; bi++) {
      const ri = batchStart + bi;
      const rk = batchKeys[bi]; const data = batchData[bi];
      if (!(data instanceof Uint8Array)) { badRegions.push({ rx: rk.rx, ry: rk.ry, error: String(data && data.message || data) }); continue; }
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      let gen, tileVer, pos;
      try { const pr = new Reader(data); gen = pr.varint(); tileVer = pr.varint(); pos = pr.pos; } catch (e) { badRegions.push({ rx: rk.rx, ry: rk.ry, error: `sector 头 ${e.message || e}` }); continue; }
      tileGenerationCounts[gen] = (tileGenerationCounts[gen] || 0) + 1; tileVersionCounts[tileVer] = (tileVersionCounts[tileVer] || 0) + 1;
      if (tileVer < 416 || tileVer > 418) { badRegions.push({ rx: rk.rx, ry: rk.ry, error: `tileSerializationVersion ${tileVer} 不支持` }); continue; }
      const bx = rk.rx * 32, by = rk.ry * 32;
      const rfg = new Uint16Array(1024), rbg = new Uint16Array(1024), rcol = new Uint8Array(1024), rliq = new Uint8Array(1024), rdung = new Uint16Array(1024);
      const rfgHue = new Uint8Array(1024), rfgColor = new Uint8Array(1024), rbgHue = new Uint8Array(1024), rbgColor = new Uint8Array(1024);
      const rfgMod = new Uint16Array(1024), rbgMod = new Uint16Array(1024);
      let regionRoots = 0, regionOk = true, regionError = '';
      try {
        for (let j = 0; j < 1024; j++) {
          const o = pos;
          if (o + 29 > data.length) throw new Error(`第 ${j} 格越界`);
          rfg[j] = dv.getUint16(o, false); rbg[j] = dv.getUint16(o + 7, false); rcol[j] = data[o + 24]; rliq[j] = data[o + 14]; rdung[j] = dv.getUint16(o + 25, false);
          rfgHue[j] = data[o + 2]; rfgColor[j] = data[o + 3]; rfgMod[j] = dv.getUint16(o + 4, false); rbgHue[j] = data[o + 9]; rbgColor[j] = data[o + 10]; rbgMod[j] = dv.getUint16(o + 11, false);
          pos = o + 29;
          if (tileVer >= 417) pos += 1; // biomeTransition
          if (tileVer < 418) pos += 1;
          else {
            if (pos >= data.length) throw new Error(`第 ${j} 格缺 rootSource 标志`);
            const hasRoot = data[pos++] !== 0;
            if (hasRoot) { if (pos + 8 > data.length) throw new Error(`第 ${j} 格 rootSource 越界`); pos += 8; regionRoots++; }
          }
        }
        if (pos !== data.length) throw new Error(`解析后剩 ${data.length - pos} 字节`);
      } catch (e) { regionOk = false; regionError = String(e.message || e); }
      if (!regionOk) { badRegions.push({ rx: rk.rx, ry: rk.ry, error: regionError }); continue; }
      rootSourceCount += regionRoots;
      for (let j = 0; j < 1024; j++) {
        const f = rfg[j], b = rbg[j];
        const x = bx + (j & 31), y = by + (j >> 5);
        if (x >= width || y >= height) continue;
        const idx = y * width + x;
        fg[idx] = f; bg[idx] = b; collision[idx] = rcol[j]; liquid[idx] = rliq[j]; dungeonId[idx] = rdung[j];
        fgHue[idx] = rfgHue[j]; fgColorVariant[idx] = rfgColor[j]; bgHue[idx] = rbgHue[j]; bgColorVariant[idx] = rbgColor[j];
        fgMod[idx] = rfgMod[j]; bgMod[idx] = rbgMod[j];
        fgCounts[f]++; bgCounts[b]++; collCounts[rcol[j]]++;
        if (f !== 65535) fgNonEmpty++; if (b !== 65535) bgNonEmpty++;
        if (isRealMaterial(f)) fgReal++; if (isRealMaterial(b)) bgReal++;
        if (rliq[j]) liquidCells++;
        if (isVisibleMaterial(f) || isVisibleMaterial(b)) {
          visibleCells++;
          if (x < bounds.minX) bounds.minX = x; if (x > bounds.maxX) bounds.maxX = x; if (y < bounds.minY) bounds.minY = y; if (y > bounds.maxY) bounds.maxY = y;
        }
        if (isRealMaterial(f) || isRealMaterial(b)) {
          if (x < realBounds.minX) realBounds.minX = x; if (x > realBounds.maxX) realBounds.maxX = x; if (y < realBounds.minY) realBounds.minY = y; if (y > realBounds.maxY) realBounds.maxY = y;
        }
      }
      tileCellsDecoded += 1024;
      if ((ri & 127) === 127) { onProgress({ phase: 'tiles', value: ri + 1, total: tileKeys.length, text: `解压 tile 区域 ${ri + 1}/${tileKeys.length}` }); await yieldToUI(); }
      }
    }
    onProgress({ phase: 'tiles', value: tileKeys.length, total: tileKeys.length, text: `tile 区域完成 ${tileKeys.length}` });
    if (bounds.maxX < 0) { bounds.minX = 0; bounds.minY = 0; bounds.maxX = width - 1; bounds.maxY = height - 1; }
    if (realBounds.maxX < 0) { realBounds.minX = bounds.minX; realBounds.minY = bounds.minY; realBounds.maxX = bounds.maxX; realBounds.maxY = bounds.maxY; }
    const tileElapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    const deferEntities = options.deferEntities === true;

    let entities = null, entityStats = null, entityElapsedMs = 0;
    if (!deferEntities) {
      const e0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const er = await readShipEntities(db, entityKeys, onProgress);
      entities = er.entities; entityStats = er.entityStats; entityElapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - e0;
    }
    onProgress({ phase: 'done', value: 1, total: 1, text: '完成' });
    const usedRealMaterialIds = [];
    for (let id = 0; id < 65000; id++) if (fgCounts[id] || bgCounts[id]) usedRealMaterialIds.push(id);
    const doc = {
      fileName: options.fileName || '', byteLength: bytes.length,
      bytes: undefined,
      header: { name: db.name, blockSize: db.blockSize, keySize: db.keySize, rootBlock: db.rootBlock, useOtherRoot: db.useOtherRoot },
      keyCounts, keyTotal: rawKeys.length,
      width, height, metadataVersion, metadata: summary,
      tileRegionCount: tileKeys.length, entityRegionCount: entityKeys.length, tileCellsDecoded, tileBadRegions: badRegions,
      tileVersionCounts, tileGenerationCounts, rootSourceCount,
      fg, bg, collision, liquid, dungeonId, fgHue, fgColorVariant, bgHue, bgColorVariant, fgMod, bgMod, bounds, realBounds,
      stats: { fgNonEmpty, bgNonEmpty, fgReal, bgReal, visibleCells, liquidCells, collCounts: Array.from(collCounts), badRegions: badRegions.length },
      fgTop: topEntries(fgCounts, 24), bgTop: topEntries(bgCounts, 24), fgKnownCounts: topEntries(fgCounts, 0).filter((e) => e.known).length,
      usedRealMaterialIds,
      entityStats, entities, entityDeferred: deferEntities, entityElapsedMs, tileElapsedMs,
      elapsedMs: tileElapsedMs + entityElapsedMs
    };
    if (deferEntities) Object.defineProperty(doc, '_entitySource', { value: { bytes, entityKeys }, enumerable: false, configurable: true });
    if (summary.shipProps) {
      const r = summary.centralStructure && summary.centralStructure.region;
      summary.shipProps.vanillaStructure = !summary.shipProps.fu_byos && !!(r && bounds.minX >= r[0] && bounds.minY >= r[1] && bounds.maxX <= r[2] && bounds.maxY <= r[3]);
    }
    return doc;
  }

  async function readShipEntities(db, entityKeys, onProgress = () => {}) {
    onProgress({ phase: 'entities', value: 0, total: entityKeys.length, text: '解析实体…' });
    const entityTypes = {}, entityNames = {}; let entityTotal = 0, entityError = 0, entityNamesMissing = 0;
    const entities = []; let entityWithPosition = 0;
    const cloneWireNodes = (value) => {
      if (!Array.isArray(value)) return [];
      return value.map((node) => ({
        state: !!(node && node.state),
        connections: Array.isArray(node?.connections) ? node.connections.map((conn) => {
          const loc = Array.isArray(conn?.[0]) ? conn[0] : [0, 0];
          return [[Number(loc[0]) || 0, Number(loc[1]) || 0], Number(conn?.[1]) || 0];
        }) : []
      }));
    };
    for (let ei = 0; ei < entityKeys.length; ei++) {
      const ek = entityKeys[ei]; let data;
      const sectorKeyHex = Array.from(ek.key, x => x.toString(16).padStart(2, '0')).join('');
      try { data = await inflateZlib(db.getBytes(ek.key)); } catch (e) { entityError++; continue; }
      try {
        const reader = new Reader(data); const n = reader.varint();
        for (let i = 0; i < n; i++) {
          const v = readVersionedJSON(reader); const type = v.name || '(unknown)'; entityTypes[type] = (entityTypes[type] || 0) + 1;
          const d = v.data && typeof v.data === 'object' ? v.data : {};
          let name = typeof d.name === 'string' ? d.name : null;
          if (!name && d.parameters && typeof d.parameters === 'object' && typeof d.parameters.name === 'string') name = d.parameters.name;
          if (!name) {
            if (type === 'NpcEntity') name = d.npcVariant?.typeName || d.npcVariant?.humanoidIdentity?.name || null;
            else if (type === 'MonsterEntity') name = d.monsterVariant?.type || null;
            else if (type === 'StagehandEntity') name = d.type || null;
            else if (type === 'ItemDropEntity') name = d.item?.name || d.item?.content?.name || null;
          }
          if (!name) { name = null; entityNamesMissing++; }
          const key = name || '(no name)'; entityNames[key] = (entityNames[key] || 0) + 1; entityTotal++;
          let px = null, py = null;
          const arrPos = Array.isArray(d.tilePosition) ? d.tilePosition
            : (Array.isArray(d.position) ? d.position
              : (type === 'NpcEntity' && Array.isArray(d.movementController?.position) ? d.movementController.position
                : (type === 'MonsterEntity' && Array.isArray(d.movementState?.position) ? d.movementState.position
                  : (type === 'VehicleEntity' && Array.isArray(d.state?.movement?.position) ? d.state.movement.position : null))));
          if (arrPos && arrPos.length >= 2 && Number.isFinite(Number(arrPos[0])) && Number.isFinite(Number(arrPos[1]))) {
            px = Number(arrPos[0]); py = Number(arrPos[1]); entityWithPosition++;
          }
          entities.push({ type, name: name || '', x: px, y: py, direction: typeof d.direction === 'string' ? d.direction : '', orientationIndex: Number.isFinite(Number(d.orientationIndex)) ? Number(d.orientationIndex) : null, interactive: !!d.interactive, uniqueId: typeof d.uniqueId === 'string' ? d.uniqueId : '', inputWireNodes: cloneWireNodes(d.inputWireNodes), outputWireNodes: cloneWireNodes(d.outputWireNodes), sectorKey: sectorKeyHex, slot: i, sectorCount: n });
        }
      } catch (e) { entityError++; }
      if ((ei & 31) === 31) { onProgress({ phase: 'entities', value: ei + 1, total: entityKeys.length, text: `解析实体区域 ${ei + 1}/${entityKeys.length}` }); await yieldToUI(); }
    }
    const entityTop = Object.entries(entityNames).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([name, count]) => ({ name, count }));
    return { entities, entityStats: { total: entityTotal, withPosition: entityWithPosition, types: Object.entries(entityTypes).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })), topNames: entityTop, missingName: entityNamesMissing, errors: entityError, regionCount: entityKeys.length } };
  }

  async function loadShipEntities(doc, options = {}) {
    if (!doc || !doc.entityDeferred || !doc._entitySource) return doc;
    const { bytes, entityKeys } = doc._entitySource; const db = new BTreeDB5(bytes); const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const er = await readShipEntities(db, entityKeys, typeof options.onProgress === 'function' ? options.onProgress : () => {});
    doc.entities = er.entities; doc.entityStats = er.entityStats; doc.entityDeferred = false;
    doc.entityElapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0; doc.elapsedMs = doc.tileElapsedMs + doc.entityElapsedMs;
    delete doc._entitySource;
    return doc;
  }

  global.ShipWorldLib = { BTreeDB5, BTreeLeafCursor, Reader, readVersionedJSON, inflateZlib, loadShipWorld, loadShipEntities, materialName, materialKnown, isRealMaterial, isVisibleMaterial, yieldToUI };
})(typeof window !== 'undefined' ? window : globalThis);
