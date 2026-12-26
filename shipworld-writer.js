/* P1 .shipworld writer core: canonical BTreeDB5 rebuild (no in-place edits).
 * Faithful to OpenStarbound v0.1.14 StarBTreeDatabase.cpp block format.
 * Always produce a new byte array; callers decide whether/where to save it.
 */
(function (global) {
  'use strict';
  const utf8 = new TextEncoder();
  const INVALID_BLOCK = 0xFFFFFFFF;

  function compareBytes(a, b) { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) { if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; } return a.length - b.length; }
  function varintSize(n) { let s = 1; while (n >= 128) { n = Math.floor(n / 128); s++; } return s; }
  function varintBytes(n) { const a = []; do { a.unshift(n & 127); n = Math.floor(n / 128); } while (n > 0); for (let i = 0; i < a.length - 1; i++) a[i] |= 128; return Uint8Array.from(a); }
  function view(buf) { return new DataView(buf.buffer, buf.byteOffset, buf.byteLength); }
  function wr32(buf, off, v) { view(buf).setUint32(off, v >>> 0, false); }
  function wr64(buf, off, v) { const dv = view(buf); dv.setUint32(off, Math.floor(v / 4294967296), false); dv.setUint32(off + 4, v >>> 0, false); }
  function asciiBytes(s, pad) { const b = utf8.encode(s); if (pad != null) { const out = new Uint8Array(pad); out.set(b.subarray(0, pad)); return out; } return b; }
  function concatU8(parts) { let n = 0; for (const p of parts) n += p.length; const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }

  // Walk the current root in key order and copy every raw value (still compressed for tile/entity sectors).
  function collectEntries(db) {
    const out = [], seen = new Set();
    function walk(block) {
      if (seen.has(block)) throw new Error('BTreeDB5 索引出现环，拒绝写入'); seen.add(block);
      const off = db.blockOffset(block), type = db.blockType(off);
      if (type === 'LL') {
        const cur = new global.ShipWorldLib.BTreeLeafCursor(db, block), n = cur.readInt32();
        for (let i = 0; i < n; i++) { const key = cur.read(db.keySize).slice(); const len = cur.readVarint(); const value = cur.read(len).slice(); out.push({ key, value }); }
      } else if (type === 'II') {
        const n = view(db.bytes).getUint32(off + 3, false), children = [view(db.bytes).getUint32(off + 7, false)];
        let p = off + 11; for (let i = 0; i < n; i++) { children.push(view(db.bytes).getUint32(p + db.keySize, false)); p += db.keySize + 4; }
        for (const child of children) walk(child);
      } else throw new Error(`BTreeDB5 未知 block 类型 ${type} @${block}`);
    }
    walk(db.rootBlock);
    return out;
  }

  // entries: [{key: Uint8Array(keySize), value: Uint8Array}], arbitrary order.
  // Returns a fresh Uint8Array. The source is never mutated.
  function buildBTree(entries, options = {}) {
    const blockSize = options.blockSize || 2048, keySize = options.keySize || 5, name = options.name || 'World4';
    if (!recordsValid(blockSize, keySize)) throw new Error('BTreeDB5 参数无效');
    const list = entries.map((e) => ({ key: e.key, value: e.value }));
    for (const e of list) { if (!(e.key instanceof Uint8Array) || e.key.length !== keySize) throw new Error('BTreeDB5 key 长度不匹配'); if (!(e.value instanceof Uint8Array)) throw new Error('BTreeDB5 value 不是 Uint8Array'); }
    list.sort((a, b) => compareBytes(a.key, b.key));
    for (let i = 1; i < list.length; i++) if (compareBytes(list[i - 1].key, list[i].key) === 0) throw new Error('BTreeDB5 输入存在重复 key');
    if (!list.length) throw new Error('BTreeDB5 不能写入空树（当前 shipworld 至少有 metadata）');

    const blocks = [];
    const alloc = () => { blocks.push(new Uint8Array(blockSize)); return blocks.length - 1; };
    const maxLeafSize = blockSize - 4; // LL magic(2) + count(4) + elements ... must end by blockSize-4(next ptr)
    const groups = []; let cur = [], curSize = 6;
    const entrySize = (e) => keySize + varintSize(e.value.length) + e.value.length;
    for (const e of list) {
      const add = entrySize(e);
      if (cur.length && curSize + add > maxLeafSize) { groups.push(cur); cur = []; curSize = 6; }
      cur.push(e); curSize += add;
    }
    if (cur.length) groups.push(cur);

    // Each leaf is one logical stream: LL + count(u32) + elements, split over LL pages.
    // Pages other than the first start with LL and continue the stream; the final 4 bytes point to next page.
    const leafNodes = [];
    for (const group of groups) {
      const parts = [];
      const count = new Uint8Array(4); wr32(count, 0, group.length);
      parts.push(count);
      for (const e of group) { parts.push(e.key, varintBytes(e.value.length), e.value); }
      const payload = concatU8(parts);
      let pos = 0, first = -1, prev = -1;
      while (pos < payload.length) {
        const b = alloc(), page = blocks[b]; page[0] = 76; page[1] = 76; // 'LL'
        const take = Math.min(payload.length - pos, blockSize - 4 - 2);
        page.set(payload.subarray(pos, pos + take), 2); pos += take;
        if (prev >= 0) wr32(blocks[prev], blockSize - 4, b);
        if (first < 0) first = b;
        if (pos >= payload.length) { wr32(page, blockSize - 4, INVALID_BLOCK); break; }
        prev = b;
      }
      leafNodes.push({ block: first, firstKey: group[0].key, level: 0 });
    }

    // Build index levels. II + level(u8) + count(u32) + beginChild(u32) + [keyBefore(keySize), child(u32)] * count
    const maxChildren = Math.floor((blockSize - 2 - 1 - 4 - 4) / (keySize + 4)) + 1; // matches StarBTreeDatabase::maxIndexPointers
    let children = leafNodes, indexLevel = 0;
    while (children.length > 1) {
      const groupCount = Math.ceil(children.length / maxChildren), per = Math.ceil(children.length / groupCount);
      const next = [];
      for (let start = 0; start < children.length; start += per) {
        const group = children.slice(start, start + per); const b = alloc(), page = blocks[b];
        page[0] = 73; page[1] = 73; // 'II'
        page[2] = indexLevel & 255; wr32(page, 3, group.length - 1); wr32(page, 7, group[0].block);
        let p = 11;
        for (let i = 1; i < group.length; i++) { page.set(group[i].firstKey, p); wr32(page, p + keySize, group[i].block); p += keySize + 4; }
        next.push({ block: b, firstKey: group[0].firstKey, level: indexLevel });
      }
      children = next; indexLevel++;
    }
    const root = children[0];
    const rootBlock = root.block;
    const rootLeaf = blocks[rootBlock][0] === 76; // 'LL'
    const bytes = new Uint8Array(512 + blocks.length * blockSize);
    for (let i = 0; i < blocks.length; i++) bytes.set(blocks[i], 512 + i * blockSize);
    // Header identical in field layout to BTreeDatabase. We write a canonical tree with no free blocks.
    bytes.set(asciiBytes('BTreeDB5'), 0); wr32(bytes, 8, blockSize); bytes.set(asciiBytes(name, 16), 12); wr32(bytes, 28, keySize);
    // Root selector 0 -> root info #1 at byte 33. Also fill #2 identically for safety.
    for (const base of [33, 50]) { wr32(bytes, base, INVALID_BLOCK); wr64(bytes, base + 4, bytes.length); wr32(bytes, base + 12, rootBlock); bytes[base + 16] = rootLeaf ? 1 : 0; }
    bytes[32] = 0; // use root info #1 (same as readRoot at BTreeRootSelectorBit)
    return bytes;
  }

  function recordsValid(blockSize, keySize) { return Number.isInteger(blockSize) && blockSize > 64 && Number.isInteger(keySize) && keySize > 0 && keySize + 10 < blockSize; }

  global.ShipWorldWriter = { collectEntries, buildBTree, varintBytes, varintSize, compareBytes };
})(typeof window !== 'undefined' ? window : globalThis);
