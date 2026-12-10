<!--
Code Attribution:
Timestamp: 2026-12-09
Author: Gemini CLI
-->
# WeForce 3D VRM Avatar Web (`weforce-avatar-web`)

輕量級純前端 3D VRM 虛擬助手介面（React + TypeScript + Three.js + `@pixiv/three-vrm`），所有 3D 渲染皆在使用者瀏覽器（WebGL）完成，**0 MB 伺服器顯卡 VRAM 佔用**，可直接串接 [WeForce-Co-Ltd/llama-server](https://github.com/WeForce-Co-Ltd/llama-server) 的 OpenAI 相容串流 API（`Port 8080`）。

## 特色
- **WeForce 品牌上衣**：正面胸口官方向量 Logo（`public/avatar/weforce-logo.svg`）、背面中文「沃福仕／沃福仕股份有限公司」（`src/avatar/shirt-print.ts`），加 `?shirt=plain` 可切回素色上衣。
- **WeForce 全罩式耳機**：綁定 VRM 1.0 標準 `head` 骨架同步擺動，耳罩印有 WeForce 雙紅環標誌（`src/avatar/headphone-accessory.ts`），加 `?headphones=off` 可隱藏。
- **多種檢視模式**：
  - `/?mode=weforce`：左側 3D 角色（支援拖曳 360° 旋轉與即時拖入 `.vrm` 換裝）＋ 右側 `llama-server` 串流聊天視窗。
  - `/?mode=avatar`：純全螢幕 3D 角色（加 `&bg=transparent` 支援透明背景嵌入／OBS）。

## 本機開發與建置
```bash
npm install
npm run build
npx vite preview --host 127.0.0.1 --port 4173
```
開啟 `http://127.0.0.1:4173/?mode=weforce` 並於右上角填入內部 `llama-server` 位址（例如 `http://<5070Ti-IP>:8080`）。

## 模型授權
內附 `public/avatar/VRM1_Constraint_Twist_Sample.vrm`（`v1.0.1`，`(c) 2022 pixiv Inc.`），VRM 1.0 授權標記為 `commercialUsage: corporation`、`modification: allowModificationRedistribution`、`creditNotation: unnecessary`。
