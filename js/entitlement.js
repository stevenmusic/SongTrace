// 目前的使用權限（由授權模組更新）
export const FREE_SECONDS = 60;
// 測試期間關掉授權：所有功能（整首歌、旋律、匯出）都開放。要恢復收費改成 true
export const LICENSE_ON = false;

export const entitlement = {
  paid: !LICENSE_ON,
  get maxSeconds() { return this.paid ? Infinity : FREE_SECONDS; },
  get canExport() { return this.paid; },
};
