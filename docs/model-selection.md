# 採譜模型與分軌：第一輪實錄比較

此輪只增加研究工具，不變更 SongTrace 的線上辨識器，也不隨專案發佈模型、錄音或逐音標註。數字是小樣本的 F1（兼顧誤報及漏報），不是整首歌的準確率。

後續發現當時將 ADT_STR 的自訂鼓件編號當成標準 MIDI。本頁 ADT_STR 結果保留作為當時的紀錄，勿用來代表修正後的模型；請見[新樣本上的修正前後對照](mix-to-score.md)。鋼琴結果不受此問題影響。

## 鋼琴：先驗證 Transkun V2

對 [MAESTRO v3](https://magenta.withgoogle.com/datasets/maestro) 官方測試分割的兩首獨奏，各取前 30 秒，使用同一份對齊的 MIDI 標註。對比 SongTrace v45 的 Basic Pitch＋DSP 音尾和 [Transkun 2.0.1](https://github.com/thevoidmain/transkun) 套件預設的 V2 No Pedal Ext checkpoint（不是作者模型卡表格中含踏板延長的 V2 checkpoint）。兩組預測都用同一個 JS 計分器：音高需相同、起音差 ≤50 ms；檢查音尾時，容許差為 50 ms 或標註音長 20%，取較大者。保留原始秒數，不套用量化。

| 獨奏、標註數 | SongTrace 起音／含音尾 F1 | Transkun 起音／含音尾 F1 |
| --- | ---: | ---: |
| Scarlatti K.525，376 音 | 71.04%／16.00% | 98.65%／94.34% |
| Rachmaninoff Op.32 No.8，325 音 | 88.48%／38.06% | 99.22%／95.50% |
| 微平均，701 音 | 79.58%／26.80% | 98.92%／94.88% |

這足以把 Transkun 列為獨奏首選候選，不能用來推論錄音室流行混音、鍵盤、分離後的鋼琴或標註未見資料。MAESTRO 是上游模型使用過的資料來源，不能保證這兩段對每個模型完全未見。下一輪應加入不同鋼琴音色和踏板密集的外部分割，汰選時另外比較 [Sony hFT-Transformer](https://github.com/sony/hFT-Transformer)。送進作品前，需檢查指定 checkpoint 授權、在目標裝置的記憶體／速度，以及試聽與 MIDI 對齊；此結果不涉及鋼琴左手編排。

重現方式：保留同一錄音的 30 秒原始 WAV 給 Transkun；另轉 22,050 Hz、單聲道、PCM 16-bit 給 SongTrace。參考 MIDI 只保留起音 <30 秒的音，尾端裁到 30 秒。把參考與預測 MIDI 轉成兩份 `[[起音秒數, 音長秒數, MIDI 音高], ...]` 再交給同一程式：

```sh
transkun excerpt.wav candidate.mid --device cpu
ffmpeg -i excerpt.wav -ac 1 -ar 22050 -c:a pcm_s16le excerpt-22k.wav
python tests/midi-score-json.py notes reference.mid --end 30 > reference.json
python tests/midi-score-json.py notes candidate.mid > candidate.json
node tests/basic-pitch.mjs excerpt-22k.wav reference.json candidate.json
```

## 鼓：分軌有幫助，但不是每種鼓件都更好

以 [MDB Drums](https://github.com/CarlSouthall/MDBDrums/tree/b29e2d63c3a023506f4bf353c5b2e8a558eed135) 中 Rock、Hendrix、Britpop、80sRock 為固定診斷樣本。每首比較完整混音、從同一混音用 [HTDemucs](https://github.com/facebookresearch/demucs) 分出的鼓軌，以及資料集提供的原始鼓軌，三者都用 SongTrace 同一個 DSP 偵測器。起音 ±50 ms、同組別、一對一配對，共 560 筆標註。這四首在以前的工作中已用過，不是全新的盲測，也沒有通鼓標註，故不能從本表判定通鼓召回率。

| 輸入 | 命中／預測 | 大鼓 F1 | 小鼓 F1 | 鈸類（含踩鈸）F1 | 微平均 F1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 原混音 | 281／947 | 68.33% | 27.65% | 37.50% | 37.29% |
| HTDemucs 估計鼓軌 | 340／486 | 95.68% | 42.53% | 69.70% | 65.01% |
| 資料集原始鼓軌 | 342／484 | 98.38% | 64.76% | 53.82% | 65.52% |

即使總分接近原始鼓軌，分離版小鼓仍只命中 47／169，原始鼓軌則是 102／169。應同時報告各鼓件的精確率和召回率，不要只根據分離音質或總分決定預設。

### ADT_STR 候選

使用 [ADT_STR](https://github.com/pier-maker92/ADT_STR) v1.1.0 相容程式及 [tau 0.8 權重](https://huggingface.co/Pierfrancesco/adt-str/tree/07afc8ccf7a9ae3efd2532df7868e5abcf317cff/setting-tau-0.8)，比較上述四首同一份輸入及 560 筆標註。候選模型照原碼輸出 MIDI，四組以外的預測一律算未命中。

| 辨識器 | 直接混音 F1 | HTDemucs 鼓軌 F1 | 原始鼓軌 F1 |
| --- | ---: | ---: | ---: |
| SongTrace DSP | 37.29% | 65.01% | 65.52% |
| ADT_STR | 41.53% | 80.76% | 80.15% |

在估計鼓軌，小鼓由 47／169 提升到 131／169；鈸類仍只命中 140／236。這支持把「HTDemucs＋ADT_STR」優先拿到下一組錄音驗證，不表示所有曲風通用。下一輪應加入含通鼓和踩鈸細分標註的曲目，再和 ADTOF 2023 同場比較。[ADT_STR 作者的純鼓比較](https://github.com/pier-maker92/ADT_STR#confronting-dtd-only-scenario) 中，ADTOF 2023 整體較高，而 ADT_STR 在兩套資料的通鼓表現較好。部署前需要確認程式及權重條款；ADTOF 的非商用條款須另外處理。

以原始取樣率分離全長混音，勿裁剪對齊、移除起始靜音或另做音量正規化。將每首輸出的 `drums.wav` 放入同一資料夾，重命名為 `MusicDelta_<曲名>_Drum.wav`：

```sh
demucs -n htdemucs --two-stems drums --shifts 0 --float32 -d cpu /path/to/MusicDelta_Rock_MIX.wav
node tests/drums-mdb.mjs "/path/to/MDB Drums" --estimated /path/to/estimated-drums Rock Hendrix Britpop 80sRock
```

要評分候選模型，讓它分別讀取三類 WAV，然後用 `python tests/midi-score-json.py drums candidate.mid` 將每個預測轉成 `{t, type}` 陣列。按照 `mix/`、`estimated/`、`recorded/` 分目錄儲存為 `MusicDelta_<曲名>.json`，再加上 `--candidate /path/to/candidate-dir`。此處 HTDemucs 權重為 `955717e8-8726e21a.th`；ADT_STR 使用 Hugging Face 的同版本 YAML，僅改本機權重資料夾路徑。

## 下一輪候選

- **鋼琴／吉他分離**：[Banquet](https://github.com/kwatcharasupat/query-bandit) 在作者的 MoisesDB 分離比較比六軌 Demucs 的鋼琴與吉他更好；[Demucs 作者也提醒](https://github.com/facebookresearch/demucs) 六軌版鋼琴會有串音。這是分軌證據，不是採譜證據；要用可對照的標註直接量音符。
- **吉他採譜**：Basic Pitch 作為音高／起音基線，[既有三段木吉他測試](instrument-accuracy.md#木吉他模型選用) 勝過現有 DSP，但測試資料可能不是上游未見資料。[SynthTab TabCNN 系列](https://github.com/yongyizang/SynthTab) 比對弦、格；[TART](https://arxiv.org/html/2609.11904v1) 作為技法候選。TART 將槌音／勾音視為同一分類，且有把滑音認成槌音的案例。原演奏的技法和為了好彈而建議的指法要分開。
- **貝斯採譜**：保留現有低音 DSP，先和 [Basic Pitch](https://github.com/spotify/basic-pitch) 在 [IDMT Solo Bass Lines](https://zenodo.org/records/7544099) 或另行標註的錄音上直接比較；再以 [MuScriptor](https://arxiv.org/abs/2607.08168) 研究版作整首混音對照（[權重限非商業用](https://github.com/muscriptor/muscriptor#license)）。分開看 B0–E2 的八度錯誤、同音重彈與滑音。目前不能確認貝斯模型勝者。
- **人聲、拍點、和弦**：人聲可比較 RMVPE 的音高與 ROSVOT 的切分。拍點、第一拍、和弦在原混音另行驗證，不繼承人聲或鼓分軌的結果。沒有真實單軌、不確定樂器是否有演奏的曲目，不作分離誤差的唯一參考，也要測不該有該樂器時的誤報。

三路比較不是每首都必須先分軌：真正的單樂器錄音直接轉錄；混音保留原音作對照，必要時再分軌；資料集原始分軌是診斷對照，不是必然最高分，也不代表一般使用者能取得。
