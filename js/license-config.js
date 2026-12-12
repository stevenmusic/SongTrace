// 付費授權設定 —— 照 docs/設定教學.md 填好這三個值即可啟用付費功能
// （都是公開資訊，可以放在 GitHub。私鑰「絕對不要」貼在這裡！）
export const LICENSE_CONFIG = {
  app: 'songtrace',

  // Cloudflare Worker 的網址，例：'https://mtk-license.你的帳號.workers.dev'
  workerUrl: '',

  // keygen.html 產生的「公鑰」（Public key）整段貼在這裡，例：{"kty":"EC","crv":"P-256","x":"...","y":"..."}
  publicKeyJwk: null,

  // Gumroad 會員商品頁，例：'https://你的帳號.gumroad.com/l/songtrace'
  gumroadUrl: '',
};
