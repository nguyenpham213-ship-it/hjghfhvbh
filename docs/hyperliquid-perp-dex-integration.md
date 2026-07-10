# Tích hợp (Embed) Hyperliquid Perp DEX vào nền tảng riêng — Tech Spec

> **Đối tượng:** Đội Dev Frontend/Backend Web3.
> **Mục tiêu:** Cho phép user của nền tảng **kết nối ví → nạp USDC → Long/Short → quản lý vị thế** ngay trên UI tùy biến của bạn, chạy trên hạ tầng Hyperliquid, đồng thời **thu phí builder** trên mỗi giao dịch.
> **Phiên bản API tham chiếu:** Hyperliquid mainnet 2025–2026. API thay đổi theo thời gian → luôn đối chiếu tài liệu chính chủ trước khi lên production: `https://hyperliquid.gitbook.io/hyperliquid-docs` và repo `hyperliquid-dex/hyperliquid-python-sdk`.

---

## 0. TL;DR cho Kiến trúc sư

| Quyết định | Khuyến nghị | Lý do |
|---|---|---|
| Cách nhúng | **SDK TypeScript + REST/WS trực tiếp** (KHÔNG iframe) | Hyperliquid **không có widget/iframe chính thức** để nhúng full trading. Bạn tự dựng UI, gọi API. |
| Ký giao dịch | **Agent Wallet (API Wallet)** | User ký **1 lần** để uỷ quyền → sau đó đặt lệnh **không cần popup ví**. Agent key **không rút được tiền**. |
| Realtime | **WebSocket** cho mọi dữ liệu | Orderbook, nến, mark price, funding, vị thế user — tất cả qua 1 kết nối WS. |
| Kiếm tiền | **Builder Codes** | Cơ chế phí lập trình chính chủ cho frontend bên thứ ba. Tối đa **0.1%** trên perp. |
| Nạp tiền | **Bridge USDC từ Arbitrum** | USDC (Arbitrum) → bridge contract → ghi có trên HyperCore. |
| Điều tuyệt đối tránh | **KHÔNG bao giờ cầm private key master của user** | Chỉ dùng agent key; master key luôn nằm trong ví user (Metamask/WalletConnect). |

**Stack đề xuất:** `React + TypeScript`, `wagmi + viem` (kết nối ví), `@nktkas/hyperliquid` (SDK trading, hỗ trợ cả browser & node), `TradingView lightweight-charts` (đồ thị nến).

---

## 1. Tổng quan kiến trúc tích hợp

### 1.1. Hyperliquid là gì (dưới góc nhìn tích hợp)

Hyperliquid **không phải AMM** và cũng không phải smart contract trên Ethereum. Nó là một **L1 riêng** (đồng thuận HyperBFT) gồm 2 lớp:

- **HyperCore** — sổ lệnh giới hạn tập trung (CLOB) **on-chain fully** cho perps & spot. Đây là nơi khớp lệnh, quản lý margin, thanh lý. **Bạn tương tác chủ yếu với lớp này qua API.**
- **HyperEVM** — máy ảo EVM đa dụng (dành cho smart contract chung, không bắt buộc cho việc nhúng perp).

Hệ quả kiến trúc: **không có contract khớp lệnh để bạn gọi trực tiếp trên chain**. Thay vào đó, mọi hành động (đặt lệnh, huỷ, đổi đòn bẩy) là một **action được ký EIP-712** rồi POST tới endpoint `/exchange`. Validator xác thực chữ ký và thực thi trên HyperCore.

### 1.2. Sơ đồ luồng dữ liệu

```
                          ┌───────────────────────────────────────────┐
                          │            HYPERLIQUID L1                  │
                          │  ┌─────────────┐    ┌──────────────────┐   │
   READ (public)          │  │  HyperCore  │    │   HyperEVM       │   │
 ┌───────────────┐  WS/REST│  │  CLOB perp  │    │  (không bắt buộc)│   │
 │ Your Frontend │◄────────┼─►│  margin     │    └──────────────────┘   │
 │  (React/TS)   │         │  │  liquidation│                            │
 │               │  POST   │  └─────────────┘                            │
 │  - UI custom  │ /exchange│         ▲                                  │
 │  - Chart      ├─────────┼─────────┘  (action đã ký EIP-712)           │
 │  - Orderbook  │         └───────────────────────────────────────────┘
 └──────┬────────┘                      ▲
        │ ký 1 lần (approveAgent)       │ ký mỗi lệnh (agent key, tự động, không popup)
        ▼                               │
 ┌───────────────┐              ┌───────────────┐
 │  User Wallet  │  tạo & uỷ    │  Agent Wallet │
 │ (Metamask/WC) │─────quyền───►│ (keypair local│
 │  = MASTER     │              │  không rút tiền)│
 └───────┬───────┘              └───────────────┘
         │ nạp tiền
         ▼
 ┌───────────────────────────┐
 │ Arbitrum: USDC ─► Bridge  │  (deposit ghi có số dư trên HyperCore)
 └───────────────────────────┘
```

**Ba mặt phẳng tách biệt cần nhớ:**
1. **Read plane** (public, không cần ký): REST `/info` + WebSocket. Lấy orderbook, nến, giá, funding, cả trạng thái tài khoản của bất kỳ địa chỉ nào.
2. **Write plane** (cần ký): POST `/exchange` với action đã ký. Đặt/huỷ lệnh, đổi đòn bẩy, chuyển margin.
3. **Custody plane** (tài sản): nạp/rút qua bridge Arbitrum ↔ HyperCore. **Rút luôn cần chữ ký của MASTER wallet**, agent key không rút được.

### 1.3. So sánh 3 giải pháp nhúng

| Tiêu chí | Iframe / Widget | SDK chính thức/cộng đồng | REST/WS thô + tự ký |
|---|---|---|---|
| Khả dụng | ❌ Không có widget full-trading chính chủ | ✅ Python (official), TS (`@nktkas/hyperliquid`, `hyperliquid`) | ✅ Luôn có |
| UI tùy biến | ❌ Bị khoá theo giao diện Hyperliquid | ✅ Toàn quyền | ✅ Toàn quyền |
| Công sức | Thấp (nếu có) | **Trung bình** | Cao |
| Kiểm soát phí builder | Hạn chế | ✅ Đầy đủ | ✅ Đầy đủ |
| Rủi ro ký sai (msgpack/EIP-712) | — | ✅ SDK lo | ⚠️ Bạn phải tự đúng 100% |
| **Khuyến nghị** | Không dùng | ✅ **Nên dùng làm nền** | Dùng cho phần hiệu năng cao (WS) & khi cần tối ưu |

**Kết luận:** Dùng **SDK làm lớp write** (đặt/huỷ lệnh, ký), và **WebSocket thô cho lớp read realtime** (bạn muốn kiểm soát reconnect/throttle). Đây là mô hình lai tối ưu.

> ⚠️ **Cảnh báo về "iframe nhúng app.hyperliquid.xyz":** Nhúng thẳng frontend chính chủ bằng iframe **không được hỗ trợ** (thường bị chặn X-Frame-Options / khác domain ví) và **không cho bạn gắn builder code**. Không đi hướng này.

### 1.4. Endpoint & mạng

```ts
// src/config/hyperliquid.ts
export const HL = {
  mainnet: {
    api:  'https://api.hyperliquid.xyz',
    ws:   'wss://api.hyperliquid.xyz/ws',
    // Bridge & USDC nằm trên Arbitrum One (chainId 42161)
    signatureChainId: '0xa4b1', // 42161, dùng cho user-signed actions
    hyperliquidChain: 'Mainnet',
  },
  testnet: {
    api:  'https://api.hyperliquid-testnet.xyz',
    ws:   'wss://api.hyperliquid-testnet.xyz/ws',
    signatureChainId: '0x66eee', // Arbitrum Sepolia
    hyperliquidChain: 'Testnet',
  },
} as const;
```

> **Luôn build & test toàn bộ trên testnet trước.** Faucet testnet có sẵn trong docs Hyperliquid.

---

## 2. Hướng dẫn kỹ thuật từng bước

### 2.1. Quản lý Ví & Xác thực (Agent Wallet)

#### Vấn đề cần giải
Nếu bắt user ký ví (popup Metamask) cho **mỗi** lệnh → trải nghiệm thảm hoạ với perp (đặt/sửa/huỷ liên tục). **Lời giải của Hyperliquid: Agent Wallet (còn gọi API Wallet).**

- Agent Wallet = một **cặp khoá EVM sinh ngẫu nhiên phía client**.
- User ký **1 lần** action `approveAgent` bằng ví master → uỷ quyền cho agent address được **ký lệnh thay** cho tài khoản master.
- Agent key **CHỈ giao dịch được**, **KHÔNG rút/chuyển tiền được** → nếu lộ, thiệt hại giới hạn (vẫn nên bảo vệ, xem §5).
- Có thể đặt **tên** và **thời hạn** cho agent; user có thể thu hồi bất cứ lúc nào.

#### Luồng xác thực

```
1. User bấm "Connect Wallet"      → wagmi/viem kết nối Metamask/WalletConnect
2. User bấm "Enable Trading"      → sinh agent keypair (client)
3. Ký approveAgent bằng MASTER    → 1 popup ví duy nhất
4. Lưu agent key (session/mã hoá) → mọi lệnh sau ký bằng agent, KHÔNG popup
5. (Tuỳ) approveBuilderFee        → 1 popup nữa để bật thu phí builder (§4)
```

#### Code: kết nối ví + tạo & uỷ quyền Agent Wallet

```ts
// src/lib/auth.ts
import { createWalletClient, custom } from 'viem';
import { arbitrum } from 'viem/chains';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import * as hl from '@nktkas/hyperliquid';

/**
 * B1: Kết nối ví master (EVM). Dùng provider của Metamask hoặc WalletConnect.
 * `window.ethereum` chỉ là ví dụ — thực tế dùng wagmi useWalletClient().
 */
export function getMasterWalletClient() {
  return createWalletClient({
    chain: arbitrum,
    transport: custom((window as any).ethereum),
  });
}

/**
 * B2 + B3: Sinh Agent Wallet và để MASTER ký approveAgent.
 * Sau bước này, agentAccount có thể ký lệnh thay cho địa chỉ master.
 */
export async function enableTrading(masterAddress: `0x${string}`) {
  // Sinh khoá agent phía client
  const agentPrivateKey = generatePrivateKey();
  const agentAccount = privateKeyToAccount(agentPrivateKey);

  const transport = new hl.HttpTransport(); // mặc định mainnet
  const master = getMasterWalletClient();

  // ExchangeClient dùng ví MASTER để ký action user-signed (approveAgent)
  const exch = new hl.ExchangeClient({
    wallet: master,          // viem WalletClient -> popup 1 lần
    transport,
  });

  await exch.approveAgent({
    agentAddress: agentAccount.address,
    agentName: 'my-platform',      // tên hiển thị cho user
    // nonce/hyperliquidChain/signatureChainId được SDK điền
  });

  // B4: Lưu agent key an toàn (xem §5 — KHÔNG để localStorage trần)
  persistAgentKey(masterAddress, agentPrivateKey);

  return { agentPrivateKey, agentAddress: agentAccount.address };
}

/**
 * Tạo client giao dịch KÝ BẰNG AGENT (không popup). Dùng cho mọi lệnh sau này.
 * Quan trọng: phải trỏ về địa chỉ master để lệnh áp cho tài khoản master.
 */
export function getTradingClient(masterAddress: `0x${string}`) {
  const agentPk = loadAgentKey(masterAddress);
  const agentAccount = privateKeyToAccount(agentPk);

  return new hl.ExchangeClient({
    wallet: agentAccount,           // ký cục bộ, KHÔNG popup
    transport: new hl.HttpTransport(),
    // SDK tự đính "kèm" master qua cơ chế agent của Hyperliquid
  });
}
```

> **Cơ chế ký bên trong (để hiểu, không phải tự code):**
> - **L1 actions** (order, cancel, updateLeverage): action được **msgpack-serialize** → nối `nonce` (u64 big-endian) + cờ vault → `keccak256` ra `connectionId` → ký EIP-712 type `Agent{source,connectionId}`, domain `{name:"Exchange", version:"1", chainId:1337, verifyingContract:0x0}`. `source = "a"` (mainnet) / `"b"` (testnet).
> - **User-signed actions** (approveAgent, approveBuilderFee, withdraw, usdSend): EIP-712 chuẩn với domain chainId = `signatureChainId` (Arbitrum), type `HyperliquidTransaction:*`.
> **Đừng tự hiện thực hoá phần này** trừ khi buộc phải — sai một byte trong msgpack là lệnh bị từ chối. Hãy để SDK lo.

#### Nạp tiền (Deposit)

Nạp là bước **on-chain thật trên Arbitrum**, không qua `/exchange`:

```ts
// User gửi USDC (Arbitrum native) tới Bridge contract của Hyperliquid.
// SDK/UI của bạn chỉ cần build 1 giao dịch ERC-20 transfer tới địa chỉ bridge.
// - Số tiền tối thiểu: 5 USDC (dưới mức này bị bỏ qua).
// - Sau ~1 phút, số dư được ghi có trên HyperCore, đọc qua clearinghouseState.
```

Trong UI: hiển thị nút "Deposit", cho user chọn số USDC, gọi `writeContract` (ERC-20 `transfer` tới địa chỉ bridge mainnet — lấy địa chỉ chính xác từ docs). **Không hardcode địa chỉ bridge từ nguồn không chính thống.**

---

### 2.2. Dữ liệu thời gian thực (WebSocket)

Một kết nối WS `wss://api.hyperliquid.xyz/ws` phục vụ tất cả. Gửi message `{"method":"subscribe","subscription":{...}}`.

| Cần hiển thị | Subscription type | Ghi chú |
|---|---|---|
| Sổ lệnh (Orderbook) | `l2Book` `{coin}` | Các mức giá gộp; render throttle. |
| Nến (Candlestick) | `candle` `{coin, interval}` | interval: `1m,5m,15m,1h,4h,1d`... |
| Trades gần nhất | `trades` `{coin}` | Tape/time&sales. |
| Mark price, Funding, OI, Oracle | `activeAssetCtx` `{coin}` | Cập nhật `markPx`, `funding`, `openInterest`, `oraclePx`. |
| Giá mid tất cả coin | `allMids` | Cho danh sách thị trường. |
| BBO (best bid/offer) | `bbo` `{coin}` | Nhẹ hơn l2Book nếu chỉ cần top. |
| **Toàn bộ trạng thái user** | `webData2` `{user}` | Vị thế, số dư, lệnh mở — snapshot + cập nhật. |
| Fills của user | `userFills` `{user}` | Cho lịch sử realtime. |
| Cập nhật lệnh của user | `orderUpdates` `{user}` | Trạng thái open/filled/canceled. |

#### Code: WebSocket manager (orderbook + mark/funding + user data)

```ts
// src/lib/hlSocket.ts
type Sub = Record<string, unknown>;

export class HLSocket {
  private ws?: WebSocket;
  private subs = new Map<string, Sub>();          // key -> subscription payload
  private handlers = new Map<string, (d: any) => void>();
  private pingTimer?: ReturnType<typeof setInterval>;
  private backoff = 1000;

  constructor(private url = 'wss://api.hyperliquid.xyz/ws') {}

  connect() {
    this.ws = new WebSocket(this.url);

    this.ws.onopen = () => {
      this.backoff = 1000;
      // Hyperliquid đóng kết nối nếu không có heartbeat -> ping mỗi 30s
      this.pingTimer = setInterval(() => this.send({ method: 'ping' }), 30_000);
      // Re-subscribe lại toàn bộ sau reconnect
      for (const sub of this.subs.values()) {
        this.send({ method: 'subscribe', subscription: sub });
      }
    };

    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.channel === 'pong') return;
      // Định tuyến theo channel + coin/user
      const key = this.routeKey(msg);
      this.handlers.get(key)?.(msg.data);
    };

    this.ws.onclose = () => {
      clearInterval(this.pingTimer);
      // Exponential backoff reconnect
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    };

    this.ws.onerror = () => this.ws?.close();
  }

  private routeKey(msg: any): string {
    const c = msg.channel;
    const d = msg.data ?? {};
    // Nhiều channel gắn coin/user -> khoá định tuyến cần khớp lúc subscribe
    if (d.coin) return `${c}:${d.coin}`;
    if (c === 'l2Book' && d.coin) return `l2Book:${d.coin}`;
    return c;
  }

  private send(o: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }

  subscribe(sub: Sub, key: string, onData: (d: any) => void) {
    this.subs.set(key, sub);
    this.handlers.set(key, onData);
    this.send({ method: 'subscribe', subscription: sub });
  }

  unsubscribe(sub: Sub, key: string) {
    this.subs.delete(key);
    this.handlers.delete(key);
    this.send({ method: 'unsubscribe', subscription: sub });
  }
}

// ---- Sử dụng ----
const sock = new HLSocket();
sock.connect();

// Orderbook BTC
sock.subscribe(
  { type: 'l2Book', coin: 'BTC' },
  'l2Book:BTC',
  (book) => {
    // book.levels = [ bids[], asks[] ]; mỗi level = { px, sz, n }
    renderOrderbook(book.levels[0], book.levels[1]);
  },
);

// Mark price + Funding BTC
sock.subscribe(
  { type: 'activeAssetCtx', coin: 'BTC' },
  'activeAssetCtx:BTC',
  (ctx) => {
    // ctx.ctx.markPx, ctx.ctx.funding (funding rate/8h), ctx.ctx.oraclePx, ctx.ctx.openInterest
    updateTicker({
      mark: ctx.ctx.markPx,
      funding: ctx.ctx.funding,
      oracle: ctx.ctx.oraclePx,
    });
  },
);

// Toàn bộ trạng thái tài khoản user (vị thế, số dư, lệnh mở)
sock.subscribe(
  { type: 'webData2', user: MASTER_ADDRESS },
  'webData2',
  (snap) => updateAccountPanel(snap),
);
```

> **Throttle render orderbook:** WS có thể bắn nhiều update/giây. Đừng gọi React `setState` mỗi message. Gom vào một ref rồi flush bằng `requestAnimationFrame` (~60fps trần) — xem §5.2.

#### Nến cho TradingView

Dùng `TradingView lightweight-charts`. Nạp lịch sử qua REST `candleSnapshot` rồi cập nhật realtime qua WS `candle`:

```ts
// REST lấy lịch sử nến
async function fetchCandles(coin: string, interval: string, startMs: number, endMs: number) {
  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'candleSnapshot',
      req: { coin, interval, startTime: startMs, endTime: endMs },
    }),
  });
  const raw = await res.json(); // [{ t, T, o, h, l, c, v, n }, ...]
  return raw.map((k: any) => ({
    time: Math.floor(k.t / 1000),
    open: +k.o, high: +k.h, low: +k.l, close: +k.c,
  }));
}

// WS realtime -> series.update(candle)
sock.subscribe(
  { type: 'candle', coin: 'BTC', interval: '1m' },
  'candle:BTC',
  (k) => series.update({
    time: Math.floor(k.t / 1000),
    open: +k.o, high: +k.h, low: +k.l, close: +k.c,
  }),
);
```

---

### 2.3. Xử lý giao dịch (Trade Execution)

#### Chuẩn bị: asset index, tick size, size decimals

Mỗi coin perp có một **index** (dùng trong field `a` của order) và các ràng buộc **làm tròn**. Lấy từ `meta`:

```ts
async function getPerpMeta() {
  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'meta' }),
  });
  const { universe } = await res.json();
  // universe[i] = { name: "BTC", szDecimals: 5, maxLeverage: 40, ... }
  // asset index = vị trí i trong mảng universe
  return universe as { name: string; szDecimals: number; maxLeverage: number }[];
}
```

**Quy tắc làm tròn (BẮT BUỘC nếu tự build lệnh — SDK cũng validate):**
- **Size**: làm tròn theo `szDecimals` của coin.
- **Price**: tối đa **5 chữ số có nghĩa (significant figures)**, *và* không quá `MAX_DECIMALS - szDecimals` chữ số thập phân (MAX_DECIMALS = **6 cho perp**, 8 cho spot). Giá nguyên (integer) luôn hợp lệ. Sai làm tròn → lệnh bị từ chối.

```ts
function roundPrice(px: number, szDecimals: number, isPerp = true): string {
  const maxDec = (isPerp ? 6 : 8) - szDecimals;
  // 5 significant figures
  const sig = Number(px.toPrecision(5));
  return sig.toFixed(Math.max(0, maxDec)).replace(/\.?0+$/, '');
}
```

#### A) Lệnh Limit (Gtc) — Long BTC

```ts
import { getTradingClient } from './auth';

async function placeLimitLong(coin = 'BTC', size = 0.01, price = 60000) {
  const exch = getTradingClient(MASTER_ADDRESS);
  const meta = await getPerpMeta();
  const asset = meta.findIndex(m => m.name === coin);

  return exch.order({
    orders: [{
      a: asset,                 // asset index
      b: true,                  // isBuy = true -> LONG
      p: String(price),         // giá limit (đã làm tròn)
      s: String(size),          // size
      r: false,                 // reduceOnly
      t: { limit: { tif: 'Gtc' } }, // Gtc | Ioc | Alo(post-only)
    }],
    grouping: 'na',
    // builder: { b: BUILDER_ADDRESS, f: 10 }, // thu phí -> §4
  });
}
```

#### B) Lệnh Market — Short (IOC với giá "trượt" cho phép)

Hyperliquid không có type "market" riêng: **market = IOC limit với giá đủ hung hãn** (buffer slippage). Lấy mark/oracle rồi đẩy giá qua ngưỡng.

```ts
async function placeMarketShort(coin = 'BTC', size = 0.01, slippage = 0.02) {
  const exch = getTradingClient(MASTER_ADDRESS);
  const meta = await getPerpMeta();
  const asset = meta.findIndex(m => m.name === coin);
  const { markPx, szDecimals } = await getMark(coin); // markPx từ activeAssetCtx/metaAndAssetCtxs

  // SELL -> đặt giá THẤP hơn mark để chắc chắn khớp ngay
  const px = roundPrice(markPx * (1 - slippage), szDecimals);

  return exch.order({
    orders: [{
      a: asset, b: false, p: px, s: String(size), r: false,
      t: { limit: { tif: 'Ioc' } }, // IOC: khớp phần khớp được, huỷ phần dư
    }],
    grouping: 'na',
  });
}
```

#### C) Đóng vị thế (reduceOnly)

```ts
async function closePosition(coin: string, positionSize: number, isLong: boolean) {
  const exch = getTradingClient(MASTER_ADDRESS);
  const meta = await getPerpMeta();
  const asset = meta.findIndex(m => m.name === coin);
  const { markPx, szDecimals } = await getMark(coin);
  const buffer = 0.03;

  return exch.order({
    orders: [{
      a: asset,
      b: !isLong,                          // đóng long -> sell, ngược lại
      p: roundPrice(markPx * (isLong ? 1 - buffer : 1 + buffer), szDecimals),
      s: String(Math.abs(positionSize)),
      r: true,                             // reduceOnly: chỉ giảm/đóng, không lật vị thế
      t: { limit: { tif: 'Ioc' } },
    }],
    grouping: 'na',
  });
}
```

#### D) Stop-Loss / Take-Profit (trigger orders)

Dùng `t.trigger`. Có thể gắn kèm khi mở vị thế bằng `grouping: 'normalTpsl'` hoặc `'positionTpsl'` (OCO — hủy phần còn lại khi 1 chân khớp).

```ts
async function attachStopLossTakeProfit(params: {
  coin: string; size: number; isLong: boolean;
  tpPrice: number; slPrice: number;
}) {
  const exch = getTradingClient(MASTER_ADDRESS);
  const meta = await getPerpMeta();
  const asset = meta.findIndex(m => m.name === params.coin);
  const { szDecimals } = await getMark(params.coin);
  const closeSide = !params.isLong; // đóng vị thế -> chiều ngược

  return exch.order({
    orders: [
      { // Take Profit (market khi chạm trigger)
        a: asset, b: closeSide, s: String(params.size), r: true,
        p: roundPrice(params.tpPrice, szDecimals),
        t: { trigger: { isMarket: true, triggerPx: roundPrice(params.tpPrice, szDecimals), tpsl: 'tp' } },
      },
      { // Stop Loss
        a: asset, b: closeSide, s: String(params.size), r: true,
        p: roundPrice(params.slPrice, szDecimals),
        t: { trigger: { isMarket: true, triggerPx: roundPrice(params.slPrice, szDecimals), tpsl: 'sl' } },
      },
    ],
    grouping: 'positionTpsl', // OCO gắn với vị thế
  });
}
```

#### E) Quản lý ký quỹ (Margin / Leverage)

```ts
// Đặt đòn bẩy & chế độ margin cho một asset (cross | isolated)
async function setLeverage(coin: string, leverage: number, isCross: boolean) {
  const exch = getTradingClient(MASTER_ADDRESS);
  const meta = await getPerpMeta();
  const asset = meta.findIndex(m => m.name === coin);
  return exch.updateLeverage({ asset, isCross, leverage });
}

// Thêm/bớt margin cho vị thế ISOLATED (đơn vị USDC * 1e6)
async function adjustIsolatedMargin(coin: string, usdcDelta: number) {
  const exch = getTradingClient(MASTER_ADDRESS);
  const meta = await getPerpMeta();
  const asset = meta.findIndex(m => m.name === coin);
  return exch.updateIsolatedMargin({ asset, isBuy: true, ntli: Math.round(usdcDelta * 1e6) });
}
```

**Huỷ lệnh:**

```ts
async function cancelOrder(coin: string, oid: number) {
  const exch = getTradingClient(MASTER_ADDRESS);
  const meta = await getPerpMeta();
  const asset = meta.findIndex(m => m.name === coin);
  return exch.cancel({ cancels: [{ a: asset, o: oid }] });
}
```

---

## 3. Quản lý Tài khoản & Vị thế

Nguồn dữ liệu chính: **`clearinghouseState`** (REST, snapshot) và **`webData2`** (WS, realtime). Lịch sử: **`userFills`** / **`userFillsByTime`**.

### 3.1. Đọc vị thế đang mở + PnL

```ts
async function getAccount(user: `0x${string}`) {
  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'clearinghouseState', user }),
  });
  return res.json();
}

/*
Cấu trúc trả về (rút gọn):
{
  marginSummary: { accountValue, totalNtlPos, totalMarginUsed },
  crossMarginSummary: {...},
  withdrawable: "1234.56",            // số USDC có thể rút
  assetPositions: [{
    position: {
      coin: "BTC",
      szi: "0.05",                     // >0 long, <0 short
      entryPx: "58000.0",
      positionValue: "2950.0",
      unrealizedPnl: "50.0",           // <-- PnL chưa chốt
      returnOnEquity: "0.12",
      liquidationPx: "41230.0",        // giá thanh lý
      marginUsed: "295.0",
      leverage: { type: "cross", value: 10 },
    }
  }]
}
*/
```

### 3.2. Hiển thị trên UI custom (map field)

| Cột UI | Nguồn field |
|---|---|
| Cặp / Chiều | `coin` + dấu của `szi` (Long nếu `szi>0`) |
| Size | `|szi|` |
| Giá vào | `entryPx` |
| Mark price | từ WS `activeAssetCtx.markPx` |
| PnL (uPnL) | `unrealizedPnl` (màu xanh/đỏ) |
| ROE % | `returnOnEquity * 100` |
| Giá thanh lý | `liquidationPx` (cảnh báo khi mark gần) |
| Margin dùng | `marginUsed` |
| Đòn bẩy | `leverage.value` + `leverage.type` |
| Số dư khả dụng | `withdrawable` |

### 3.3. Lịch sử giao dịch

```ts
async function getTradeHistory(user: `0x${string}`, startMs: number) {
  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'userFillsByTime', user, startTime: startMs }),
  });
  // [{ coin, px, sz, side, time, closedPnl, fee, oid, dir, ... }]
  return res.json();
}
```

Realtime bổ sung: WS `userFills` để đẩy fill mới vào bảng ngay khi khớp. `closedPnl` cho PnL đã chốt từng lần đóng; cộng dồn để ra realized PnL.

---

## 4. Mô hình Kiếm tiền — Builder Codes

### 4.1. Cơ chế

Hyperliquid cung cấp **Builder Codes**: frontend bên thứ ba (bạn) đính một **builder address** vào mỗi lệnh và **thu thêm một khoản phí** trên notional giao dịch. Phí này chảy về builder, **tách biệt** với phí gốc của sàn.

- Đơn vị field `f`: **phần mười của một điểm cơ bản (tenths of a basis point)**. Ví dụ `f = 10` → **1 bps = 0.01%**; `f = 100` → **10 bps = 0.1%**.
- **Trần phí builder**: **0.1% (perp)**, 1% (spot). Vượt trần → từ chối.
- **Điều kiện tiên quyết**: user phải ký `approveBuilderFee` (1 lần) uỷ quyền builder được thu **tối đa** một mức nhất định. Nếu lệnh gắn `f` vượt mức đã duyệt → lệnh fail.
- Builder address cần thoả điều kiện đủ tư cách của Hyperliquid (thường yêu cầu có một lượng equity tối thiểu trong tài khoản perp). Kiểm tra qua `info` `maxBuilderFee`.

> **Builder Codes vs Referral:** Referral program (giảm phí cho referee, thưởng % cho referrer) là kênh **marketing volume**, tính trên phí sàn. **Builder Codes** mới là kênh **lập trình để bạn tự thu phí frontend** — đây là mô hình doanh thu chính khi nhúng.

### 4.2. B1 — User duyệt builder fee (1 lần)

```ts
async function approveBuilder(maxFeeRate = '0.05%') {
  const master = getMasterWalletClient();
  const exch = new hl.ExchangeClient({ wallet: master, transport: new hl.HttpTransport() });
  await exch.approveBuilderFee({
    builder: BUILDER_ADDRESS,   // ví builder của BẠN (trên Hyperliquid)
    maxFeeRate,                 // trần user cho phép, vd "0.05%"
  });
}
```

Nên gọi cùng lúc với `approveAgent` ở bước "Enable Trading" để user chỉ ký **2 popup 1 lần** rồi giao dịch mượt mãi về sau.

### 4.3. B2 — Đính builder vào MỌI lệnh

```ts
exch.order({
  orders: [{ a: asset, b: true, p, s, r: false, t: { limit: { tif: 'Gtc' } } }],
  grouping: 'na',
  builder: {
    b: BUILDER_ADDRESS,  // địa chỉ nhận phí
    f: 5,                // 5 tenths-of-bp = 0.005% ... (<= mức đã approve)
  },
});
```

### 4.4. B3 — Thu & đối soát doanh thu

- Phí builder tích luỹ vào tài khoản builder trên HyperCore.
- Truy vấn tổng phí builder đã thu qua `info` (`userFees` / các endpoint thống kê builder) để dựng dashboard doanh thu.
- **Không** đặt `f` vượt `approveBuilderFee` của user → lệnh sẽ fail; nên đọc `maxBuilderFee` của user trước khi set `f`.

> **Gợi ý tuning:** đặt `f` thấp (0.005–0.02%) để không phá vỡ tính cạnh tranh, nhưng vẫn tạo doanh thu bền theo volume. Hiển thị minh bạch "platform fee" trong màn xác nhận lệnh (tránh mang tiếng phí ẩn).

---

## 5. Bảo mật & UI/UX

### 5.1. Bảo mật khoá

**Nguyên tắc vàng:**
1. **KHÔNG BAO GIỜ** yêu cầu/cầm **private key master** của user. Master key chỉ nằm trong Metamask/WalletConnect. Mọi thao tác cần master → dùng popup ký.
2. **Chỉ agent key được sinh phía client.** Vì agent **không rút được tiền**, thiệt hại tối đa khi lộ là bị đặt lệnh phá — vẫn nghiêm trọng, phải bảo vệ:
   - **Ưu tiên:** giữ agent key **trong bộ nhớ (in-memory) theo session**, không ghi đĩa. User "Enable Trading" lại khi mở phiên mới.
   - Nếu cần persist: **mã hoá** bằng khoá dẫn xuất từ passphrase user (WebCrypto `AES-GCM` + `PBKDF2`), **không** để `localStorage` dạng trần.
   - Đặt **agent name + thời hạn**; cho user nút **Revoke** (thu hồi agent) rõ ràng.
3. **Builder private key** (ví builder của bạn) **KHÔNG bao giờ** xuất hiện ở frontend. Nó chỉ cần để *rút* doanh thu builder — thao tác đó làm ở backend/thủ công, tách biệt hoàn toàn.
4. **Nonce/replay:** nonce phải tăng dần theo agent address; SDK quản lý, nhưng nếu chạy song song nhiều tab → cẩn thận đụng nonce. Serialize việc gửi lệnh.
5. **Xác thực dữ liệu vào:** validate size/price/leverage phía client trước khi ký (chặn fat-finger), và **không tin** giá từ input người dùng cho lệnh market — luôn lấy mark từ WS.
6. **Rate limit:** Hyperliquid giới hạn theo address/IP. Dùng **WS thay vì polling REST**; gộp huỷ lệnh (`cancel` nhiều oid trong 1 action); backoff khi bị 429.
7. **Phishing domain:** cố định endpoint trong config; không lấy URL API từ nguồn động.

### 5.2. UI/UX cho trang phái sinh (chống giật/lag)

| Vấn đề | Kỹ thuật |
|---|---|
| Orderbook nhảy liên tục | Gom update vào `ref`, flush bằng `requestAnimationFrame`; **không** `setState` mỗi WS message. |
| Danh sách nhiều dòng | **Virtualize** (react-window) cho orderbook/lịch sử. |
| Chart nặng | `lightweight-charts` (WebGL/canvas), chỉ `series.update()` cây nến hiện tại thay vì re-render mảng. |
| Re-render lan | Tách state theo widget (orderbook/chart/positions store riêng — Zustand slices), tránh 1 store làm re-render cả trang. |
| Reconnect WS | Backoff + **re-subscribe tự động** + báo trạng thái "reconnecting" cho user. |
| Nhầm lệnh | Màn **xác nhận** hiển thị: size, notional, đòn bẩy, giá thanh lý ước tính, **platform fee**, slippage tối đa. |
| Cảm giác trễ | **Optimistic UI**: hiện lệnh "pending" ngay khi gửi, đối chiếu với `orderUpdates` để chốt/rollback. |
| Rủi ro thanh lý | Cảnh báo trực quan khi `markPx` tiến gần `liquidationPx`; đổi màu, toast. |
| Funding | Đếm ngược tới mốc funding kế tiếp + hiển thị rate hiện tại (dương/âm) rõ chiều trả. |
| Mobile | Bàn phím số cho input; nút Long/Short cỡ lớn; ẩn orderbook sâu, ưu tiên BBO. |

#### Mẫu throttle orderbook trong React

```tsx
function useThrottledOrderbook(coin: string) {
  const [book, setBook] = useState<{ bids: any[]; asks: any[] }>({ bids: [], asks: [] });
  const pending = useRef<any>(null);
  const raf = useRef<number>();

  useEffect(() => {
    const key = `l2Book:${coin}`;
    sock.subscribe({ type: 'l2Book', coin }, key, (b) => {
      pending.current = { bids: b.levels[0], asks: b.levels[1] };
      if (!raf.current) {
        raf.current = requestAnimationFrame(() => {
          if (pending.current) setBook(pending.current);   // tối đa ~60fps
          raf.current = undefined;
        });
      }
    });
    return () => {
      sock.unsubscribe({ type: 'l2Book', coin }, key);
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [coin]);

  return book;
}
```

---

## 6. Checklist triển khai (theo thứ tự)

1. [ ] Dựng config mạng (testnet trước), lấy `meta` (asset index, szDecimals).
2. [ ] Kết nối ví master (wagmi + WalletConnect + Metamask).
3. [ ] "Enable Trading": sinh agent key → `approveAgent` → (tuỳ) `approveBuilderFee`.
4. [ ] WS manager: `l2Book`, `activeAssetCtx`, `candle`, `webData2`, `userFills` + reconnect/heartbeat.
5. [ ] Chart TradingView: history REST `candleSnapshot` + realtime WS `candle`.
6. [ ] Đặt lệnh: limit/market/close/SL-TP + validate làm tròn giá/size.
7. [ ] Margin: `updateLeverage`, `updateIsolatedMargin`.
8. [ ] Panel tài khoản: `clearinghouseState`/`webData2` → vị thế, uPnL, giá thanh lý, số dư.
9. [ ] Lịch sử: `userFillsByTime` + realtime `userFills`, tính realized PnL.
10. [ ] Builder fee đính vào mọi lệnh + dashboard doanh thu.
11. [ ] Bảo mật: agent key in-memory/mã hoá, nút Revoke, không bao giờ chạm master/builder key ở FE.
12. [ ] UX: throttle RAF, virtualize, optimistic UI, cảnh báo thanh lý, đếm ngược funding.
13. [ ] Đổi sang mainnet + kiểm thử tải WS + giám sát rate limit.

---

## 7. Tài nguyên

- **Docs chính thức:** `https://hyperliquid.gitbook.io/hyperliquid-docs` (mục *For Developers → API*, *Builder Codes*, *Signing*).
- **Python SDK (official):** `hyperliquid-dex/hyperliquid-python-sdk` — nguồn tham chiếu chuẩn cho cấu trúc action & signing.
- **TypeScript SDK (cộng đồng):** `@nktkas/hyperliquid` (typed, browser + node), `nomeida/hyperliquid`.
- **Wallet:** `wagmi`, `viem`, WalletConnect.
- **Chart:** `TradingView lightweight-charts`.

> ⚠️ **Lưu ý cuối:** Hyperliquid cập nhật API/tính năng thường xuyên (tên field, trần phí, quy tắc làm tròn, danh sách asset). Trước khi lên production, **đối chiếu lại từng action với docs chính chủ** và chạy end-to-end trên **testnet**. Các đơn vị (tenths-of-bp cho builder fee, u64 nonce, `ntli` = USDC×1e6) rất dễ nhầm — hãy kiểm thử số nhỏ thật trước khi mở cho user.
