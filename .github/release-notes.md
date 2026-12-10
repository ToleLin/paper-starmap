輸入一篇論文，從引用關係找出最相近的數十篇論文並畫成一張可以探索的圖。
這裡永遠是 `main` 分支最新一次通過測試的版本。

| 檔案 | 用途 |
|---|---|
| `PaperStarmap-…-win-x64-setup.exe` | Windows 安裝版：可選安裝資料夾，不需要系統管理員權限 |
| `PaperStarmap-…-win-x64-portable.exe` | Windows 免安裝版：資料存在 exe 旁邊；每次啟動要先自我解壓縮 10–30 秒 |
| `PaperStarmap-…-mac-arm64.zip` | Mac M 系列（Apple silicon）版 |
| `PaperStarmap-guide-zh-TW.md` | 使用說明 |

這些檔案沒有購買數位簽章，也沒有經過 Apple 公證：

- **Windows**：第一次執行若出現 SmartScreen 警告，按「其他資訊」→「仍要執行」。
- **Mac**：解壓縮後把 `Paper Starmap.app` 拖到「應用程式」。第一次開啟若被擋下，在「終端機」執行
  `xattr -cr "/Applications/Paper Starmap.app"` 後再開一次。

每次發布之前，GitHub 都會在 Windows 與 Apple M 系列機器上實際啟動程式，並跑完整的操作流程測試；有任何一項沒過就不會發布。
