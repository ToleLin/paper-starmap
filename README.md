# 文獻星圖 Paper Starmap

桌面程式（Electron）：輸入一篇論文，從引用關係找出最相近的數十篇論文並畫成圖。
使用方式見 [release/使用說明.md](release/使用說明.md)；安裝檔在 [Releases](../../releases/latest) 下載。

## 重新建置

需要 Node.js 22 以上。所有快取與暫存都留在專案資料夾內（`.cache`、`.tmp`），不會寫到 C 槽。

```
npm install                    # 第一次；Electron 執行檔另外用下一行抓
node node_modules/electron/install.js
npm test                       # 單元測試（資料層、相似度演算法、匯出格式）
npm run build                  # 產生 ./app
npm run e2e                    # 在真正的桌面視窗裡跑完整操作流程（示範資料，不連網）
npm run icons                  # 重畫圖示（build/icon.*）
npm run pack:win               # release/ 內產生 Windows 安裝版與免安裝版
npm run pack:mac               # release/ 內產生 Mac M 系列版（任何作業系統都能跑）
npm run dev                    # 瀏覽器開發模式 http://127.0.0.1:5273/ （加 ?mock=1 用示範資料）
```

`node scripts/try-graph.mjs <DOI 或標題> [論文數]` 可以在命令列直接建一張星圖並印出結果，方便調整演算法。

## 結構

| 路徑 | 內容 |
|---|---|
| `src/core/` | 資料層：OpenAlex 存取（`providers/openalex.js`）、請求佇列與重試（`http.js`）、相似度與選文（`graph/build.js`）、識別碼解析、匯出格式 |
| `src/renderer/` | 介面（Preact + d3-force，SVG 繪圖）、中英文字典、狀態管理、IndexedDB 存檔 |
| `src/electron/` | 主程序（視窗、選單、存檔對話框、`app://` 協定）、preload 橋接、AI 導讀（Claude SDK） |
| `scripts/` | 建置、打包、圖示、端對端測試；`scripts/mac/` 是 Mac 版的重新封裝與驗證 |
| `test/` | 單元測試 |

## 相似度怎麼算

對起點論文蒐集：引用它的論文（最多約 800 篇）、它的參考文獻、引用同一批文獻的「兄弟」論文、以及和它一起被引用的論文，
共約兩千篇。每個候選的分數 = 書目耦合（共用參考文獻，cosine 正規化）+ 共被引（由抽樣的引用者推估，cosine 正規化），
再加一點直接引用的加分。資料庫裡「參考文獻清單幾乎相同、卻沒有任何人一起引用」的論文多半是重複或錯併的紀錄，會被壓低。
另外保留約三成名額給近四年的論文（依它們引用了多少已選論文）。連線取每篇最強的三條，再補上必要的橋接讓整張圖連通。
一張圖約 25 次請求、20 點 OpenAlex 額度。

## Mac 版的作法

electron-builder 不允許在 Windows 上建 macOS 版，一般帳號也沒有建立符號連結的權限，所以 `scripts/mac/repack.mjs`
直接把官方的 `electron-vX-darwin-arm64.zip` 逐項改寫成新的 zip：只改名稱、Info.plist、圖示與 app.asar，
所有執行檔、框架與符號連結原封不動，因此原本的 ad-hoc 簽章仍然有效。`validate.mjs` 再獨立檢查 45 項。
沒有 Apple 開發者簽章與公證，下載後第一次開啟要先 `xattr -cr`。

## 自動建置與發布

每次推送到 main，`.github/workflows/build-and-release.yml` 會：

1. 在 Windows 上打包安裝版與免安裝版，實際啟動、安裝、解除安裝，並對打包後的程式跑完整的端對端測試。
2. 在 GitHub 的 M 系列 Mac 上重做 Mac 版的封裝，實際啟動並跑同一套端對端測試，再做 ad-hoc 簽章。
3. 兩邊都通過才把三個檔案發布到 [Releases 的 latest](../../releases/latest)；有任何一項沒過就不發布。
