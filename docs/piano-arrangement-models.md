# 鋼琴編曲模型：SongTrace 的採用與測試

本頁只討論辨識後的編曲。原旋律、既有和弦與樂曲格線不交給另一個模型重新辨識。現有初級／中級／進階三個選項不增加控制項。

| 候選 | 適用範圍 | 上線判斷 |
|---|---|---|
| [AccoMontage (2021)](https://github.com/zhaojw1998/AccoMontage) | 以旋律與既定和弦編出鋼琴伴奏；可控制節奏密度與聲部數，並非教學難度；官方和弦以每拍取樣。 | 原始碼 MIT；官網另提供約 317 MB 的 checkpoints 壓縮檔，含 POP909 樂句素材。本次未把模型或素材分發，亦未確認個別資料與權重的商用再散布條款。 |
| [AccoMontage2](https://github.com/billyblu2000/AccoMontage2/blob/master/docs/README.md) | 新增由旋律產生和弦，可設置伴奏密度；標準介面限定 4/4，樂句是 4 或 8 小節。 | 不用預設流程覆寫使用者編好的和弦；不打包外部權重。 |
| [PianoPairs / Diff2Diff](https://arxiv.org/html/2511.16228v2) | 用 MusicXML 調整已存在的鋼琴雙手譜，最接近分級簡化。 | 論文預告公開，但目前未核實可下載的正式 checkpoint 與部署授權；先做比較標竿。 |
| [Suzuki 2023](https://link.springer.com/article/10.1186/s13636-023-00321-7) | 記譜到記譜、多難度轉換。 | 作者 repo 提供 ST+ 編解碼工具，未提供可直接部署的訓練權重。 |
| [Tsumugi Piano Cover v2](https://huggingface.co/anime-song/tsumugi-piano-cover-v2) | 從錄音與多樂器 MIDI 產生鋼琴獨奏，不是鎖定主旋律的分級編曲。 | 權重 CC BY-NC 4.0，不做商用預設。 |
| [Pop2Piano](https://huggingface.co/docs/transformers/v5.22.1/en/model_doc/pop2piano) | 音訊直出鋼琴 MIDI。 | 不適合將 SongTrace 已確認的旋律、和弦和難度固定輸入。 |

## 已接入：原創左手換位模型

採用 [Nakamura & Yoshii](https://arxiv.org/abs/1808.05006) 將演奏難度當作編曲最佳化條件的研究方向；這是 SongTrace 自己的加權序列模型，**不是**該論文的指法 HMM，也不是訓練好的神經網路。中級與進階的自動編曲會用現有節奏作為底稿，對左手候選音高做全段搜尋。保留根音或指定低音、原左手節奏與音數，不增改右手，避開雙手碰撞；只有找到整體快速大跳負擔較低的路徑才取代原編法。初級、手動指定伴奏型與抓歌結果都不變。不需要上傳作品或安裝模型。

對照 v62：兩首既有歌曲，每首都核對原始檔 SHA-256 後重用同一份辨識結果；另比較一首原創 3/4 八小節練習曲和 11 個針對性片段。快接跳距是休息不足一拍時、相鄰左手事件最低音的半音差。

- 《晴天》中級最大跳距 11 → 9 半音：第 5、9、13 小節 11→7，第 42 小節 7→4，第 43 小節 10→7。其餘小節及進階各小節的最大跳距不變。
- 《青花瓷》中級、進階最大跳距仍為 7 半音，各小節最大值不變。
- 3/4 練習曲中級第 6 小節 10→7，進階及其他小節最大值不變。
- 回歸檢查無新增雙手碰撞、旋律變動或錯置轉位低音。這是結構量測，未做真人試彈或精確鋼琴指法標註。

`node tests/piano-motion.mjs` 及 `node tests/piano-arrangement-ab.mjs` 可離線重跑。

## AccoMontage 官方 MIDI 稽核（非重新推論）

從作者的 [2021 repo](https://github.com/zhaojw1998/AccoMontage/tree/9630afe08eb2e90b0b94fcf97154d9385fda5e4c/demo) 讀取其發布的旋律＋伴奏雙軌輸出。若把伴奏軌直接塞給左手：

| 作者示範 | 伴奏音與旋律重疊且音高等於或超過旋律 | 伴奏最大同時跨度 |
|---|---:|---:|
| Auld Lang Syne | 110 / 632 | 45 半音 |
| Castles in the Air | 127 / 672 | 36 半音 |
| Cuillin Reel | 49 / 541 | 48 半音 |

這不是在評判該模型的音樂性：它的伴奏軌本來就沒有「可由左手單獨演奏」的保證。若要整合，必須重新分配聲部、檢查手張幅和換位，且不能覆寫 SongTrace 的旋律。原始 checkpoint 是舊格式，測試環境的 PyTorch 拒絕用 weights-only 安全模式載入，本次未改用不安全的反序列化。故沒有宣稱替兩首原曲重新執行該模型。

可用 `python tests/acco-demo-audit.py /path/to/official/AccoMontage/demo` 重現示範稽核（需安裝 `pretty_midi`）。模型與 MIDI 不包含在 SongTrace。
