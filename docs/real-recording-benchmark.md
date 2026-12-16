# SongTrace：真實錄音探索性測試

這些分數評估的是少數指定錄音，不代表所有分析情境。只在測試電腦下載輸入；未把受授權限制的音檔、MIDI 或模型加入 SongTrace。

## 鋼琴

[MAESTRO v3.0.0](https://magenta.tensorflow.org/datasets/maestro) 官方 test split 按錄音時間排序，使用最短測試曲 Scarlatti《Sonata K. 525》2008 錄音的前 30 秒。ZIP 成員 `maestro-v3.0.0/2008/MIDI-Unprocessed_09_R3_2008_01-07_ORIG_MID--AUDIO_09_R3_2008_wav--2.wav`，相同 basename 的 `.midi` 作標註。錄音經 FFmpeg 下混 mono / 22050 Hz；標註 376 顆，處理 MIDI tempo map 並將音長截在 30 秒。按相同 MIDI 音高與起音 ±50 ms 做一對一匹配；額外檢驗結束點時，容許 ±max(50 ms, 20% 音長)，以按鍵放開時間為準，未延長踏板音。

| 方法 | 偵測音符 | 起音正確 | 起音 F1 | 起迄 F1 |
|---|---:|---:|---:|---:|
| 原單線主旋律 | 68 | 36 | 16.22% | 0.45% |
| 鋼琴多音 DSP | 194 | 116 | 40.70% | 2.81% |

多音路徑優於把主旋律當成鋼琴譜，但音符漏抓與結束時間仍需改善。兩類方法的設計目標不同；不可把單旋律結果當成同級鋼琴轉錄基準。MAESTRO 音訊/MIDI 不隨專案或 App 再散佈。

## 拍點與第一拍

每段前 30 秒，mono 22050 Hz，和專家標註的絕對錄音時間做一對一 ±70 ms 配對。下表以拍點 F1 / 第一拍 F1 表示，不做相位平移，不把倍速判定為原速。當前是新版 SongTrace DSP；多頻段是額外的六頻帶等化（低頻權重 x2）實驗，未發佈。

| 錄音（前 30 秒） | 現有 DSP | 多頻段實驗 | Beat This `small0` |
|---|---:|---:|---:|
| Candombe Zavala Muniz 2014 take 46 | 55.12% / 0% | 88.19% / 87.50% | 97.64% / 100% |
| Candombe take 48 | 98.46% / 0% | 100% / 0% | 98.48% / 100% |
| Candombe take 54（多頻段實驗保留測試） | 0% / 0% | 67.26% / 0% | 97.39% / 100% |
| GTZAN blues.00000 | 99.20% / 0% | 98.41% / 0% | 98.41% / 35.90% |
| GTZAN classical.00000 | 100% / 95.65% | 100% / 95.65% | 100% / 68.57% |
| GTZAN jazz.00000 | 62.99% / 13.33% | 51.20% / 0% | 59.14% / 16.67% |
| GTZAN pop.00000 | 100% / 100% | 25.64% / 0% | 66.00% / 66.67% |

Candombe 使用[原作者公開錄音與 CSV](https://www.eumus.edu.uy/candombe/datasets/ISMIR2015/dataset.html)，標籤末尾 `.1` 為第一拍。GTZAN 原 WAV 由 [m-a-p/GTZAN](https://huggingface.co/datasets/m-a-p/GTZAN/tree/main/genres) 取得，配對 [Beat This 專案 v1.1 標註](https://github.com/CPJKU/beat_this_annotations/tree/v1.1/gtzan/annotations/beats)，表中每個類型使用 `00000`，不是依表現挑曲。

Beat This 是 [作者 MIT 權重](https://github.com/CPJKU/beat_this)的[第三方 ONNX 轉換](https://huggingface.co/nilsbc/beat-this-onnx/tree/0d66b58ee1b3b42ec5e82334949626295f3ed82b)，10,555,642 bytes，SHA-256 `53fda6e96afae7f44d898fa5f020272eda967a92839306bf7a3d0898fb8a0d9a`。使用 CPU ONNX Runtime、與原設定相同的 128 頻帶 log-mel、50 fps、每段 1500 frames，保留原先每段邊緣 6 frames 裁切及極大值後處理。此模型訓練涵蓋 Candombe，這三列只能檢查可執行性，不能當留出資料表現。GTZAN 則是作者指定的保留資料；這裡只有四段，不足以證明任何一方普遍較準。

現有 DSP 可在真正鼓聲的共鳴頻率上誤判和弦。例如 take 46 的 64 個估計拍中，僅 6 拍是 N.C.。先前針對寬頻點擊的 N.C. 修正不能泛化成「純鼓不會被標為和弦」。多頻段在 Candombe 改善但在 jazz/pop 退步；Beat This 在 GTZAN 此小樣本未一貫提高準確度，pop、jazz 容易跟到倍速格。**均未改成預設，也未加入產品。**
