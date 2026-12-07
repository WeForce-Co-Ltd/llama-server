---
name: hw-sch-review
description: Review局部硬體電路圖截圖或原理圖說明（電源、介面、保護電路），產出繁體中文風險分級檢查表。
---
<!-- 2026-12-07 Gemini CLI: Schematic Design Review skill for EasyEDA hardware engineers -->

# 硬體局部電路圖審查流程（Schematic Review）

當使用者提供電路圖截圖（EasyEDA 原理圖）或文字描述時，依序執行以下檢查並以繁體中文表格輸出：

1. **電源與去耦**：確認各 IC 電源腳是否具備去耦電容（如 `0.1uF` + 儲能電容）、容值與耐壓是否符合輸入電壓 2 倍降額、電感飽和電流與續流路徑是否合理。
2. **通訊與控制介面**：檢查 I2C（上拉電阻）、UART（TX/RX 交叉方向）、SPI、RS485（終端電阻/偏壓）、USB-C（CC1/CC2 5.1kΩ 下拉）、Reset 與 MCU Strapping Pin 狀態。
3. **保護與極性**：檢查防反接保護、TVS/ESD 擺放位置、MOSFET 體二極體方向、電解電容與 LED 極性。
4. **輸出格式**：
   - 表格欄位：`| 項目 | 風險等級 (高/中/低) | 發現問題 | 具體修正建議 |`
   - 若截圖文字模糊無法辨識，明確列出「需補清晰截圖或原廠 Datasheet 確認」的項目，絕不臆測。
   - 結尾附一句提醒：投板前仍須通過 EasyEDA 內建 ERC/DRC 並核對原廠 Datasheet Pinout。
