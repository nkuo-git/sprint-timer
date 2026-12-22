# 開發、測試、發佈

給接手維護的人（或 AI 代理）看的實作手冊。規則的精簡版在根目錄的 [AGENTS.md](../AGENTS.md)，設計原理在 [ARCHITECTURE.md](ARCHITECTURE.md)，目前狀態與未完成事項在 [HANDOFF.md](HANDOFF.md)。

## 環境

| 工具 | 版本 | 用在哪 |
|---|---|---|
| Node.js | 22 | 全部（`npm ci`） |
| Java | 21 | Firebase 模擬器（`npm run test:cloud`） |
| Java | 17 ＋ Android SDK | 建置手機與手錶 APK。只在 GitHub Actions 上做 |
| Python 3 ＋ numpy ＋ ffmpeg | | 只有重做口令錄音時（`scripts/voice/make_clips.py`） |
| Playwright（Chromium） | | 只有重新產生 App 圖示（`scripts/render-icons.mjs`）或截畫面預覽時。沒有列在 package.json |

這個專案從頭到尾都在雲端的容器裡開發，從來沒有在任何人的電腦上建置過，也沒有在容器裡建過 APK（容器抓不到 Android SDK）。所以分成兩層：

**在一般的雲端容器就能做（改完一定要跑）**

```bash
npm ci
npx tsc --noEmit      # 型別檢查
npx vitest run        # 單元測試＋合成影格模擬，約 1 分鐘（2026-12-22：252 項通過、2 項略過）
```

略過的 2 項是 `test/realProject.test.ts`，要 Firebase 專案擁有者的憑證才會跑（見 `firebase/README.md`）。

**只在 GitHub Actions 做（`.github/workflows/ci.yml`）**

- `npm run test:cloud`：用 Firebase 模擬器和真的 `firestore.rules` 再跑一次雲端相關測試（容器裡有 Java 21 且連得到網路時也可以自己跑）。
- `wear/` 的 `./gradlew :core:test` 與 `:app:assembleRelease`。
- `npx expo prebuild --platform android` 之後 `./gradlew assembleRelease`。
- 所以 Kotlin／Swift／Gradle／app.json 的修改，要推上分支、看 CI 結果才知道編不編得過。一次完整的 CI 約 10 到 20 分鐘。

iOS 從來沒有建置過：`modules/*/ios` 的 Swift 程式沒有編譯過，`ios-eas.yml` 沒有執行過（缺 Apple Developer 帳號與 `EXPO_TOKEN`）。

## 發佈

**push 到 main ＝ 發佈給使用者。** 沒有另外的發佈步驟，也沒有測試版管道。

1. `main` 每次 push，CI 的 `android-apk` job 建好手機與手錶 APK 後建立 GitHub Release：
   標籤 `build-<run number>`、標題 `v0.N`、檔案固定叫 `sprint-timer.apk` 與 `sprint-timer-wear.apk`、說明是 commit 訊息的第一行。
2. 已安裝的 App（手機與手錶）開啟時查 `releases/latest`，標籤的數字比自己的 versionCode 大就跳更新提示。
   所以標籤格式 `build-N` 和兩個檔名**不能改**，改了舊版 App 就再也更新不到。
3. 顯示版本 `v主.次`：`scripts/next-version.mjs` 讀所有 Release 的標題，取最大的次版號加 1。
   主版號在 `version.json`，**只有 Nick 要求時才改**。
4. PR 用 squash merge，PR 標題會變成 commit 訊息第一行，也就是 Release 說明。
   標題用繁體中文寫「使用者會感覺到什麼改變」，例如「口令改成『各就各位』，到『預備』的等待縮短為 5 秒」。

要注意的地方：

- **只改文件也會發一版**（CI 不分檔案種類）。只改文件、不想發版時，讓合併到 main 的那個 commit 訊息帶 `[skip ci]`
  （GitHub 內建功能，會略過這次 push 的所有 workflow）。squash merge 時把 `[skip ci]` 加在合併訊息裡。
- `android-apk` 的 concurrency group `android-release` 是**所有分支共用**的，而且只保留一個排隊中的工作。
  分支上的 push 可能把 main 正在排隊的發佈建置擠掉。合併前先把分支上多餘的執行取消；合併後確認 main 的那次執行真的跑完、Release 有出來。
- 連續合併好幾個 PR 時，排隊中的建置只會留最後一個：中間那幾次被取消，修改會一起出現在最後那一版，不會各有一個版本號。想要每個 PR 各發一版，就等前一個的 Release 出來再合併下一個。
- 使用者想先試還沒合併的版本：PR 的 CI 會把 APK 放在該次執行的 Artifacts（保留 30 天，要登入 GitHub 下載 zip）。App 內更新只認正式 Release。

### 簽章

- 手機 APK 用 React Native 範本的 `debug.keystore` 簽（`expo prebuild` 產生在 `android/app/debug.keystore`，內容固定、公開）。
  手錶 APK 在 CI 用同一把簽（`-PsigningStore=…`）。`wear/app/debug.keystore` 只是本機單獨建手錶時的預設值。
- 手機和手錶的套件名（`com.nkuo.sprinttimer`）與簽章必須相同，配對連線才通。`scripts/check-apk-pair.mjs` 在發佈前檢查。
- 換簽章金鑰的後果：所有人要移除重裝（紀錄留在雲端的才回得來），Firebase 後台登記的 SHA 指紋與
  `firebase/hosting/.well-known/assetlinks.json` 也要一起換並重新發佈 Hosting，否則登入連結不會直接開 App。
  目前是測試等級的公開金鑰，要上架商店之前一定得換，換之前先跟 Nick 講清楚上面的後果。

## 改程式時一定要知道的事

### 1. worklet：被呼叫的函式要寫在呼叫者上面

相機執行緒跑的是 react-native-worklets Babel plugin 改寫後的程式，每個 `'worklet'` 函式在**定義當下**抓住它用到的函式和常數。
寫在後面的東西會抓到 undefined，手機上一呼叫就丟例外，畫面完全沒反應；Node 測試跑原始碼，測不出來。
v0.14 到 v0.17 整整四版，終點線都鎖不到，就是這個原因。

- 有 worklet 的檔案（`src/core/` 的 lineTracker、multiFinish、finishLine、reaction，`src/camera/` 的 frameClock 和三個相機元件）：新函式、新常數一律加在用到它的函式**上面**。
- `test/workletBuild.test.ts` 會用同一個 plugin 改寫後檢查順序，改完一定要讓它通過。它會自動掃 `src/` 底下所有含 `'worklet'` 的 `.ts` 檔；`.tsx`（相機元件）不在掃描範圍內，那裡的 worklet 要自己看順序。
- `MultiFinishCamera` 的 `onFrame` 有 try/catch，錯誤會顯示在點選終點線畫面最下面的「診斷」那一行。`StartCamera`、`FinishCamera` 還沒有這個保護。

### 2. 影格時間

`frame.timestamp` 在 iOS 是秒、在 Android 是奈秒，Android 的時基還依手機而定。一律經過 `src/camera/frameClock.ts` 換算，不要直接拿來用。

### 3. 兩份要一起改的東西

| 改了這個 | 也要改 |
|---|---|
| 手機的通訊協定 `src/core/protocol.ts` | 手錶的 `wear/core/…/Protocol.kt`（訊息格式必須完全相同；舊版 App 要能忽略新訊息） |
| 口令排程 `src/core/startSequence.ts` | `wear/core/…/StartSequence.kt` |
| 閒置規則 `src/core/idle.ts` | `wear/core/…/Idle.kt` |
| `firestore.rules` | `test/fakeFirebase.ts`（照規則寫的假雲端），而且規則要另外發佈到 Firebase（不會跟著 App 發佈） |
| 手錶與手機的配對訊息 `wear/core/…/PhoneLink.kt` | `modules/watch-link`、`src/update/watch.ts` |
| 口令錄音 `modules/precision-clock/android/src/main/res/raw/*.wav` | `modules/precision-clock/ios/audio/` 的同名檔（`test/voice.test.ts` 會檢查兩邊一樣） |
| 顏色 `src/ui/kit.tsx` 的 `C` | `wear/app/…/Ui.kt` 的 `C`、`docs/DESIGN.md` |

### 4. 相容舊版

使用者的手機和手錶不會同時更新。任何兩機之間的新訊息，舊版要能忽略；新版遇到不回應的舊版要有說明或備用做法
（例：v0.11 以前不會回應自動搜尋，所以保留「手動輸入 IP」）。

### 5. Firestore 規則先發佈，App 後發佈

新功能需要新規則時，先把規則發佈到 Firebase 並用 `test/realProject.test.ts` 驗過，再合併 App 的 PR；順序反了，新版 App 的上傳會被拒絕。

## 做法筆記

### 在瀏覽器預覽畫面

容器裡建不了 App，但非相機的畫面可以用 react-native-web 算出來截圖，對照設計稿檢查版面：

1. 另開一個暫存資料夾（不要放進 repo），裝 `react-native-web`、`react-dom`、`esbuild`（或 vite）。
2. 打包時把 `react-native` 指到 `react-native-web`，`react` 固定成同一份。
3. 把原生的東西換成假的：`react-native-svg`（換成一般的 svg 元素）、`modules/precision-clock`、`modules/lan-info`、
   相機元件（`StartCamera`、`MultiFinishCamera`）、`src/net/link`、`src/storage/fileStorage`、`expo-file-system`、`expo-keep-awake`、`cloud.config.json`。
   要看登入後的畫面時，假造 `AccountContext`、`useVersions`。
4. 用 Playwright 開 390×844 的視窗截圖。要測「過了三分鐘」這種時間流程，用 Playwright 的 `page.clock` 快轉。

這只能檢查版面與文字，相機、聲音、連線都看不到，截圖給 Nick 時要講明是模擬畫面。

### 手錶的純邏輯測試

`wear/core` 是純 Kotlin（沒有 Android 相依），`./gradlew :core:test` 就能跑；但 Gradle 設定階段要連 Google Maven（為了 `wear/app` 的 Android plugin）。
連不到時的替代做法：直接用 Kotlin 編譯器編 `wear/core/src`，classpath 放 kotlin-stdlib、kotlin-test、kotlin-test-junit（2.0.21）、
kotlinx-serialization-core／json-jvm（1.8.0）、junit 4.13.2、hamcrest-core 1.3（都從 Maven Central 下載 jar），再用 `org.junit.runner.JUnitCore` 執行。

### 終點偵測：模擬與重播

- `test/sim.ts`、`test/scene.ts` 是合成影格模擬器：跑者、手晃、線寬（`lineHalfW`）、`post` 鉤子（改光線、加影子、加物體）。
- 改偵測演算法後要掃一遍組合：影格率 30／60／120／240 × 速度 400 到 1700 px/s × 兩個方向 × 線寬 5 到 52 px。
- 用使用者的截圖重播：截圖（例如 1440×3120）上半部是相機畫面、下半部是說明面板。把相機那一塊裁下來、縮成影格寬度 720、轉灰階，餵給 `detectLine`／引擎。
  `ffmpeg -vf "crop=1440:VH:0:0,scale=720:VH/2,pad=720:1280:0:(1280-VH/2)/2,format=gray" -f rawvideo`（VH＝相機畫面在截圖裡的高度）。
  注意：畫面上的標籤會蓋掉它底下那幾列；截圖經過銳化，舊程式在截圖上「找得到」的邊緣，手機上未必找得到。
- **不要把使用者的照片、截圖、錄影 commit 進 repo**（repo 是公開的）。

### 實機問題怎麼查

這個 App 的開發者手上沒有實機，全靠使用者（Nick）回報，所以：

- 回報「點了沒反應、什麼都沒出現」時，先懷疑相機執行緒丟例外（見上面的 worklet），不要先去調演算法門檻。
  之前花了一整天對著截圖調偵測，真正原因是程式在手機上根本沒跑完。
- 請他截圖時包含點選終點線畫面最下面那行灰色的「診斷」：影格大小、點在哪、對比（門檻 `MIN_CONTRAST` = 14）、線寬、看得到的比例、錯誤訊息。
- 畫面上的 fps 標籤是 0、或出現時間基準警告，代表影格時間換算有問題（`frameClock.ts`）。
- 新功能在畫面上留一點「程式實際看到什麼」的線索，比事後猜省事很多。

### 口令錄音

中文口令「各就各位」「預備」是 App 內建的錄音（不是手機的語音合成，因為 Android 的語音合成會忽略 `zh-TW`、用系統預設聲音唸）。
原始檔在 `scripts/voice/source/`（Google 台灣國語合成的女聲），`scripts/voice/make_clips.py` 把它修剪、調音量後輸出成 wav。
要換聲音（男聲、真人錄音）：換掉原始檔、重跑程式、兩個平台的資料夾都要放。英文口令與長跑每公里報時仍用語音合成，聲音在 `src/core/voice.ts` 明確挑選。

### App 圖示

改 `assets/logo/*.svg` 後執行 `node scripts/render-icons.mjs`（需要 Playwright）。手錶圖示是另一個向量檔，要手動同步。

### Firebase

設定、資料結構、發佈規則、從雲端容器管理專案的方法與已知的坑，都在 [`firebase/README.md`](../firebase/README.md)。
