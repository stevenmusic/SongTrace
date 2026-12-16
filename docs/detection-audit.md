# SongTrace 辨識邏輯與準確度驗證

以 `3f072ba` 的既有辨識流程為基準。文獻能驗證方法是否合理，不能替代同一套有標註錄音的實測，尤其不能用合成曲分數代表流行歌完整混音的準確度。

## 節拍、速度、第一拍

- 把頻譜的正向變化（spectral flux）當起音強度，再以自相關找週期、動態規劃找拍點，符合 [Ellis 2007](https://www.ee.columbia.edu/~dpwe/pubs/Ellis07-beattrack.pdf) 的基本架構。但「每個起音是拍點」、「低頻重音是小節第一拍」都不是必然成立。切分、弱起、搖擺、rubato、半速／倍速需要用拍點與第一拍的標註分開驗證。
- 本次修正：訊號太弱或沒有足夠週期證據時，保留可手動編輯的暫用格線，另外標記 `doc.tempo.reliable = false`。速度搜尋擴為 40–240 BPM，限制候選內插的範圍，保留有週期證據的半速或倍速候選。這避免 45 BPM 點擊被硬判為 225 BPM，但不聲稱能單靠點擊音分出 105 BPM 的八分音符與 210 BPM 的四分音符。實際偏移與速度歧義要由錄音與標註共同判斷。[SMC 慢速拍點失敗分析](https://arxiv.org/abs/2605.12287)
- 現有小節推斷只比較 3/4 與 4/4。6/8 和 12/8 不能只把每小節拍數改成 6 或 12：還需明確表示分母、複拍重音、段內拍號、節奏量化與 XML 拍號。若現有 DSP 不達標，優先對照可同時輸出拍點與第一拍的 [Beat This!](https://arxiv.org/abs/2407.21658)，並保留手動改格線；[官方程式與權重](https://github.com/CPJKU/beat_this) 標示 MIT，訓練素材及商用發佈的權利仍需各自查核。

## 音高與旋律

- 現有諧波顯著度、單曲線 Viterbi 與無音高狀態，是可解釋的主旋律基線。可對照 [Salamon/Gómez 的多聲部主旋律輪廓](https://mtg.upf.edu/node/2436)，或在隔離後的單聲部用 [YIN](https://pubmed.ncbi.nlm.nih.gov/12002874/)、[pYIN](https://www.eecs.qmul.ac.uk/~simond/pub/2014/MauchDixon-PYIN-ICASSP2014.pdf) 或 [CREPE](https://arxiv.org/abs/1802.06182) 交叉驗證。它們都不是多音鋼琴解法。現有音高範圍 MIDI 40–86，不能代表完整鋼琴音域或最低貝斯音。
- 分開評估原始頻率、發聲/靜音、音符起音和時長、最後才做節奏量化。六連音、三連音、滑音與不在調內的經過音，不應為配合目前十六分格、調性或歌詞而無條件修正。人聲混音可對照 [RMVPE](https://www.isca-archive.org/interspeech_2023/wei23b_interspeech.pdf)，確認原始音高是否有改善，再比較成譜結果。

## 和弦

- 現有流程是分低音/高音的 chroma、和弦樣板、Viterbi、調性與段落後處理。這是可驗證的基線，但把每個拍子壓成一個向量，無法輸出半拍換和弦；約 372 ms 的頻譜窗跨換和弦位置時，也可能混入前後的和聲。
- 本次新增頻譜窄頻能量證據，防止寬頻瞬態集中在某幾個 chroma 音級時輸出假和弦。純鼓輸入仍可有拍點，不等同「沒有音樂」。這只保證已測的寬頻鼓樣態，會共鳴的鼓或極密集混音仍需實錄測試。
- 後續先對照 [Mauch/Dixon 的 NNLS 近似轉錄與和弦辨識](https://webspace.eecs.qmul.ac.uk/s.e.dixon/pub/2010/Mauch-Dixon-ISMIR-2010.pdf)，並比較 [BTC](https://archives.ismir.net/ismir2019/paper/000075.pdf) 的上下文模型。不要只加重調性猜測。轉位、延伸音、N.C. 與和弦切換時間應分項計分。若兩種記法的音級和低音完全相同（例如 C6、Am7/C），單一當下的頻譜無法決定，應看進行或保留候選。評估參考 [MIREX](https://www.music-ir.org/mirex/wiki/2024%3AAudio_Chord_Estimation) 與 [McGill Billboard 標註](https://ddmal.ca/research/The_McGill_Billboard_Project_%28Chord_Analysis_Dataset%29/)。

## 樂器優先順序

| 樂器 | 準確度優先的對照方向 | 評估資料 |
| --- | --- | --- |
| 鋼琴 | 多音起音與持續分開，獨立處理延音踏板。以 [Onsets and Frames](https://research.google/pubs/onsets-and-frames-dual-objective-piano-transcription/) 和 [Kong 等人的高解析踏板／起訖點模型](https://arxiv.org/abs/2010.01815) 為參照；可在瀏覽器測 [Basic Pitch TS](https://github.com/spotify/basic-pitch-ts) 基線。 | [MAESTRO](https://magenta.tensorflow.org/datasets/maestro) 測試集配對 MIDI/音訊，偏古典且資料授權為 CC BY-NC-SA；另加不同琴、電鋼琴、流行伴奏與踏板實錄，防止只在同型錄音表現好。|
| 鼓 | 判斷打擊時刻、部位、力度，不用音高或調性規則。大鼓＋小鼓＋鈸同時打時要能各自輸出，而不是每個起音只選一種。 | [E-GMD](https://magenta.tensorflow.org/datasets/e-gmd) 鼓軌音訊與 MIDI；[ADTOF](https://zenodo.org/records/5624527) 則補充混音。 |
| 吉他 | 和弦與分解和弦多音轉錄，保留滑弦和推弦。Basic Pitch 的通用多音輸出不等於從混音分辨吉他，也不直接提供弦／格。 | [GuitarSet](https://zenodo.org/records/1422265) 提供木吉他音高、弦格、節拍；另加電吉他實錄。 |
| 貝斯 | 低頻基音的週期、上方泛音和八度歧義一起判斷。隔離後可對照 pYIN；分開測低 E1（41.2 Hz）、五弦 B0、slap 與大鼓重疊。 | [IDMT-SMT Bass Single Track](https://zenodo.org/records/7544099) 含起音、結束、音高和演奏技法。 |

完整版混音不要把所選樂器的音域過濾當作分軌。可分別比較「來源分離＋各樂器專用辨識」和 [YourMT3+ 多樂器模型](https://arxiv.org/abs/2407.04822)。[Demucs](https://github.com/facebookresearch/demucs) 作者明確說實驗版六軌的鋼琴分軌可能串音、有偽影，因此不能把它當成已解決鋼琴準確度。[2025 AMT 挑戰實測](https://arxiv.org/abs/2603.27528) 也仍有複音和音色的難題。

## 驗證與發佈門檻

```sh
node tests/detection-regression.mjs
node tests/run-node.mjs
node tests/accuracy.mjs --vocals
```

- 新的時間評分不靠和弦名稱重對拍；拍點與第一拍各以 70 ms 窗的一對一 F1 計分，也報偏移。進一步採用 [mir_eval](https://github.com/mir-evaluation/mir_eval) 的節拍層級連續性、旋律原始音高/八度與發聲、起音（±50 ms）和結束時間 F1；鼓改用依打擊部位的 F1；和弦以時間加權分開計根音、七和弦、轉位、N.C.。
- 高準確度模式先以離線可重製的模型/資料做同檔 A/B，不因論文的不同資料集分數替換目前辨識。加入未用於調參的真實錄音；涵蓋弱起、半速、3/4、6/8、rubato、無和弦片段及四種樂器。保留每次分數、每類最差案例與使用者實際修譜次數。
- 不把大型模型放進每次前端載入。需要時才下載，放 Worker 內執行、分段處理，快取模型，實測 iPad Safari 的峰值記憶體和完整曲長。現有 [ONNX Runtime Web](https://onnxruntime.ai/docs/get-started/with-javascript/web.html) 可查執行後端相容性；先保留 WASM 基線，硬體可用時再試 GPU，模型權重和資料授權需逐項確認。若較大型桌面模式要把錄音傳到伺服器，就不能沿用「音檔不外傳」的宣告，也不應預設開啟。

## 第一輪 A/B 的實測

- 6 首合成曲的原有和弦命中率平均 97.3%（粗分類）；額外 8 首成對合成音源的絕對拍點 F1 99.74%、第一拍 F1 100%、完整和弦 1132/1536（73.70%），修改前後一致。這些是固定合成測試集結果，並非流行歌實錄。
- 一個真正的困難案例來自 [ISMIR 2015 Candombe 標註錄音](https://www.eumus.edu.uy/candombe/datasets/ISMIR2015/dataset.html)，Zavala Muniz 2014 take 46 的前 30 秒；63 個人工拍點、16 個第一拍。修改前後皆約 132 BPM、64 個預測拍點，在 ±70 ms 配對到 35 個，拍點 F1 55.12%、第一拍 F1 0%。只有 6/64 拍被標成 N.C.，表示真實有共鳴的鼓仍可能造成假和弦；寬頻脈衝回歸測試不是鼓混音泛化良好的證明。錄音與標註未收入本專案。
- 下一輪需以不同節奏風格、不同錄音來源和真正的多音演奏獨立評測，避免用同一片段反覆調參充當泛化成效。
- 另以 GTZAN 的 blues、classical、jazz、pop 各第一首錄音前 30 秒，使用 [Beat This! 作者提供的標註](https://github.com/CPJKU/beat_this) 比較獨立拍點／第一拍 F1。現有 DSP 為 99.20/0.00、100/95.65、62.99/13.33、100/100%；Beat This small0 模型為 98.41/35.90、100/68.57、59.14/16.67、66.00/66.67%。模型在個別錄音改善第一拍，但整體較差（四首拍點 F1 平均 80.89% vs 90.55%）；沒有發佈或預設換用這個模型。Candombe 上模型結果更好，但該資料集包含於訓練資料，不能作為獨立泛化證明。
- 等強、同樣間隔的點擊能證明有速度，卻不能唯一辨識小節第一拍。此版本保留原有 3/4、4/4 判斷與格線，只新增候選相位差距過小、訊號太短或速度不可靠時的「第一拍待確認」提示，亦寫入 MusicXML/PDF；手動確認第一拍／拍號後可清除此提示。門檻是保守的證據檢查，不表示已校準的準確率。
