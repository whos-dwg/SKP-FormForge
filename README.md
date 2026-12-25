<div align="center">

# SKP FormForge

**在 SketchUp 2025 內運作的視覺化家具建模畫布——多視角參考圖卡片、本機參數與網格編修、輪廓校形，以及選用 Codex 與 Tripo3D 建模工作流。**

Visual furniture modeling canvas for SketchUp 2025 — multi-view reference cards, local parametric and mesh editing, proportion calibration, and optional Codex & Tripo3D workflows.

![Stage: Pre-release](https://img.shields.io/badge/stage-pre--release-d9a441)
![Version: 1.7.0](https://img.shields.io/badge/version-1.7.0-30444c)
![Platform: Windows · SketchUp 2025](https://img.shields.io/badge/platform-Windows%20%C2%B7%20SketchUp%202025-486b99)
[![License: MIT](https://img.shields.io/badge/license-MIT-39816a)](LICENSE)

[下載 v1.7.0](https://github.com/whos-dwg/SKP-FormForge/releases/tag/v1.7.0) · [範例畫面](#showcase) · [快速開始](#quickstart) · [主要工作流](#workflows) · [驗證與限制](docs/VALIDATION.md) · [參與開發](CONTRIBUTING.md)

</div>

SKP FormForge 是一套為 **Windows x64 / SketchUp 2025** 設計的家具建模外掛（附完全離線、零外部相依的單頁 HTML 畫布）。以畫布卡片把參考照片、建模要求、尺寸條件與 3D 模型預覽串在同一工作區，所有版本修改都在畫布留存紀錄，確認後才送進 SketchUp 預覽與接受。

目前版本為 **`v1.7.0` Pre-release**（未簽署測試版 RBZ）。為維持既有本機資料與畫布相容性，SketchUp 擴充功能清單與內部目錄保留 `Autosad FormForge`／`autosad_furniture_studio` 識別名稱。

## 目錄

- [實際操作範例畫面](#showcase)
- [核心功能](#features)
- [快速開始](#quickstart)
- [主要工作流](#workflows)
- [儲存格式與本機資料](#storage)
- [支援範圍與目前限制](#limitations)
- [開發、測試與打包](#development)
- [授權](#license)

<a id="showcase"></a>
## 實際操作範例畫面

以下皆以 `v1.7.0` 開啟實際建模的畫布擷取，呈現多視角參考圖卡片、零件清單、版本紀錄與兩條外部建模路線的結果。案例一、二的參考照片取自 Mohd 網站，因著作權考量未收錄，截圖中以示意卡代替；部分專案與模型名稱為展示而調整。

### 案例一 · 原木 Y 形靠背扶手椅（15 個具名零件 · 550 × 510 × 760 mm）

以正面、斜左、側面三張參考圖卡片與已知外框尺寸建立可分件編輯的木椅模型，左側零件頁逐件列出具名構件（環抱式弧形靠背扶手、一體式 Y 形曲面背板、左右後腳及曲背支柱、前寬後窄弧面座席等），皆可獨立選取、換色或微調尺寸。

![案例一：原木 Y 形靠背扶手椅畫布與 15 個具名零件](docs/assets/case1-wood-chair.png)

### 案例二 · 四星雙輪鋁框會議椅（Codex 分件建模 vs. Tripo3D V3 原生拆件）

同一件四星雙輪鋁框會議椅（三張參考圖），可依需求選擇不同生成路線並在同一個畫布接續整理：

**Codex 結構分件路線** — 產生 64 個具名構件（75,960 個三角面，530 × 545 × 775 mm），細分四星底座支腳、升降立柱、束環、旋轉接頸與腳輪等零件：

![案例二 Codex：四星雙輪鋁框會議椅 64 個具名零件](docs/assets/case2-swivel-chair-codex.png)

**Tripo3D V3 原生拆件路線** — 由 Tripo3D V3 上傳參考圖取得拆件網格（V01），再於本機執行「自動整理」歸槽（V02：25 件・2 槽）。這次生成的模型前後相反，自動整理因輪廓重合度不足而保留原方向，因此以「90°」手動轉正（V04、V05），並把座墊與椅背軟墊併為黑色皮革槽（V06）。每一步都留有版本紀錄：

![案例二 Tripo3D V3：四星雙輪鋁框會議椅整理、轉正、分槽與版本紀錄](docs/assets/case2-swivel-chair-tripo.png)

### 離線內建範例 · 弦月實木休閒椅（零外部依賴、免登入）

不連接任何外部服務時，開啟離線 HTML 或安裝外掛後點選「範例模型」，即可直接操作 19 個具名零件（720 × 750 × 790 mm）的本機預覽、調尺、零件編輯與資產庫功能：

![離線內建範例：弦月實木休閒椅畫布](docs/assets/canvas-sample.png)

<a id="features"></a>
## 核心功能

| 模組 | 說明 |
| --- | --- |
| **畫布與參考圖卡片** | 一張參考圖一張卡片（最多 4 張），支援右鍵新增、貼上／拖入、視角標示（正面、背面、側面、斜視）與卡片縮放，節點位置隨畫布存檔。 |
| **本機範例與參數模型** | 內建「範例模型」與三種本機參數家具（曲木扶手椅、鋼桿圓几、立燈／檯燈），免登入、免付費即可建立與匯入 SketchUp。 |
| **自動整理與品質檢查** | 本機完成四向朝向比對、微小碎片無損併件、四足／滑橇落地校平、材質歸槽建議，以及逐視角輪廓、外框尺寸、接觸與分槽風險檢查。 |
| **結構與定尺／文字定尺** | 支援原廠外框保形定尺、聯動座面與扶手七項尺寸、優先保留支架截面、可坐範圍估算，以及本機限定中文文字定尺語法（例如「座高提高 2 公分，鎖定外框」）。 |
| **修形、減面與照片比對** | 提供保形跨距、局部修形、保留邊界與 UV 的減面、依圖校正寬深，以及多視角紅藍疊圖比對與依照片校正零件。 |
| **曲木工坊與管架編繩** | 支援新增背框橫檔、連續雙側框曲木調整、外露五金表面分離、內建木紋／布紋／編繩材質順紋展開，以及圓管骨架描管、編繩與軟墊整形（盒型墊／枕型墊）。 |
| **選用外部建模整合** | 支援透過本機既有 ChatGPT／Codex CLI 進行圖片建模與多視角校形（總時限 30 分鐘、記錄耗時），或透過使用者自有 API Key 呼叫 Tripo3D V3 原生拆件並支援中斷任務查回。 |
| **SketchUp 原生候選工作流** | 先送入 SketchUp 預覽群組確認尺寸、方向與可編輯分件，再決定「接受模型」或「捨棄候選」；支援另存 SKP 副本、Undo／Redo 與本機家具資產庫。 |

<a id="quickstart"></a>
## 快速開始

### 方式一：安裝至 SketchUp 2025（Windows x64）

1. 前往 [Releases（v1.7.0）](https://github.com/whos-dwg/SKP-FormForge/releases/tag/v1.7.0) 下載 `SKP-FormForge-v1.7.0.rbz`（並可對照 `SHA256SUMS.txt` 驗證雜湊）。
2. 先儲存手邊進行中的 SketchUp 文件；在 SketchUp 2025 開啟 **視窗 → 擴充功能管理員 → 安裝擴充功能**，選擇下載的 `.rbz` 檔案（不必解壓縮）。
3. 重新啟動 SketchUp，開啟空白文件，從 **擴充功能 → Autosad FormForge** 啟動畫布。
4. 點選 **範例模型** → **送到 SketchUp 預覽**，確認群組、19 個零件與 `720 × 750 × 790 mm` 外框後，按 **接受模型**。

### 方式二：零安裝離線試用（Chrome / Edge）

1. 從 [Releases（v1.7.0）](https://github.com/whos-dwg/SKP-FormForge/releases/tag/v1.7.0) 下載單頁離線檔 `SKP-FormForge-v1.7.0.html`。
2. 直接以 Chrome 或 Edge 開啟即可使用範例模型、參數生成、畫布存讀、自動整理、修形減面、結構定尺、曲木工坊與本機資產庫（僅 Codex／Tripo3D 連線與送入 SketchUp 需在 SketchUp 外掛環境內執行）。

<a id="workflows"></a>
## 主要工作流

### 1. 本機編修：自動整理、結構定尺與曲木工坊

- **自動整理**：放妥 1–4 張白底或去背參考圖並標示視角後，按模型下方 **自動整理**，在本機同時預覽朝向校正、碎片併件、四腳／滑橇落地與材質分槽，切換「原模型／整理預覽」確認後才套用為新版本。照片與模型的輪廓重合度不足或各方向相近時會保留原方向，可用預覽右上角的 **90°** 手動轉正。
- **結構與定尺**：可手動指定外框寬深高，勾選「聯動座面與扶手」保護支架截面，或直接使用本機文字定尺（支援 `mm`、`cm`、`m`、公分、公釐，如「總寬 680，座高 420，鎖定總高」）。
- **曲木工坊與管架編繩**：針對曲木椅可新增背框橫檔、調整連續雙側框、分離外露五金並套用順紋材質（樺木、胡桃木、黑梣木、亞麻布、深灰布、炭黑布）；針對管架編繩椅可拆分軟墊、描管、依照片校正骨架、重建編繩與織帶，並將軟墊整形為盒型墊或枕型墊。

### 2. 選用：Codex 圖片建模與多視角校形

- 在 SketchUp 外掛右上角點選 **連接 Codex**，沿用本機已登入的 ChatGPT 帳戶與 Codex CLI（不會寫出憑證、不需另設 API Key，外掛於隔離的本機目錄運作，不改動全域設定）。
- 加入 1–4 張參考圖與已知尺寸後送出建模；單次建模總時限 30 分鐘（連續 5 分鐘無進度自動停止），完成後於「版本」清單記錄實際耗時。
- 一般建模的結果超過 96 個零件時，會在本機合併同色同材質的小零件並列出清單，不重送請求；合在一起的零件不能再單獨編輯。超過 500 件或面數上限時仍會拒絕。（`main` 分支新增，尚未包含在 `v1.7.0` 下載檔。）
- 多視角校形另支援「AI 決策＋自動回修」模式（單次會話最多 5 筆請求），逐輪輸出白模審查與接點檢查。

### 3. 選用：Tripo3D V3 原生拆件

- 按右上角 **設定** 輸入個人 Tripo3D API Key（`tsk_...`），金鑰僅存於本機 SketchUp 偏好設定，**不會寫入 `.autosad.json` 畫布檔**。
- 在「建模方式」選 **雲端 3D 原生拆件（Tripo3D）**，介面串接 `openapi.tripo3d.ai/v3`（預設 `v3.1-20260211 detailed`，上限 5 萬面；未勾選 AI PBR 時送出 `generate_parts: true`）。
- 雲端生成若遇連線中斷，本機於 `%LOCALAPPDATA%/AutosadModelCanvas/tripo-pending.json` 保留恢復紀錄，按 **查回原任務** 即可取回成品而不會重複扣點（Tripo3D 成品依官方政策保留 7 天）。

<a id="storage"></a>
## 儲存格式與本機資料

- **畫布檔案（`.autosad.json`）**：含網格時自動以第 2 版無損壓縮格式儲存（單檔上限 24 MiB，最多保留 40 個歷史版本）。分享畫布前請留意檔案內含參考圖、文字紀錄與歷史版本；API Key 不會寫入畫布。
- **本機資產庫與恢復檔**：SketchUp 環境存於 `%LOCALAPPDATA%/AutosadModelCanvas/`，離線 HTML 存於瀏覽器 IndexedDB，兩者可透過 `.autosad-asset.json` 可攜檔互相匯出入。
- **SketchUp 材質槽**：由外掛套用的內建材質在 SketchUp「材料」面板以 `FF · 名稱` 呈現，可直接逐槽替換或供 V-Ray 等算圖引擎使用。

<a id="limitations"></a>
## 支援範圍與目前限制

- **平台與簽署狀態**：目前僅針對 **Windows x64 + SketchUp 2025** 開發與驗證；提供的 `.rbz` 為未簽署測試版，若 SketchUp 擴充功能載入政策設為嚴格簽署，請保留原政策或先使用離線 HTML 試用。
- **識別名稱相容性**：畫布檔格式代號（`autosad-model-canvas`）、SketchUp 擴充功能註冊名稱（`Autosad FormForge`）、內部資料夾（`autosad_furniture_studio`）與 `%LOCALAPPDATA%/AutosadModelCanvas` 刻意保留，避免既有使用者的設定與資產庫失聯。
- **視覺模型定位**：自動整理、照片比對、輪廓重合率、保形定尺與軟墊整形皆面向視覺與空間配置模型，**不代表結構承重、隱藏接頭、五金公差或製造施工圖精度**。
- **外部服務費用與資料邊界**：點選 Codex 或 Tripo3D 生成時才會上傳使用者選取的參考圖片；費用、配額與服務可用性依各供應商帳戶規則為準。本機範例、參數模型、整理、定尺與曲木工坊全程離線，不外送任何資料。
- **版本相容**：`v1.7.0` 存出的第 2 版網格畫布、多張參考圖卡片與耗時欄位無法以較早版本開啟；舊版畫布則可由 `v1.7.0` 向下相容開啟。

詳細測試範圍、已測與未測項目請參閱 [驗證紀錄](docs/VALIDATION.md) 與 [SketchUp 2025 實機驗收步驟](docs/NATIVE_ACCEPTANCE.md)。

<a id="development"></a>
## 開發、測試與打包

需要 Node.js 22+、Python 3.11+（打包與 Ruby 測試啟動器），以及 Ruby 3.2+（搭配 Minitest，執行 Ruby 測試套件）。瀏覽器端 UI 測試另需 Playwright 與本機 Chrome／Chromium。

```powershell
# 執行 Node 測試套件（含瀏覽器測試；缺少本機私有夾具的案例會自動略過）
npm test

# 執行 Ruby 測試套件（需 ruby 在 PATH，或設定 FURNITURE_STUDIO_RUBY）
python scripts/run_tests.py

# 重新建置未簽署 RBZ、單頁離線 HTML 與原始碼封裝
python scripts/package.py --formforge
```

專案架構說明與開發貢獻方式見 [CONTRIBUTING.md](CONTRIBUTING.md)，安全與私密資料界線見 [SECURITY.md](SECURITY.md)，發布與檢核清單見 [docs/PUBLISHING.md](docs/PUBLISHING.md)。

<a id="license"></a>
## 授權

本專案以 [MIT License](LICENSE) 釋出。Copyright (c) 2026 whos-dwg。
