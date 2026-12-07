---
name: hw-bom-review
description: 審查 EasyEDA 匯出的 BOM 表（.xlsx/.csv），檢查重複料號整併、耐壓功率降額與欄位缺漏。
---
<!-- 2026-12-07 Gemini CLI: EasyEDA BOM audit skill for SMT consolidation and derating checks -->

# EasyEDA BOM 表健檢流程（BOM Review）

收到 EasyEDA 匯出的 BOM（`.xlsx` / `.csv` 或文字表格）後，依序分析並以繁體中文輸出：

1. **SMT 料號整併建議**：找出阻值/容值相同或極相近、但封裝（如 0402 vs 0603）或料號分散的品項，提出可合併清單以減少 SMT 上料站位。
2. **耐壓與功率降額檢查**：標出電容額定耐壓偏低（建議 ≥ 工作電壓 2 倍，或陶瓷電容 DC bias 降額）或電阻封裝功率可能不足的項目。
3. **欄位完整性檢查**：列出缺少封裝（Footprint）、數值（Value）、製造商料號（MPN）或數量異常的列。
4. **輸出格式**：分三張精簡表格呈現（`可整併料號`、`降額風險`、`欄位缺漏`），並附上總品項數與預估可減少的料號數。
