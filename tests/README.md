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
目前：和弦約 95.4%、根音約 95.7%、旋律約 91%、休止誤判約 10%。
（2026-12 起合成曲重複的段落唱同一段旋律，像真的歌；之前每次都是隨機旋律，那時的數字是和弦 94.5%、旋律 93%，不能直接比。）
注意：合成人聲比真人好辨識很多（旋律 92% 對真人的 56%），旋律一定要再用下面的 MIR-1K 驗證。

## 段落基準測試（需要電腦）

```
node tests/sections.mjs        # 16 首合成曲（見下）
```

- 8 首（real-101～108）：Intro 4、Verse 8、Chorus 8、Verse 8、Chorus 8、Bridge 4、Chorus 8 小節
- 4 首有導歌（pre-201～204）：Intro V P C V P C B C（導歌 4 小節）
- 4 首像晴天（skip-205～208）：Intro V P C C 間奏 P C C（第二次跳過主歌直接回導歌）
- 導歌的和弦和主歌一模一樣，只有旋律不同；重複的段落唱同一段旋律；前奏、間奏沒人唱

量兩件事：段落開頭有沒有切在同一個小節（多切的也算錯）、每小節的段落名稱對不對。

| 做法 | 邊界 F | 名稱 |
|---|---|---|
| 舊：整首用同一個 4 小節格子（試 4 種起點） | 68.8% | 84.4% |
| 新：逐處找段落邊界＋整首一起決定兩句合成一段 | 91.7% | 87.5% |
| （以上是舊的 8 首、隨機旋律） | | |
| 16 首：只看和弦和音色 | 84.5% | 81.5% |
| 16 首：加上旋律、導歌規則、分組改成跟任一次相同即可 | 96.9% | 98.4% |

段落的基本邏輯（2026-12）：
- 和弦一樣、旋律不同的是不同段落（晴天「故事的小黃花」主歌和「為妳翹課的那一天」導歌都是 Em7 Cadd9 | G D/F#；
  每拍唱的音比對：同一段重複約 0.75、不同段約 0.3）。兩小節都有人唱時，旋律不像就扣分（像的不加分）。
- 導歌（Pre-Chorus）：每次出現都緊接著副歌，第一次出現前面已經有別種有人唱的段落（主歌）。
- 分組：跟組裡任何一次出現清楚相同就算同一組（某次副歌和弦抓錯，跟其他次比還是像）。
- 最後一次副歌之後是 Outro。
- 還做不到：主歌、導歌、副歌和弦完全一樣（pre-203），而且某次和弦抓錯時；沒有旋律資料（免費版）時分不出主歌和導歌。

晴天（本機測試，不放進 repo）：舊做法每一段都晚一小節（副歌 30–37）；新做法副歌 29–36、37–44，從 G 開始。
旋律寫法（2026-12）：字和字之間一個八分音符以內的空隙算進前一個音（空隙裡有拍頭就保留休止），
從遠的音滑進來的一格短音併進下一個音。晴天主歌 4 小節「音高和位置都對」58% → 76%、合成曲旋律 92.4% → 93.2%；
MIR-1K 音高 RPA 56.3% → 56.6%，但逐格的「沒唱卻有音」50% → 57%（MIR-1K 的答案是逐格發聲，換氣空檔也算沒唱；樂譜慣例是寫成連起來的音）。
切音符改成「先找字、再定音」（2026-12，`NOTE.mode = 'seg'`）：舊做法每一格各自取音高再把一樣的接起來，
唱歌時的滑音、抖音會被切成一串差一兩個半音的短音（看起來像很多轉音）。新做法：
1. 字的開頭：分離人聲的音量谷底（深 4 dB 以上；沒有分離人聲時用旋律音高本身的強度谷底）；谷底的深度當證據，深 5 dB 以上才算「一定是新的字」。
2. 音高：整數半音的 Viterbi（偏離越多成本越高，換音要付成本；在字的開頭換音比較便宜），音高先用顯著度峰值內插到半音以下，
   再用歌手自己的音準（穩定長音的平均偏差）校正。
3. 同一個字裡比 0.75 格（至少 0.12 秒）還短的音併進旁邊較長的音，一個字通常一個音；音的開頭對齊字的谷底。
晴天主歌（98 音，不含 Re So So 兩小節）：碎音 37% → 30%（同範圍 29 → 21 個，正確答案本身有 18 個）、音高 80% → 79%、音高+位置 77% → 71%；
合成曲旋律 91.3% → 92.0%；MIR-1K（100 段）寫成譜 56.0% → 55.9%、音高追蹤 81.0% → 81.4%。
已知：歌手唱偏低時 G 和 F# 只差不到半音，兩種做法都會錯；晴天最後一次副歌第 72 小節分離人聲裡是 G#4–A4，前兩次副歌是 G3，錄音本身唱法不同。
試過但沒用：分離人聲後用「前後幾秒」的音量基準判斷有沒有在唱（MUSDB18 音高 71.7% → 70.8%、沒唱有音 1.6% → 2.6%）。

和弦和人聲（2026-12）：判斷和弦前會扣掉人聲的音高，但人聲多半唱和弦音，伴奏同一個音也一起被扣掉
（晴天尾奏人聲唱 G、D → G Cadd9 Am7 C D 變成 G Am Am Am）。有分離人聲時，只在真的有人唱的地方，
被扣掉的頻率改用「混音減人聲」補回；沒人唱的間奏不補（那裡被扣掉的是樂器主旋律，本來就不是和弦音）。
晴天整首（第 13–60、71–86 小節逐拍）95.7% → 97.3%，尾奏 75% → 100%；沒有分離人聲時結果不變。
另外：兩小節的低音差不多一樣強（≥ 98%）時兩個都算可以互相參考；段落改用最後確定的和弦再分一次；
最後一次副歌之後的段落一律叫 Outro。合成曲、GuitarSet 數字不變，段落名稱 87.5% → 89.6%。

試過但沒用：「前一小節屬和弦、這小節主和弦就是段落開頭」——ii–V–I 的歌在句子中間就有 V→I，會切錯（SEG.cad 預設 0）。

## 真實錄音基準（GuitarSet）

真人彈吉他伴奏 + 人工標註和弦（CC BY 4.0，Xi et al. 2018）。資料不放在 repo，從 zenodo.org/records/3371780 下載
`audio_mono-mic.zip` 與 `annotation.zip`，解壓縮後：

```
node tests/guitarset.mjs <音檔資料夾> <標註資料夾> SS Rock BN    # 加 -v 看每一段
```

目前（全部 180 段，分析一律先轉成 22050Hz，跟 App 一樣）：根音 74.0%、和弦 68.1%、速度正確 118 段。

## 真人演唱旋律基準（MIR-1K）

華語流行歌卡拉 OK（左聲道伴奏、右聲道人聲，人工標註音高；Hsu & Jang 2010，研究用）。資料不放在 repo。
下載 `Wavfile/*.wav` 與 `PitchLabel/*.pv`，放在同一個資料夾的 `wav/`、`pv/` 底下：

```
node tests/mir1k.mjs <資料夾> [最多幾段]
```

量三層：音高追蹤（每 20 毫秒）、寫成譜的旋律、以及「把正確答案用同一套方法寫成譜」（寫成譜本身就有的誤差，
例如業餘歌手音準飄、滑音、換音不在格線上）。第一行是「我們的譜」和「用正確答案寫的譜」一樣的比例。
目前（200 段）：音高追蹤 75.8%、寫成譜 56.4%（正確答案寫成譜 71.1%）、和答案寫的譜一樣 64.7%。

## 使用者的診斷資料

App「⋯ → 匯出診斷資料」會存一個 json（聲音特徵 + AI 結果 + 使用者改好的結果，不含音檔）。重跑辨識並和使用者的答案比對：

```
node tests/diag.mjs 檔名-songtrace-debug.json --bars
```

## 真實歌曲旋律（MUSDB18，伴奏很滿的混音）

MIR-1K 是卡拉 OK（人聲很大聲），看不出伴奏蓋過人聲的問題，所以另外用 MUSDB18 測試集（真實歌曲的分軌，研究用，不放在 repo）：
用同一個音高追蹤程式抓「乾淨人聲軌」當答案，比較「直接從混音抓」和「先分離人聲再抓」。

| 11 首 | 有唱的地方音高對 | 沒唱卻寫了音 |
|---|---|---|
| 直接從混音抓 | 65.2% | 46.8% |
| 先分離人聲 | 71.7% | 1.6% |

晴天主歌／導歌：混音裡人聲是最強音高的時間只有 31%（伴奏的貝斯、和弦音比較強），分離後 64%。
（同樣的分離在 MIR-1K 上沒有差別：那裡人聲本來就最大聲。）

另外試過但沒採用（測試沒有變好）：依調性決定音名（唱不準時優先選調內的音）、慢歌的滑音併入下一個音、
先依音高穩定段切音再對格子、兩段式 HPSS、立體聲中央聲道抽取。


### Detected piano notation (v39)

`node tests/detected-piano-xml.mjs [output.musicxml]` validates an exact 75 BPM, 3/4 pickup + eight-bar note fixture by reading back pitches, timing and ties; tests fine-grid notes and unchanged raw MIDI. The desktop UI regression also runs the real piano DSP worker on an alternate synthesized WAV and exports detected MusicXML/PDF with an explicit independent grid.

### Vocal note-onset audit

See [v40 onset/rearticulation/slide audit](../docs/vocal-onset-audit.md). The new isolated synthetic tests are `onset-offset.mjs`, `melody-same-note.mjs`, and `slide-segmentation.mjs`. `vocal-onsets.mjs` measures independently human-annotated SSVD v2 clips locally, and `compare-vocal-debug.mjs` compares preserved debug exports against separately confirmed manual labels without overwriting prior results. Do not publish private recordings or third-party labels.

### Solo-voice mask / rearticulation (v41)

`node tests/solo-vocal-mask.mjs` verifies the retained melody when accompaniment-only tonality incorrectly removes an isolated vocal, and unchanged mixed-song behavior. `node tests/vocal-reattack.mjs <SSVD directory> <new JSON> [ids...]` scores same-pitch note boundaries and clear sustained-note over-splits on the local human-annotated test set. See [v41 audit](../docs/vocal-reattack-audit.md). The unvalidated consonant/pitch-reset rearticulation candidate was rejected.

### Guitar TAB (v42)

`node tests/guitar-tab.mjs` checks fingerboard paths and conservative technique suggestions. `node tests/guitar-tab-xml.mjs [output.musicxml]` checks MusicXML for tuning, complete technique pairs, rests, pickup and ties. The desktop browser regression exercises the panel, range guard, MusicXML download and printed PDF.

### Piano left hand and vocal boundary attribution (v44)

`node tests/piano-left.mjs` checks slash bass, sustained hand separation, melody rhythm, 3/4 and density. `node tests/vocal-boundaries.mjs` checks independent onset+offset matching, same-pitch re-attacks and false splits. `vocal-onsets.mjs` reports these at each stage in absolute time and includes a labelled nearest-grid timing diagnostic.

- [旋律辨識 Worker 逐階段診斷](../docs/worker-melody-audit.md)

### Vocal performance release

See [performance MIDI release timing](../docs/vocal-performance-release.md) for unit, export, and private audio regression commands.
