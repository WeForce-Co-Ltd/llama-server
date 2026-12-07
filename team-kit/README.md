# WeForce 內部 AI 團隊套件包（`team-kit`）

<!-- 2026-12-07 Gemini CLI: Team rules, hardware review skills, and local OpenAI-compatible API template for WeForce engineers -->

本目錄提供給 WeForce 硬體、韌體與軟體工程師直接套用的 **AI 規則（Rules）**、**硬體審查技能（Skills）** 與 **地端 5070Ti API 連線範本**。

## 目錄結構

```text
team-kit/
├── README.md
├── config/
│   └── local-openai-env.example   # 指向公司地端 5070Ti API 的環境變數範本
├── rules/
│   └── AGENTS.md                  # 資安紅線、EasyEDA 本地離線規範與審查原則
└── skills/
    ├── hw-sch-review/SKILL.md     # 局部電路圖截圖 Design Review 技能
    ├── hw-bom-review/SKILL.md     # EasyEDA BOM 降額與 SMT 料號整併技能
    └── hw-netlist-check/SKILL.md  # EasyEDA Netlist 拼字與斷路檢查技能
```

## 快速開始

### 1. 在 5070Ti Linux 本機使用（目前過渡期）
- **網頁介面（最簡單，推薦硬體工程師）**：打開瀏覽器連 `http://127.0.0.1:3000/`（Open WebUI），選 `qwen4-35b-a3b`。
- **終端機 / IDE 開發工具**：
  ```bash
  source ~/weforce-ai-kit/config/local-openai-env.example
  ```
  或將工具的 OpenAI Base URL 設為 `http://127.0.0.1:8080/v1`、Model 填 `qwen4-35b-a3b`、API Key 任意填寫（例如 `weforce-local`）。

### 2. 未來開放研發內網後（在個人座位電腦使用）
- 將 `OPENAI_BASE_URL` 改為 `http://<主機IP>:8080/v1`，瀏覽器改連 `http://<主機IP>:3000/`。
- 將 `rules/AGENTS.md` 複製到個人專案根目錄，或將 `skills/` 放入 AI 工具的 skills 目錄即可自動套用。
