# 混音、分軌與譜面錯誤對照

這次提交驗證工具、結果和本機鼓件編號修正。不修改線上自動選型或拍格，也不發佈錄音、逐音標註或模型權重。三個輸入分開跑：原混音、模型估計的分軌、原始獨立錄音。原始分軌是診斷對照，不必然是每個辨識器的最佳輸入。

## 評分定義

- **原始秒數**：同音高／同鼓件、起音 ±50 ms、一對一配對，額外音和漏音均進 F1。鋼琴的「含音尾」再限制誤差 ≤50 ms 或參考音長 20%（取較大值）。原始鼓件把踩鈸及其他鈸合併為現行四類總分；若模型能區分，另外計算 5 類（踩鈸／其他鈸分別），不把四類 DSP 誤當能分出開閉踩鈸。未支援的候選鼓件保留在原始分母，不硬放進鼓譜。
- **譜面**：用同一套官方隨附的拍點／下拍資料，將參考和預測都交給 SongTrace 現行 MusicXML 匯出器。讀回音符、同時音和跨線連結，計算差異：先保留完全相同事件，再配對同起點的音長修改、同音高／鼓件且半拍內的移位、同格的替換，剩餘算新增或刪除。這是**手改量的估計**，不是實際點擊數；也不評左右手、聲部、可讀性、踏板或採用其他拍格時的結果。
- **拍格影響**：只用參考事件量測四等分拍格造成的起音位移，不把這段誤差歸咎於模型。鼓譜只比較同一測試片段內有完整拍點標註的完整小節，依實際小節數換算每八小節的估計手改量；原始 F1 仍用各自完整的 16 秒。
- **上線門檻**：不要因單首或只靠分離音質提升就換預設。至少要在不同樂曲維持「八小節的預估手改量下降」、且高頻鼓件／低音鋼琴不退化；研究用途權重不裝進公開站。

## 資料與重跑

- **鼓**：固定 [MDB Drums release](https://github.com/CarlSouthall/MDBDrums/tree/b29e2d63c3a023506f4bf353c5b2e8a558eed135)，使用隨附的混音、鼓錄音、subclass 標註及 `.beats` 參照拍格。片段位置見 [固定清單](../tests/cases/mdb-mix-windows.tsv)。Disco、ModalJazz、Reggae、SpeedMetal 未用於本專案先前的已記錄對照；不代表上游模型未見。Punk、FusionJazz 曾用於通鼓診斷，本輪仍只當診斷，不混入這四段。舊 MDB 標註不保證每次非常弱的擊打都有記載。
- **鋼琴**：原規劃的 [KRAISLER 原始分軌／演奏 MIDI](https://zenodo.org/records/21082251) 下載未取得；可讀的鏡像僅有二重奏混音與分數事件對時，不能當作原始分軌。改用 [MAESTRO](https://magenta.withgoogle.com/datasets/maestro) v3 官方測試分割的兩段真正鋼琴實錄及同步 MIDI，與 [ASAP](https://github.com/CPJKU/asap-dataset/tree/4097b45757bed854818cf87e77b92323ebf90615) 的人工校對拍點對照（[錄音與 MIDI 鏡像](https://github.com/pymatchmaker/matchmaker-benchmark-data/tree/07f176614f2b00a3373e772ba684ba896ff44a41/asap)）。Beethoven Op.10 No.1 第一樂章 Hou02M 加入 MDB Reggae；Chopin Op.10 No.12 HuNY03M 加入 MDB SpeedMetal。兩段伴奏原混音的官方分軌資訊均無鋼琴。伴奏在各自八小節相對鋼琴 RMS 為 −3 dB，原 MIDI 不改；如峰值超限只線性縮放整段混音。**這是把兩個實錄相加的受控干擾，不是同場演出的流行歌，也不保證對上游模型未見。**
- **模型**：SongTrace v47 的 DSP、Basic Pitch＋DSP 音尾及桌面 16 秒窗 Transkun ONNX 未改。估計鋼琴用 [HTDemucs 六軌](https://github.com/facebookresearch/demucs) `5c90dfd2-34c22ccb.th`；估計鼓用四軌 `955717e8-8726e21a.th`，兩個都取原混音、`--shifts 0 --float32`。鼓轉譜候選為 [ADT_STR tau 0.8](https://huggingface.co/Pierfrancesco/adt-str/tree/07afc8ccf7a9ae3efd2532df7868e5abcf317cff/setting-tau-0.8)，固定 [程式版次](https://github.com/pier-maker92/ADT_STR/tree/ce00233422cae0155545d4c897d9a9d6194910e1)。HTDemucs 權重[僅供研究](https://github.com/facebookresearch/demucs/issues/327#issuecomment-1134828611)。

### 指令

```sh
node tests/mix-score-audit-test.mjs
python tests/prepare-piano-stress.py PIANO_AUDIO PIANO_MIDI ASAP_BEATS BAND_AUDIO /tmp/clip --meter 4
demucs -n htdemucs_6s --two-stems piano --shifts 0 --float32 /tmp/clip-mix.wav
SONGTRACE_TK_ASSETS=/tmp/pinned-transkun node tests/benchmark-events.mjs transkun /tmp/clip-mix.wav /tmp/piano-events.json
node tests/benchmark-events.mjs basic-pitch /tmp/clip-mix.wav /tmp/basic-events.json
```

把鋼琴檔案路徑填在 manifest：`[{"id":"clip","mode":"piano","doc":"clip-doc.json","reference":"clip-ref.json","variants":{"mix":"piano-events.json"},"start":...,"end":...,"measures":8}]`。秒數從 `clip-meta.json` 讀。其他版本用同一份 doc／reference 並加入 `variants`。可設 `SONGTRACE_TK_NATIVE` 指向 ONNX Runtime Node，仍使用 SongTrace 相同的前後處理。

鼓的工作資料夾格式見 [轉檔腳本](../tests/mdb-audit-inputs.py)。按固定清單裁切混音與原始鼓錄音到相同起迄，從相同混音取得估計鼓軌，再將三者交給 `tests/benchmark-events.mjs drum-dsp` 或固定 ADT_STR（取未量化的鼓 MIDI）。然後：

```sh
python tests/mdb-audit-inputs.py /tmp/work
node tests/mix-score-audit.mjs /tmp/work/audit-drum/manifest.json /tmp/drums-result.json
```

## 結果與改動

### 鋼琴：沒有證據支持預設先分軌

每格依序為「起音 F1／含音尾 F1／八小節預估手改量」。用同一個八小節範圍評分。

| 方法 | Beethoven＋Reggae（85 音） | Chopin＋SpeedMetal（220 音） |
| --- | ---: | ---: |
| Basic Pitch＋DSP 音尾直接讀混音 | 65.95%／33.51%／70 | 38.98%／23.00%／195 |
| Transkun 直接讀混音（現行桌面） | 97.67%／76.74%／19 | 91.73%／80.85%／42 |
| 先用六軌 HTDemucs 取鋼琴，再用 Transkun | 93.33%／59.39%／32 | 94.31%／80.57%／34 |
| Transkun 讀原始鋼琴錄音 | 100.00%／87.06%／10 | 98.62%／88.02%／22 |

分軌在第一段增加 13 處、第二段減少 8 處，合計比直接讀混音多 5 處；不適合改成一律分軌。即使用參考 MIDI，現有拍格也令 Beethoven 及 Chopin 分別有 **3／85、10／220** 個起音移動超過 50 ms；而兩段直接讀混音的主要錯誤之一是音尾，不是把所有問題歸給拍格。下一輪應用真正同場錄製的歌曲或二重奏重測，再決定是否對某些混音啟用分離。

### 鼓：分軌有用；先修正模型輸出被讀成錯的鼓件

四首主樣本共有 444 個原始鼓點。每首用第一段內有完整基準拍格的 7 小節，合計 28 小節來估算手改量。ADT_STR 行為維持同一權重與預測秒數，**只換鼓件編號解讀**。

| 方法 | 原混音 F1／每 8 小節預估手改 | HTDemucs 鼓軌 F1／預估手改 | 原始鼓軌 F1／預估手改 |
| --- | ---: | ---: | ---: |
| SongTrace DSP | 43.52%／110.9 | 67.83%／48.6 | 63.99%／53.7 |
| ADT_STR 舊讀法（v47 本機版） | 51.92%／67.7 | 82.68%／26.0 | 67.70%／48.6 |
| ADT_STR 修正編號 | 50.31%／62.3 | 82.45%／23.1 | 74.13%／40.3 |

- tau 0.8 checkpoint 的 `ADTOF_mapping: false` 輸出的是[自訂縮減鼓件編號](https://github.com/pier-maker92/ADT_STR/blob/ce00233422cae0155545d4c897d9a9d6194910e1/utils/mapping_utils.py)，而其 MIDI 寫出器直接寫下這些編號。舊版把 43 當通鼓而不是踏板踩鈸，把 46 當開踩鈸而不是 crash，把 48 當通鼓而不是 ride。修正後在寫入 SongTrace 鼓譜或匯出 MIDI 前，先轉到標準鼓件編號；不明或額外打擊不硬塞進鼓組。
- 在四首本來就**沒有通鼓標註**的分軌樣本，通鼓誤報由 **30 → 4**，其他鈸類命中由 **0／64 → 4／64**。整體起音 F1 略降（約 0.23 個百分點），但同樣事件的譜面修改由 91 處降到 81 處。不能把這解讀成所有鈸已抓準。
- Punk、FusionJazz 的通鼓診斷有 13 個通鼓標註，分軌 ADT_STR 修正後命中 10 個，預測由 12 降至 11 個，通鼓 F1 從 80.00% 到 83.33%。和沒調整過的四首分開報。
- 分軌 ADT_STR 在 **Reggae** 比同一分軌的 DSP 更差（預估每八小節 43.4 對 33.1）。因此沒有修改公開版或本機版的自動引擎規則。下一個鼓研究目標是驗證更強的踩鈸／其他鈸分類，不把目前四類譜面當成可辨識每種鈸的證據。

完整聚合結果：[鋼琴](../tests/results/piano-mix-stress.json) · [鼓](../tests/results/mdb-mix-score.json)。更新本機版需拉取新版程式並重啟本機服務，無需重新下載模型。GitHub Pages 鼓的 DSP 及鋼琴 Transkun 預設不變。
