# Photo Color Grading：LightCraft 網頁版（純前端）

把 [LightCraft](https://github.com/storytold/lightcraft) 的修圖引擎（純 Rust）編譯成 WebAssembly，做成一個**純前端**的修圖網頁：
手機、電腦都能用，照片只在本機處理，不會上傳到任何伺服器。

介面依照 LightCraft 的設計（右側工具列與面板、滑桿、區塊、色輪、配色都照它的 Charcoal 主題），保留右側所有**非 AI** 的工具：

| 工具列 | 內容 |
|---|---|
| 編輯 | 自動、黑白、重設；描述檔與總量；**光線**＋曲線（參數／RGB／R／G／B 點曲線、目標調整）；**色彩**：白平衡模式與滴管、色溫、色調、自然飽和度、飽和度，混色器（HSL／色彩、色相／飽和度／明度／全部、目標調整；黑白時為黑白混色器）與**點色彩**（滴管取樣），**色彩分級**（三向色輪與單一色輪、混合、平衡）；**效果**（紋理、清晰度、去朦朧、暗角三種樣式、顆粒）；**細節**（銳利化、雜訊抑制、移除熱像素）；**光學**（移除色差、鏡頭校正、手動、去除邊緣色差）；**校正**。每個區塊的眼睛圖示可暫時關閉該區塊效果 |
| 裁切與旋轉 | 在照片上拖曳裁切框的角與邊、在框外拖曳旋轉；長寬比與鎖定、向左／右旋轉、水平／垂直翻轉、交換長寬比、拉直（含自動）、疊加參考線；透視校正（自動／水平／垂直／完整）、變形滑桿 |
| 移除 | 移除、內容感知、修復、仿製筆刷，在照片上塗抹；選取、拖曳斑點與來源；尋找灰塵斑點；視覺化斑點 |
| 遮色片 | 筆刷（自動遮色片、筆壓）、線性漸層、放射狀漸層、明度範圍、色彩範圍；照 LightCraft：每個元件有圖釘（點選＝選取該遮色片，拖曳＝移動），選取的漸層有控制點，在放射狀漸層內拖曳移動它、在照片其他地方拖曳移動線性漸層；有調整的遮色片塗抹時直接看到效果；增加／減去元件、反轉、複製；覆蓋（`O`）只在遮色片還沒有調整時自動顯示；遮色片的局部調整滑桿 |
| 紅眼 | 紅眼／寵物眼，在照片上框選；瞳孔大小、變暗、眼神光 |
| 版本、歷史紀錄 | 每一步編輯（點選即可回到該步）；建立、還原、重新命名、刪除版本 |

另外：
- 底部的「顯示原始照片」與「編輯前／後」（左右並排、上下並排、左右分割、上下分割，分割線可拖曳）。
  電腦：按住按鈕或按住 `\` 顯示原圖。手機：點一下顯示原圖、再點一下回到編輯後；中間若有任何編輯（拉滑桿、自動、切換照片…）也會自動回到編輯後。
- 在照片上拖曳來調整右側滑桿：曲線與混色器的**目標調整**（⊙↕）、白平衡與點色彩、色彩範圍的**滴管**。
- **收起右側面板**（像 LightCraft 一樣只留工具列）：再按一次目前面板在工具列上的圖示（或它的快捷鍵，例如 `E`），
  不管之前切換過哪些功能，都一次整個收起，照片佔滿空間；按任一圖示就打開那個面板。
  工具（裁切、移除、遮色片、紅眼）按「完成」、`↩` 或 `Esc` 結束時，回到開啟它之前的面板。
  `F8` 收起／展開面板（展開時回到收起前的面板），`⇧⇥` 連底片列一起收起、再按一次全部恢復。
  手機：點面板上方的把手或往下拖到底就收起，照片放大到整個畫面；點下方任一工具圖示再打開（再點一次目前的工具也會收起）。
- **手機版面**（參考手機修圖 App）：照片在上方、與螢幕同寬，面板矮矮的在下方；「編輯」一次只顯示一個分類的控制項，
  分類在面板底部排成一列、可左右滑：自動｜光線、色彩、效果、細節、光學、校正、描述檔｜重設（「自動」「重設」是直接執行的按鈕，
  「黑白」在色彩分類最上面）。面板上方的把手可上下拖曳調整面板高度（會記住），拖到底就收起。只開一張照片時不顯示底片列。
- **描述檔瀏覽器**（照 LightCraft）：描述檔選單旁的格狀按鈕打開；每個描述檔都是「這張照片套上它」的即時縮圖，依群組排列。
  電腦：滑鼠停在縮圖上，照片就暫時顯示那個描述檔的效果（上方標示名稱，不會改動編輯），移開就恢復；點一下才套用。
  手機：「描述檔」分類直接是三欄縮圖，點一下套用。
- **全螢幕預覽**（`F`，或底部的全螢幕按鈕）：只有照片、黑底；「顯示原始照片」與「編輯前／後」照樣可用，`Esc` 離開。
  瀏覽器支援時進入真正的全螢幕；iPhone 的 Safari 沒有網頁全螢幕，改成填滿整個視窗。
- 復原／重做（每次拖曳是一個步驟）、直方圖、滾輪／雙指縮放與平移、筆刷大小 `[`／`]`（羽化 `Shift`＋`[`／`]`）。
- **匯出** JPEG／PNG／WebP／TIFF。電腦：先選格式、品質、尺寸，按下就下載。
  手機與平板：按一下就用上次（預設 JPEG、原始尺寸）的設定匯出，不跳選單；長按「匯出」才設定選項。
  iPhone／iPad 會開分享面板，選「儲存影像」就進「照片」（網頁沒辦法不經分享面板直接寫進相簿；直接下載只會進「檔案」）。
  若匯出太久、瀏覽器不讓網頁自動開分享面板，會出現「儲存到照片…」按鈕，點一下即可。其他手機直接下載。
- **快捷鍵**與 LightCraft 相同；電腦版每個按鈕的提示（tooltip）都會寫出它的快捷鍵（Mac 顯示 ⌘⇧⌥，其他系統顯示 Ctrl／Shift／Alt），
  「編輯前／後」選單也列出每種版面的按鍵。手機沒有鍵盤，提示不列按鍵。

  | 按鍵 | 動作 | 按鍵 | 動作 |
  |---|---|---|---|
  | ⌘O | 開啟 | ⌘Z／⌘⇧Z | 復原／重做 |
  | ⌘C／⌘V | 複製／貼上編輯設定 | ⌘⇧C | 選擇要複製的編輯設定… |
  | ⌘A | 底片列全選 | ←／→ | 上一張／下一張 |
  | `/` | 底片列開關 | `\`（按住） | 顯示原始照片 |
  | Y／⇧Y／⌥Y／⌥⇧Y | 編輯前／後：左右並排／左右分割／上下並排／上下分割 | F | 全螢幕預覽（Esc 離開） |
  | Z | 切換縮放 | ⌘0／⌘=／⌘- | 符合視窗／放大／縮小 |
  | E／C／H／M | 編輯／裁切與旋轉／移除／遮色片 | ⇧V | 版本 |
  | ⇧A | 自動設定 | V | 黑白 |
  | ⌘⇧R | 重設編輯 | W | 白平衡選取器 |
  | ↩ | 裁切：完成 | X／A／⇧O | 裁切：交換長寬比／鎖定長寬比／切換疊加參考線 |
  | ⌘⌥R | 重設裁切 | A | 移除：顯示斑點 |
  | B／L／R | 筆刷／線性漸層／放射狀漸層遮色片 | O | 遮色片覆蓋 |
  | `[`／`]` | 筆刷縮小／放大（⇧ 改羽化） | ⌫ | 刪除選取的斑點／遮色片 |
  | ⇧H | 切換工具覆蓋 | ⌘⇧S | 建立版本 |
  | F8 | 收起／展開右側面板 | ⇧⇥ | 收起／展開所有面板（含底片列；焦點不在按鈕或滑桿上時） |

  （Windows／Linux 上 ⌘ 為 Ctrl、⌥ 為 Alt、⇧ 為 Shift。）

  拖曳時的微調，與 LightCraft 相同：

  | 拖曳時按住 | 效果 |
  |---|---|
  | ⇧（拖滑桿） | 微調：只移動滑鼠距離的十分之一，從目前位置開始（不會跳到滑鼠處），慢慢拖也會累積；拖到一半按下或放開都可以 |
  | ⌥（拖曲線的點或參數曲線的區域） | 微調：十分之一 |
  | ⌥／⇧／⌘（拖色輪） | 微調十分之一／固定色相／固定飽和度；拖到一半切換也不會跳 |
- 介面語言跟著瀏覽器，直接使用 LightCraft 自己的翻譯檔（繁中、簡中、日文等 17 種）。
- **多張照片**：一次開啟多個檔案（選取、拖放、貼上），下方的**底片列**顯示縮圖，可用底部按鈕或 `/` 開關。
  點一下切換照片，Cmd／Ctrl＋點選加減選取，Shift＋點選選取範圍（觸控：長按加減選取），`←`／`→` 切換、Cmd／Ctrl＋A 全選。
- **複製／貼上編輯設定**：照 LightCraft 底部列，「複製編輯設定」複製後變成「貼上編輯設定」，貼到所有選取的照片；
  齒輪「複製設定…」可勾選要複製的群組（預設不含裁切、遮色片、移除）。快捷鍵 Cmd／Ctrl＋Shift＋C、Cmd／Ctrl＋Shift＋V。
- **儲存在瀏覽器**：每張照片的編輯、歷史紀錄、版本都存進 IndexedDB（不存照片檔本身）。下次開啟同一個檔案
  （依內容辨識，檔名不同也可以）就回到離開時的樣子。存的是 LightCraft 自己的資料庫日誌（一連串操作），
  以 zlib 無損壓縮（每段有 Adler-32 檢查碼，讀回時逐位元組核對；實測約壓到 1/5）。歷史紀錄面板下方顯示占用空間，並可清除。
  讀不回來的資料不會被覆寫；同時只有一個分頁會寫入。

**刻意不做的 AI 功能**：AI 降噪、AI 去除色邊、鏡頭模糊（深度與主體偵測）、AI 遮色片（主體、天空、背景、物件、描述）。
**HDR 編輯**也沒有放（瀏覽器的 canvas 無法顯示 HDR）。

支援格式（對標 LightCraft 的匯入清單 `import::EXTENSIONS`，檔案選擇器直接用它的 `accept_list()`）：

| 格式 | 解碼 | 驗證 |
|---|---|---|
| JPEG、PNG、TIFF、WebP、PSD、JPEG XL、GIF、BMP（PSB 與 PSD 同一個解碼器） | LightCraft | 每種格式一個範例檔，本機與瀏覽器都測試（PSB 沒有範例檔） |
| HEIC／HEIF | LightCraft 的 HEIF 解碼器（`heif` 功能，本專案預設開啟） | 同上 |
| AVIF | **瀏覽器自己的解碼器**（LightCraft 的 AVIF 解碼器只編進原生版），轉成無損像素交給 LightCraft；每色版 8 位元 | 同上 |
| 相機 RAW：DNG、CR2、CR3、CRW、NEF、NRW、ARW、RAF、ORF、PEF、RW2、RWL、RAW、SRW、ERF、MRW、MEF、3FR、FFF、IIQ、X3F、KDC、MOS | LightCraft | 前 17 種用 raw.pixls.us 的 CC0 範例在瀏覽器版實測過；3FR、FFF、IIQ、X3F、KDC、MOS 尚未實測 |

LightCraft 解不開或解碼時出錯的檔案，會再交給瀏覽器的解碼器試一次。

HEIC 的 HEVC 解碼涉及專利，LightCraft 預設不開、讓發行者自行決定；本專案預設開啟，若要關閉，以
`cargo build -p grade-wasm --no-default-features` 建置。

## 架構

```
web/                  頁面（HTML／CSS／JS 模組，無框架、無打包工具）
 ├─ app.js            工具列、面板切換、編輯前／後、開檔、匯出
 ├─ panels/*.js       編輯、裁切、移除、遮色片、紅眼、歷史紀錄／版本（照 LightCraft 的 ui-egui 面板）
 ├─ view.js           照片顯示、縮放、編輯前／後、座標換算
 ├─ tools.js          照片上的工具：裁切框、筆刷、遮色片控制點、紅眼、滴管、目標調整
 ├─ film.js           底片列、複製／貼上編輯設定
 ├─ engine.js         把 LightCraft 指令依序送進 worker，合併連續的滑桿變更與重繪
 └─ worker.js         Web Worker：LightCraft 在這裡執行，不卡畫面
        │  LightCraft 指令（id + JSON） ／ RGBA 像素 + 座標對應
crates/grade-wasm     wasm-bindgen 包裝
crates/grade-core     一個 LightCraft Session（這次開啟的照片＋儲存的資料庫），純 Rust，可在本機測試
 ├─ src/storage.rs    資料庫檔案的無損壓縮容器（自己的程式碼，不依賴 LightCraft）
 └─ src/upstream.rs   ★ 唯一呼叫 LightCraft 的檔案
（LightCraft 本身不在 repo 裡：Cargo.toml 直接依賴上游 git repo 的 main，Cargo.lock 記錄確切的 commit）
```

網頁裡的每個編輯動作，都是 LightCraft 引擎自己的**指令**：`develop.set`、`develop.targeted`、`develop.wbPick`、`curve.reset`、
`crop.drag`、`crop.straighten`、`spot.add`、`mask.add`、`mask.brushStroke`、`mask.update`、`redeye.add`、`history.restore`、
`version.create`、`edit.undo`…，參數就是 LightCraft 文件（`docs/control-protocol.md`、`docs/mcp.md`）裡的 JSON。
所以每個工具的行為（自動找修復來源、紅眼偵測瞳孔、裁切框限制在照片內、白平衡換算、遮色片計算、歷史紀錄合併…）都跟桌面版一致，
網頁只負責畫介面與把滑鼠／手指動作轉成指令。

## 跟著 LightCraft 更新，盡量不用改程式

1. **只有一個檔案碰上游 Rust API。** `crates/grade-core/src/upstream.rs` 是唯一 `use lightcraft_*` 的地方（測試除外）。
   上游改了函式參數，只要改這個檔案；wasm 介面與網頁不受影響。
2. **主要依賴上游最穩定的介面：指令。** LightCraft 規定「每個功能都要能透過自動化介面使用」，指令 id 與 JSON 參數是它給 AI 代理與控制通道用的公開介面。
   本專案把指令原封不動送進引擎（只開放編輯類的命名空間），上游新增參數或修正行為，網頁直接受益。
3. **滑桿來自上游的控制項清單**（id、範圍、預設值、軌道顏色），**文字來自上游的翻譯檔**；上游新增的滑桿會出現在該區塊的「更多」裡。
4. **相依版本跟上游一致。** `scripts/sync-lock.sh` 以上游的 `Cargo.lock` 為起點；craft-libs 等上游再依賴的函式庫，
   用的就是 LightCraft 自己鎖定的版本（上游測過的組合）。
5. **照抄的部分會被追蹤。** 介面版面、手勢、少數 egui 介面才有的規則（JPEG 的相對白平衡刻度、遮色片控制點的幾何）是照 LightCraft 的
   `ui-egui` 實作的，註解都寫明出處；這些上游檔案列在 `scripts/upstream-watch.txt`，有變動時自動更新的報告會列出來。
6. **自動更新與把關。** `.github/workflows/update-lightcraft.yml` 每天把 `Cargo.lock` 裡的 LightCraft 移到上游最新的 commit → 同步上游的 `Cargo.lock` →
   本機測試（真的跑 LightCraft 指令：滑桿、遮色片、斑點、紅眼、裁切、目標調整、滴管、匯出、DNG RAW）→ 建置 wasm →
   用 Chrome 以滑鼠操作整個網頁（拖滑桿、拖曲線、拖色輪、在照片上裁切／塗抹／畫遮色片／框紅眼、歷史紀錄、版本、編輯前／後、匯出、RAW、手機版面）。
   全部通過才 commit 並發佈到 GitHub Pages；任何一步失敗就**不發佈**（網站維持在前一版），並開一個 `lightcraft-update` issue。

實測：`upstream.rs` 同一份程式碼在 LightCraft **v0.21.1** 與 **main（0.22.0 之後）** 都能建置並通過全部本機測試；
兩版之間上游改過的 API（`embedded_lens` 的型別、`Meta::camera_name` 是新加的）都在這個檔案裡吸收掉了。

預設追蹤上游 `main`（上游 CI 通過才會合併）。只想跟正式版：在 repo 的 Settings → Secrets and variables → Actions → Variables
新增 `LIGHTCRAFT_TRACK = release`。手動執行 workflow 時也可以指定任一 branch、tag 或 commit。

### 已知的上游問題

LightCraft 的 RAW 載入在「移除熱像素」開啟時（RAW 預設開啟）會呼叫 `std::time::Instant::now()`（`crates/engine/src/files/load.rs`），
這在瀏覽器的 wasm 會直接中止。網頁版因此在 RAW 解碼時略過感光元件層的熱像素修補（其餘 RAW 處理不變）；上游修正後，刪掉
`upstream.rs` 裡那一行判斷即可。

## 本機開發

需要：Rust stable（≥ 1.95）、`wasm32-unknown-unknown` target、與 `Cargo.lock` 中 `wasm-bindgen` 版本相同的 wasm-bindgen-cli、Node 20 以上（只有測試需要）。

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.129 --locked   # 版本以 Cargo.lock 為準，build 腳本會提示

cargo test -p grade-core          # 用 LightCraft 引擎跑的本機測試（第一次會從 GitHub 抓 LightCraft）
scripts/build-web.sh              # 輸出到 dist/（--dev：較快的除錯版）
npm install && npm run serve      # http://127.0.0.1:8080/
npm run test:e2e                  # 用本機 Chrome 操作整個網頁，截圖在 tests/e2e/out/
npm run test:formats -- <資料夾>   # 用瀏覽器版 wasm 開啟資料夾裡每個檔案，列出開不了的（預設：範例格式）
```

手動更新上游：`scripts/update-lightcraft.sh`（或 `release`、任一 branch／tag／完整 commit），然後重跑上面的測試。
想用本機改過的 LightCraft 開發：在 `Cargo.toml` 加上 `[patch."https://github.com/storytold/lightcraft"]`，把各個
`lightcraft-*` 指到本機路徑（Cargo.toml 的註解有範例），不要提交這段。
網址參數：`?lang=en`、`?lang=zh-Hant`、`?lang=ja`… 指定介面語言。

## 部署到 GitHub Pages

1. 把這個 repo 推上 GitHub（LightCraft 由 cargo 從 `https://github.com/storytold/lightcraft` 抓取，不需要 submodule）。
2. Settings → Pages → Build and deployment → Source 選 **GitHub Actions**。
3. 推到 `main` 會自動執行 `.github/workflows/site.yml`：建置、測試、發佈。
4. 自動更新 workflow 會直接 push 到 `main`。如果 `main` 有分支保護，需要允許 `github-actions[bot]` 推送。

任何靜態主機都可以放 `dist/`，只要 `.wasm` 以 `application/wasm` 送出；不需要 COOP／COEP 標頭。

## 限制與備註

- **下載大小**：wasm 約 18 MB，gzip 約 6 MB（brotli 約 4 MB）。整個 LightCraft 引擎（所有解碼器、指令、編碼器）都在裡面；
  瀏覽器會快取，第二次開啟就不用再下載。
- **預覽解析度**：編輯時以畫面大小（× 縮放 × 螢幕密度，最多 4096 px）即時算圖，拖曳時用草稿品質；匯出時從原檔完整解碼。
- **鏡頭或透視校正時的遮色片**：遮色片座標在校正之前（同 LightCraft）。網頁取樣 LightCraft 的校正對應（48×48 網格內插），
  控制點、圖釘與筆刷落在算圖上的同一處（實測誤差約 1 px）。
- **同時開啟的照片**：這次開啟的照片檔都留在記憶體裡（切換與縮圖需要），一次開很多張大型 RAW 會吃掉不少記憶體。
- **版本的時間**：LightCraft 的瀏覽器版用固定的時鐘，版本顯示的建立時間不是實際時間。
- **手機記憶體**：很大的 RAW 匯出「原始尺寸」可能超出手機瀏覽器的記憶體，可以選較小的長邊。
- **AVIF** 由瀏覽器解碼，只有 8 位元 sRGB（HDR／10 位元的 AVIF 會失去高位元資訊）；需要支援 AVIF 的瀏覽器（Chrome 85+、Firefox 93+、Safari 16.4+）。

## 授權

本專案與 LightCraft 相同：MIT OR Apache-2.0。LightCraft 的名稱與商標屬於其作者；本網頁只以文字註明使用 LightCraft，未使用其品牌圖檔。
介面圖示是本專案自己畫的線條圖示。
