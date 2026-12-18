# 吉他獨奏 MusicXML 互通測試

以一段生成的 G 調指法（capo 2、實音 A 調）測試：弱起一拍、同一個旋律音跨小節延音、旋律延音和休止期間另起低音。未使用私人錄音。

- 舊 MusicXML 通過 W3C 4.0 XSD，但 music21 9.9.2 遇到只包含半音差與八度差、未附音名字級差的 `transpose` 時會拒絕開啟。SongTrace 現在明寫字級差，以保留正確調名與實音。同一測試譜修正後通過 4.0 XSD、可匯入 music21；五線譜的弱起、小節位置、F♯4 延音與獨立低音事件均符合預期。未測 MuseScore 或 Flat。
- 用公開 ScrollScore 所供應的網頁程式和樂譜元件，在 Chromium 由檔案選擇器匯入同一份譜，能畫出五線譜與 TAB。其播放事件仍把兩份表示都排進去：開頭旋律預期只出現 F♯4（MIDI 66），但播放時間軸收的是五線譜 E5（76）與 TAB E4（64）。顯示正常不等於播放正確；本修正不更改 ScrollScore。目前可在 SongTrace 跟奏聽原本的吉他編排，ScrollScore 先看譜。
- 未更改指法、音符時值、人聲辨識或拍格。本測試沒有散布原曲、人工標註或私人作品。

回歸：`node tests/solo.mjs`、`node tests/guitar-tab-xml.mjs`。MusicXML 轉調欄位見 [W3C 定義](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/transpose/)。
