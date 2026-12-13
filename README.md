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
- 五線譜（OpenSheetMusicDisplay 繪製）
- 點音符修改音高、長度、歌詞；貼上整首歌詞自動一字一音
- 吉他／烏克麗麗／曼陀林和弦圖（自製指法產生器）、曲首和弦總表、移調夾建議
- MusicXML 匯出含旋律、歌詞；PDF 可印簡譜、五線譜或和弦譜
- 鋼琴伴奏（初級／中級／高級）：依和弦與旋律自動編寫大譜表；可跟原曲一起播放（或只聽鋼琴）、匯出鋼琴譜 MusicXML 與 MIDI（速度跟原曲對齊，可放進 GarageBand）

## 檔案結構

```
index.html, css/, sw.js, manifest.webmanifest   PWA 外殼
js/analysis/     分析演算法（全部自製，無第三方套件）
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

唯一的第三方套件：
- OpenSheetMusicDisplay 3.0.0（BSD-3-Clause，可商用）：五線譜繪製，切到「五線」時才從 jsDelivr CDN 載入，之後離線快取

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
