# SongTrace｜聽歌記譜

上傳音檔，自動轉出和弦譜，轉錯可以直接改。全部在瀏覽器裡分析，音檔不會上傳。

網址（啟用 GitHub Pages 後）：`https://stevenmusic.github.io/SongTrace/`

## v1 功能

- 上傳 mp3／m4a／wav，或螢幕錄影的 mov／mp4（只保留聲音、自動剪掉頭尾靜音）
- 從 YouTube、Bilibili 等影音連結匯入：貼連結 → 開影片 → 螢幕錄影 → 選錄影檔（平台不允許直接下載，所以不走伺服器）；Android 可從 App「分享」到 SongTrace
- 分析 BPM、拍點、小節線、調性、和弦、段落（有進度條，分段處理以節省記憶體）
- 點小節修改和弦（拍位、根音、種類、轉位、AI 候選）；AI 沒把握的和弦用黃色標示
- 拖拉第一拍與小節線處理弱起，和弦自動重新對齊（手動改過的保留）
- 段落自動辨識（Intro／Verse／Chorus…），改一段副歌，其他副歌一起更新
- 和弦三種顯示：英文（C/E）、級數（1/3，或羅馬數字 I/3）、兩者一起；延伸音 G7(b9,#11,13)
- 一鍵轉調（依五度圈拼寫）、中途轉調、小調 vi／i 系統
- 點小節從那裡播放原曲、A-B 循環、慢速播放（不變調）
- 每個修改都能復原，也能回到 AI 最初的結果
- 匯出 MusicXML（MuseScore 可開）與 PDF
- 作品自動存在手機上（IndexedDB）
- 免費版：前 60 秒、只有和弦、不能匯出；付費版（Gumroad 月費）：完整功能

## 付費版功能（原本規劃在 v2、v3，已提前完成）

- 人聲旋律辨識（自製演算法：諧波加總 + Viterbi 音高追蹤），也用旋律改善和弦辨識
- 簡譜：1=調、高低音點、底線、附點、延長線、連結線、和弦在上、歌詞在下、每行時間；播放時跟著亮
- 五線譜（OpenSheetMusicDisplay 繪製，套用 ScrollScore 的記譜規則：Bravura 符頭與記號、延音線、符尾、段落框、力度對齊等）
- 點音符修改音高、長度、歌詞；貼上整首歌詞自動一字一音
- 吉他／烏克麗麗／曼陀林和弦圖（自製指法產生器）、曲首和弦總表、移調夾建議
- MusicXML 匯出含旋律、歌詞；PDF 可印簡譜、五線譜或和弦譜
- 鋼琴伴奏（初級／中級／高級）：依和弦與旋律自動編寫大譜表；可跟原曲一起播放（或只聽鋼琴）、匯出鋼琴譜 MusicXML 與 MIDI（速度跟原曲對齊，可放進 GarageBand）
- 鋼琴音色：ScrollScore 調整過的 Salamander 三角鋼琴（16 層力度、漸層混合、半踏板、制音器、音樂廳殘響）；第一次播放時只下載這首用得到的音，之後存在手機上

## 檔案結構

```
index.html, css/, sw.js, manifest.webmanifest   PWA 外殼
js/analysis/     分析演算法（自製；唯一例外是人聲分離模型，見下方）
models/          人聲分離模型（Spleeter，MIT）
js/theory/       樂理：拼寫、級數、轉調、簡譜、和弦指法、鋼琴編曲
js/model/        作品資料、復原紀錄、本機存檔
js/ui/           畫面
js/export/       MusicXML（旋律譜、鋼琴譜）、MIDI、PDF
js/license-config.js  付費設定（Worker 網址、公鑰、Gumroad 網址）
license/         授權：worker.js（Cloudflare）、mtk-license.js（共用前端模組）、keygen.html、admin.html
docs/設定教學.md  只用 iPad 設定 Gumroad 與 Cloudflare
tests/           和弦命中率測試（tests/run.html 可在 iPad 執行）
```

## 套件與授權

分析、簡譜、和弦圖全部是自己寫的程式或瀏覽器內建功能（Web Audio、IndexedDB、WebCrypto）。

第三方套件與素材：
- OpenSheetMusicDisplay 2.0.0（BSD-3-Clause，可商用）：五線譜繪製，放在 `vendor/`（讀不到才用 jsDelivr CDN）。用 2.0.0 是因為 ScrollScore 的記譜規則是針對這一版寫的
- 人聲分離（抓旋律前先把人聲從混音裡分出來，伴奏才不會被寫進旋律）：
  - 模型：Deezer Spleeter 2stems 的人聲模型（MIT），ONNX 版由 sherpa-onnx 轉換（Apache-2.0），`models/spleeter-vocals.onnx`（39MB）
  - 執行：onnxruntime-web 1.31.1（MIT），`vendor/ort/`（15MB）
  - 第一次抓旋律時下載，之後存在手機上（App 更新也不用重新下載）；下載失敗會自動改用完整混音抓旋律
  - 前後處理（頻譜、遮罩、還原）是自己寫的：`js/analysis/separate.js`
- 鋼琴取樣（從 ScrollScore 的 `piano/` 讀取，不放進本專案）：
  - Salamander Grand Piano V3，Alexander Holm，CC BY 3.0（可商用，需標示出處）
  - Accurate-Salamander Grand Piano V6.2，Chisato Yamauchi（同 CC BY 3.0）
  - 音樂廳殘響：Detmold SRIR，CC BY 4.0
  - App 內「設定」最下面有同樣的出處說明

## 記譜規則（與 ScrollScore 同步）

`js/ui/engrave.js` 是 ScrollScore `index.html` 第 3428–5873 行原封不動的複製（檔頭寫著來源 commit），外面加上幾個接口（engraveXML、engraveSetup、engraveAfterLoad、engraveRender、engraveSVG）。
ScrollScore 改了記譜規則時：把同一段重新複製進來、保留檔頭和檔尾接口即可。行號如果移動了，找 `function osmdCrashGuardMusicXML` 前面到 `function engraveLineWeights` 結束那一段。
除錯：在瀏覽器主控台輸入 `ENGRAVE_SKIP = ['reshapeTies']` 可以關掉某條規則（`'all'` 全關）。

刻意避免：Essentia.js（AGPL）、SoundTouchJS（LGPL）、Rubber Band（GPL）、madmom 的模型（CC BY-NC-SA）。
之後若要更準的旋律辨識，可考慮 Spotify Basic Pitch（Apache-2.0）。

## 資料結構

`doc.melody`：`[{ s, d, p, l }]`（開始格、長度格、MIDI 音高、歌詞；一格 = 十六分音符）
`doc.arrangements`：移調夾、和弦圖選的按法
鋼琴伴奏不存檔，每次依目前的和弦與旋律即時產生（改和弦、改旋律、轉調都會跟著更新）

## 開發者測試（需要電腦）

```
node tests/run-node.mjs           # 樂理單元測試 + 合成歌曲的和弦／旋律命中率
node tests/bench.mjs              # 擬真合成曲（鼓、人聲、殘響）的準確度基準
node license/worker.test.mjs      # 授權 Worker
node license/mtk-license.test.mjs # 前端授權模組 + Worker 整合
```

## 樂器辨識（單獨音軌）

開啟作品後，選「更多 → 樂器辨識」，依鋼琴、鼓、吉他、貝斯選擇模式。分析只在本機進行，結果可逐個定位到原音，並可下載保留原始秒數的 MIDI。這個工具不會改寫作品裡已編輯的人聲旋律、和弦或歌詞。請用單樂器錄音或已分離的音軌；不會從混音判定每個音屬於哪件樂器。鼓組分類是大鼓、小鼓、通鼓、鈸／踩鈸的估計，不是旋律音高。

## 桌面編輯器與檔案匯出

寬版編輯器的右側提供常用編輯工具、段落導覽，底部提供可拖曳的播放進度；空白鍵播放／暫停，Ctrl/Cmd-Z 復原，Ctrl/Cmd-Shift-Z 或 Ctrl/Cmd-Y 重做。上方的 MusicXML、PDF 按鈕會依目前譜面輸出：在鋼琴譜視圖匯出大譜表，其餘視圖匯出旋律與和弦。PDF 使用獨立 A4 版面，從瀏覽器列印視窗選擇「另存為 PDF」。手機仍可從更多選單匯出。

## 準確度測試與研究

- [辨識演算法與文獻稽核](docs/detection-audit.md)
- [採譜模型與分軌實錄比較](docs/model-selection.md)
- [真實鼓混音、鋼琴干擾與譜面修改量](docs/mix-to-score.md)
- [高精度鋼琴、電腦本機鼓辨識與安裝](docs/high-accuracy.md)
- [樂器辨識驗證](docs/instrument-accuracy.md)
- `node tests/detection-regression.mjs`（慢速拍點、無可靠速度、鼓點不產生假和弦）
- `node tests/instruments.mjs`（鋼琴、鼓、吉他、貝斯的起音與音高基線）
- `node tests/accuracy.mjs --vocals`（依絕對時間評分節拍、第一拍、和弦及旋律；需較長時間）

合成資料不等於真實歌曲的準確度；請依相同標註與固定測試集比較版本。

辨識時只選樂器及（選填）單樂器音軌。SongTrace 自動選模型：桌面鋼琴優先用 Transkun V2，行動裝置與低記憶體裝置用 Basic Pitch；吉他單軌用 Basic Pitch。公開版鼓辨識使用訊號分析，已安裝的本機版自動套用 ADT_STR，已啟用研究分軌的作品原音會先用 HTDemucs。如果改用備援方法，結果會明確標示。不改動作品原音或上傳錄音。`node tests/auto-instrument.mjs` 驗證自動選擇，桌面畫面回歸可安裝 Playwright/Chromium 後執行 `node tests/desktop-ui.cjs`。

實錄基準與來源見 [探索性實錄測試](docs/real-recording-benchmark.md)。使用自己的 WAV 和 {"beats":[...],"downbeats":[...]} 秒數標註執行 `node tests/real-beats.mjs audio.wav annotations.json 30`，便能比較前 30 秒的絕對時間拍點／第一拍 F1。

鼓組重疊擊打及實錄評估見 [鼓組辨識驗證](docs/drum-evaluation.md)。小節第一拍的證據不足時會提示待確認，可在小節線工具手動調整；暫用格線不會被當成已驗證的速度或第一拍標在匯出的譜上。

### 四譜種工作台

作品在同一播放器和拍格下切換 Lead Sheet、鋼琴、吉他與鼓譜。Lead Sheet 下保留五線、簡譜及和弦編輯；鋼琴保留初／中／高三級和原演奏辨識入口。吉他單音版對齊標準寫譜音高的五線與六線（MusicXML 記錄響音低八度），可匯出配對譜，不改原旋律。多聲部完整獨奏尚未開放。

鼓譜從作品原音辨識，依作品拍格量化，保留同時擊打；目前四類，不擅自細分開閉鈸。辨識結果留在本次工作台、可跨頁籤返回，關閉作品後需重新辨識。預覽與 A4 PDF 共用原有 ScrollScore `engrave.js`，已與 ScrollScore 提交 `39190e8` 的同段記譜規則比較。曲名與歌詞仍用文字字體；樂譜符號遵循 ScrollScore 的 Bravura 規則。

鋼琴繼續讀取 ScrollScore 的 Salamander 取樣。鼓譜從目前播放位置試聽最長 20 秒，使用 ScrollScore 的 **Wilkinson Audio Naked Drums** FLAC（[取樣來源](https://github.com/stevenmusic/drum-samples)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）。四類辨識結果以代表性鼓件播放；取樣相同，不宣稱重現 ScrollScore 完整混音鏈、鼓件細分或原錄音力度。載入失敗會明示，不暗換音色。
