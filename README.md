# Ball Prediction GameFi — thiết kế logic & mô hình kinh tế

GameFi prediction **một chạm** kiểu "viên bi": người chơi *chạm* vào ô mà mình tin
giá token (viên bi) sẽ **đi xuyên qua** sau ~10 giây. Bi đi qua ô nào → ai chạm ô đó
**thắng**. Cả viên bi lẫn orderbook (giá các ô) đều cập nhật **realtime**. **Chỉ có Yes**
(không No), lưới **5 hàng** ô giá, định giá đúng theo **logic prediction**.

> Lấy cảm hứng từ giao diện prediction-market trong ảnh tham khảo, nhưng **quay dọc**
> cho mobile và rút gọn "mua Yes nhiều bước" thành **1 cú Tap**.

## Tài liệu

| File | Nội dung |
|------|----------|
| [`docs/01-thiet-ke-logic-gameplay.md`](docs/01-thiet-ke-logic-gameplay.md) | Luật chơi, bố cục "quay dọc" + viên bi, vòng đời tick, vòng lặp realtime, UX 1 chạm, edge cases. |
| [`docs/02-mo-hinh-kinh-te.md`](docs/02-mo-hinh-kinh-te.md) | **Nghiên cứu mô hình kinh tế**: định giá Brownian (cone), house edge, 3 cơ chế thanh toán + khuyến nghị, rủi ro latency-arb, tokenomics. |
| [`reference/`](reference/) | Engine chạy được (Node, 0 dependency) **kiểm chứng** mọi con số kinh tế. |

## Chạy thử kiểm chứng kinh tế

```bash
node reference/src/simulate.mjs
```

In ra: lưới hình nón giống ảnh, + 3 mô phỏng Monte-Carlo xác nhận house edge.

## Quyết định thiết kế cốt lõi (TL;DR)

1. **Bộ não định giá:** giá đi theo chuyển động Brown → xác suất bi ở mỗi ô = `Φ(d(H))−Φ(d(L))`,
   hiệu chỉnh bằng *realized volatility*. Tự sinh hình **nón** (tâm cao, đuôi thấp, loe theo thời gian) như ảnh.
2. **Cơ chế thanh toán (khuyến nghị v1): Parimutuel** — nhà cái thu **đúng rake, variance = 0**,
   không cần vốn đối ứng, **miễn nhiễm latency-arbitrage** (người chơi cược lẫn nhau). Vẫn hiển thị
   giá ¢ từ model làm tham chiếu. Fixed-odds/LMSR để dành v2 ("be the house").
3. **Rủi ro số 1 = latency arbitrage** (thị trường <10s): chỉ cần biết giá nhích nửa ô, kèo 10¢ thành
   ~50% thắng → nhà cái lỗ ~400%. **Bắt buộc khóa cược** trước mốc chốt.
4. **Bền vững nhờ rake, không nhờ phát hành token.**

## Kết quả kiểm chứng (đã chạy)

- Lưới nón: MID `86¢ (+2s) → 47¢ (+10s)`, đuôi `· → 4¢` — khớp ảnh.
- Fixed-odds: edge đo **5.77% ≈ lý thuyết 5.66%** (`margin/(1+margin)`, margin 6%).
- Parimutuel: nhà cái **đúng 5.000%/ván, variance 0**; ~1.6% ván không người thắng → jackpot.
- Latency arb (0.5 ô): nhà cái **−395%** → minh chứng phải khóa cược.

## Trạng thái

Đây là **bộ thiết kế logic + nghiên cứu kinh tế + prototype kiểm chứng**, chưa phải app
production. Bước tiếp theo gợi ý: UI prototype (React Native/web) và smart contract
settlement (xem lộ trình trong doc 02).
