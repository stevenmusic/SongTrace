# 原唱 MIDI 分開保留音尾

伴奏、五線譜與 MusicXML 都保留原來的拍格。只有旋律 MIDI 勾選「保留原唱時間」時，才套用已測起音及有證據支持的音尾；未勾選時不變。舊作品可繼續匯出原唱起音，要新增音尾資料需重新辨識旋律。

## 規則

在成譜尾點附近最多找 180 ms，以同一套 CREPE 信心過濾過的音高軌跡找穩定母音的終止，而不是把一格的音高空洞當成音尾。連續同音的鄰音不憑音高連續性猜音尾；附近有下一音時不跨到下一音。秒數另存，不改樂譜時值。原始起點格、尾點格與音高是音尾有效性的檢查；音符遭拉長、移動或改音後，不套用原本的音尾。匯出選定範圍不會越過結尾小節。

不是新增音符或重唱切分規則。高品質人聲模型若不可用，保持既有流程，不補造音尾。

## 驗證

```sh
node tests/performance-timing.mjs
node tests/exports.mjs
node tests/articulation.mjs
node tests/prepare-short-vocals.mjs /private/cohort /private/new-cache
node tests/vocal-release-ab.mjs /private/new-aggregate.json /private/new-cache
node tests/vocal-release-impact.mjs /private/previous-worker.json /private/new-worker.json /private/new-impact.json
```

評測使用同一個 MIDI 時間計算函式。起音容差 ±50 ms、音高容差半音的 ±0.5、音尾容差 ±50 ms 或標註時長的 20%（取較大者）。以一對一配對計算同時符合起音與音尾的 F1。原音、逐音標註及每小節的音尾變動清單留在私有測試資料中。

26 段有人工標註的 SSVD 清唱（1,095 顆參考音，兩個既有測試組）合計，原唱 MIDI 的起迄 F1 **45.48% → 48.99%**（493 → 531）。兩組分別是 47.14% → 50.82% 與 43.98% → 47.32%；12 段改善、4 段退步、10 段持平。短音起迄命中 6/25 → 8/25，起音命中與音符數不變。清唱不是新的獨立盲測，也不能當作流行混音準確率。

《晴天》《青花瓷》以原始錄音重跑完整 Worker（人聲分離、Basic Pitch、CREPE 均成功）。比對保留基準，辨識音符、拍點、和弦、一般 MIDI 及 MusicXML 都一致。只有選用原唱時間時改變音尾：《晴天》176 顆／54 個估計小節，《青花瓷》254 顆／40 個估計小節。兩首沒有人工逐音真值，這些是輸出差異，不是進退小節。
