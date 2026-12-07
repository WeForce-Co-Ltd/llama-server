# WeForce 研發團隊 AI 協作與資安規範（Rules）

<!-- 2026-12-07 Gemini CLI: Standardized AI security and hardware review rules for WeForce engineers -->

## 1. 資安紅線（絕對遵守）
- **禁止外流**：嚴禁將公司原理圖、PCB Layout、BOM、Netlist、機密 Datasheet 或產品原始碼上傳至任何外部雲端 AI 或公開雲端空間。
- **EasyEDA Pro 本地離線模式**：繪製公司專案一律使用 EasyEDA Pro 桌面版「**全離線模式（本地儲存）**」，關閉雲端同步；專案檔（`.epro`）僅存放於公司本機或內網儲存空間。
- **地端推論限定**：所有 AI 輔助審查與程式碼分析統一使用公司地端 5070Ti 伺服器（本機 `http://127.0.0.1:8080/v1` 或內網 `http://<主機IP>:8080/v1`）。

## 2. 硬體審查核心原則
- **AI 為第二雙眼睛，不取代 EDA 規則引擎**：任何 AI Review 報告都必須提醒工程師完成 EasyEDA 內建 **ERC / DRC** 檢查與原廠 Datasheet Pinout 終核。
- **不臆測未知腳位**：若截圖解析度不足或缺乏原廠 Datasheet 依據，必須明確標示「待查 Datasheet 確認」，不得猜測腳位定義。
- **標準化輸出**：所有硬體審查回覆一律以繁體中文輸出，並使用結構化表格區分風險等級（`高 / 中 / 低`）與具體修正動作。

## 3. 長對話與大檔處理規範
- 幾百頁 IC Datasheet PDF 請上傳至 Open WebUI 知識庫（走 RAG 檢索），避免一次整份貼入對話框。
- 系統於 `70%`（45.5K tokens）會提醒、`80%`（52K tokens）會自動壓縮早期對話；若需比對精確數值，請重新提供原始片段或另開新對話。
