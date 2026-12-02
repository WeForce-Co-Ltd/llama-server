# llama-server（WeForce 地端 LLM 推理伺服器部署紀錄）

## 專案目的

本 Repo 用於記錄與維護 **WeForce 內部地端 LLM 推理伺服器（`llama-server`）** 在 **5070Ti 主機** 上的部署架構、硬體限制分析、啟動腳本與實測驗證紀錄。

核心目標：
1. **建立穩定、可重現的 OpenAI 相容地端 API**（`http://<HOST_IP>:8080/v1`，啟動腳本預設監聽 `0.0.0.0:8080`，切換至 WeForce 網域後自動適用新 IP），供團隊與開發工具（Coding Agent、CLI 等）在內網呼叫。
2. **最大化 16GB VRAM + 96GB RAM 異質硬體效能**：以 100% VRAM 駐留（`-ngl 99`）確保最高 `tokens/s`，並記錄量化選型、KV Cache 壓縮（`-fa on -ctk q8_0 -ctv q8_0`）與未來長上下文 / MoE offload 的調校依據。
3. **保留部署與排錯脈絡**：完整留存原始規劃、gstack 審查修正項目（例如避開主線 `llama.cpp` 亂碼問題與 CUDA 12.9 runtime 對應）以及各階段實機驗收數據，方便日後維護與遷移。

---

## 目標主機硬體規格（5070Ti）

| 項目 | 實測規格 | 備註 |
|---|---|---|
| **主機 / 系統** | `weforce-System-Product-Name` / Ubuntu 24.04.2 LTS (`6.14.0-34-generic`) | 初始建置 IP 為 `192.168.0.100`，加入 WeForce 網域後依實際配發 IP / Hostname 連線 |
| **GPU** | NVIDIA GeForce RTX 5070 Ti（Blackwell `sm_120`，16,303 MiB GDDR7） | 桌面佔用 ~377 MiB，**可用約 15.1 GiB** |
| **驅動 / CUDA** | Driver `580.95.05`（支援至 CUDA 13.0）/ 本機 Toolkit `CUDA 12.9` | 對應 Unsloth `cuda12-newer` 預編譯版 |
| **CPU** | Intel Core Ultra 7 265K（20 核心，支援 AVX2 / AVX-VNNI） | |
| **系統記憶體** | 96 GB DDR（系統可用 93 GiB + Swap 14 GiB） | 預留給未來 `-ot` MoE offload 或 KV tiering |
| **儲存空間** | 1.8 TB NVMe（`/home` 剩餘 1.7 TB） | 部署根目錄：`~/inkling/` |

---

## 引擎與模型選型

- **推理引擎**：[unslothai/llama.cpp](https://github.com/unslothai/llama.cpp/releases/tag/b12858-mix-86f7dbf)（`app-b12858-mix-86f7dbf-linux-x64-cuda12-newer.tar.gz`）
  - *選用原因*：主線 `llama.cpp` 在 Inkling 2 Mini 的動態 NVFP4 量化格式上可能輸出亂碼；Unsloth 修補版已修正此問題且推理速度最高快 1.9 倍，並直接對應本機 `/usr/local/cuda-12.9/lib64`。
- **主力模型**：[`unsloth/Inkling-2-Mini-GGUF`](https://huggingface.co/unsloth/Inkling-2-Mini-GGUF) — `Inkling-2-Mini-UD-Q3_K_XL.gguf`（**12.70 GiB**）
  - 相較 `UD-Q8_K_XL` 平均 KLD 僅 `0.0174`（Top-1 一致率 `96.3%`）。
  - 可 **100% 載入 VRAM（`-ngl 99`）**，仍保留約 2.4 GiB 供 Flash Attention 與 Q8_0 KV Cache 使用。
  - *備註*：`UD-Q4_K_XL` 實際檔案達 `16.42 GiB`，超過 15.1 GiB 可用 VRAM，故不作預設。

---

## 快速啟動與測試

```bash
# 在 5070Ti 主機上執行（預設監聽 0.0.0.0:8080）
./scripts/start_server.sh
```

### 健康檢查與 API 測試

```bash
# 將 <HOST_IP> 替換為 5070Ti 在 WeForce 網域的實際 IP 或主機名稱
curl http://<HOST_IP>:8080/health

curl http://<HOST_IP>:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "inkling-2-mini",
    "temperature": 1.0,
    "max_tokens": 256,
    "messages": [{"role": "user", "content": "Write a Python one-liner to reverse a string."}]
  }'
```

---

## 重要注意事項（Guardrails）

- **模型切換權限（模式 1：單模型鎖定）**：Port `8080` 僅常駐單一模型，不開放網頁端或 API 端任意熱切換，避免多人共用時互洗 VRAM / KV Cache；切換模型須由管理者透過 SSH 執行（例如 `MODEL_PATH=~/inkling/models/<MODEL>.gguf ./scripts/start_server.sh`）。
- **務必設定 `temperature: 1.0`**：Inkling 2 Mini 針對 `temp=1.0` 最佳化，若呼叫端傳入 `temperature: 0` 或 greedy decoding 容易發生重複迴圈（token loop）。
- **務必開啟 Flash Attention（`-fa on`）**：搭配 `-ctv q8_0` 壓縮 KV Cache 時為必要參數，並確保 32K context 下 VRAM 控制在 14.5 GiB 以內。
- **勿將大型模型權重（`.gguf`）或二進位壓縮檔（`.tar.gz`）提交至本 Repo**。

---

## 文件索引

- [原始部署規劃](docs/original-plan.md)
- [gstack 審查後部署計畫](docs/deployment-plan.md)
- [各階段實機驗證紀錄](docs/verification-log.md)
- [啟動腳本](scripts/start_server.sh)
