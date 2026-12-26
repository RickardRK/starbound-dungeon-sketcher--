/* P1 .shipworld tile editing core. Never mutates the input bytes.
 * Editing keeps each tile cell's byte length identical (only fixed fields change),
 * so biomeTransition/rootSource flags and sector lengths stay untouched.
 */
(function (global) {
  'use strict';
  const utf8 = new TextEncoder();

  function tileKey(x, y) { if (!(x >= 0 && y >= 0 && x < 16384 && y < 16384)) throw new Error('tile 坐标越界'); const rx = x >> 5, ry = y >> 5; return Uint8Array.of(1, (rx >> 8) & 255, rx & 255, (ry >> 8) & 255, ry & 255); }
  function keyHex(k) { let s = ''; for (const b of k) s += b.toString(16).padStart(2, '0'); return s; }
  async function deflateZlib(bytes) { if (typeof CompressionStream !== 'function') throw new Error('当前环境没有 CompressionStream，不能压缩 shipworld'); const cs = new CompressionStream('deflate'); const out = new Blob([bytes]).stream().pipeThrough(cs); return new Uint8Array(await new Response(out).arrayBuffer()); }

  // Locate every cell's byte offset in an inflated tile sector (TileSerializationVersion 416..418).
  function parseTileSector(data) {
    const r = new global.ShipWorldLib.Reader(data); const generation = r.varint(), version = r.varint();
    if (version < 416 || version > 418) throw new Error(`不支持 tileSerializationVersion ${version}`);
    const offsets = new Uint32Array(1024); let pos = r.pos;
    for (let j = 0; j < 1024; j++) {
      if (pos + 29 > data.length) throw new Error(`tile sector 第 ${j} 格越界`); offsets[j] = pos; pos += 29;
      if (version >= 417) pos += 1; // biomeTransition
      if (version < 418) pos += 1; else { if (pos >= data.length) throw new Error('tile sector 缺 rootSource 标志'); const has = data[pos++] !== 0; if (has) { if (pos + 8 > data.length) throw new Error('tile sector rootSource 越界'); pos += 8; } }
    }
    if (pos !== data.length) throw new Error(`tile sector 解析后剩 ${data.length - pos} 字节`);
    return { generation, version, offsets };
  }

  // edits: [{x, y, fg?, bg?, fgHue?, fgColorVariant?, bgHue?, bgColorVariant?, liquid?, collision?, dungeonId?}]
  async function applyTileEdits(inputBytes, edits) {
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error(`不是 World4（${db.name}）`);
    if (!edits || !edits.length) throw new Error('没有编辑操作');
    const entries = global.ShipWorldWriter.collectEntries(db);
    const byKey = new Map(entries.map((e) => [keyHex(e.key), e]));
    const meta = await global.ShipWorldLib.inflateZlib(db.getBytes(Uint8Array.of(0, 0, 0, 0, 0))); const width = new DataView(meta.buffer, meta.byteOffset, meta.byteLength).getInt32(0, false), height = new DataView(meta.buffer, meta.byteOffset, meta.byteLength).getInt32(4, false);
    const groups = new Map();
    for (const raw of edits) {
      const e = Object.assign({}, raw); if (!Number.isInteger(e.x) || !Number.isInteger(e.y) || e.x < 0 || e.y < 0 || e.x >= width || e.y >= height) throw new Error(`编辑坐标越界 (${e.x},${e.y})`);
      const key = tileKey(e.x, e.y), kh = keyHex(key); if (!groups.has(kh)) groups.set(kh, { key, cells: [] }); groups.get(kh).cells.push(e);
    }
    const changedKeys = [];
    for (const { key, cells } of groups.values()) {
      const entry = byKey.get(keyHex(key)); if (!entry) throw new Error(`找不到 tile sector ${keyHex(key)}`);
      const data = await global.ShipWorldLib.inflateZlib(entry.value); const sec = parseTileSector(data); const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      for (const e of cells) {
        const j = ((e.y & 31) << 5) | (e.x & 31), o = sec.offsets[j];
        if (e.fg != null) { if (!(e.fg >= 0 && e.fg <= 65535)) throw new Error('fg 越界'); dv.setUint16(o, e.fg, false); }
        if (e.fgHue != null) { if (!(e.fgHue >= 0 && e.fgHue <= 255)) throw new Error('fgHue 越界'); data[o + 2] = e.fgHue; }
        if (e.fgColorVariant != null) { if (!(e.fgColorVariant >= 0 && e.fgColorVariant <= 255)) throw new Error('fgColorVariant 越界'); data[o + 3] = e.fgColorVariant; }
        if (e.bg != null) { if (!(e.bg >= 0 && e.bg <= 65535)) throw new Error('bg 越界'); dv.setUint16(o + 7, e.bg, false); }
        if (e.bgHue != null) { if (!(e.bgHue >= 0 && e.bgHue <= 255)) throw new Error('bgHue 越界'); data[o + 9] = e.bgHue; }
        if (e.bgColorVariant != null) { if (!(e.bgColorVariant >= 0 && e.bgColorVariant <= 255)) throw new Error('bgColorVariant 越界'); data[o + 10] = e.bgColorVariant; }
        if (e.liquid != null) { if (!(e.liquid >= 0 && e.liquid <= 255)) throw new Error('liquid 越界'); data[o + 14] = e.liquid; }
        if (e.collision != null) { if (!(e.collision >= 0 && e.collision <= 255)) throw new Error('collision 越界'); data[o + 24] = e.collision; }
        if (e.dungeonId != null) { if (!(e.dungeonId >= 0 && e.dungeonId <= 65535)) throw new Error('dungeonId 越界'); dv.setUint16(o + 25, e.dungeonId, false); }
      }
      const compressed = await deflateZlib(data); if (compressed.length === 0) throw new Error('zlib 压缩失败');
      entry.value = compressed; changedKeys.push(keyHex(key));
    }
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, editedSectorKeys: changedKeys, editedCells: edits.length, width, height, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }

  const textEncoder = new TextEncoder();
  function pushVarint(out, n) { n = Math.max(0, Math.floor(n)); const parts = [n & 127]; while ((n = Math.floor(n / 128)) > 0) parts.push((n & 127) | 128); for (let i = parts.length - 1; i >= 0; i--) out.push(parts[i]); }
  function pushSVarint(out, n) { pushVarint(out, n >= 0 ? n * 2 : (-n - 1) * 2 + 1); }
  function pushString(out, str) { const b = textEncoder.encode(String(str)); pushVarint(out, b.length); for (let i = 0; i < b.length; i++) out.push(b[i]); }
  function pushDynamic(out, v) {
    if (v === null) { out.push(1); return; }
    if (typeof v === 'boolean') { out.push(3, v ? 1 : 0); return; }
    if (typeof v === 'number') {
      if (Number.isInteger(v) && Math.abs(v) <= 0x7fffffff) { out.push(4); pushSVarint(out, v); }
      else { out.push(2); const b = new ArrayBuffer(8), d = new DataView(b); d.setFloat64(0, v, false); const u = new Uint8Array(b); for (let i = 0; i < 8; i++) out.push(u[i]); }
      return;
    }
    if (typeof v === 'string') { out.push(5); pushString(out, v); return; }
    if (Array.isArray(v)) { out.push(6); pushVarint(out, v.length); for (const x of v) pushDynamic(out, x); return; }
    if (v && typeof v === 'object') { out.push(7); const keys = Object.keys(v); pushVarint(out, keys.length); for (const k of keys) { pushString(out, k); pushDynamic(out, v[k]); } return; }
    out.push(1);
  }
  function encodeVersionedJSON(vj) {
    const out = []; pushString(out, vj.name || 'WorldMetadata');
    if (vj.version === null || vj.version === undefined) out.push(0); else { out.push(1); const b = new ArrayBuffer(4), d = new DataView(b); d.setInt32(0, vj.version, false); const u = new Uint8Array(b); for (const x of u) out.push(x); }
    pushDynamic(out, vj.data === undefined ? null : vj.data);
    return Uint8Array.from(out);
  }
  async function setShipLevel(inputBytes, level) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    if (!Number.isInteger(level) || level < 0 || level > 255) throw new Error('ship.level 必须是 0–255 的整数');
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const khex = keyHex(Uint8Array.of(0,0,0,0,0)); const entry = entries.find(e => keyHex(e.key) === khex); if (!entry) throw new Error('找不到 WorldMetadata entry');
    const raw = await global.ShipWorldLib.inflateZlib(entry.value); const vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, 8));
    if (vj.name !== 'WorldMetadata') throw new Error('不是 WorldMetadata');
    const wp = vj.data && vj.data.worldProperties;
    if (!wp || typeof wp !== 'object' || Array.isArray(wp)) throw new Error('没有 worldProperties');
    const before = Object.prototype.hasOwnProperty.call(wp, 'ship.level') ? wp['ship.level'] : null;
    if (before === level) return { bytes: inputBytes, changed: false, before, level, oldByteLength: inputBytes.length, newByteLength: inputBytes.length };
    wp['ship.level'] = level;
    const enc = encodeVersionedJSON(vj); const nmeta = new Uint8Array(8 + enc.length); nmeta.set(raw.subarray(0, 8), 0); nmeta.set(enc, 8);
    entry.value = await deflateZlib(nmeta);
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, changed: true, before, level, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  function readPlayerEntity(inputBytes) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const b = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
    if (b.length < 16) throw new Error('不是有效的 .player 文件（太短）');
    let magic = ''; for (let i = 0; i < 6; i++) magic += String.fromCharCode(b[i]);
    if (magic !== 'SBVJ01') throw new Error(`不是 SBVJ01 的 .player 文件（头是 ${magic}）`);
    const r = new global.ShipWorldLib.Reader(b, 6);
    const vj = global.ShipWorldLib.readVersionedJSON(r);
    if (vj.name !== 'PlayerEntity') throw new Error(`不是 PlayerEntity（是 ${vj.name}）`);
    return { bytes: b, vj, end: r.pos, tail: b.length - r.pos };
  }
  function playerShipSummary(inputBytes) {
    const p = readPlayerEntity(inputBytes);
    const d = p.vj.data || {}, su = d.shipUpgrades || {}, id = d.identity || {};
    return { rootKeys: Object.keys(d).length, uuid: typeof d.uuid === 'string' ? d.uuid : null, name: id.name || null, species: id.species || null,
      shipUpgrades: su, bytes: p.bytes.length, end: p.end, tail: p.tail, entityVersion: p.vj.version };
  }
  function playerShipUpgradesSpans(b) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const r = new global.ShipWorldLib.Reader(b, 6);
    r.string(); if (r.u8() !== 0) r.i32();
    if (b[r.pos] !== 7) throw new Error('PlayerEntity 根不是对象');
    r.u8(); const n = r.varint(); let shipUpgradesStart = null;
    for (let i = 0; i < n; i++) {
      const k = r.string();
      if (k === 'shipUpgrades') { shipUpgradesStart = r.pos; break; }
      r.dynamic();
    }
    if (shipUpgradesStart === null) throw new Error('找不到 shipUpgrades');
    const rr = new global.ShipWorldLib.Reader(b, shipUpgradesStart);
    if (b[shipUpgradesStart] !== 7) throw new Error('shipUpgrades 不是对象');
    rr.u8(); const m = rr.varint(); const spans = {};
    for (let i = 0; i < m; i++) {
      const k = rr.string(); const start = rr.pos, type = b[start]; rr.dynamic(); const end = rr.pos;
      spans[k] = { start, end, type };
    }
    return spans;
  }
  function encodePlayerFieldValue(type, value) {
    if (type === 4) {
      if (!Number.isInteger(value) || !Number.isSafeInteger(value)) throw new Error('该字段要求整数');
      const out = [4]; pushSVarint(out, value); return Uint8Array.from(out);
    }
    if (type === 2) {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('该字段要求有限数字');
      const out = new Uint8Array(9); out[0] = 2; new DataView(out.buffer).setFloat64(1, value, false); return out;
    }
    if (type === 3) return Uint8Array.from([3, value ? 1 : 0]);
    if (type === 5) { const out = [5]; pushString(out, String(value)); return Uint8Array.from(out); }
    if (type === 6 || type === 7) { const out = []; pushDynamic(out, value); return Uint8Array.from(out); }
    throw new Error(`不支持的 SBON 字段类型 0x${type.toString(16)}`);
  }
  function editPlayerShipFields(inputBytes, patch) {
    const parsed = readPlayerEntity(inputBytes); const b = parsed.bytes; const old = parsed.vj.data.shipUpgrades || {};
    const spans = playerShipUpgradesSpans(b); const keys = Object.keys(patch || {});
    const change = [];
    for (const k of keys) {
      if (!spans[k]) throw new Error(`shipUpgrades 没有字段 ${k}`);
      const nv = patch[k], ov = old[k];
      if (nv === ov) continue;
      if (spans[k].type === 4 && !Number.isInteger(nv)) throw new Error(`shipUpgrades.${k} 必须是整数`);
      if (spans[k].type === 2 && (typeof nv !== 'number' || !Number.isFinite(nv))) throw new Error(`shipUpgrades.${k} 必须是有限数字`);
      change.push({ key: k, start: spans[k].start, end: spans[k].end, bytes: encodePlayerFieldValue(spans[k].type, nv) });
    }
    if (!change.length) return { bytes: inputBytes, changed: [], before: old, after: old, oldByteLength: inputBytes.length, newByteLength: inputBytes.length };
    change.sort((a, b2) => a.start - b2.start);
    let newLen = b.length; for (const c of change) newLen += c.bytes.length - (c.end - c.start);
    const out = new Uint8Array(newLen); let at = 0, cursor = 0;
    for (const c of change) { out.set(b.subarray(cursor, c.start), at); at += c.start - cursor; out.set(c.bytes, at); at += c.bytes.length; cursor = c.end; }
    out.set(b.subarray(cursor), at); at += b.length - cursor;
    const check = readPlayerEntity(out); if (check.end !== out.length) throw new Error('改后 PlayerEntity 解析未到文件尾');
    const after = check.vj.data.shipUpgrades || {};
    for (const c of change) if (after[c.key] !== patch[c.key]) throw new Error(`改后校验失败 ${c.key}`);
    return { bytes: out, changed: change.map(c => c.key), before: old, after, oldByteLength: b.length, newByteLength: out.length };
  }
  async function applyEntitySectorOrders(inputBytes, ordersBySector) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const names = Object.keys(ordersBySector || {}); if (!names.length) return { bytes: inputBytes, sectorsChanged: 0, slotsChanged: 0, oldByteLength: inputBytes.length, newByteLength: inputBytes.length };
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error(`不是 World4（${db.name}）`);
    const entries = global.ShipWorldWriter.collectEntries(db); const byKey = new Map(entries.map((e, i) => [keyHex(e.key), i]));
    let sectorsChanged = 0, slotsChanged = 0;
    for (const h of names) {
      const oi = byKey.get(h); if (oi === undefined) throw new Error(`找不到 entity sector ${h}`);
      const order = ordersBySector[h]; if (!Array.isArray(order)) throw new Error(`entity sector ${h} order 不是数组`);
      const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value); const r = new global.ShipWorldLib.Reader(raw); const n = r.varint();
      if (order.length !== n) throw new Error(`entity sector ${h} 长度不匹配 ${order.length}≠${n}`);
      const seen = new Uint8Array(n); for (const s of order) { if (!Number.isInteger(s) || s < 0 || s >= n || seen[s]) throw new Error(`entity sector ${h} order 不是排列`); seen[s] = 1; }
      let identity = true; for (let i = 0; i < n; i++) if (order[i] !== i) identity = false;
      if (identity) continue;
      const spans = new Array(n); for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans[i] = [s, r.pos]; }
      if (r.pos !== raw.length) throw new Error(`entity sector ${h} 解析后剩 ${raw.length - r.pos} 字节`);
      const out = []; pushVarint(out, n); let moved = 0;
      for (let i = 0; i < n; i++) { if (order[i] !== i) moved++; const s = spans[order[i]][0], e = spans[order[i]][1]; for (let k = s; k < e; k++) out.push(raw[k]); }
      entries[oi].value = await deflateZlib(Uint8Array.from(out)); sectorsChanged++; slotsChanged += moved;
    }
    if (!sectorsChanged) return { bytes: inputBytes, sectorsChanged: 0, slotsChanged: 0, oldByteLength: inputBytes.length, newByteLength: inputBytes.length };
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, sectorsChanged, slotsChanged, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  async function deleteEntitySlot(inputBytes, sectorKeyHex, slot) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const oi = entries.findIndex((e) => keyHex(e.key) === sectorKeyHex); if (oi < 0) throw new Error(`找不到 entity sector ${sectorKeyHex}`);
    const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value); const r = new global.ShipWorldLib.Reader(raw); const n = r.varint();
    if (!Number.isInteger(slot) || slot < 0 || slot >= n) throw new Error(`slot ${slot} 越界（${n}）`);
    const spans = []; for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans.push([s, r.pos]); }
    const out = []; pushVarint(out, n - 1); for (let i = 0; i < n; i++) if (i !== slot) for (let k = spans[i][0]; k < spans[i][1]; k++) out.push(raw[k]);
    entries[oi].value = await deflateZlib(Uint8Array.from(out));
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, removedSlot: slot, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  async function setObjectEntityTilePosition(inputBytes, sectorKeyHex, slot, x, y) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 65535 || y > 65535) throw new Error('tile 坐标必须是 0–65535 整数');
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const oi = entries.findIndex((e) => keyHex(e.key) === sectorKeyHex); if (oi < 0) throw new Error(`找不到 entity sector ${sectorKeyHex}`);
    const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value); const r = new global.ShipWorldLib.Reader(raw); const n = r.varint();
    if (!Number.isInteger(slot) || slot < 0 || slot >= n) throw new Error(`slot ${slot} 越界（${n}）`);
    const spans = []; for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans.push([s, r.pos]); }
    const vs = spans[slot][0], ve = spans[slot][1]; const vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, vs));
    if (vj.name !== 'ObjectEntity') throw new Error(`目前只支持移动 ObjectEntity（这个是 ${vj.name}）`);
    vj.data.tilePosition = [x, y]; const enc = encodeVersionedJSON(vj);
    const out = new Uint8Array(raw.length - (ve - vs) + enc.length); out.set(raw.subarray(0, vs), 0); out.set(enc, vs); out.set(raw.subarray(ve), vs + enc.length);
    entries[oi].value = await deflateZlib(out);
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  async function moveObjectEntityToSector(inputBytes, fromSectorKeyHex, slot, x, y) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 65535 || y > 65535) throw new Error('tile 坐标必须是 0–65535 整数');
    const rx = Math.floor(x / 32), ry = Math.floor(y / 32);
    const toKey = Uint8Array.of(2, (rx >> 8) & 255, rx & 255, (ry >> 8) & 255, ry & 255), toSectorKey = keyHex(toKey);
    if (toSectorKey === fromSectorKeyHex) { const r = await setObjectEntityTilePosition(inputBytes, fromSectorKeyHex, slot, x, y); return { ...r, toSectorKey, toSlot: slot, sameSector: true }; }
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const si = entries.findIndex((e) => keyHex(e.key) === fromSectorKeyHex); if (si < 0) throw new Error(`找不到 entity sector ${fromSectorKeyHex}`);
    const di = entries.findIndex((e) => keyHex(e.key) === toSectorKey);
    const raw = await global.ShipWorldLib.inflateZlib(entries[si].value); const r = new global.ShipWorldLib.Reader(raw); const n = r.varint();
    if (!Number.isInteger(slot) || slot < 0 || slot >= n) throw new Error(`slot ${slot} 越界（${n}）`);
    const spans = []; for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans.push([s, r.pos]); }
    const vs = spans[slot][0], ve = spans[slot][1]; const vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, vs));
    if (vj.name !== 'ObjectEntity') throw new Error(`目前只支持跨 sector 移动 ObjectEntity（这个是 ${vj.name}）`);
    vj.data.tilePosition = [x, y]; const enc = encodeVersionedJSON(vj);
    const srcOut = []; pushVarint(srcOut, n - 1); for (let i = 0; i < n; i++) if (i !== slot) for (let p = spans[i][0]; p < spans[i][1]; p++) srcOut.push(raw[p]);
    entries[si].value = await deflateZlib(Uint8Array.from(srcOut));
    let toSlot;
    if (di >= 0) {
      const dr = await global.ShipWorldLib.inflateZlib(entries[di].value); const rr = new global.ShipWorldLib.Reader(dr); const dn = rr.varint(); toSlot = dn;
      const out = []; pushVarint(out, dn + 1); for (let p = rr.pos; p < dr.length; p++) out.push(dr[p]); for (let p = 0; p < enc.length; p++) out.push(enc[p]);
      entries[di].value = await deflateZlib(Uint8Array.from(out));
    } else {
      toSlot = 0; const out = []; pushVarint(out, 1); for (let p = 0; p < enc.length; p++) out.push(enc[p]);
      entries.push({ key: toKey, value: await deflateZlib(Uint8Array.from(out)) });
    }
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, toSectorKey, toSlot, sameSector: false, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  async function appendObjectEntity(inputBytes, x, y, objectVersionedJson) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 65535 || y > 65535) throw new Error('tile 坐标必须是 0–65535 整数');
    const vj = JSON.parse(JSON.stringify(objectVersionedJson || {})); if (vj.name !== 'ObjectEntity' || !vj.data || typeof vj.data !== 'object') throw new Error('appendObjectEntity 需要 ObjectEntity VersionedJson');
    vj.data.tilePosition = [x, y]; const enc = encodeVersionedJSON(vj);
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const rx = Math.floor(x / 32), ry = Math.floor(y / 32);
    const key = Uint8Array.of(2, (rx >> 8) & 255, rx & 255, (ry >> 8) & 255, ry & 255), toSectorKey = keyHex(key);
    const oi = entries.findIndex((e) => keyHex(e.key) === toSectorKey); let toSlot = 0, prefix = [];
    if (oi >= 0) {
      const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value); const rr = new global.ShipWorldLib.Reader(raw); toSlot = rr.varint(); prefix = raw.subarray(rr.pos);
    }
    const out = []; pushVarint(out, toSlot + 1); for (let p = 0; p < prefix.length; p++) out.push(prefix[p]); for (let p = 0; p < enc.length; p++) out.push(enc[p]);
    const value = await deflateZlib(Uint8Array.from(out));
    if (oi >= 0) entries[oi].value = value; else entries.push({ key, value });
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, toSectorKey, toSlot, sectorCount: toSlot + 1, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  // Append any supported non-Object entity as a new VersionedJson entity in the sector containing
  // (x,y). Position fields are written according to the concrete entity type.
  async function appendEntity(inputBytes, x, y, entityVersionedJson) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    x = Number(x); y = Number(y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) throw new Error('实体位置必须是非负有限数字');
    const vj = JSON.parse(JSON.stringify(entityVersionedJson || {}));
    if (!vj.name || vj.name === 'ObjectEntity' || !vj.data) throw new Error('appendEntity 只接受非 ObjectEntity；ObjectEntity 使用 appendObjectEntity');
    setStoredEntityPositionFields(vj, x, y);
    const enc = encodeVersionedJSON(vj);
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db), rx = Math.floor(x / 32), ry = Math.floor(y / 32);
    if (rx > 65535 || ry > 65535) throw new Error('实体位置超出 sector 范围');
    const key = Uint8Array.of(2, (rx >> 8) & 255, rx & 255, (ry >> 8) & 255, ry & 255), toSectorKey = keyHex(key);
    const oi = entries.findIndex((e) => keyHex(e.key) === toSectorKey); let toSlot = 0, prefix = [];
    if (oi >= 0) { const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value), rr = new global.ShipWorldLib.Reader(raw); toSlot = rr.varint(); prefix = raw.subarray(rr.pos); }
    const out = []; pushVarint(out, toSlot + 1); for (let p = 0; p < prefix.length; p++) out.push(prefix[p]); for (let p = 0; p < enc.length; p++) out.push(enc[p]);
    const value = await deflateZlib(Uint8Array.from(out)); if (oi >= 0) entries[oi].value = value; else entries.push({ key, value });
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, type: vj.name, toSectorKey, toSlot, sectorCount: toSlot + 1, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  // Advanced editor: replace the entire data object of one existing entity while keeping its
  // VersionedJson type/version and slot fixed. Position presence is validated for known types.
  async function replaceEntityData(inputBytes, sectorKeyHex, slot, expectedType, newData) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    if (!newData || typeof newData !== 'object' || Array.isArray(newData)) throw new Error('data 必须是 JSON 对象');
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db), oi = entries.findIndex((e) => keyHex(e.key) === sectorKeyHex); if (oi < 0) throw new Error(`找不到 entity sector ${sectorKeyHex}`);
    const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value), r = new global.ShipWorldLib.Reader(raw), n = r.varint();
    if (!Number.isInteger(slot) || slot < 0 || slot >= n) throw new Error(`slot ${slot} 越界（${n}）`);
    const spans = []; for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans.push([s, r.pos]); }
    const vs = spans[slot][0], ve = spans[slot][1], vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, vs));
    if (expectedType && vj.name !== expectedType) throw new Error(`实体类型不匹配：当前 ${vj.name}，期望 ${expectedType}`);
    const probe = JSON.parse(JSON.stringify(vj)); probe.data = JSON.parse(JSON.stringify(newData));
    if (probe.name !== 'ObjectEntity') setStoredEntityPositionFields(probe, ...(() => { const d = newData, p = probe.name === 'MonsterEntity' ? d.movementState?.position : probe.name === 'NpcEntity' ? d.movementController?.position : probe.name === 'VehicleEntity' ? d.state?.movement?.position : d.position; if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) throw new Error(`${probe.name} data 缺少有效坐标字段`); return [Number(p[0]), Number(p[1])]; })());
    vj.data = JSON.parse(JSON.stringify(newData));
    const enc = encodeVersionedJSON(vj), out = new Uint8Array(raw.length - (ve - vs) + enc.length);
    out.set(raw.subarray(0, vs), 0); out.set(enc, vs); out.set(raw.subarray(ve), vs + enc.length);
    entries[oi].value = await deflateZlib(out);
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, type: vj.name, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  async function readEntitySlot(inputBytes, sectorKeyHex, slot) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const oi = entries.findIndex((e) => keyHex(e.key) === sectorKeyHex); if (oi < 0) throw new Error(`找不到 entity sector ${sectorKeyHex}`);
    const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value); const r = new global.ShipWorldLib.Reader(raw); const n = r.varint();
    if (!Number.isInteger(slot) || slot < 0 || slot >= n) throw new Error(`slot ${slot} 越界（${n}）`);
    for (let i = 0; i < n; i++) { const pos = r.pos; const vj = global.ShipWorldLib.readVersionedJSON(r); if (i === slot) return vj; }
    throw new Error('slot 未找到');
  }
  async function setObjectEntityProperties(inputBytes, sectorKeyHex, slot, props) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const oi = entries.findIndex((e) => keyHex(e.key) === sectorKeyHex); if (oi < 0) throw new Error(`找不到 entity sector ${sectorKeyHex}`);
    const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value); const r = new global.ShipWorldLib.Reader(raw); const n = r.varint();
    if (!Number.isInteger(slot) || slot < 0 || slot >= n) throw new Error(`slot ${slot} 越界（${n}）`);
    const spans = []; for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans.push([s, r.pos]); }
    const vs = spans[slot][0], ve = spans[slot][1]; const vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, vs));
    if (vj.name !== 'ObjectEntity') throw new Error(`目前只支持编辑 ObjectEntity 参数（这个是 ${vj.name}）`);
    if ('direction' in props) { if (props.direction !== 'left' && props.direction !== 'right') throw new Error('direction 只能是 left 或 right'); vj.data.direction = props.direction; }
    if ('orientationIndex' in props) { if (!Number.isInteger(props.orientationIndex) || props.orientationIndex < 0 || props.orientationIndex > 3) throw new Error('orientationIndex 必须是 0–3 整数'); vj.data.orientationIndex = props.orientationIndex; }
    if ('interactive' in props) vj.data.interactive = !!props.interactive;
    if ('name' in props) { if (typeof props.name !== 'string' || !props.name.trim()) throw new Error('name 不能为空'); vj.data.name = props.name; }
    const enc = encodeVersionedJSON(vj);
    const out = new Uint8Array(raw.length - (ve - vs) + enc.length); out.set(raw.subarray(0, vs), 0); out.set(enc, vs); out.set(raw.subarray(ve), vs + enc.length);
    entries[oi].value = await deflateZlib(out);
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  // Write real ObjectEntity wire arrays into one or more entity spans in a single BTree rebuild.
  // updates: [{ sectorKey, slot, inputWireNodes?, outputWireNodes? }]. Multiple updates targeting
  // the same entity are merged (needed when an output->input edit touches both sides of one object).
  async function setObjectEntityWireNodes(inputBytes, updates) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    if (!Array.isArray(updates) || !updates.length) throw new Error('没有要写入的接线更新');
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db);
    const bySector = new Map();
    for (const u of updates) {
      if (!u || typeof u.sectorKey !== 'string' || !Number.isInteger(u.slot) || u.slot < 0) throw new Error('接线更新需要 sectorKey 与 slot');
      let m = bySector.get(u.sectorKey); if (!m) bySector.set(u.sectorKey, m = new Map());
      let mrg = m.get(u.slot); if (!mrg) m.set(u.slot, mrg = { sectorKey: u.sectorKey, slot: u.slot });
      if ('inputWireNodes' in u) mrg.inputWireNodes = JSON.parse(JSON.stringify(u.inputWireNodes));
      if ('outputWireNodes' in u) mrg.outputWireNodes = JSON.parse(JSON.stringify(u.outputWireNodes));
    }
    let updated = 0;
    for (const [sectorKey, map] of bySector) {
      const oi = entries.findIndex((e) => keyHex(e.key) === sectorKey); if (oi < 0) throw new Error(`找不到 entity sector ${sectorKey}`);
      const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value); const r = new global.ShipWorldLib.Reader(raw); const n = r.varint();
      const spans = []; for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans.push([s, r.pos]); }
      const replaced = new Map();
      for (const u of map.values()) {
        if (u.slot < 0 || u.slot >= n) throw new Error(`slot ${u.slot} 越界（${n}）`);
        const vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, spans[u.slot][0]));
        if (vj.name !== 'ObjectEntity' || !vj.data) throw new Error(`slot ${u.slot} 不是 ObjectEntity（${vj.name}）`);
        if (u.inputWireNodes !== undefined) {
          if (!Array.isArray(u.inputWireNodes)) throw new Error('inputWireNodes 必须是数组');
          vj.data.inputWireNodes = u.inputWireNodes;
        }
        if (u.outputWireNodes !== undefined) {
          if (!Array.isArray(u.outputWireNodes)) throw new Error('outputWireNodes 必须是数组');
          vj.data.outputWireNodes = u.outputWireNodes;
        }
        replaced.set(u.slot, encodeVersionedJSON(vj)); updated++;
      }
      const chunks = []; pushVarint(chunks, n);
      for (let i = 0; i < n; i++) {
        const enc = replaced.get(i);
        if (enc) for (let p = 0; p < enc.length; p++) chunks.push(enc[p]);
        else for (let p = spans[i][0]; p < spans[i][1]; p++) chunks.push(raw[p]);
      }
      entries[oi].value = await deflateZlib(Uint8Array.from(chunks));
    }
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, updated, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  // Move one non-ObjectEntity inside its existing entity sector. These types store their world
  // position under different VersionedJson paths; never force them into ObjectEntity.tilePosition.
  function setStoredEntityPositionFields(vj, x, y) {
    const d = vj && vj.data;
    if (!d || typeof d !== 'object') throw new Error(`${vj?.name || 'Entity'} 缺少 data`);
    const put = (obj, key, label) => { if (!obj || typeof obj !== 'object') throw new Error(`${vj.name} 缺少 ${label}`); obj[key] = [x, y]; };
    if (vj.name === 'MonsterEntity') {
      put(d.movementState, 'position', 'movementState');
      if (d.scriptStorage && Array.isArray(d.scriptStorage.spawnPosition)) d.scriptStorage.spawnPosition = [x, y];
    } else if (vj.name === 'NpcEntity') put(d.movementController, 'position', 'movementController');
    else if (vj.name === 'StagehandEntity') put(d, 'position', 'position');
    else if (vj.name === 'VehicleEntity') put(d.state && d.state.movement, 'position', 'state.movement');
    else if (vj.name === 'ItemDropEntity') put(d, 'position', 'position');
    else if (vj.name === 'ObjectEntity') throw new Error('ObjectEntity 请使用 tilePosition 专用移动接口');
    else throw new Error(`暂不支持移动 ${vj.name}`);
    return vj;
  }
  async function setEntityPosition(inputBytes, sectorKeyHex, slot, x, y) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    x = Number(x); y = Number(y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('实体位置必须是有限数字');
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db), oi = entries.findIndex((e) => keyHex(e.key) === sectorKeyHex);
    if (oi < 0) throw new Error(`找不到 entity sector ${sectorKeyHex}`);
    const raw = await global.ShipWorldLib.inflateZlib(entries[oi].value), r = new global.ShipWorldLib.Reader(raw), n = r.varint();
    if (!Number.isInteger(slot) || slot < 0 || slot >= n) throw new Error(`slot ${slot} 越界（${n}）`);
    const spans = []; for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans.push([s, r.pos]); }
    const vs = spans[slot][0], ve = spans[slot][1], vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, vs));
    if (vj.name === 'ObjectEntity') throw new Error('ObjectEntity 请使用 tilePosition 专用移动接口');
    setStoredEntityPositionFields(vj, x, y);
    const enc = encodeVersionedJSON(vj), out = new Uint8Array(raw.length - (ve - vs) + enc.length);
    out.set(raw.subarray(0, vs), 0); out.set(enc, vs); out.set(raw.subarray(ve), vs + enc.length);
    entries[oi].value = await deflateZlib(out);
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, type: vj.name, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  // Move a non-ObjectEntity to any world position, relocating its whole VersionedJson span when
  // the 32×32 entity sector changes. Fields are updated according to the concrete entity type.
  async function moveEntityToSector(inputBytes, fromSectorKeyHex, slot, x, y) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    x = Number(x); y = Number(y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('实体位置必须是有限数字');
    const rx = Math.floor(x / 32), ry = Math.floor(y / 32);
    if (rx < 0 || ry < 0 || rx > 65535 || ry > 65535) throw new Error('实体位置超出 sector 范围');
    const toKey = Uint8Array.of(2, (rx >> 8) & 255, rx & 255, (ry >> 8) & 255, ry & 255), toSectorKey = keyHex(toKey);
    if (toSectorKey === fromSectorKeyHex) { const r = await setEntityPosition(inputBytes, fromSectorKeyHex, slot, x, y); return { ...r, toSectorKey, toSlot: slot, sameSector: true }; }
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db), si = entries.findIndex((e) => keyHex(e.key) === fromSectorKeyHex), di = entries.findIndex((e) => keyHex(e.key) === toSectorKey);
    if (si < 0) throw new Error(`找不到 entity sector ${fromSectorKeyHex}`);
    const raw = await global.ShipWorldLib.inflateZlib(entries[si].value), r = new global.ShipWorldLib.Reader(raw), n = r.varint();
    if (!Number.isInteger(slot) || slot < 0 || slot >= n) throw new Error(`slot ${slot} 越界（${n}）`);
    const spans = []; for (let i = 0; i < n; i++) { const s = r.pos; global.ShipWorldLib.readVersionedJSON(r); spans.push([s, r.pos]); }
    const vs = spans[slot][0], ve = spans[slot][1], vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, vs));
    setStoredEntityPositionFields(vj, x, y);
    const enc = encodeVersionedJSON(vj);
    const srcOut = []; pushVarint(srcOut, n - 1); for (let i = 0; i < n; i++) if (i !== slot) for (let p = spans[i][0]; p < spans[i][1]; p++) srcOut.push(raw[p]);
    entries[si].value = await deflateZlib(Uint8Array.from(srcOut));
    let toSlot;
    if (di >= 0) {
      const dr = await global.ShipWorldLib.inflateZlib(entries[di].value), rr = new global.ShipWorldLib.Reader(dr), dn = rr.varint(); toSlot = dn;
      const out = []; pushVarint(out, dn + 1); for (let p = rr.pos; p < dr.length; p++) out.push(dr[p]); for (let p = 0; p < enc.length; p++) out.push(enc[p]);
      entries[di].value = await deflateZlib(Uint8Array.from(out));
    } else {
      toSlot = 0; const out = []; pushVarint(out, 1); for (let p = 0; p < enc.length; p++) out.push(enc[p]);
      entries.push({ key: toKey, value: await deflateZlib(Uint8Array.from(out)) });
    }
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, type: vj.name, toSectorKey, toSlot, sameSector: false, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  async function clearCentralBackground(inputBytes) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const khex = keyHex(Uint8Array.of(0,0,0,0,0)); const entry = entries.find(e => keyHex(e.key) === khex); if (!entry) throw new Error('找不到 WorldMetadata entry');
    const raw = await global.ShipWorldLib.inflateZlib(entry.value); const reader = new global.ShipWorldLib.Reader(raw, 8); const vj = global.ShipWorldLib.readVersionedJSON(reader);
    if (vj.name !== 'WorldMetadata') throw new Error('不是 WorldMetadata');
    const cs = vj.data && vj.data.centralStructure; if (!cs) return { bytes: inputBytes, cleared: 0, oldByteLength: inputBytes.length, newByteLength: inputBytes.length };
    const before = Array.isArray(cs.backgroundOverlays) ? cs.backgroundOverlays.length : 0;
    cs.backgroundOverlays = [];
    const enc = encodeVersionedJSON(vj); const nmeta = new Uint8Array(8 + enc.length); nmeta.set(raw.subarray(0, 8), 0); nmeta.set(enc, 8);
    entry.value = await deflateZlib(nmeta);
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, cleared: before, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  async function clearStructureBlocks(inputBytes) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const metaKey = Uint8Array.of(0,0,0,0,0);
    async function readMeta(bytes, dbx) { const raw = await global.ShipWorldLib.inflateZlib(dbx.getBytes(metaKey)); const vj = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw, 8)); if (vj.name !== 'WorldMetadata') throw new Error('不是 WorldMetadata'); return { raw, vj }; }
    const first = await readMeta(inputBytes, db); const cs = first.vj.data && first.vj.data.centralStructure; if (!cs) throw new Error('没有 centralStructure');
    const map = new Map(); let clearedFg = 0, clearedBg = 0;
    for (const bl of cs.foregroundBlocks || []) { if (bl.materialId !== 65533) continue; const [x, y] = bl.position, k = x + ',' + y; const e = map.get(k) || { x, y }; e.fg = 65535; e.collision = 0; map.set(k, e); clearedFg++; }
    for (const bl of cs.backgroundBlocks || []) { if (bl.materialId !== 65533) continue; const [x, y] = bl.position, k = x + ',' + y; const e = map.get(k) || { x, y }; e.bg = 65535; map.set(k, e); clearedBg++; }
    if (!map.size) return { bytes: inputBytes, clearedFg: 0, clearedBg: 0, oldByteLength: inputBytes.length, newByteLength: inputBytes.length };
    const r = await applyTileEdits(inputBytes, [...map.values()]);
    const db2 = new global.ShipWorldLib.BTreeDB5(r.bytes); const entries = global.ShipWorldWriter.collectEntries(db2); const khex = keyHex(metaKey); const entry = entries.find(e => keyHex(e.key) === khex); if (!entry) throw new Error('找不到 WorldMetadata entry');
    const raw2 = await global.ShipWorldLib.inflateZlib(entry.value); const vj2 = global.ShipWorldLib.readVersionedJSON(new global.ShipWorldLib.Reader(raw2, 8));
    const cs2 = vj2.data.centralStructure || {};
    cs2.foregroundBlocks = (cs2.foregroundBlocks || []).filter(b => b.materialId !== 65533);
    cs2.backgroundBlocks = (cs2.backgroundBlocks || []).filter(b => b.materialId !== 65533);
    const enc = encodeVersionedJSON(vj2); const nmeta = new Uint8Array(8 + enc.length); nmeta.set(raw2.subarray(0, 8), 0); nmeta.set(enc, 8);
    entry.value = await deflateZlib(nmeta);
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db2.blockSize, keySize: db2.keySize, name: db2.name });
    return { bytes, clearedFg, clearedBg, remainingFgBlocks: cs2.foregroundBlocks.length, remainingBgBlocks: cs2.backgroundBlocks.length, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  async function deleteCentralBackgroundField(inputBytes) {
    const global = typeof window !== 'undefined' ? window : globalThis;
    const db = new global.ShipWorldLib.BTreeDB5(inputBytes); if (db.name !== 'World4') throw new Error('不是 World4');
    const entries = global.ShipWorldWriter.collectEntries(db); const khex = keyHex(Uint8Array.of(0,0,0,0,0)); const entry = entries.find(e => keyHex(e.key) === khex); if (!entry) throw new Error('找不到 WorldMetadata entry');
    const raw = await global.ShipWorldLib.inflateZlib(entry.value); const reader = new global.ShipWorldLib.Reader(raw, 8); const vj = global.ShipWorldLib.readVersionedJSON(reader);
    if (vj.name !== 'WorldMetadata') throw new Error('不是 WorldMetadata');
    const cs = vj.data && vj.data.centralStructure; if (!cs) return { bytes: inputBytes, cleared: 0, hadField: false, oldByteLength: inputBytes.length, newByteLength: inputBytes.length };
    const before = Array.isArray(cs.backgroundOverlays) ? cs.backgroundOverlays.length : 0; const had = Object.prototype.hasOwnProperty.call(cs, 'backgroundOverlays');
    delete cs.backgroundOverlays;
    const enc = encodeVersionedJSON(vj); const nmeta = new Uint8Array(8 + enc.length); nmeta.set(raw.subarray(0, 8), 0); nmeta.set(enc, 8);
    entry.value = await deflateZlib(nmeta);
    const bytes = global.ShipWorldWriter.buildBTree(entries, { blockSize: db.blockSize, keySize: db.keySize, name: db.name });
    return { bytes, cleared: before, hadField: had, oldByteLength: inputBytes.length, newByteLength: bytes.length };
  }
  global.ShipWorldEdit = { applyTileEdits, parseTileSector, tileKey, keyHex, deflateZlib, encodeVersionedJSON, setShipLevel, readPlayerEntity, playerShipSummary, editPlayerShipFields, applyEntitySectorOrders, deleteEntitySlot, setObjectEntityTilePosition, moveObjectEntityToSector, appendObjectEntity, appendEntity, replaceEntityData, setObjectEntityProperties, setObjectEntityWireNodes, setEntityPosition, moveEntityToSector, readEntitySlot, clearCentralBackground, clearStructureBlocks, deleteCentralBackgroundField };



})(typeof window !== 'undefined' ? window : globalThis);
