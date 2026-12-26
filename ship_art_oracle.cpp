// OpenStarbound real ImageProcessing oracle (minimal offline CLI).
// Input raw RGBA pixels are in ENGINE order: row-major, row 0 = lower-left.
// Usage: ship_art_oracle base.raw W H directives.txt out.raw [refs.tsv]
// refs.tsv lines: <assetPath>\t<rawfile>\t<W>\t<H>
#include "StarImage.hpp"
#include "StarImageProcessing.hpp"
#include "StarString.hpp"
#include "StarStringView.hpp"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <vector>
#include <stdexcept>

using namespace Star;

static std::vector<unsigned char> readBin(const char* path) {
  FILE* f = fopen(path, "rb");
  if (!f) throw std::runtime_error(std::string("cannot open ") + path);
  fseek(f, 0, SEEK_END);
  long n = ftell(f);
  fseek(f, 0, SEEK_SET);
  std::vector<unsigned char> out((size_t)n);
  if (n && fread(out.data(), 1, (size_t)n, f) != (size_t)n) { fclose(f); throw std::runtime_error("read short"); }
  fclose(f);
  return out;
}

int main(int argc, char** argv) {
  if (argc < 6) { fprintf(stderr, "usage: base.raw W H directives.txt out.raw [refs.tsv]\n"); return 2; }
  try {
    unsigned w = (unsigned)strtoul(argv[2], nullptr, 10), h = (unsigned)strtoul(argv[3], nullptr, 10);
    auto baseBytes = readBin(argv[1]);
    if (baseBytes.size() != (size_t)w * h * 4) { fprintf(stderr, "base raw size mismatch\n"); return 2; }
    Image base(Vec2U(w, h), PixelFormat::RGBA32);
    memcpy(base.data(), baseBytes.data(), baseBytes.size());

    // Load optional reference assets (already frame-cropped and engine-order raw).
    std::map<std::string, Image> refs;
    if (argc >= 7) {
      FILE* tf = fopen(argv[6], "rb");
      if (!tf) throw std::runtime_error("cannot open refs.tsv");
      char line[4096];
      while (fgets(line, sizeof(line), tf)) {
        std::string s(line);
        while (!s.empty() && (s.back() == '\n' || s.back() == '\r')) s.pop_back();
        if (s.empty()) continue;
        std::vector<std::string> cols; size_t p = 0;
        while (true) { auto q = s.find('\t', p); if (q == std::string::npos) { cols.push_back(s.substr(p)); break; } cols.push_back(s.substr(p, q - p)); p = q + 1; }
        if (cols.size() != 4) throw std::runtime_error("bad refs.tsv line");
        unsigned rw = (unsigned)strtoul(cols[2].c_str(), nullptr, 10), rh = (unsigned)strtoul(cols[3].c_str(), nullptr, 10);
        auto bytes = readBin(cols[1].c_str());
        if (bytes.size() != (size_t)rw * rh * 4) throw std::runtime_error("ref raw size mismatch for " + cols[0]);
        Image im(Vec2U(rw, rh), PixelFormat::RGBA32);
        memcpy(im.data(), bytes.data(), bytes.size());
        refs.emplace(cols[0], std::move(im));
      }
      fclose(tf);
    }

    auto dirBytes = readBin(argv[4]);
    std::string dirs(dirBytes.begin(), dirBytes.end());
    auto ops = parseImageOperations(StringView(dirs.data(), dirs.size()));
    fprintf(stderr, "parsed %zu operations, base %ux%u\n", ops.size(), w, h);
    auto result = processImageOperations(ops, std::move(base), [&](String const& name) -> Image const* {
      auto it = refs.find(name.utf8());
      if (it == refs.end()) { fprintf(stderr, "missing oracle reference: %s\n", name.utf8().c_str()); return nullptr; }
      return &it->second;
    });
    unsigned rw = result.width(), rh = result.height();
    FILE* of = fopen(argv[5], "wb");
    if (!of) throw std::runtime_error("cannot write output");
    fwrite(&rw, 4, 1, of); fwrite(&rh, 4, 1, of);
    fwrite(result.data(), 1, (size_t)rw * rh * 4, of);
    fclose(of);
    fprintf(stderr, "wrote %ux%u\n", rw, rh);
    return 0;
  } catch (std::exception const& e) { fprintf(stderr, "ORACLE ERROR: %s\n", e.what()); return 1; }
}
