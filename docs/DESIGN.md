# 介面設計：流程、規範、設計稿

這份文件是 App 介面的唯一設計依據。設計稿原本放在外部的設計畫布上，2026-12-22 全部匯出到這個 repo（`docs/design/`），之後以 repo 裡的為準。

## 流程（Nick 的規則）

**任何介面變更都要先設計、給 Nick 看過確認，才能實作。** 新畫面、改版面、改文字位置都算；只改錯字或修 bug 不算。

1. 先在 canvas 做設計稿（Nick 2026-12-22 指定用 canvas）。設計稿要照下面的規範，並且從最接近的現有畫面改起：
   `docs/design/screens/` 裡每個畫面都有一份可以直接用瀏覽器打開的 HTML，複製一份來改最快，也最不會走樣。
   使用的環境沒有 canvas 時，改成直接產生同樣格式的 HTML 設計稿，截圖給 Nick 看。
2. 把設計稿給 Nick 看，說明改了什麼、取代哪個畫面。Nick 說可以才動程式。
3. 實作後，合併前附上實際畫面的截圖（做法見 [DEVELOPMENT.md](DEVELOPMENT.md) 的「在瀏覽器預覽畫面」）。和設計稿不一樣的地方要講出來。
4. 定案的設計稿存回 `docs/design/screens/`（PNG＋HTML，編號接下去，目前用到 47），並在下面的對照表加一列。
   取代舊畫面時，在舊畫面那一列的備註寫「被 N 取代」，不要刪舊檔。

只做功能、來不及設計時：介面先維持最簡單的樣子，並明確告訴 Nick 這塊還沒設計。

## 設計方向

戶外跑道上用：深色底、超大數字、高對比，太陽下、流汗、戴手套也看得清楚按得到。

| 用途 | 顏色 | 程式裡的名字（`src/ui/kit.tsx` 的 `C`） |
|---|---|---|
| 背景 | `#0E1116` | `bg` |
| 卡片 | `#181C23` | `card` |
| 卡片上再浮起的元件 | `#232833` | `raised` |
| 邊線 | `#2A303A` | `line` |
| 主要文字 | `#F2F4F7` | `text` |
| 次要文字（由亮到暗） | `#C5CBD4`、`#A3ABB8`、`#8A93A1` | `soft`、`dim`、`faint` |
| 橘：主要動作、終點線、成績數字 | `#FF7A3D`（上面的字用 `#0E1116`） | `accent`、`onAccent` |
| 藍：同步、資訊 | `#5AB0FF`，文字 `#8CCBFF`，底 `#12263A` | `info`、`infoText`、`infoBg` |
| 黃：提醒（還能用，但要注意） | `#FFC24D` | `warn` |
| 紅：搶跑、錯誤、刪除 | `#FF5468`，文字 `#FF8090`，底 `#3A1218` | `bad`、`badText`、`badBg` |

- 字體：設計稿用 Noto Sans TC（中文）＋ Space Grotesk（數字、英文）。App 目前用系統字體，數字加 `tabular-nums`（`NUM`），沒有內嵌這兩套字體。
- 可以按的東西高度至少 56px；主要按鈕在畫面最下面、整排寬。
- 顏色的意思固定：橘色只給「現在該按的那一個」和終點線；藍色是資訊，不是按鈕的強調色；紅色只給出錯和不可復原的動作。
- 文字：繁體中文、台灣用語、白話短句。告訴使用者「現在怎麼了、該怎麼做」，不要丟錯誤代碼。
- 共用元件都在 `src/ui/kit.tsx`（`Btn`、`Header`、`IconBtn`、`Chip`、`Stat`、`Segmented`、`ChoiceCard`、`BigStepper`、`BigTime`、`Avatar`、`Banner`…）。新畫面先用現成的，不要另外寫一套樣式。
- 手機畫面以 390×844 繪製。
- 手錶（Wear OS）：圓形錶面，設計稿用 384×384 畫（實際約 192dp，2 倍）。純黑底省電，其餘顏色和手機相同。`wear/app/…/Ui.kt` 直接寫設計稿的 px，再依實際錶面大小縮放。

## 檔案

```
docs/design/screens/NN-名稱.png    每個畫面的圖（2 倍解析度）
docs/design/screens/NN-名稱.html   同一個畫面的靜態 HTML，全部是行內樣式，瀏覽器直接打開（字體從 Google Fonts 載入）
docs/design/source/名稱.dc.html    原始設計檔。和上面的差別：含 {{變數}} 與 <sc-if>／<sc-for> 樣板語法，
                                   檔案最後的 renderVals() 寫了同一個畫面的其他狀態（例如「已同步／等待上傳」）。
                                   需要原本的設計工具才能執行，這裡只當參考：要看某個畫面還有哪些狀態、各狀態的顏色文字時讀它。
docs/design/source/canvas.json     畫面清單、順序、每一排的設計說明（notes）
assets/logo/*.svg                  App 圖示原始檔（跑道＋橘色終點線）。改了之後跑 node scripts/render-icons.mjs 重新產生 PNG
```

App 圖示：2026-11-18 Nick 從四個方案選了「跑道」（跑道橢圓＋橘色終點線），底色 `#0E1116`、橘 `#FF7A3D`，手錶圖示是同一個圖形的向量檔（`wear/app/src/main/res/drawable/ic_launcher_foreground.xml`）。

## 畫面對照表

程式註解裡的「設計稿 N」就是這裡的編號。「被 N 取代」表示那個畫面後來改版了，現行設計看 N。

| # | 畫面 | 檔案 | 尺寸 | 實作在 | 備註 |
|---|---|---|---|---|---|
| 1 | 模式選擇 | [圖](design/screens/01-Main.png) · [HTML](design/screens/01-Main.html) · [原始檔](design/source/Main.dc.html) | 390×844 | `src/screens/Home.tsx` | 被 16 → 27 → 43 取代 |
| 2 | 起跑手機 | [圖](design/screens/02-StartPhone.png) · [HTML](design/screens/02-StartPhone.html) · [原始檔](design/source/StartPhone.dc.html) | 390×844 | `src/screens/TwoPhoneStart.tsx` | 相機版面被 42 取代；口令文字已改「各就各位」 |
| 3 | 終點手機 | [圖](design/screens/03-FinishPhone.png) · [HTML](design/screens/03-FinishPhone.html) · [原始檔](design/source/FinishPhone.dc.html) | 390×844 | `src/screens/TwoPhoneFinish.tsx`、`src/camera/FinishCamera.tsx` | 腳架版，畫面上已進不去；現用 7–9、35–36、40 |
| 4 | 單機模式設定 | [圖](design/screens/04-SingleSetup.png) · [HTML](design/screens/04-SingleSetup.html) · [原始檔](design/source/SingleSetup.dc.html) | 390×844 | `src/screens/SinglePhone.tsx` |  |
| 5 | 成績 | [圖](design/screens/05-Result.png) · [HTML](design/screens/05-Result.html) · [原始檔](design/source/Result.dc.html) | 390×844 | `src/ui/ResultView.tsx` |  |
| 6 | 更新提示 | [圖](design/screens/06-Update.png) · [HTML](design/screens/06-Update.html) · [原始檔](design/source/Update.dc.html) | 390×844 | `src/update/UpdateBanner.tsx`（UpdateSheet） |  |
| 7 | 手持：點選終點線 | [圖](design/screens/07-AimLine.png) · [HTML](design/screens/07-AimLine.html) · [原始檔](design/source/AimLine.dc.html) | 390×844 | `src/ui/HandheldFinish.tsx` | 被 40 取代 |
| 8 | 計時中：逐一衝線 | [圖](design/screens/08-LiveCrossings.png) · [HTML](design/screens/08-LiveCrossings.html) · [原始檔](design/source/LiveCrossings.dc.html) | 390×844 | `src/ui/HandheldFinish.tsx` |  |
| 9 | 多人成績 | [圖](design/screens/09-MultiResult.png) · [HTML](design/screens/09-MultiResult.html) · [原始檔](design/source/MultiResult.dc.html) | 390×844 | `src/ui/HandheldFinish.tsx`（MultiResults） | 取名方式被 22 取代；微調是「早一點／晚一點」按鈕，不是拖曳；沒有整段錄影 |
| 10 | 手錶：等待終點連線 | [圖](design/screens/10-WatchConnect.png) · [HTML](design/screens/10-WatchConnect.html) · [原始檔](design/source/WatchConnect.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` | 等待畫面被 38 取代 |
| 11 | 手錶：待命 | [圖](design/screens/11-WatchReady.png) · [HTML](design/screens/11-WatchReady.html) · [原始檔](design/source/WatchReady.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` |  |
| 12 | 手錶：口令進行中 | [圖](design/screens/12-WatchSequence.png) · [HTML](design/screens/12-WatchSequence.html) · [原始檔](design/source/WatchSequence.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` | 口令文字已改「各就各位」 |
| 13 | 手錶：成績 | [圖](design/screens/13-WatchResult.png) · [HTML](design/screens/13-WatchResult.html) · [原始檔](design/source/WatchResult.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` |  |
| 14 | 手錶：設定 | [圖](design/screens/14-WatchSettings.png) · [HTML](design/screens/14-WatchSettings.html) · [原始檔](design/source/WatchSettings.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` | 變成設定頁第一頁（33） |
| 15 | 手錶：更新 | [圖](design/screens/15-WatchUpdate.png) · [HTML](design/screens/15-WatchUpdate.html) · [原始檔](design/source/WatchUpdate.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt`、`Updater.kt` |  |
| 16 | 首頁：帳號入口 | [圖](design/screens/16-HomeAccount.png) · [HTML](design/screens/16-HomeAccount.html) · [原始檔](design/source/HomeAccount.dc.html) | 390×844 | `src/screens/Home.tsx` | 被 27 → 43 取代 |
| 17 | 登入：輸入 Email | [圖](design/screens/17-Login.png) · [HTML](design/screens/17-Login.html) · [原始檔](design/source/Login.dc.html) | 390×844 | `src/screens/Login.tsx` |  |
| 18 | 登入：到信箱點連結 | [圖](design/screens/18-Verify.png) · [HTML](design/screens/18-Verify.html) · [原始檔](design/source/Verify.dc.html) | 390×844 | `src/screens/Login.tsx` |  |
| 19 | 取暱稱 | [圖](design/screens/19-Nickname.png) · [HTML](design/screens/19-Nickname.html) · [原始檔](design/source/Nickname.dc.html) | 390×844 | `src/screens/Nickname.tsx` |  |
| 20 | 帳號 | [圖](design/screens/20-Account.png) · [HTML](design/screens/20-Account.html) · [原始檔](design/source/Account.dc.html) | 390×844 | `src/screens/Account.tsx` | 被 24 取代 |
| 21 | 我的紀錄 | [圖](design/screens/21-History.png) · [HTML](design/screens/21-History.html) · [原始檔](design/source/History.dc.html) | 390×844 | `src/screens/History.tsx` | 被 31 取代 |
| 22 | 多人成績：標記跑者 | [圖](design/screens/22-TagResult.png) · [HTML](design/screens/22-TagResult.html) · [原始檔](design/source/TagResult.dc.html) | 390×844 | `src/ui/HandheldFinish.tsx`（MultiResults）、`src/records/draft.ts` |  |
| 23 | 選擇跑者 | [圖](design/screens/23-PickRunner.png) · [HTML](design/screens/23-PickRunner.html) · [原始檔](design/source/PickRunner.dc.html) | 390×844 | `src/ui/PickRunner.tsx` |  |
| 24 | 帳號：App 版本 | [圖](design/screens/24-AccountVersions.png) · [HTML](design/screens/24-AccountVersions.html) · [原始檔](design/source/AccountVersions.dc.html) | 390×1010 | `src/screens/Account.tsx`、`src/update/VersionSection.tsx` |  |
| 25 | 帳號：更新手錶中 | [圖](design/screens/25-AccountWatchUpdating.png) · [HTML](design/screens/25-AccountWatchUpdating.html) · [原始檔](design/source/AccountWatchUpdating.dc.html) | 390×1010 | `src/update/VersionSection.tsx`、`src/update/watch.ts` |  |
| 26 | 手錶：從手機更新 | [圖](design/screens/26-WatchFromPhone.png) · [HTML](design/screens/26-WatchFromPhone.html) · [原始檔](design/source/WatchFromPhone.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt`、`PhoneLinkService.kt` |  |
| 27 | 首頁：短跑／長跑分頁 | [圖](design/screens/27-HomeRun.png) · [HTML](design/screens/27-HomeRun.html) · [原始檔](design/source/HomeRun.dc.html) | 390×844 | `src/screens/Home.tsx`、`src/ui/KindTabs.tsx` | 被 43 取代（多一個設定鈕） |
| 28 | 長跑：準備開始 | [圖](design/screens/28-RunReady.png) · [HTML](design/screens/28-RunReady.html) · [原始檔](design/source/RunReady.dc.html) | 390×844 | `src/screens/LongRun.tsx` |  |
| 29 | 長跑：跑步中 | [圖](design/screens/29-RunLive.png) · [HTML](design/screens/29-RunLive.html) · [原始檔](design/source/RunLive.dc.html) | 390×844 | `src/screens/LongRun.tsx` |  |
| 30 | 長跑：成績與路線 | [圖](design/screens/30-RunSummary.png) · [HTML](design/screens/30-RunSummary.html) · [原始檔](design/source/RunSummary.dc.html) | 390×1010 | `src/screens/RunSummary.tsx`、`src/ui/RouteMap.tsx` |  |
| 31 | 我的紀錄：短跑／長跑分頁 | [圖](design/screens/31-HistoryRuns.png) · [HTML](design/screens/31-HistoryRuns.html) · [原始檔](design/source/HistoryRuns.dc.html) | 390×844 | `src/screens/History.tsx` |  |
| 32 | 手錶：首頁 | [圖](design/screens/32-WatchHome.png) · [HTML](design/screens/32-WatchHome.html) · [原始檔](design/source/WatchHome.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt`（HomeScreen） |  |
| 33 | 手錶：設定 | [圖](design/screens/33-WatchSettingsTop.png) · [HTML](design/screens/33-WatchSettingsTop.html) · [原始檔](design/source/WatchSettingsTop.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` | 往下的提示已改成「螢幕」（中間多了 47 那一頁） |
| 34 | 手錶：設定往下捲＝版本 | [圖](design/screens/34-WatchSettingsVersion.png) · [HTML](design/screens/34-WatchSettingsVersion.html) · [原始檔](design/source/WatchSettingsVersion.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` |  |
| 35 | 終點手機：搜尋起點裝置 | [圖](design/screens/35-NearbySearching.png) · [HTML](design/screens/35-NearbySearching.html) · [原始檔](design/source/NearbySearching.dc.html) | 390×844 | `src/ui/NearbyPanel.tsx` |  |
| 36 | 終點手機：點一下就連線 | [圖](design/screens/36-NearbyDevices.png) · [HTML](design/screens/36-NearbyDevices.html) · [原始檔](design/source/NearbyDevices.dc.html) | 390×844 | `src/ui/NearbyPanel.tsx` |  |
| 37 | 起跑手機：等待終點手機 | [圖](design/screens/37-StartWaiting.png) · [HTML](design/screens/37-StartWaiting.html) · [原始檔](design/source/StartWaiting.dc.html) | 390×844 | `src/screens/TwoPhoneStart.tsx` |  |
| 38 | 手錶：等待終點手機點選 | [圖](design/screens/38-WatchNearby.png) · [HTML](design/screens/38-WatchNearby.html) · [原始檔](design/source/WatchNearby.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` |  |
| 39 | 終點手機：怎麼拍（第一次自動出現） | [圖](design/screens/39-AimHelp.png) · [HTML](design/screens/39-AimHelp.html) · [原始檔](design/source/AimHelp.dc.html) | 390×844 | `src/ui/ShootGuide.tsx`（AimHelpSheet） |  |
| 40 | 點選終點線：對準範圍＋檢查清單 | [圖](design/screens/40-AimGuide.png) · [HTML](design/screens/40-AimGuide.html) · [原始檔](design/source/AimGuide.dc.html) | 390×844 | `src/ui/ShootGuide.tsx`、`src/ui/HandheldFinish.tsx` | 實作多了最下面一行灰色「診斷」小字 |
| 41 | 沒偵測到跑者：告訴你原因 | [圖](design/screens/41-NoRunner.png) · [HTML](design/screens/41-NoRunner.html) · [原始檔](design/source/NoRunner.dc.html) | 390×844 | `src/ui/ShootGuide.tsx`（NoRunnerCard） |  |
| 42 | 起跑手機：直式相機＋對準提示 | [圖](design/screens/42-StartCamAim.png) · [HTML](design/screens/42-StartCamAim.html) · [原始檔](design/source/StartCamAim.dc.html) | 390×844 | `src/screens/TwoPhoneStart.tsx`、`src/camera/StartCamera.tsx` |  |
| 43 | 首頁：右上角多一個設定鈕 | [圖](design/screens/43-HomeSettings.png) · [HTML](design/screens/43-HomeSettings.html) · [原始檔](design/source/HomeSettings.dc.html) | 390×844 | `src/screens/Home.tsx` |  |
| 44 | 設定：閒置多久關閉螢幕 | [圖](design/screens/44-Settings.png) · [HTML](design/screens/44-Settings.html) · [原始檔](design/source/Settings.dc.html) | 390×844 | `src/screens/Settings.tsx` |  |
| 45 | 快關螢幕前先倒數提醒 | [圖](design/screens/45-IdleWarning.png) · [HTML](design/screens/45-IdleWarning.html) · [原始檔](design/source/IdleWarning.dc.html) | 390×844 | `src/ui/IdleWarning.tsx` |  |
| 46 | 起跑手機：終點手機螢幕關了 | [圖](design/screens/46-StartFinishAsleep.png) · [HTML](design/screens/46-StartFinishAsleep.html) · [原始檔](design/source/StartFinishAsleep.dc.html) | 390×844 | `src/screens/TwoPhoneStart.tsx`、`src/ui/IdleWarning.tsx` |  |
| 47 | 手錶：設定多一頁＝閒置多久關螢幕 | [圖](design/screens/47-WatchSettingsIdle.png) · [HTML](design/screens/47-WatchSettingsIdle.html) · [原始檔](design/source/WatchSettingsIdle.dc.html) | 384×384（圓） | `wear/app/…/Ui.kt` |  |

`wear/app/…/Ui.kt` 的完整路徑是 `wear/app/src/main/kotlin/com/nkuo/sprinttimer/wear/Ui.kt`。

Nick 明確看過並同意的：1–9、24–47（27、31 的「短跑／長跑」分頁是他要求的修改）。10–15（手錶第一批）他沒有逐張看過，當時直接要了安裝檔；16–23（登入與紀錄）沒有留下逐張確認的紀錄，功能是他同意後上線、實機試過說 OK 的。

## 設計稿和 App 不一樣的地方（已知）

- 口令是「各就各位」（Nick 2026-12-13 指定），設計稿 2、12 還寫「各就位」。
- 9 多人成績：設計是在終點攝影條上拖曳標記，實作是「早一點／晚一點」一格一格調；沒有整段錄影回放，只存攝影條和每位跑者的截圖。
- 40 點選終點線：實作在最下面多一行灰色的「診斷」小字（影格大小、點擊位置、對比、線寬、錯誤訊息），給回報問題時截圖用。
- 首頁標題是「跑步計時」（加入長跑之後改的）；手機桌面上的 App 名稱仍是「短跑計時」。
- 24 帳號頁的版本區塊只有登入後才看得到（它在帳號頁裡）。
- 3 腳架版終點相機的程式還在（`src/camera/FinishCamera.tsx`），但畫面上沒有入口，現在都走手持版。
