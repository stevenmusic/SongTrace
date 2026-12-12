// 目前的使用權限（由授權模組更新）
export const FREE_SECONDS = 60;

export const entitlement = {
  paid: false,
  get maxSeconds() { return this.paid ? Infinity : FREE_SECONDS; },
  get canExport() { return this.paid; },
};
