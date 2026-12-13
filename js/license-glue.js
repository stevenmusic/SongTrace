// 把共用授權模組接到 SongTrace
import { MTKLicense } from '../license/mtk-license.js';
import { LICENSE_CONFIG } from './license-config.js';
import { entitlement, LICENSE_ON } from './entitlement.js';

export const lic = new MTKLicense(LICENSE_CONFIG);
export const licenseState = { status: null };

function apply(s) {
  licenseState.status = s;
  entitlement.paid = !LICENSE_ON || !!s.paid;
}

export async function initLicense() {
  try { apply(await lic.status()); }
  catch { apply({ paid: false }); }
  lic.onChange(s => { if (s.paid !== undefined) apply({ ...licenseState.status, ...s }); });
  // 回到前景時重新檢查（例如過了好幾天才打開）
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') apply(await lic.status());
  });
}
