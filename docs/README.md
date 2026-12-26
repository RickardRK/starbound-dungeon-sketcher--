# Docs index

- [render-parity-audit.md](render-parity-audit.md) — **当前唯一规范**：渲染顺序、ship 可写回的同层顺序、dungeon 生成顺序、等级/player 兼容、已验证/未验证边界。
- [gid-maprange-audit-final.json](gid-maprange-audit-final.json) — 870 张 Arcana 地图 GID 审计最终结果（14 张 warning，详见 `warnMapDetails`）。
- [live-oracle/](live-oracle/) — 少量关键 live 证据：
  - `gic-clean.shipworld` — 桌面未修改 GIC 原档（7,420,416 B，sha prefix `143F005B…`）
  - `gic-original-fresh.png` / `-crop.png` — 原档 fresh load：number8 最前
  - `gic-reorder-neon-front.png` / `-crop.png` — entity sector 重排后：neonhologram 最前
  - `cap.ps1` — OSB 截图工具
- [../README.md](../README.md) — 项目根说明

旧的过程文档（2026-12-25 到 2026-12-27 的审计流水、旧截图、旧 GID 批次日志）已从本目录移除，完整备份：
`G:\osbtest_edge_maprange_\docs-backup-before-cleanup-20261227.zip`
最新测试用的原始/中间 shipworld、日志仍留在 `G:\osbtest_edge_maprange_\`。
