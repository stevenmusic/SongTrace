# 樂器辨識準確度

本功能提供本機 DSP 基線與鋼琴的 Basic Pitch 模型（推薦實驗模式），都不是音源分離。人聲與原曲和弦分析流程不變。

1. **鋼琴**：保留同時音，抑制重複解讀成音符的泛音；以短時音量包絡另找起音，同音再彈會另記一次。長窗的音高解析度和短窗的起音定位分開處理，是受到 [Onsets and Frames](https://arxiv.org/abs/1710.11153) 的啟發，不代表使用該模型或達到其結果。
2. **鼓**：分頻段檢查瞬態，與局部背景比較，再估計大鼓、小鼓、通鼓與鈸類。沒有音高辨識；MIDI 音符編號用於 GM 鼓組映射。
3. **吉他**：撥弦起音與複音重疊，優先保留琴身音域內有足夠基音支持的音；滑音、彎音、氾音和高度重疊的弦不保證正確。
4. **貝斯**：單音優先、擴展到 B0；使用低頻解析度更高的取樣配置，減少把強二次泛音認成高八度。弱基音或很密的同音重彈仍可能失準。

## 驗證方式

跑 `node tests/instruments.mjs`。測試在 ±50 毫秒內逐一對應正確的 MIDI 音高（鼓按夾具定義的擊打類別）；多一個預測就算誤報，漏一個則算漏報。也檢查靜音、較小音量，以及鼓 MIDI 通道。合成夾具涵蓋和弦、同音重彈、低音強泛音、不同頻帶的擊打，**不等於真實錄音有這樣的命中率**。

下一個比較應使用固定的真實錄音＋獨立標註，分別報起音與音長的準確度；鋼琴例如 [MAESTRO](https://magenta.tensorflow.org/datasets/maestro)，鼓例如 [E-GMD](https://magenta.tensorflow.org/datasets/e-gmd)，吉他例如 [GuitarSet](https://zenodo.org/records/1422265)。測試資料不隨本應用程式發佈。

## 鋼琴模型（實驗選項）

模型來自 [Spotify Basic Pitch 的 ICASSP 2022 ONNX 發行檔](https://github.com/spotify/basic-pitch/blob/fa5997af0a8210982619003269994a1be25eddf3/basic_pitch/saved_models/icassp_2022/nmp.onnx)，固定來源提交；Apache-2.0 與 upstream NOTICE 保存在 `models/basic-pitch-license/`。模型檔 230,444 bytes（SHA-256：`2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec`）。使用既有 ONNX Runtime Web 在 Worker 上分析，不傳送音訊。模型預測起音與延續；若兩種方法同時找到相同的音，並且 DSP 較早找到明顯的音尾，才用 DSP 音尾縮短持續時間。這個修正不等於知道實際放鍵與踏板時間。

`node tests/basic-pitch.mjs` 會在同一段音訊比較三種方式（±50 毫秒的正確音高及起音）。另外可用指定 SoundFont 產生獨立的取樣音色測試：

```sh
python tests/render-piano-fixture.py /path/to/TimGM6mb.sf2 /tmp/piano
node tests/basic-pitch.mjs /tmp/piano.wav /tmp/piano.json
```

| 夾具 | 方法 | 精確率 | 召回率 | 起音平均絕對誤差 | 音長平均絕對誤差 |
|---|---|---:|---:|---:|---:|
| 諧波合成 | DSP | 7/7 | 7/7 | 4.9 ms | 18.7 ms |
| 諧波合成 | 模型＋DSP 音尾 | 7/9 | 7/7 | 5.3 ms | 23.7 ms |
| TimGM6mb 取樣合成 | DSP | 11/16 | 11/11 | 10.5 ms | 98.3 ms |
| TimGM6mb 取樣合成 | 模型＋DSP 音尾 | 11/12 | 11/11 | 7.6 ms | 142.7 ms |

只有起音配對成功的音會計入平均誤差；測試也另列起音與音尾同時命中的召回率。音長包含踏板、殘響與取樣延音的歧義。取樣合成中模型減少了誤報，但音長不如 DSP。因下面兩段真實錄音的結果，鋼琴預設推薦模型；可取消勾選切換 DSP。模型無法載入時會明確顯示並改用 DSP。這些小型測試不可用來宣稱混音或踏板的準確度。

### 真實鋼琴錄音

取 [MAESTRO v3](https://magenta.tensorflow.org/datasets/maestro) 官方測試分割的兩首，從各自 WAV 與對齊 MIDI 取前 30 秒。使用逐音高一對一最大配對：起音差 ≤ 50 ms；音尾也計入時，放鍵差 ≤ 50 ms 或標註音長的 20%，取較大者。MAESTRO 授權為 CC BY-NC-SA 4.0，本專案不附任何錄音或 MIDI。Basic Pitch 曾使用 MAESTRO 作為訓練來源之一；這裡只確認這兩段屬於 MAESTRO v3 官方測試分割，不保證對上游模型完全未見。

| 錄音（前 30 秒） | 方法 | 起音命中／預測／標註 | 起音 F1 | 起音＋音尾 F1 | 起音／音長平均絕對誤差（已配對） |
|---|---|---:|---:|---:|---:|
| Scarlatti Sonata K. 525（2008） | DSP | 116 / 194 / 376 | 40.70% | 2.81% | 13.9 / 191.8 ms |
| 同上 | 模型＋DSP 音尾 | 219 / 245 / 376 | 70.53% | 16.75% | 5.9 / 118.8 ms |
| Rachmaninoff Prelude Op. 32 No. 8（2015） | DSP | 132 / 193 / 325 | 50.97% | 12.74% | 11.4 / 177.8 ms |
| 同上 | 模型＋DSP 音尾 | 261 / 270 / 325 | 87.73% | 37.98% | 4.7 / 100.2 ms |

起音改善不代表放鍵時間同樣可靠。快速音群、踏板延音和殘響持續是主要難題；輸出仍需核對。
