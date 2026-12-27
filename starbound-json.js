// Lenient JSON reader for Starbound asset definitions (comments + trailing commas outside strings).
(function (global) {
  'use strict';
  function stripJsonComments(text) {
    text = String(text).replace(/^\uFEFF/, '');
    let out = '', i = 0, n = text.length, inStr = false, esc = false;
    while (i < n) {
      const c = text[i], d = text[i + 1];
      if (inStr) { out += c; if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; i++; continue; }
      if (c === '"') { inStr = true; out += c; i++; continue; }
      if (c === '/' && d === '/') { i += 2; while (i < n && text[i] !== '\n') i++; continue; }
      if (c === '/' && d === '*') { i += 2; while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
      out += c; i++;
    }
    let out2 = '', inS = false, es = false;
    for (let j = 0; j < out.length; j++) {
      const c = out[j];
      if (inS) { out2 += c; if (es) es = false; else if (c === '\\') es = true; else if (c === '"') inS = false; continue; }
      if (c === '"') { inS = true; out2 += c; continue; }
      if (c === ',') { let k = j + 1; while (k < out.length && /\s/.test(out[k])) k++; if (out[k] === '}' || out[k] === ']') continue; }
      out2 += c;
    }
    return out2;
  }
  function parseSbJson(text) { return JSON.parse(stripJsonComments(text)); }
  const api = Object.freeze({ stripJsonComments, parseSbJson });
  global.StarboundJson = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
