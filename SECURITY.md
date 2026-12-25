# 安全政策與資料邊界（Security Policy）

## 資料與憑證處理原則

- **Tripo3D API Key**：僅儲存於使用者本機 SketchUp 偏好設定，**絕不寫入** `.autosad.json` 畫布檔、可攜資產檔（`.autosad-asset.json`）或錯誤紀錄。
- **Codex 整合**：沿用使用者本機既有 ChatGPT／Codex CLI 登入環境，外掛不讀取、複製或外傳登入憑證。
- **離線與外部傳輸邊界**：
  - 範例模型、參數生成、自動整理、結構定尺、修形減面、曲木工坊與資產庫全程在本機執行，不發出任何網路請求（前端 CSP 亦限制離線資源載入）。
  - 僅在使用者明確觸發 Codex 或 Tripo3D 建模／校形時，才會將使用者選取的圖片與提示送往對應服務。
- **工作區安全上限**：前端與 Ruby 端共同限制畫布檔案大小（24 MiB）、版本數（40）、零件數（96）、頂點與面數及網格解壓縮上限，以防惡意或損毀的 JSON 造成記憶體耗盡。

## 回報安全問題

若發現安全性漏洞、任意路徑寫入、憑證外洩風險或輸入驗證繞過問題，**請勿直接公開於一般 Issue**。

- 請透過 GitHub 儲存庫的 [Security Advisories](https://github.com/whos-dwg/SKP-FormForge/security/advisories/new)（若已啟用私人回報）提交，或先建立不含敏感細節的 Issue 請求維護者聯繫方式。
- 回報時請附上影響版本、重現步驟與預期／實際行為，勿附帶真實 API Key 或客戶圖片。
