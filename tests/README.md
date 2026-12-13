# 測試：和弦命中率

每次改演算法後跑一次，看和弦命中率有沒有進步。

## 在 iPad／iPhone 上跑

1. 打開 `https://你的帳號.github.io/SongTrace/tests/run.html`
2. 第 1 區會自動跑樂理與編輯功能的測試，應該全部通過。
3. 第 2 區：按「選擇原曲音檔」，從「檔案」App 一次選好所有原曲，再按「開始測試」。
4. 頁面會顯示每首歌的命中率，並和上次結果比較（▲ 進步、▼ 退步）。

## 新增一首正確答案

1. 在 MuseScore（或任何記譜軟體）打好這首歌的和弦譜，匯出成 **未壓縮的 MusicXML**（`.musicxml`）。
   - 和弦記號一定要打。旋律可打可不打：有打旋律（第一聲部的音符）就會另外算「旋律音高命中率」；沒打的話用休止符即可。
   - 第一小節要對應音檔的第一個小節；弱起請用不完整小節。
2. 在 GitHub 網頁打開 `tests/cases/`，按 **Add file → Upload files** 上傳 `.musicxml`。
3. 編輯 `tests/cases/index.json`，加一筆：

```json
{
  "name": "歌名",
  "musicxml": "cases/歌名.musicxml",
  "audio": "歌名.m4a"
}
```

`audio` 只寫檔名：**原曲有版權，請不要上傳到 GitHub**（GitHub Pages 是公開的）。測試時從「檔案」App 選，檔名要和這裡寫的一樣。

不想改清單的話，也可以用第 3 區「臨時測一首」，直接選 MusicXML 和音檔。

## 怎麼計算

- **和弦命中率**：根音和大小三和弦都正確的拍數比例（MIREX majmin 標準）。七和弦只看三和弦部分；sus 等和弦不列入計算。
- AI 的拍子和答案的拍子會先自動對齊，所以弱起、多一兩拍或少一兩拍不影響。
- 如果 AI 的拍數是答案的兩倍或一半，代表速度判錯了，頁面會提醒。

## 檔案說明

| 檔案 | 用途 |
|---|---|
| `run.html` / `run.js` | 測試頁（手機、平板都能跑） |
| `unit.js` | 樂理、編輯、匯出的單元測試 |
| `lib/musicxml-read.js` | 讀 MusicXML 正確答案 |
| `lib/score.js` | 對齊與命中率計算 |
| `synth.mjs` / `synth-ref.mjs` | 產生合成歌曲與答案（沒有版權問題） |
| `run-node.mjs` | 開發用，在電腦上執行：`node tests/run-node.mjs` |
| `cases/` | 正確答案（MusicXML）與清單 |

## 擬真基準測試（需要電腦）

```
node tests/bench.mjs          # 8 首擬真合成曲（鼓、吉他刷弦、人聲抖音、殘響）
node tests/bench.mjs 103 105  # 只跑指定的曲子
```

改辨識演算法前後各跑一次，比較和弦、根音、旋律命中率與休止誤判。
目前：和弦約 92%、根音約 94%、旋律約 93.5%、休止誤判約 3%。

## 真實錄音基準（GuitarSet）

真人彈吉他伴奏 + 人工標註和弦（CC BY 4.0，Xi et al. 2018）。資料不放在 repo，從 zenodo.org/records/3371780 下載
`audio_mono-mic.zip` 與 `annotation.zip`，解壓縮後：

```
node tests/guitarset.mjs <音檔資料夾> <標註資料夾> SS Rock BN    # 加 -v 看每一段
```

目前：SS／Rock／BN 108 段，和弦（大小調也對）約 79%（加上調性偏好前 74%）。

## 使用者的診斷資料

App「⋯ → 匯出診斷資料」會存一個 json（聲音特徵 + AI 結果 + 使用者改好的結果，不含音檔）。重跑辨識並和使用者的答案比對：

```
node tests/diag.mjs 檔名-songtrace-debug.json --bars
```
