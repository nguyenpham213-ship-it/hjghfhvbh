# 02 — Mô hình kinh tế

> Nghiên cứu & hoàn thiện mô hình kinh tế cho ý tưởng "viên bi prediction". Mọi công
> thức ở đây đều được **kiểm chứng bằng mô phỏng** trong [`../reference`](../reference)
> (`node reference/src/simulate.mjs`).

Mô hình tách làm **3 lớp độc lập** — đây là cách giữ hệ vừa đúng "logic prediction"
vừa bền vững tài chính:

```
  Lớp 1: BỘ NÃO ĐỊNH GIÁ      → xác suất "công bằng" bi đi qua mỗi ô (cone)
            │  (Brownian / log-normal, hiệu chỉnh bằng realized vol)
            ▼
  Lớp 2: BIÊN LỢI NHUẬN       → chèn lợi thế nhà cái (overround hoặc rake)
            │
            ▼
  Lớp 3: CƠ CHẾ THANH TOÁN    → ai trả tiền cho ai (parimutuel / fixed-odds / LMSR)
```

---

## Lớp 1 — Bộ não định giá (Pricing Brain)

### 1.1. Vì sao giá đi theo chuyển động Brown

Trong khung vài giây, giá tài sản ≈ **chuyển động Brown hình học (GBM)**; drift (kỳ
vọng lợi nhuận) là vô cùng nhỏ so với nhiễu, nên **log-return** trong `t` giây:

```
X = ln(S_t / S_0) ~ Normal( μ = -½σ²t ,  variance = σ²t )
```

với `σ` = độ biến động theo **giây**. Suy ra xác suất bi nằm trong ô `[L, H]` tại mốc `t`:

```
P(L ≤ S_t ≤ H) = Φ( d(H) ) − Φ( d(L) )
        d(x) = ( ln(x / S_0) − μ ) / ( σ·√t )
```

`Φ` = CDF chuẩn tắc. Đây chính là **"giá Yes hợp lý"** (fair value) của mỗi ô. Code:
`bucketProbabilities()` trong `reference/src/pricing.mjs`.

### 1.2. Vì sao tự nhiên ra hình "nón" như ảnh

- Độ lệch chuẩn của giá ∝ `σ·√t`. `t` nhỏ (+2s) → phân phối hẹp → gần như toàn bộ xác
  suất dồn vào hàng giữa (MID ~86¢), các hàng xa ~0 (`·`). `t` lớn (+10s) → phân phối
  loe → xác suất lan ra các hàng (MID ~47¢, đuôi 4¢). **Đây là cái nón trong ảnh.**
- Tâm cao, đuôi thấp ⇒ đúng cảm giác ảnh gốc (64¢ giữa, 8–9¢ rìa).

Lưới kiểm chứng in từ mô phỏng (spot=$1754.86, vol năm 0.9, ô rộng ~$1.05):

```
            +2s    +4s    +6s    +8s   +10s
   UP+2       ·      ·      ·     2¢     4¢
   UP+1     10¢    18¢    22¢    24¢    25¢
   MID      86¢    69¢    59¢    52¢    47¢
   DN+1     10¢    18¢    22¢    24¢    25¢
   DN+2       ·      ·      ·     2¢     4¢
```

### 1.3. Hiệu chỉnh `σ` — tham số sống còn

`σ` quyết định độ rộng cái nón ⇒ quyết định giá mọi ô. Lấy `σ` từ **realized
volatility** lăn theo các tick gần nhất, KHÔNG hardcode:

```
σ_giây = std( log-returns của N tick gần nhất ) / √(Δt mỗi tick)
```

(`realizedVolPerSec()` trong code.) Thị trường rung mạnh → nón loe ra tức thì → giá ô
tự điều chỉnh → người chơi không "ăn" được biến động bất ngờ. Có thể trộn với vol ngụ ý
từ option (nếu có) để mượt hơn.

### 1.4. Quan hệ với độ rộng ô

Chọn `width` (USD mỗi hàng) theo bội số của `σ·√t` ở cột xa nhất để cái nón "đẹp": ô
quá hẹp → tâm tụt nhanh, nhiều ô `·`; ô quá rộng → game nhàm (luôn trúng MID). Mặc định
`width ≈ spot × 0.0006` cho ETH cho ra tâm ~85¢ (gần) → ~47¢ (xa) như bảng trên.

---

## Lớp 2 — Biên lợi nhuận (House Edge)

Hệ phải có nguồn thu bền vững. Hai cách chuẩn:

### 2.1. Overround / vig (cho chế độ fixed-odds)

Thổi phồng xác suất hiển thị: `giá_hiển_thị_i = fair_i × (1 + margin)`. Tổng giá khi đó
= `1 + margin` (gọi là *overround*). Người mua trả `giá_hiển_thị`, thắng nhận 100¢.

```
House edge = margin / (1 + margin)
```

**Kiểm chứng** (margin 6%, 2 triệu ván, `demoFixedOdds`):
- Lý thuyết: `0.06/1.06 = 5.66%`
- Đo được (không làm tròn): **5.77%** ✓ (khớp, sai số Monte-Carlo)
- Đo được (làm tròn ¢): ~4.9% — *tick rounding* làm lệch nhẹ (cần chọn bước giá đủ mịn).

> Bài học triển khai: **làm tròn ¢ làm sai lệch edge** theo cả hai chiều. Nếu dùng
> fixed-odds, hãy định giá ở độ phân giải mịn (vd 0.1¢) hoặc bù trừ.

### 2.2. Rake (cho chế độ parimutuel)

Cắt thẳng `rake%` khỏi tổng pool trước khi chia cho người thắng. Đơn giản, minh bạch,
**không phụ thuộc kết quả**.

```
House edge = rake   (cố định tuyệt đối, variance = 0)
```

### 2.3. Biên nên đặt bao nhiêu?

- Casino slot ~2–10%; sàn prediction ~1–4%; sòng odds ngắn hạn thường cao hơn do rủi ro.
- **Đề xuất:** 3–7%. Khởi điểm **rake 5%** (parimutuel) hoặc **margin 6%** (fixed-odds).
- Biên nên **động theo σ**: vol cao → adverse selection cao → tăng biên; vol thấp → giảm
  để hút người chơi.

---

## Lớp 3 — Cơ chế thanh toán (chọn cái nào?)

Đây là quyết định kiến trúc lớn nhất. So sánh 3 lựa chọn khả thi với luật "chỉ Yes, 5 ô
phủ kín, đúng 1 ô thắng":

| Tiêu chí | **Parimutuel (pool)** | **Fixed-odds (bookmaker)** | **LMSR (AMM)** |
|---|---|---|---|
| Giá niêm yết cố định khi đặt | Không (odds nổi) | **Có** (giống ảnh) | Có (đổi theo lệnh) |
| Vốn nhà cái/LP cần | **0** | Lớn (đối ứng) | `b·ln(n)` |
| Variance của nhà cái | **0** (luôn ăn rake) | Cao (chịu kết quả) | Có chặn (`b·ln n`) |
| Kháng latency-arbitrage | **Cao** (chơi với nhau) | **Thấp** (bị bắn tỉa) | Thấp–TB |
| Cần "mồi" thanh khoản | Có (tránh pool rỗng) | Không | Có (vốn b) |
| Trải nghiệm | Hồi hộp (odds chốt cuối) | Quen thuộc nhất | Mượt, phản ứng dòng tiền |
| Độ phức tạp on-chain | **Thấp** | Cao (risk engine) | TB |

### 3.1. Khuyến nghị: **Parimutuel cho v1**, hiển thị odds từ model

Lý do (đặc biệt cho thị trường <10s, vốn mỏng, dễ bị bắn tỉa):

1. **Nhà cái không chịu rủi ro variance** — luôn thu đúng rake (đã kiểm chứng: 5.000%
   mọi ván, min=max=5.00%). Không cần vốn LP làm đối ứng.
2. **Miễn nhiễm latency arbitrage ở cấp nhà cái**: người chơi cược *lẫn nhau*; kẻ nhanh
   tay chỉ lấy phần của người chậm, **không rút được tiền của nhà cái/treasury**.
3. **Tự cân bằng & đúng "logic prediction"**: ô xác suất thấp ít người cược → ai trúng
   ăn payout lớn; ô xác suất cao đông người → payout nhỏ. Odds pool **tự hội tụ** về
   xác suất model. Ta vẫn **hiển thị giá ¢ từ Lớp 1** làm tham chiếu/định hướng.
4. Đơn giản để lên on-chain, dễ kiểm toán, hợp "GameFi".

**Cách vận hành:** mỗi cột là một pool. Người chơi Tap → nạp stake vào ô. Hết cutoff →
đọc oracle → ô thắng chia pool sau rake, tỉ lệ theo stake. Hiển thị **odds realtime** =
`poolImpliedOdds()` (theo dòng tiền) *và/hoặc* giá model (Lớp 1) để người mới dễ đọc.

> Nhà cái nên **mồi (seed)** một ít vào mỗi ô theo xác suất model (`seedStakes()`) để
> pool không rỗng và odds ban đầu bám fair value. Tiền mồi cũng chịu rake/biến động như
> mọi người (nó là thanh khoản, không phải lợi nhuận đảm bảo).

### 3.2. Nâng cấp v2: chế độ Fixed-odds / LMSR ("be the house")

Khi đã có **kho vốn LP** và **risk engine**, mở thêm chế độ fixed-odds để có "giá niêm
yết khóa cứng" đúng như ảnh. Khi đó:
- Dùng **LMSR** (`lmsr.mjs`): giá = `softmax(q/b)`, chi phí `C(q)=b·ln Σe^{q_i/b}`, lỗ
  tối đa của LP **chặn ở `b·ln(n)`** mỗi cột — rất hợp để giới hạn rủi ro.
- LP vault của người dùng đóng vai nhà cái, ăn margin nhưng chịu variance → cần các biện
  pháp chống bắn tỉa ở mục Rủi ro.

---

## Lớp "payout" — công thức & ví dụ

**Fixed-odds:** mua ô giá `p` ¢ → thắng nhận `100/p` lần tiền cược.

| Ô (cột +10s) | Giá | Payout | Ý nghĩa |
|---|---|---|---|
| MID | 47¢ | **x2.13** | dễ trúng, thưởng thấp |
| UP+1 / DN+1 | 25¢ | **x4.00** | |
| UP+2 / DN+2 | 4¢ | **x25.00** | khó trúng, thưởng cao |

EV người chơi = `fair × (100/p) − 1 = −margin/(1+margin)` với mọi ô ⇒ house edge **đồng
đều** trên mọi lựa chọn (công bằng, không "bẫy" ô nào).

**Parimutuel:** payout mỗi $1 cược ô thắng = `pool × (1−rake) / (tổng stake ô thắng)`.
Odds nổi tới lúc chốt; rủi ro "đông người dồn 1 ô" tự làm payout nhỏ lại.

---

## Rủi ro & cách phòng (phần quan trọng nhất để "hoàn thiện")

### R1. ⚠️ Latency arbitrage / front-running — rủi ro SỐ 1

Thị trường <10s ⇒ ai có **feed giá nhanh hơn game** sẽ thấy bi đã nhích *trước khi* giá
ô kịp cập nhật, rồi Tap vào ô gần như chắc thắng.

**Kiểm chứng mức tàn phá** (`demoLatencyArb`, fixed-odds, cột +2s, kẻ tấn công cược ô
UP+1 niêm yết 10¢):

| Info-edge (bi đã nhích) | P(thắng) thực | House edge |
|---|---|---|
| 0 ô (công bằng) | 9.3% | +6.6% |
| **0.5 ô** | **49.5%** | **−395%** ⚠️ |
| 1.0 ô | 81.4% | **−714%** ⚠️ |

→ Chỉ cần **nửa ô** thông tin sớm, lệnh 10¢ thành kèo ~50% → nhà cái lỗ thảm. **Bắt buộc**
phòng chống:

1. **Khóa cược (cutoff)** 300–500ms trước mỗi mốc chốt — không cho đặt phút chót.
2. **Cấm cược cột quá gần** (vd không cho cược cột sắp chốt trong <1–2s).
3. **Index làm mượt / median nhiều nguồn** thay vì 1 feed nhạt — khó "thấy trước".
4. **Biên động theo σ**: vol bùng → tăng margin/rake tạm thời.
5. **Hạn mức exposure** mỗi ô/cột/người (chế độ fixed-odds).
6. **Hoặc đơn giản: dùng parimutuel** — kẻ tấn công ăn của người chơi khác, không của
   nhà cái; và vì odds nổi, dồn tiền vào ô "chắc thắng" sẽ tự kéo payout về ~hòa.

### R2. Thao túng oracle

Kẻ xấu cố đẩy giá spot quanh mốc chốt. Phòng: **oracle phi tập trung** (Chainlink/Pyth),
TWAP/median ngắn, nhiều nguồn, và vì khung giây nên chi phí thao túng thường > lợi.

### R3. Thanh khoản mỏng / pool rỗng (parimutuel)

Ít người chơi → odds méo, hoặc không ai cược ô thắng. **Kiểm chứng:** ~**1.6%** số ván
không ai trúng → **~1.5%** pool dồn jackpot. Phòng:
- **Seed** mỗi ô theo xác suất model (đã có `seedStakes`).
- **Jackpot/rollover** cho ván không người thắng → dồn sang ván sau (tạo hiệu ứng săn
  jackpot, tăng engagement). Khi đó **người chơi lỗ thực ≈ đúng rake** (jackpot trả lại).

### R4. Lạm dụng/bot & công bằng

- **Provably-fair:** công bố nguồn oracle + công thức `bucketEdges`/định giá; kết quả
  ai cũng tự kiểm tra được. Không cần RNG (kết quả do thị trường quyết định).
- Rate-limit, chống sybil cho phần thưởng điểm/airdrop.

---

## Mô hình GameFi & Tokenomics

Nguyên tắc: **bền vững nhờ doanh thu (rake), KHÔNG nhờ phát hành token** (tránh bẫy Ponzi).

### Dòng tiền rake (vd rake 5%)

```
        Pool mỗi ván
            │ rake 5%
            ▼
   ┌─────── Treasury ───────┐
   │  40%  vận hành/buyback  │
   │  25%  thưởng người chơi │ (cashback, streak, leaderboard, mùa giải)
   │  20%  chia staker/LP    │ ("be the house": stake token để ăn % rake)
   │  10%  giới thiệu (ref)   │
   │   5%  bảo hiểm/jackpot   │
   └─────────────────────────┘
```

### Tiện ích token (nếu phát hành)

- **Giảm phí**: hold/stake → giảm rake cá nhân.
- **Chia doanh thu**: stake vào *House Vault* → nhận phần rake (mô hình GMX/GLP). Ở chế
  độ fixed-odds v2, vault này chính là LP đối ứng — ăn margin, chịu variance có chặn.
- **Quản trị**: bỏ phiếu tham số (rake, danh sách tài sản, độ rộng ô…).
- **Mùa giải & vật phẩm**: skin viên bi, hiệu ứng, vé jackpot.

### Lớp điểm (không phải tiền — tránh lạm phát)

XP/streak/combo → leaderboard → airdrop/whitelist theo mùa. Tách *tiền* khỏi *thành tích*
để không tạo áp lực bán token.

### Vì sao bền vững

Người chơi đối đầu **lẫn nhau** (parimutuel), nhà cái chỉ thu rake → hệ là *trò chơi có
tổng ≈ 0 trừ rake*, không cần tiền mới nuôi tiền cũ. Đây là điểm khác biệt cốt lõi với
các GameFi sập do lạm phát phần thưởng.

---

## Bảng tham số kinh tế

| Tham số | Mặc định | Khoảng | Ghi chú |
|---|---|---|---|
| Cơ chế v1 | Parimutuel | — | fixed-odds/LMSR ở v2 |
| `rake` | 5% | 3–7% | nguồn thu chính |
| `margin` (fixed-odds) | 6% | 4–8% | nếu dùng v2 |
| `b` (LMSR) | tùy vốn | — | lỗ tối đa `b·ln n` mỗi cột |
| Seed/cột | ~ vài % pool kỳ vọng | — | mồi thanh khoản |
| Cutoff | 300–500 ms | 200–1000 | chống latency arb |
| Hạn mức/ô (fixed-odds) | đặt theo vốn LP | — | chặn bắn tỉa |
| Biên động theo σ | bật | — | vol cao → biên cao |

---

## Kết quả kiểm chứng (từ `reference/src/simulate.mjs`)

| Hạng mục | Kết quả | Ý nghĩa |
|---|---|---|
| Lưới hình nón | tâm 86¢→47¢, đuôi `·`→4¢ | khớp ảnh ✓ |
| Fixed-odds edge (không tròn) | 5.77% ≈ lý thuyết 5.66% | công thức `margin/(1+margin)` đúng ✓ |
| Parimutuel rake | **đúng 5.000% mọi ván, variance 0** | nhà cái không rủi ro ✓ |
| Ván không người thắng | 1.6% → 1.5% vào jackpot | cần cơ chế rollover ✓ |
| Latency arb (0.5 ô) | nhà cái **−395%** | bắt buộc khóa cược ✓ |

---

## Lộ trình

- **v1 (MVP):** Parimutuel + bộ não Brownian + oracle Pyth/Chainlink + cutoff + jackpot.
  Hiển thị giá model làm tham chiếu. Off-chain matching, on-chain settlement.
- **v2:** Chế độ Fixed-odds/LMSR + House Vault ("be the house") + token + chia rake.
- **v3:** Đa tài sản, đa khung thời gian, chế độ Arcade (bố cục 2B), mùa giải/leaderboard,
  biên động theo σ tự động, governance.

---

## Nguồn tham khảo

- LMSR (Robin Hanson): [gensyn.ai](https://blog.gensyn.ai/lmsr-logarithmic-market-scoring-rule/),
  [cultivatelabs](https://www.cultivatelabs.com/crowdsourced-forecasting-guide/how-does-logarithmic-market-scoring-rule-lmsr-work)
- Cơ chế định giá prediction market: [Gate Learn](https://www.gate.com/learn/articles/the-pricing-mechanism-behind-prediction-markets/5444)
- Parimutuel: [Zeitgeist docs](https://docs.zeitgeist.pm/docs/learn/parimutuel),
  [Manifold — Market Mechanics](https://news.manifold.markets/p/above-the-fold-market-mechanics)
- Overround / vig: [bettoolkit](https://bettoolkit.com/en/academy/bookmaker-margins),
  [Matter of Stats](http://www.matterofstats.com/what-is-vig-and-overround/)
- First-passage / barrier (biến thể "touch"): [CUHK lecture notes](https://www1.se.cuhk.edu.hk/~seem5670/Lecture/Lecture6.pdf)
- Thị trường crypto ngắn hạn tương tự: [Polymarket 5-Minute](https://polymarket.com/crypto/5M)
