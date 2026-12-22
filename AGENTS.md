# AGENTS.md

給在這個 repo 工作的 AI 代理看的規則。先讀完這一頁再動手；細節在 `docs/`。

## 這是什麼

「短跑計時」：用手機做接近正式比賽電子計時的短跑計時 App。成績＝衝線時間−鳴槍時間（含反應時間）。

- 手機 App：React Native ＋ Expo（SDK 58，dev client）、TypeScript。相機逐格處理用 react-native-vision-camera v5 ＋ worklets。
- 自寫原生模組（`modules/`）：`precision-clock`（和相機同時基的時鐘、鳴槍、口令錄音）、`lan-info`（網路介面）、`watch-link`（和手錶的配對連線）。
- 手錶 App：`wear/`，Wear OS 原生（Kotlin ＋ Compose），當雙手機模式的起點機。
- 後台：Firebase（Email 連結登入、Firestore），App 只用 `fetch` 呼叫 REST，沒有 SDK。
- 擁有者與唯一的決定者：Nick。使用者目前就是他和一起跑步的人。安裝檔從 GitHub Release 下載，沒有上架商店。

| 要找什麼 | 看哪裡 |
|---|---|
| 目前做到哪、哪些沒在實機驗證過、Nick 決定過什麼、在等他回什麼 | [docs/HANDOFF.md](docs/HANDOFF.md)（**接手時先讀**） |
| 設計原理、演算法、各模組怎麼運作 | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| 開發、測試、發佈、踩過的坑、各種做法 | [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) |
| 介面設計流程、顏色與元件規範、47 個設計畫面 | [docs/DESIGN.md](docs/DESIGN.md)、`docs/design/` |
| Firebase 設定、資料結構、管理方式 | [firebase/README.md](firebase/README.md) |

## Nick 的規則（一定要遵守）

1. **合併到 main 就是發佈給使用者。** push 到 main 會自動建置並發出新版，手機和手錶上的 App 會跳更新提示。
   所以：在分支上工作、開 PR；**沒有 Nick 明確同意，不要合併、不要直接 push 到 main。**
2. **介面先設計、Nick 確認後才實作。** 任何新畫面或版面變更，先用 canvas 做設計稿（照 `docs/DESIGN.md` 的規範，從最接近的現有畫面改起），
   給 Nick 看過、他說可以才寫程式；合併前附實際畫面的截圖。細節見 `docs/DESIGN.md`「流程」。
3. **版本號**：顯示版本 `v0.N`，每次發佈自動加 1（CI 算的，不用手動改）。小數點前的主版號在 `version.json`，**只有 Nick 要求時才改**。
4. **全部在雲端做**，不要要求使用 Nick 的電腦。原生建置（APK）只在 GitHub Actions 上做。
5. **需要 Email 登入的功能，優先用 Firebase**（現有專案 `sprint-timer-3e0751`）。
6. **成績要包含反應時間**、盡量接近正式比賽的計時方式。不要為了方便改掉這個定義。
7. 和 Nick 溝通用**繁體中文**、白話、先講結論。App 裡的文字也是繁體中文、台灣用語。跟他講時間用台灣時間（UTC+8）。
8. 拿到 Firebase／Google 的管理授權時，只碰 `sprint-timer-3e0751`，不看也不動他帳號下的其他專案。
9. repo 是**公開**的：不要 commit 任何憑證、Nick 的照片／截圖／錄影、Email 地址。

## 指令

```bash
npm ci
npx tsc --noEmit        # 型別檢查
npx vitest run          # 單元測試＋模擬（約 1 分鐘）
npm run test:cloud      # Firebase 模擬器＋真的 firestore.rules（需要 Java 21 與網路；CI 每次都跑）
```

- 每次修改後至少跑前兩個檢查。
- Kotlin（`wear/`、`modules/*/android`）、Swift（`modules/*/ios`）、Gradle、`app.json`／`app.config.js` 的修改，
  在沒有 Android SDK 的容器裡編不了：推上分支，看 GitHub Actions 的結果（`.github/workflows/ci.yml`，約 10 到 20 分鐘）。
- iOS 從來沒有建置過，Swift 程式沒有編譯過。改 Swift 時要特別小心，並在 PR 裡講明沒驗證。
- 沒有 lint 或格式化工具的設定；照周圍程式的寫法（兩格縮排、單引號、註解用繁體中文寫「為什麼」）。

## 發佈與 CI

- `main` 每次 push → CI 建手機與手錶 APK → GitHub Release：標籤 `build-<run number>`、標題 `v0.N`、
  檔名固定 `sprint-timer.apk`／`sprint-timer-wear.apk`。已安裝的 App 靠這個標籤格式和檔名找新版，**兩者都不能改**。
- PR 用 squash merge。PR 標題會成為 Release 說明：用繁體中文寫使用者感覺得到的改變。
- **只改文件也會發一版。** 不想發版時，合併的 commit 訊息加 `[skip ci]`。
- `android-apk` 的 concurrency group 是所有分支共用、只留一個排隊：分支的 push 可能擠掉 main 的發佈建置。
  合併前取消分支上多餘的執行，合併後確認 main 的 Release 真的出來了。
- 合併後告訴 Nick：版本號、改了什麼、請他測什麼、要回報什麼。

## 一定要知道的坑

- **worklet 的順序**：含 `'worklet'` 的檔案裡，被呼叫的函式和它用到的常數必須寫在呼叫者**上面**。
  順序錯了 Node 測試照樣通過，但手機上相機執行緒會丟例外、畫面完全沒反應（v0.14 到 v0.17 就是這樣壞了四版）。
  `test/workletBuild.test.ts` 會檢查 `.ts` 檔，`.tsx` 的相機元件要自己注意。
- **影格時間**：`frame.timestamp` iOS 是秒、Android 是奈秒，一律經過 `src/camera/frameClock.ts`。
- **手機和手錶各有一份**的邏輯要一起改：通訊協定（`src/core/protocol.ts` ↔ `wear/core/…/Protocol.kt`）、
  口令排程、閒置規則、顏色。完整對照表在 `docs/DEVELOPMENT.md`。
- **相容舊版**：使用者的兩支裝置不會同時更新，新的訊息舊版要能忽略。
- **`firestore.rules`** 改了要同步改 `test/fakeFirebase.ts`，而且規則要另外發佈到 Firebase（需要 Nick 授權），並且要**先於** App 發佈。
- **手機與手錶 APK** 的套件名和簽章必須相同（CI 會檢查）；簽章金鑰不要換，換了所有人要重裝、登入連結也會失效。
- **沒有實機**：開發環境碰不到手機和手錶，所有實機行為都靠 Nick 回報。在 PR 和回報裡明確區分「測試通過」和「實機確認過」。
  他回報「沒反應」時先懷疑程式在手機上丟例外，請他截圖包含畫面最下面的「診斷」小字。

## 工作方式

- 一件事一個分支、一個 PR。PR 說明寫：改了什麼、為什麼、怎麼驗證的、哪些部分沒辦法驗證。
- 動手前先看 `docs/HANDOFF.md` 的「等 Nick 回覆」和「實機驗證狀況」，不要把沒驗證過的行為當成事實往上蓋。
- 做完之後更新文件：行為或架構變了改 `docs/ARCHITECTURE.md`；狀態、決定、待驗證事項變了改 `docs/HANDOFF.md`；
  畫面變了改 `docs/DESIGN.md` 與 `docs/design/`。這個 repo 的文件就是專案的記憶，沒有別的地方。
- 需要 Nick 決定的事（改變功能定義、花錢、換帳號或金鑰、不可復原的操作）先問他，給選項和你的建議；其餘的直接做完再回報。
