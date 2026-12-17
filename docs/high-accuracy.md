# 高精度樂器辨識

這些選項辨識「錄音中的原演奏」，不會重做作品的旋律、和弦、左手編排、吉他指法或拍格。轉譜可另量化；下載辨識 MIDI 用原始秒數和估計力度，不宣稱還原踏板。原始音訊不會上傳。

## 鋼琴

在公開版 SongTrace 開啟作品，按 **鋼琴 → 辨識原演奏 → 辨識**。也可以從「更多 → 樂器辨識」選鋼琴或另選單樂器音軌。由 SongTrace 自動選模型，結果會顯示實際方法，不用設定。適合單獨鋼琴或鋼琴分軌，不會自動從混音取出鋼琴。

模型在瀏覽器 Worker 本機運算。支援的桌面瀏覽器優先使用 Transkun，第一次使用會從 Hugging Face 下載約 56 MB 固定版本的模型資料，檢查 SHA-256 後快取；網站不傳送錄音。手機、平板與已知低記憶體裝置用輕量的 Basic Pitch。載入或運算失敗時，自動換成可用方法，並標示實際使用的引擎。

- 模型為 [Transkun V2 No Pedal Ext](https://github.com/thevoidmain/transkun)，使用 [TuesdayCrowd 的固定 ONNX 轉換](https://huggingface.co/TuesdayCrowd/transkun-onnx/tree/b44598166715a50d863973a8ecbbdbbb392f08d6)，MIT 授權見 [聲明](../models/transkun-license.txt)。
- Transkun 的 44.1 kHz 前處理重建 ONNX 規格的六窗 log-mel、半馬可夫音符區間和子格起迄。桌面保留 16 秒窗、約 8 秒重疊。原生套件的分數見 [第一輪實錄比較](model-selection.md)，不能直接當成瀏覽器版或混音準確率。
- 用此 JavaScript 前後處理和 ONNX CPU 後端重跑 Scarlatti K.525 的前 30 秒，16 秒窗起音／含音尾 F1 為 98.66%／95.97%；8 秒窗為 84.51%／80.90%。現有 Basic Pitch＋DSP 音尾為 71.04%／16.00%。這只是一段已用於診斷的獨奏，不是新盲測。瀏覽器另以短摘錄驗證從辨識到 MusicXML。
- 樂譜輸出與左手生成仍沿用 SongTrace／ScrollScore。瀏覽器版保留音符力度，但目前不把踏板估計寫入 MIDI。

## 鼓

公開的 GitHub Pages 維持瀏覽器鼓辨識。**高精度 ADT_STR 使用電腦本機工具**，不是公開站的自動上傳。已安裝時，另選鼓單軌會直接用 ADT_STR；從作品原音辨識時，只有已啟用本機研究分軌才加用 HTDemucs。HTDemucs 的[上游作者說明](https://github.com/facebookresearch/demucs/issues/327#issuecomment-1134828611)指出預訓練權重僅供科學研究，與 MIT 程式碼授權不同。請只在相符用途啟用研究分軌；不將權重收入或自動下載到公開站。[ADT_STR 授權和模型資料](https://github.com/pier-maker92/ADT_STR#license) 亦應一併查閱。

### 在電腦上啟動

以下為已驗證的 Linux CPU、Python 3.12 路徑。先確定電腦有 Python、Git、FFmpeg。其他作業系統需安裝與該平台相符的 PyTorch／TorchAudio；沒有實機驗證 Mac 或 Windows。不要把服務開到區域網路或公網。

```sh
git clone https://github.com/stevenmusic/SongTrace.git
cd SongTrace
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.6.0 torchaudio==2.6.0
python -m pip install -r local-analysis/requirements.txt
python local-analysis/prepare.py --assets ~/.songtrace-models
python local-analysis/server.py --assets ~/.songtrace-models
```

要在本機**做研究用途**的混音分軌，停止服務後，將最後兩個命令都加上 `--research-drums`，再打開 [本機 SongTrace](http://127.0.0.1:8765/)。在本機版載入作品或音檔後：

- 已分離鼓軌：「更多 → 樂器辨識 → 鼓」，另選鼓單軌，再按「辨識」。
- 研究混音：「鼓譜 → 辨識鼓組」，或「更多 → 樂器辨識 → 鼓」直接以作品原音辨識。開啟本機研究分軌後，會自動串接 HTDemucs＋ADT_STR。
- 本機版和公開版是不同網站，瀏覽器不會共用兩邊的本機作品庫。先在本機版開啟原音，才可在鼓譜套用本機作品拍格。
- 本機高精度模型限 180 秒、輸入檔最大 192 MB，一次一件。超限時改用瀏覽器訊號分析，不會默默只處理前半段。模型推理只在 127.0.0.1；音訊及中間檔存於暫存資料夾，完成或取消後清理。鼓譜仍簡化為四組；其他鼓件不擅自映射。
- 本機 ADT_STR 先將模型自訂鼓件編號轉為標準 MIDI，再寫入鼓譜，避免把 ride 誤記成通鼓。詳細影響見[混音與譜面對照](mix-to-score.md)。

## 吉他和貝斯

另選吉他單軌優先跑 Basic Pitch；使用作品原音時保留訊號分析。貝斯使用現有低音辨識。這些選擇不會修改吉他指法編排，也不改變人聲 Lead Sheet。
