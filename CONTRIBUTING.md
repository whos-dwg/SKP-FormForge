# 參與開發與貢獻指南

歡迎回報問題、提出功能建議或提交 Pull Request。請先閱讀下方環境需求與驗證方式。

## 開發環境需求

- **Node.js 22+**：執行 `tests/test_*.cjs`（使用內建 `node:test`）與瀏覽器介面測試。
- **Playwright + Chrome／Chromium**：瀏覽器端畫布測試會透過 `tests/browser_fixture.cjs` 啟動本機無頭瀏覽器（可設環境變數 `AUTOSAD_CHROME` 指定執行檔路徑）。
- **Ruby 3.2+（含 Minitest）**：執行 `tests/test_*.rb`；可將 `ruby` 加入 `PATH`，或設定環境變數 `FURNITURE_STUDIO_RUBY`。
- **Python 3.11+**：執行 `scripts/run_tests.py` 與 `scripts/package.py`。
- **SketchUp 2025（Windows x64，選用）**：僅實機驗收原生群組、HtmlDialog 與 `.skp` 存檔重開時需要。

## 專案結構

```text
extension/
  autosad_furniture_studio.rb       # SketchUp 外掛註冊進入點
  autosad_furniture_studio/         # Ruby 控制器、Codex / Tripo3D 介面、網格與檔案處理
    ui/                             # 離線／HtmlDialog 共用前端畫布（無打包框架依賴）
      finishes/                     # 內建木紋、布紋、編繩貼圖
scripts/
  package.py                        # 建置未簽署 RBZ、單頁離線 HTML 與原始碼封裝
  run_tests.py                      # 隔離執行全部 Ruby 測試
  native/                           # SketchUp 原生測試與 C API 讀回腳本
tests/
  test_*.cjs                        # Node 幾何、畫布與瀏覽器端測試
  test_*.rb                         # Ruby 控制器、GLB 解析、工作區與雲端介面測試
docs/
  VALIDATION.md                     # 驗證範圍、測試數據與已知限制
  NATIVE_ACCEPTANCE.md              # SketchUp 2025 實機驗收步驟
  PUBLISHING.md                     # GitHub 發布清單與欄位規範
```

## 測試與打包

```powershell
# 1. 安裝瀏覽器測試相依（僅首次）
npm install

# 2. 執行 Node 測試（缺少本機私有夾具的案例會自動 skip）
npm test

# 3. 執行 Ruby 測試
python scripts/run_tests.py

# 4. 打包 RBZ 與單頁離線 HTML（輸出至 outputs/formforge/）
python scripts/package.py --formforge
```

## 開發原則

1. **相容性優先**：請勿任意更動 `autosad-model-canvas` 檔案格式代號、`%LOCALAPPDATA%/AutosadModelCanvas` 資料夾名稱或 `autosad_furniture_studio` 模組路徑，以免既有使用者設定與資產庫失聯。
2. **演算法保持通用**：幾何處理、自動整理、定尺與曲木工坊不得寫入特定品牌或特定家具的座標特例；條件不足時應清楚拒絕並說明原因。
3. **保護使用者文件與隱私**：請勿在程式碼、測試或範例提交任何 API Key、個人路徑、客戶圖片或未授權素材。
4. **分層說明驗證結果**：PR 請如實區分 Node／Ruby 自動化測試、離線 HTML 操作與 SketchUp 2025 實機重開結果。
