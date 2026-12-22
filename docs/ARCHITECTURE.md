# 短跑計時 App：架構與計畫

> 文中的「設計稿 N」是 [DESIGN.md](DESIGN.md) 對照表裡的畫面編號。目前進度與待辦在 [HANDOFF.md](HANDOFF.md)。

## 目標
用手機做出接近正式比賽電子計時（FAT）的短跑計時：**成績 = 衝線時間 − 鳴槍時間**，包含反應時間。
iOS 與 Android 都要支援，並提供兩種模式。

## 技術選型
| 項目 | 選擇 | 原因 |
|---|---|---|
| 框架 | React Native + Expo（SDK 58，dev client） | 一份程式碼兩個平台；Expo 可在雲端建置 iOS/Android |
| 相機 | react-native-vision-camera v5 + worklets | 支援指定 fps（120/240）、逐格在原生執行緒處理、每格有硬體時間戳 |
| 時鐘 / 槍聲 | 自寫原生模組 `modules/precision-clock`（Swift / Kotlin） | 需要和相機**同一個時基**的時鐘，以及能回報「槍聲實際從喇叭發出時間」的播放 |
| 兩機通訊 | 區網 UDP（react-native-udp） | 見下方「為什麼不用藍牙」 |
| 口令 | 內建錄音（台灣國語）＋ expo-speech | 中文「各就各位／預備」播 App 內建的錄音（`modules/precision-clock` 的 `playCommand`，手機和手錶同一份），每支裝置聽起來都一樣；英文或錄音放不出來時用系統語音合成。時間不需精準，只有槍聲需要 |

## 時間基準（最關鍵的設計）
所有時間都用同一個單調時鐘（秒，float64）：
- iOS：host time（mach_absolute_time）。AVCapture 影格時間戳、AVAudioTime 都是這個時基。
- Android：`elapsedRealtimeNanos`（CLOCK_BOOTTIME）。相機 `SENSOR_INFO_TIMESTAMP_SOURCE = REALTIME` 時影格時間戳就是它；
  AudioTrack 時間戳是 CLOCK_MONOTONIC，原生端會換算。
- App 會顯示「影格時間 vs 現在時間」的差，若不在 0–300ms 內就警告該手機不可信（少數 Android 相機時間來源是 UNKNOWN）。

## 雙手機模式（最準）
```
起跑手機 A（時鐘 server）                 終點手機 B（client）
  ├ 語音：各就各位 → 預備                     ├ 每 8 秒 NTP 式同步（40 次 ping，取 rtt 最小 20% 的中位數）
  ├ 原生排程鳴槍 → 回報實際發聲時間 tGun ──► ├ 收到 tGun（A 時鐘）→ 換算成 B 時鐘
  ├ （選用）相機偵測起動 → 反應時間/搶跑 ──► ├ 240fps 相機偵測軀幹衝線 → tCross（B 時鐘）
  └ 顯示成績                    ◄───────── └ 成績 = tCross − tGun(B)
```
- 時鐘同步：offset = ((t1−t0)+(t2−t3))/2，誤差上限 rtt/2。只取 rtt 最小的樣本，Wi-Fi 下約 0.5–1ms。
- 漂移：手機振盪器 ±10–50ppm，10 分鐘可差 30ms。所以**持續同步**並用加權回歸估計 skew。
- 傳輸延遲不影響成績（傳的是時間戳，不是「現在」訊號）。UDP 掉包用重送 + raceId 去重。
- 反應時間：A 相機在「預備」後先取 0.6 秒當靜止基準，之後畫面變化超過門檻即判定起動；
  扣掉喇叭到跑者的聲音時間。低於 0.100s 判搶跑。**注意：** 正式比賽用起跑器力感測，相機看到動作會較晚（估 20–50ms），所以反應時間標示為參考值；**總成績不受影響**。

### 為什麼不用藍牙
原先討論用藍牙同步。實作時改為區網 UDP（同一 Wi-Fi，或一支手機開熱點）：
1. 跨平台 BLE 需要一支手機當「周邊（peripheral）」，React Native 生態對 iOS+Android peripheral 支援很差。
2. 同步精度取決於來回延遲的最小值與穩定度，Wi-Fi（~3ms）比 BLE 連線間隔（7.5–30ms）好。
3. 100 公尺距離 BLE 也不穩，熱點通常較好。之後若需要，可加 BLE 作為備援傳輸（協定已抽象成 `Msg`）。

## 單手機模式
手機放終點，自己發令並偵測衝線，時間都在同一支手機，不需同步。
- **槍聲（預設）**：成績 = tCross − tGun − 距離/音速（20°C 時 100m 扣 0.291s，可輸入氣溫）。
  ⚠ 手機喇叭在 100m 外可能聽不清楚，可接**有線**喇叭（藍牙喇叭有 100–200ms 不固定延遲，不可用）。
- **閃光（選用）**：手電筒閃一下。光速可忽略，但：手電筒點亮延遲未校正（約數十 ms）、
  視覺反應比聽覺慢 30–50ms、手機背面要朝向起點跑者才看得到（與側拍終點線的擺法衝突）。所以只當備用。

## 衝線偵測（photo-finish 式）
1. 使用者在畫面上設定終點線（紅線）與「軀幹高度帶」（肩到腰），把頭、手、腳排除——規則以軀幹為準。
2. 跑道淨空時學習背景 15 格，之後只分析終點線左右的窄帶。
3. 每一欄算「佔有率」（軀幹帶中與背景差異大的像素比例）。手臂細、佔有率低；軀幹寬、佔有率高，且需連續 ≥6 欄。
4. 每格得到軀幹前緣位置 s（px，終點線 = 0）。s 由負轉正時，用前後 2 格做線性回歸解 s = 0 → **次影格精度**。
5. 模擬測試：240fps 誤差 < 0.83ms、120fps < 1.7ms、60fps < 3.3ms（含雜訊、部分覆蓋像素、手臂在軀幹前）。

### 擺放建議
- 手機架在終點線延長線上、跑道外側，鏡頭垂直對著跑道（側拍），用腳架固定。
- 鎖定曝光/對焦（快速移動時自動曝光會讓背景亮度跳動）。
- 240fps 在 iPhone 後鏡頭普遍支援；**Android 很多機型對「逐格處理」最多只給 60 或 120fps**（240fps 常只限錄影），內插後 60fps 仍有約 ±3ms。

## 預估誤差（雙手機，iPhone 240fps）
| 來源 | 誤差 |
|---|---|
| 時鐘同步 | ±0.5–1ms |
| 衝線內插 | ±0.5–1ms |
| 槍聲發聲時間（iOS 排程 + 系統回報輸出延遲） | ±1–5ms，未校正 |
| rolling shutter（列掃描延遲） | 0–4ms，固定偏差，可校正 |
| **合計** | 約 ±5ms 內，足以判讀到 0.01s |

## 程式結構
```
src/core/          純 TypeScript 演算法（有單元測試，可在 frame processor 執行緒跑）
  clockSync.ts     NTP 式同步 + 漂移模型
  finishLine.ts    衝線偵測與次影格內插
  reaction.ts      起跑動作偵測 / 反應時間
  startSequence.ts 口令排程（預備→鳴槍隨機 1.6–2.6s）
  physics.ts       音速、聲音延遲、正式成績進位
  result.ts        兩種模式的成績計算
  protocol.ts      兩機訊息格式
modules/precision-clock/  原生模組：now()、prepareAudio()、playGunAt()、cameraTimestampSource()
src/camera/        FinishCamera（衝線）、StartCamera（反應時間）
src/net/link.ts    UDP 連線與同步回合
src/screens/       首頁、起跑手機、終點手機、單手機
test/              Vitest 單元測試（含合成影格模擬器）
```

## 雲端建置
- GitHub Actions（`.github/workflows/ci.yml`）：每次 push 跑型別檢查 + 單元測試，並建置手機與手錶的 Android APK；push 到 main 會自動發佈成 GitHub Release（細節見 [DEVELOPMENT.md](DEVELOPMENT.md)「發佈」）。
- iOS：`ios-eas.yml` 透過 Expo EAS 在雲端 macOS 建置。需要 Apple Developer 帳號（US$99/年）與 Expo 帳號（免費）。

## 待實機驗證 / 下一步
1. 在實機確認相機時間戳與 PrecisionClock 同時基（App 內有警告顯示）。
2. 量測槍聲實際延遲：用另一支手機錄音或高速攝影對照，必要時加校正值。
3. 調整衝線偵測門檻（光線、衣服顏色、陰影）；加入衝線瞬間的截圖供人工確認（像真的 photo-finish 影像）。
4. 閃光模式：用相機偵測手電筒亮起的影格來取得精確閃光時間。
5. 多跑道 / 多人、成績紀錄與匯出。

## 手持＋多人終點（multi-finish）
給沒有腳架、多位跑者同時計時用。程式在 `src/core/lineTracker.ts`、`src/core/multiFinish.ts`。

1. **點一下辨識終點線**：在點擊處附近找「比兩側都亮的細長條」（白線在深色跑道上），沿線往上下延伸並擬合成直線（允許傾斜）。
   線寬會自動判斷：每個尺度（線寬最多約為尺度的 2 倍）都沿線延伸看看，取跟得最遠的那個；
   線寬上限約為影格寬度的 16%（實測：拿白色毛巾當終點線、在畫面上佔寬度 1/8 也要鎖得到）。
   尺度不會比量到的線寬大太多；線的範圍只取「對得上直線、連續最長的一段」（繩子彎掉的那一截不算）。
   線寬約 8px 以上時會量各列的實際線寬：線被身體邊緣蓋住一截時，看得到的部分的中心會偏向另一邊，
   這種列不拿來定位（否則線會「躲著」跑者，慢慢走過去的人會被當成憑空出現）。
2. **每格追蹤**：在上一格位置附近重新找線。跑者遮住線時只用露出來的部分（斜率沿用舊的）。
   整條被遮住時，改看背景（取樣範圍最上面、高過跑者頭頂的兩列）往左右移了多少，線就跟著移多少；背景沒有特徵才照原本速度外推。
   兩腿之間露出的跑道也「比兩側亮」，所以另外檢查亮度是否達到線本身的亮度、線寬是否正常。
3. **穩定取樣**：每格沿著線取一小塊影像（列 = 沿線位置，欄 = 線左右位移），左右手晃已被追線抵銷；
   上下手晃用線兩側的直向亮度輪廓（分道線）比對補償，比對前先扣掉整體亮度差（曝光變了也對得上）。
   取樣寬度依影格率決定：30fps 時跑者一格移動上百 px，範圍放寬到畫面寬的 ±35%，才看得到過線前後的身體前緣。
4. **背景與前景**：待命前學 0.4 秒，記每個取樣點亮度的最小/最大值；超出範圍的是前景。
   背景會變：同一點連續 1.6 秒都是前景就併入背景（影子、放在線旁的東西、站著不動的人）；
   整個範圍九成以上都是前景超過 0.4 秒就整個重學（光線、曝光突然改變）。
5. **終點攝影條**：每格把線上那一欄存起來，橫軸 = 時間，和正式比賽的 photo-finish 影像一樣。
6. **跑者與時間**：線上的前景在「時間 × 位置」連成一塊 = 一位跑者。每列用前後格的身體前緣位置內插出通過時間，
   取軀幹高度帶（身高 15%–50%）的第 25 百分位數，避開伸在前面的手臂。
   方向每位跑者各自判斷（哪一側有「正在靠近線、下一格到線上」的列比較多）；兩側都沒有的不是跑者，是線上憑空出現的前景（光線變化），不算。
   影格率低時，手臂、頭這些窄的部位可能一格就從線的一側到另一側，沒有剛好壓在線上，這種列也算通過。
7. **人工修正**：自動結果是建議值。介面可在終點攝影條上拖曳標記、或補上被擋住的跑者（`FinishSession`）。

模擬結果（360×640、手晃 ±4px、含伸在前面的手臂）：深色/灰色衣服 240fps ≤ 0.8ms、60fps ≤ 1.5ms；白衣服（和白線同色）≤ 3.3ms。
30fps（多數 Android 手機實際拿得到的影格率）≤ 6ms；慢慢走過去、待命後曝光或光線改變也都只算一位、誤差相同。
實機會比較差，預估手持 ±5–10ms（30fps 再加上快門時間造成的模糊）。

### 影格時間
`frame.timestamp` 在 iOS 是秒，在 Android 是**奈秒**，而且 Android 的時基依手機而定：有些和 `PrecisionClock.now()` 相同（elapsedRealtime），
有些是 CLOCK_MONOTONIC（少了手機休眠的時間，可能差好幾個小時）。`src/camera/frameClock.ts` 統一換成 `PrecisionClock` 時基的秒：
單位依大小判斷；時基用「影格送到 JS 時的 now() − 影格時間」判斷是哪一種（`FrameClock`）。兩種都對不上的手機只能估計，畫面會顯示時間基準警告。
v0.11 以前沒有做這個換算，Android 上終點相機的每位跑者都會被「在線上超過 1.5 秒」的規則丟掉（奈秒當成秒），起點相機也量不到反應時間。

### 拍攝引導（設計稿 39–42）
第一次實測時跑過終點卻沒被抓到，使用者不知道原因，所以把「怎麼拍」和「為什麼沒抓到」放進畫面：
- 判斷邏輯在 `src/finish/guide.ts`（純函式，有測試），畫面元件在 `src/ui/ShootGuide.tsx`。
- 點選終點線（40）：`aimGuide(line, tapMissed)` 算出狀態與四項檢查（已鎖定、線是直的、線在影格寬度 25–75% 之間、線上沒有東西擋住）。
  引擎的 `line` 事件多了 `visible`（這一格線看得到的比例）；點了卻找不到亮線時引擎送 `found: false`，畫面會說「這裡找不到終點線」。
  相機畫面上的虛線範圍就是影格的 25–75%。相機時間只能估計的手機改成黃色提醒（以前是紅字「結果不可信」）。
- 診斷小字（40 最下面一行）：`aimDiagText()`。顯示影格大小、有沒有收到點擊、點在哪、那裡的亮線對比（門檻 `MIN_CONTRAST`）、鎖定的線寬與看得到的比例。
  資料來自 `line` 事件的 `diag`。使用者回報「鎖不到」時通常只有一張截圖，靠這一行看出程式實際看到什麼。
  相機執行緒上的辨識程式丟例外時（`MultiFinishCamera` 的 `onError`），或點擊送出去了卻沒有回應時，也顯示在這一行。
- 怎麼拍說明（39）：第一次進到點選終點線時自動出現一次（記在 `guide-prefs.json`），之後按右上角「?」。
- 沒抓到人（41）：引擎多了兩種事件，`lineLost`（待命中整條線找不到超過 0.3 秒的時段）和 `rejected`
  （線上有東西但沒算成跑者：`stayed` 停超過 1.5 秒、`appeared` 不是從旁邊移動過來）。`FinishSession.diagnostics(startAt)`
  彙整起跑後的部分，`noRunnerReport()` 挑出最可能的原因（線不見 ≥1 秒 → 停太久 → 沒有東西通過）。
- 起跑手機（42）：相機預覽改成直式大畫面，口令狀態疊在下緣；`ShakeMeter` 用待命時畫面變化量的中位數判斷手機有沒有放穩（門檻還沒在實機上校正）。

### 已知限制
- 手機要**直拿**，而且仍然要站在終點線的延長線上：偏離延長線時，不同跑道的跑者會有視差誤差，手持無法消除。
- 側拍時相鄰跑道的跑者會互相遮擋。兩人相差不到約 0.06 秒且在畫面上重疊時會被當成一人，需要手動補標記。
  把手機舉高（或站高一點）可以大幅改善。
- 終點線要是「深色地面上的亮線」，在畫面上的寬度不超過螢幕寬度的六分之一左右。沒有畫線的場地暫不支援。
- 門檻值（對比、前景亮度差）只在模擬裡調過，需要實測調整。
- 跑者離手機太近（1 公尺多）而且影格率只有 30fps 時，身體一格就橫越大半個畫面，時間只能估到約半格（±15ms）。
- 待命後光線改變的那 1–2 秒內通過的跑者可能抓不到。

## 手錶版起點機（Wear OS）
Wear OS 手錶可以取代雙手機模式的「起跑手機 A」：喊口令、鳴槍、記下槍聲時刻，並當時鐘 server。終點手機 App 完全不用改：在「附近的起點裝置」清單點這支手錶就連上（見最後一節「自動搜尋附近裝置」），也可以手動輸入手錶的 IP。
程式在 `wear/`，是和手機 App 分開的原生專案（Kotlin + Compose），可以獨立使用。套件名和簽章金鑰都和手機 App 相同（`com.nkuo.sprinttimer`），
這樣配對手機上的 App 才能和它互通（見下面「從手機更新手錶」）。v0.8 以前的手錶版套件名是 `com.nkuo.sprinttimer.wear`，是另一個 App，要移除後重裝。

```
wear/core/   純 Kotlin，有單元測試
  Protocol.kt        和 src/core/protocol.ts 相同的 UDP JSON 訊息
  StartServer.kt     UDP：回 pong（時鐘 server）、記住終點位址、重送
  RaceController.kt  一趟的流程：倒數 → 各就各位 → 預備 → 鳴槍 → 等成績
  StartSequence.kt   口令排程（同 src/core/startSequence.ts）
  Nav.kt             該顯示哪個畫面、往右滑回到哪裡（首頁 → 起點機 → 口令 → 成績；設定；更新）
wear/app/    手錶 App
  WifiLink.kt        要求系統打開 Wi-Fi，並把 UDP socket 綁在 Wi-Fi 上
  WatchGun.kt        鳴槍（共用手機的 GunPlayer）
  Speech.kt          語音口令（中文播內建錄音；英文用系統語音合成，沒有該語言時改用提示音）
  Updater.kt         App 內更新：查最新 Release、下載、交給系統安裝
  PhoneLinkService.kt 接配對手機 App 的要求：回報版本、接收手機傳來的新版並安裝
  Ui.kt              畫面（設計稿：docs/design/ 的畫面 10–15、26、32–34、38、47）
modules/precision-clock/android/.../shared/GunPlayer.kt   手機和手錶共用的鳴槍與發聲時刻量測
```

- **連線**：手錶平常靠藍牙走配對手機上網，Wi-Fi 是關的。App 向系統要求 Wi-Fi 網路（`requestNetwork(TRANSPORT_WIFI)`），
  系統才會連上已儲存的 Wi-Fi 或熱點；UDP socket 要綁在這個網路上，否則封包會走藍牙代理，到不了終點手機。
  不透過配對手機、不用藍牙：終點在 100 公尺外，藍牙到不了；而且這樣終點手機是 iPhone 或 Android 都可以。
- **鳴槍時刻**：和手機同一份程式，用 `AudioTrack.getTimestamp()` 量測槍聲第一個樣本實際輸出的時刻。
  強制從手錶本身的喇叭出聲（`setPreferredDevice`）：藍牙耳機／喇叭有不固定的延遲，量到的時間不可信。
- **斷線補送**：手錶 Wi-Fi 天線比手機弱，鳴槍當下可能剛好斷線。鳴槍時間每秒重送一次直到收到成績（最長 10 分鐘），
  終點用 raceId 去重。按了「不等了」之後成績才到，仍會顯示。
- **音量**：手錶喇叭小聲，發令時自動把媒體音量開到最大，離開 App 時還原。
- **App 內更新**：和手機同一套規則（Release 標籤 `build-N` 比大小），下載同一個 Release 裡的 `sprint-timer-wear.apk`，
  用 `PackageInstaller` 交給系統安裝。Android 12 以上，App 更新自己且宣告 `UPDATE_PACKAGES_WITHOUT_USER_ACTION` 時系統可以不跳確認；
  否則會要求確認。有些手錶沒有確認畫面，這時會顯示「更新失敗」，要改用手機的安裝工具。第一次安裝一定要用安裝工具。
- **從手機更新手錶**（設計稿 24–26）：手機 App 的帳號頁顯示手機與手錶各自的目前版本、最新版本，並可以把新版傳到手錶安裝。
  走 Wear OS 的配對連線（Data Layer，藍牙），不用同一個 Wi-Fi、手錶 App 不用開著；和計時用的區網 UDP 無關。
  - 手機端：`modules/watch-link`（原生模組：用能力名稱 `sprint_timer_watch` 找到有裝 App 的手錶、問版本、開檔案通道傳安裝檔）、
    `src/update/watch.ts`（流程：下載 → 傳送 → 等手錶回報新版本）、`versionView.ts`（畫面文字）、`useVersions.ts`、`VersionSection.tsx`。
  - 手錶端：`wear/core/PhoneLink.kt`（路徑與訊息格式，兩邊必須相同）、`wear/app/PhoneLinkService.kt`。
    檔案由系統直接寫進手錶 App 的快取，收完後檢查（大小、是這個 App、比現在新）再用 `PackageInstaller` 安裝。
  - 成功與否以「手錶回報的版本變成新版」為準（安裝成功時手錶 App 會被系統關掉）；手錶只在失敗或需要確認時主動回報。
  - 前提：手機和手錶的安裝檔套件名、簽章都相同。CI 用手機 App 的金鑰簽手錶版，並在發佈前用 `scripts/check-apk-pair.mjs` 檢查。
- **首頁與設定**（設計稿 32–34）：打開 App 先到首頁，「起點機」進上面的流程，「設定」進設定頁（待命畫面也進得去）。
  設定頁是上下兩頁：口令語言與倒數秒數；往下捲（或轉錶冠）是手錶 App 的版本、build 編號、是不是最新版。
  「檢查更新」會重查一次，有新版按「更新」直接接到 App 內更新的下載畫面；有新版時首頁的「設定」會亮藍點。
- **沒有的功能**：手錶沒有相機，所以沒有反應時間與搶跑判定。
- **Apple Watch**：未做。需要 Apple Developer 帳號才能裝到手錶；而且 watchOS 只允許音訊串流類 App 使用底層網路（UDP），
  一般 App 只能透過配對的 iPhone 中轉（WatchConnectivity），延遲大又不穩，不適合做時鐘同步。

### 待實機驗證
- 手錶喇叭在起跑線旁聽不聽得清楚；鳴槍時刻的量測在手錶上準不準（和手機一樣，用錄音或高速攝影對照）。
- 手錶連終點手機熱點的距離；螢幕關閉（蓋住錶面）時同步是否持續。
- 內建的中文口令錄音在手錶喇叭上清不清楚；手錶上有沒有英文語音（沒有時會改用提示音）。
- App 內更新在實體手錶上裝不裝得起來（不同廠牌、不同 Wear OS 版本可能不一樣）。
- 從手機更新手錶：配對連線在實體手錶上找不找得到 App、藍牙傳 17 MB 要多久、背景收到檔案後能不能自己安裝。

## 帳號、雲端紀錄、標記跑者

不登入也能計時；登入後成績同步到雲端（Firebase，設定與登入流程見 `firebase/README.md`）。

- `src/cloud/client.ts`：只用 `fetch` 的 Firebase 用戶端。Email 連結登入（`requestLink` → 使用者點信裡的連結 → `signInWithLink`）、憑證自動換新、Firestore 讀寫（`getDoc`、`query`、`commit`）。沒有用 Firebase SDK，App 不用多裝原生套件，也方便在 Node 測試。
- `src/cloud/values.ts`：Firestore REST 資料格式的轉換。
- `src/cloud/profile.ts`：暱稱（檢查、儲存、是否被用掉）、找人（暱稱或完整 Email）、取消標記、刪除帳號。
- `src/records/store.ts`：手機上的紀錄（一個 JSON 檔）。成績一律先存這裡，`dirty` 表示還沒上傳。`myResults()` 合併「自己計時並標記為自己」和「別人標記給我」的成績。
- `src/records/sync.ts`：先上傳 `dirty` 的比賽，再抓雲端的。本機未上傳的修改優先；`rev` 用來避免上傳途中的修改被當成已上傳。存完成績只上傳（`sync('push')`），開 App、回到 App、手動重新整理才把雲端的抓回來，省 Firestore 的讀取量。
- `src/records/draft.ts`：成績畫面的暫存。每位跑者標記給誰（自己／用戶／只寫名字），同一位跑者重複儲存用同一個成績 id。
- `src/account/service.ts`：把以上串起來給畫面用（登入狀態、等待中的登入信、暱稱、同步狀態、待上傳數量）。`handleLink()` 接手打開 App 的登入連結。

成績由終點那支手機儲存（雙手機的終點機、單手機）。起點手機與手錶不存。

資料（Firestore）：`users`（暱稱）、`nicknames`（保證不重複）、`emails`（用完整 Email 找人）、`results`（每位跑者一份文件，帶著那一趟的日期距離；`owner` = 計時的人，`runner` = 被標記的帳號，`runnerName` = 非用戶的名字）。
權限（`firestore.rules`）：計時的人可讀寫自己計時的成績；被標記的人只讀得到自己的那一筆，並且可以把自己的標記拿掉；Email 不能列出，只能用完整地址查到對應的帳號。

測試：`test/cloud.test.ts`、`test/records.test.ts`、`test/account.test.ts` 透過 `test/testCloud.ts` 跑兩種雲端：平常是 `test/fakeFirebase.ts`（照規則實作的假雲端），`npm run test:cloud` 則連 Firebase 模擬器，用真的 `firestore.rules` 再跑一次。

畫面（設計稿 16 到 23）：`src/account/AccountContext.tsx`（`useAccount()`）、`src/screens/Login.tsx`（輸入 Email、等使用者點登入連結，也可以手動貼上連結）、`Nickname.tsx`、`Account.tsx`、`History.tsx`、`src/ui/PickRunner.tsx`（選擇跑者面板與標記膠囊）。
多人成績（`src/ui/HandheldFinish.tsx` 的 `MultiResults`）每次變動都呼叫 `service.saveRace(draft.toRace(...))`；雙手機模式在成績畫面選距離。
`cloud.config.json` 是空的時候，登入入口不顯示，成績只存在手機。

## 長跑計時（GPS 測距＋路線）
手機帶在身上跑，用 GPS 量距離、算配速，並把路線存下來。和短跑的成績分開：首頁和「我的紀錄」都分成「短跑」「長跑」兩個分頁（設計稿 27 到 31）。

### 程式
```
src/core/gpsTrack.ts   RunTracker：定位點 → 距離、跑步時間（不含暫停）、每公里分段、目前配速、路線；路線簡化與壓縮（encoded polyline）
src/run/session.ts     RunSession：準備（等 GPS）→ 跑步 ⇄ 暫停 → 結束（自動存檔）、目標距離自動停錶、每公里語音報時
src/run/location.ts    手機定位（expo-location）：準備畫面用前景定位，跑步中改用「螢幕關掉也繼續」的定位
src/run/mapView.ts     地圖：投影、自動縮放、要哪些圖塊、路線 SVG、每公里標記
src/ui/RouteMap.tsx    地圖元件：CARTO 深色底圖（免費、不用金鑰，資料來自 OpenStreetMap）＋ react-native-svg 畫路線；沒網路時只畫路線
src/screens/LongRun.tsx、RunSummary.tsx   畫面
```

### 距離怎麼算
GPS 每個點都有幾公尺的誤差，直接把相鄰兩點的距離加起來會越加越多（站著不動也會「走」）。所以：
1. 誤差超過 25m 的點、比每秒 10m 還快的瞬間移動都不用。
2. 依每個點回報的誤差做平滑（卡爾曼濾波的簡化版：誤差越大越不相信新的點）。
3. 離上一個計入的位置超過 8m（或誤差的一半）才算一步，站著不動時的抖動不會累積。
4. 手機回報的速度（都卜勒，很準）低於 0.4m/s 時當作停下來。
5. 跑到目標距離時，用最後一步內插出剛好到達的時間和位置，每公里分段也一樣內插。

平滑程度和最小步距是用模擬掃出來的平衡點：太平滑彎道會被削短（距離變短），不夠平滑雜訊會讓距離變長。
模擬 400m 跑道跑 5 公里（定位誤差 3–5m、誤差會慢慢飄移）距離誤差在 1.5% 內；訊號差一倍時在 3% 內。

### 螢幕關掉也繼續
- Android：前景服務（通知列會出現「長跑計時中」），不需要「一律允許」的定位權限。
- iOS：背景定位模式（UIBackgroundModes location），「使用 App 期間」的權限就夠，狀態列會顯示定位中。
- 系統不允許時退回只在前景記錄，畫面會提醒要讓 App 保持在畫面上。

### 存檔與雲端
跑完自動存在手機（records.json 的 `runs`），登入的話上傳到 Firestore 的 `runs` 集合（只有自己讀得到，規則見 firestore.rules）。
存了之後不能修改，只能刪除。路線先簡化（偏離原路線 3m 以內的點拿掉）再壓成字串，一次全馬約 1–2 萬字元。

### 已知限制
- 跑到一半 App 被系統關掉（不是螢幕關掉）的話，這次的紀錄會不見。
- GPS 在高樓、樹下、隧道會變差；跑道上一圈圈跑時，GPS 距離通常比實際的 400m 多一點或少一點。
- 地圖底圖需要網路，不能拖曳縮放。

## 自動搜尋附近裝置（不用輸入 IP）

終點手機進到畫面、還沒連線時，會自動在同一個 Wi-Fi／熱點上找起點裝置（起跑手機、手錶起點機），列成清單，點一下就連線。手動輸入 IP 保留當備用。設計稿 35 到 38。

### 怎麼找

- 終點每 2 秒送一輪 `discover`（UDP，起點的固定 port 47800）。起點裝置收到就直接回 `here`（名字、手機或手錶）。這兩則訊息不算連線：起點不會因為被搜尋到就記住對方，點了之後送的 `hello` 才是連線。
- `discover` 用兩種方式同時送：
  1. 廣播（255.255.255.255 和子網路廣播位址）。
  2. 對自己所在的 /24 網段每個位址各送一次（最多 254 個小封包，分批送）。
- 兩種都做的原因：iOS 要 Apple 另外核准的 multicast 權限才能送廣播，一般單點封包只需要「區域網路」權限；有些 Android 也會濾掉廣播。逐一掃描在這些情況下照樣找得到。網段比 /24 大（學校、公司）時只掃自己那 256 個位址，其餘靠廣播。
- 沒用 mDNS/Bonjour：手機和手錶兩邊都要多一套原生服務，Android 各家實作不一致；兩邊本來就開著同一個 UDP port，多兩則訊息就夠。
- 連續 3 輪（約 6.5 秒）沒回應的裝置從清單拿掉。連上之後停止搜尋。

### 手機自己開熱點

系統回報給 App 的「Wi-Fi IP」在開熱點時是 0.0.0.0，所以多了一個小原生模組 `modules/lan-info`，直接列出網路介面（Android `NetworkInterface`、iOS `getifaddrs`），熱點那個介面（ap0、swlan0、bridge100…）也看得到。行動網路（rmnet、pdp_ip…）和 VPN 的介面會被排除，不會對電信網路亂掃。同一個模組也提供裝置名字（Android 用使用者取的裝置名稱，沒有就用機型；iOS 16 起只拿得到「iPhone」）。舊版安裝檔沒有這個模組時退回用 Wi-Fi IP。

### 程式

- `src/core/discovery.ts`：純邏輯。`discoveryTargets()`（要送去哪些位址）、`NearbyList`（清單與逾時）、`Scanner`（搜尋迴圈，網路與時鐘都是注入的，`test/discovery.test.ts` 用模擬區網測）。
- `src/net/link.ts`：`Link.identity` 有設定（起點）就回答 `discover`；`discover`／`here` 不會被當成連線對象。
- `src/net/nearby.ts`：`useNearby()` 把 `Scanner` 接到 `Link` 和 `modules/lan-info`。
- `src/ui/NearbyPanel.tsx`：終點手機下半部的清單（搜尋中／清單／連線中／手動輸入）。
- 手錶：`wear/core` 的 `Msg.Discover`／`Msg.Here`，`StartServer` 收到 `discover` 回 `here`；等待畫面改成顯示手錶名字。

### 待實機驗證

- 各廠牌 Android 開熱點時的介面名稱是否都在允許清單內（不在的話，開熱點的那一支當終點會找不到，要改用手動 IP 或反過來由另一支開熱點）。
- iOS 尚未建置：`modules/lan-info` 的 Swift 程式沒有編譯過；第一次搜尋時會跳「區域網路」權限詢問。
- 手錶螢幕關掉時是否還收得到搜尋封包。


## worklet 的順序限制（重要）

相機執行緒跑的是 react-native-worklets 的 Babel plugin 改寫過的程式：每個 `'worklet'` 函式變成 const，
並在定義當下抓住它用到的其他函式。**被呼叫的函式一定要寫在呼叫它的函式前面**，否則打包後抓到的是 undefined，
在手機上一呼叫就丟例外；Node 測試跑的是原始碼（函式宣告會提升），測不出來。
v0.14 到 v0.17 就是這樣：`setupGeometry` 呼叫了寫在後面的 `setupHorizontal`，手機上點到終點線時畫面完全沒反應。
`test/workletBuild.test.ts` 用同一個 plugin 改寫後檢查順序，並在模擬的獨立執行環境把終點流程跑一遍。


## 閒置自動關閉螢幕

設計稿 43–47。計時畫面（起點、終點、單手機）和手錶起點機原本讓螢幕一直亮著，很耗電。現在：
沒有在跑口令、沒有在計時、也沒有人操作，超過使用者選的時間（1／3／5／10 分鐘或不關閉，預設 3 分鐘）就放手，
讓系統把螢幕關掉。App 不能自己直接關螢幕，只能「不再讓螢幕保持亮著」，所以系統的螢幕逾時比設定長時，以系統為準。

### 規則

- 算「有動靜」：碰螢幕（手錶還包含轉錶冠）、App 回到前景、連線中的另一支裝置有動靜。
- 算「正在計時」（不關）：起點從各就各位到鳴槍後兩秒；終點從學習背景到按下「全部跑完，看成績」；手錶從倒數到收到成績。
  一段計時最多撐 15 分鐘（`BUSY_MAX_S`），避免按了開始就忘了、螢幕亮到沒電。
- 兩支裝置一起亮、一起關：有動靜或正在計時的那一支送 `{ type: 'active' }`（操作時最快 5 秒一次，計時中每 10 秒一次），
  收到的那一支重新起算。收到的通知不會再轉送，否則兩支互相叫醒、永遠不關。同步用的 ping／pong 不算動靜。
- 手機關閉前 30 秒蓋一層倒數（設計稿 45），碰一下取消；手錶不倒數。
- 螢幕關掉的裝置沒辦法計時，所以另一支會提醒：起跑手機 25 秒沒收到終點的任何訊息（`Link.lastHeardAt`）顯示
  「終點手機沒有回應」（設計稿 46）；終點手機同步失敗時，同步標籤變成黃色的「起點沒有回應」。

### 程式

```
src/core/idle.ts          規則：IdleTimer（何時倒數、何時放手）、ActivityBeacon（何時通知另一支）、peerQuiet
src/idle/IdleScreen.tsx   IdleProvider（包在 App 最外層，接住每次碰螢幕、控制 expo-keep-awake、存設定 settings.json）
                          useIdleScreen()（計時畫面用，取代 useKeepAwake）、useIdleBusy()（正在計時）、useIdleSetting()
src/ui/IdleWarning.tsx    倒數提醒、「沒有回應」橫幅
src/screens/Settings.tsx  設定頁（首頁右上角的設定鈕進來）
wear/core/.../Idle.kt     手錶的同一套規則（沒有倒數）；StartServer 收到 active 會呼叫 onPeerActive
wear/app/.../MainActivity.kt        依 vm.keepScreenOn 加上或拿掉 FLAG_KEEP_SCREEN_ON；每次觸控、轉錶冠回報 userActivity
wear/app/.../StartDeviceViewModel.kt 閒置計時、設定（idleMin）、通知終點手機
```

測試：`test/idle.test.ts`、`wear/core/.../IdleTest.kt`、`StartServerTest.reportsPeerActivityButNotForClockSync`。

### 待實機驗證

- 放手之後系統是否真的會關螢幕（相機預覽開著時），以及多久關。
- 螢幕關掉再喚醒後：畫面狀態、連線、終點線鎖定是否還在。
- 說明面板（Modal）開著時碰螢幕不會被算到，倒數提醒也蓋不到它上面。
- 手錶：放手後系統多久關螢幕、App 會不會被收回錶面；設定頁三頁用錶冠換頁是否順。
- iOS 尚未建置。
