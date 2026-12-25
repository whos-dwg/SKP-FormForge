# GitHub 發布內容與操作清單

本文件供維護者設定倉庫、建立 Release 及核對公開附件。首個公開版本為 `v1.7.0` Pre-release，目的地為 [whos-dwg/SKP-FormForge](https://github.com/whos-dwg/SKP-FormForge)，授權為 [MIT](../LICENSE)。

發布採用**乾淨工作樹快照**：僅包含外掛原始碼、測試、打包與驗證腳本、公開文件及示範截圖（案例截圖中的參考照片已遮蔽）；既有本機開發 Git 歷史、內部交接紀錄（`WORK_HANDOFF.md`、`AGENTS.md`）、第三方未授權家具原圖、`outputs/`、`work/` 與大型歷史封存均不納入。

## 倉庫欄位

| 欄位 | 設定值 |
| --- | --- |
| Repository name | `whos-dwg/SKP-FormForge`，Public |
| 顯示名稱／README 標題 | SKP FormForge |
| 主要文件語言 | 繁體中文，附英文簡介 |
| License | MIT；Copyright (c) 2026 whos-dwg |

**About description：**

```text
Visual furniture modeling canvas for SketchUp 2025 — multi-view reference cards, local parametric and mesh editing, proportion calibration, and optional Codex & Tripo3D workflows.
```

**Topics：**

```text
sketchup sketchup-extension 3d-modeling furniture furniture-design cad ruby javascript windows rbz codex tripo3d
```

## Release 欄位

| 欄位 | 設定值 |
| --- | --- |
| Tag | `v1.7.0` |
| Release title | `SKP FormForge v1.7.0 — 參考圖卡片畫布、曲木工坊與 Tripo3D V3 整合` |
| Description | 使用 [docs/releases/v1.7.0.md](releases/v1.7.0.md) |
| Pre-release | 勾選（Windows x64 / SketchUp 2025 未簽署測試版） |

### Release 附件

- `SKP-FormForge-v1.7.0.rbz` — SketchUp 2025 擴充功能安裝包（未簽署）
- `SKP-FormForge-v1.7.0.html` — 零外部相依單頁離線畫布
- `SHA256SUMS.txt` — 上述檔案之 SHA-256 校驗值

## 發布前檢查

- [x] 核對公開倉庫名稱、授權（MIT）與相容性識別說明。
- [x] 掃描乾淨快照內全部檔案，確認無個人路徑、真實 API Key、內部對話連結或未授權二進位檔。
- [x] 於乾淨快照執行 `npm test`、`python scripts/run_tests.py` 與 `python scripts/package.py --formforge`，驗證零失敗且打包產物完整。
- [x] 發布後由 GitHub 實際下載 Release 附件與 tag source ZIP，逐檔核對 SHA-256 與內容一致性。
