# SongTrace 桌面編曲與匯出

以 GitHub main 的 4ff709a9d554f38ee6a78123aeab59c549321978 為整合基礎。保留既有樂器辨識、木吉他模型、第一拍提醒、桌面導覽及列印功能。使用者音檔與校對譜不包含在網站程式包內。

## 使用

在含 index.html 的目錄啟動靜態 HTTP 伺服器。例如執行 `python -m http.server 8080 --bind 127.0.0.1`，再開啟 http://127.0.0.1:8080 。一般譜面保留原來的 MusicXML 和 PDF 列印按鈕。按「編曲工作區」可開啟桌面工具。試用 HTML 可獨立開啟，不必啟動網站。

- 桌面建議至少 1280 像素。可切換 1、2、4 小節，導覽依匯出譜面編號。按「定位原曲」可回到游標拍位。跟隨播放開啟後會自動換頁。循環本頁使用目前顯示的小節。
- 雙擊空白格新增音，拖動音符改音高或位置，右緣改時值。Shift 連選，Ctrl 或 ⌘ 複選。上下半音、左右移一格，Shift 上下移八度。S 分割，刪除鍵刪除，Ctrl 或 ⌘ 搭配 C、V、Z 可複製、貼上、復原。選取後在歌詞欄按 Enter 到下一音。
- 按 N 逐音輸入。A 到 G 選音，Shift 升半音，Alt 降半音。1、2、4、8 選十六分格數，0 依目前時值前進。Esc 退出。單聲部重疊會被拒絕。
- 和弦欄可用 B7(♭9)、D/F#、Em7/D、N.C.。多個符號以空格分拍，例如 Em7 - Cmaj7 -。減號表示延續。整組一次復原，範圍外保留原進行。
- 「進階匯出」或「匯出樂譜」可輸入曲名，選整首、目前畫面或起訖小節。旋律譜可保留歌詞，鋼琴伴奏使用自動編曲，提供初、中、高三級。輸出 MusicXML 4.0（.musicxml 和 .xml 同內容）、A4 PDF 或 MIDI。可選 MIDI 加入估計低音軌，整首保留前導時間，片段從零起算。PDF 是 2480 × 3508 像素的圖像頁。需要繼續編輯請保留 MusicXML。
- 原有作品不會自動被新分析覆蓋。重新辨識前請另存重要修改。獨立試用頁使用另一個本機儲存鍵，不會改寫舊試用頁。

## 驗證

在專案根目錄使用 Node 執行 tests/run-node.mjs、tests/detection-regression.mjs、tests/basic-pitch.mjs、tests/instruments.mjs、tests/bass.mjs、tests/studio.mjs、tests/exports.mjs、tests/vocal-review.mjs。另有 tests/desktop-ui.cjs 需要 Playwright。舊列印流程在合成鋼琴測試有 SVG 座標 NaN 的瀏覽器訊息，導覽、匯出斷言與頁面錯誤檢查通過。新下載流程另以實際樂譜驗證。

自動複查使用分離人聲的低頻諧波、同音間的失聲和音節起點，沒有依曲名或小節號分支。沒有獨立人聲或證據不足時維持原辨識。一般歌曲的準確度仍需更多人工標註評測。

## 音訊複查與左手

人聲複查會比較局部能量、基頻、第三諧波和音節起點。遇到失聲後再發聲的同音，依能量谷決定休止與重起。沒有第二次能量谷時，避免把一個母音切碎。弱尾音保留並在工作區以虛線提示。這些規則只使用音訊分析結果。合成測試可執行 node tests/vocal-review.mjs 和 node tests/left-hand.mjs。

左手依段落、旋律疏密、下一和弦低音和右手音域安排。鋼琴頁可選自然起伏、留白、流動及只聽左手。進階匯出選擇鋼琴後可調整左手。

《晴天》試用頁的同段試聽涵蓋第 25–40 小節。兩份旋律比較同一份分離人聲的前後辨識，兩份左手使用相同的新版自動旋律。試聽使用固定錄音，不會反映後續編輯。Sunny-Day-review-v3.csv 中 old 表示整合前，new 表示本次自動分析。
鋼琴試聽使用 [Accurate-Salamander Grand Piano V6.2 / Salamander Grand Piano V3，Alexander Holm](https://stevenmusic.github.io/ScrollScore/piano/manifest.json)，[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)，經重取樣、音高與力度調整、裁切和混音。
