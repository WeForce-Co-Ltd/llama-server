---
name: hw-netlist-check
description: 檢查 EasyEDA 匯出的純文字 Netlist，抓出網路名稱拼字錯誤、單點懸空腳位與電源接地異常。
---
<!-- 2026-12-07 Gemini CLI: EasyEDA Netlist sanity check skill for typo and single-pin net detection -->

# EasyEDA Netlist 網路表檢查流程（Netlist Check）

收到 EasyEDA 匯出的 Netlist 純文字後，依序執行以下檢查並以繁體中文輸出：

1. **網路命名拼字比對（最常見斷路元兇）**：比對所有 Net 名稱，找出高度相似但拼法不同的成對網路（例如 `VCC_3V3` vs `VDD_3V3`、`I2C_SDA` vs `IIC_SDA`、`TXD` vs `TX`）。
2. **單點連接（Single-Pin Net）**：列出整張表中只連到 1 支腳位的異常網路（排除刻意標記 NC 的腳位）。
3. **電源與接地檢查**：確認主要 IC 的 `VCC/VDD` 與 `GND/VSS` 腳皆有正確連接，且不同電源域沒有意外短接。
4. **輸出格式**：以風險等級（`高 / 中 / 低`）表格呈現受影響的 Net 名稱、相關元件腳位與建議動作。
