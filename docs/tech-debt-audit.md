# 技术债与放置审计（2026-12-27）

> 目的：在不大爆炸重写、不破坏现有回归的前提下，识别真正危险的高耦合点，并逐轮做可验证的小步收敛。数值来自当前工作区文件统计。

## 现状体量

| 文件 | 规模 | 评价 |
|---|---:|---|
| `builtin-resources.js` | 15.5 MB（压缩成 2 行） | 生成产物；不应手改，应保留“生成脚本 → 打包产物”边界 |
| `ship-vanilla-ship-images.js` | 5.5 MB | 生成产物，同上 |
| `ship-object-templates.js` / `object-volumes.js` / `ship-object-art.js` | 数 MB | 原版提取数据；只读查表，避免把逻辑塞进去 |
| `app.js` | 约 3940 行 / 301 KB | dungeon 编辑器单体；DOM、状态、渲染、历史、导出、接线集中，最高拆分优先级 |
| `shipviewer.js` | 约 3070 行 / 265 KB | ship 编辑器单体；entity 编辑、接线、导出、渲染、灯全在一起 |
| `shipworld-edit.js` | 约 500 行 | 二进制写入核心；相对独立，应继续守住“纯数据变换 + 明确返回”边界 |
| `render-lighting.js` / `render-export.js` | 小 | 已抽出的共享层，继续把新能力放这里，不回灌到两个单体 |

## 主要风险

1. **双单体共享全局状态**：`shipviewer.js` 通过 `window` 调 `ShipWorldEdit` / `render-export.js`，dungeon 通过 `DungeonDebug` 暴露测试钩子。优点是脚本无构建直接运行；风险是隐式依赖、重复逻辑与难以静态检查。
2. **生成数据与手写代码混放同目录**：巨大单行 JS 会让全局 grep/编辑器卡顿，也容易误改。应只在必要时重新生成并保留来源说明。
3. **灯光投影曾复制两份**：预览和导出如果各写一套 pose/朝向/遮挡计算，迟早漂移。本轮已合并为 `collectShipLightRecords(project)`，投影只是坐标映射参数。
4. **导出灯光像素处理内存峰值**：大尺寸透明导出叠加灯光需要读取 RGBA。已把原始快照压缩为单通道 Alpha 后释放原 RGBA，仍受现有 48M 像素上限约束；超大图建议低倍率或分块（尚未实现分块合成）。
5. **测试依赖 headless Edge + 固定 fixture 坐标**：能抓真实回归，但少数状态文本断言有竞态；已去掉一处不稳定的状态文案断言，只保留可观察的完成证据。后续新增断言优先检查字节/像素/计数，不检查瞬时提示文案。
6. **`app.js` / `shipviewer.js` 缺模块边界**：不宜一次性重写。优先抽取纯函数（灯光、坐标、导出合成）并用现有回归锁定，再逐步抽 entity/placement 服务。

## 本轮已做的低风险优化

- 新增共享 `StarboundLightPreview.applyToCanvas(canvas, opts)`：透明导出叠加灯光、保持 Alpha 位级一致；dungeon/ship 共用。
- ship 预览/导出灯光收集去重为 `collectShipLightRecords(project)`，避免两套遮挡计算漂移。
- `applyToCanvas`  Alpha 恢复改为 `Uint8Array(w*h)`，释放临时 RGBA 引用，降低大图内存峰值。
- `shipExportEntitiesPass` 的实体 fallback marker 抽成局部 helper，统一坐标中心。

## Object 放置审计追加

- vanilla 目录：ship 模板 2879 / 提取体积 2879 名称 / 0 缺失（大小写归一后）；dungeon 内置 Tileset 覆盖 2879 名称。
- 已修复：复制出的新 ObjectEntity 不再继承源对象接线连接，保留节点槽位数量。
- 仍需实机验证：5412 个展开朝向未逐项在 OSB 生成并加载；未知 Mod 实体、PlantEntity 等其他 TileEntity 占用仍是近似/未覆盖；生物实体无样本目录创建暂缓。

## 后续优先级

1. 保持每次改动只动一个可验证切片，回归必须过。
2. 先抽 `shipviewer.js` 的纯函数：灯光收集已做；下一步可抽实体坐标/汇总，再考虑 DOM 绑定层。
3. dungeon 的 `collectDungeonLights` 与普通绘制/导出继续共用同一几何来源，避免三套坐标。
4. 不在没有实机样本时凭空生成复杂生物持久化模板；等待用户游戏内存档反馈。
