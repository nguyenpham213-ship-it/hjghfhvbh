# Reference engine — kiểm chứng mô hình kinh tế

Code chạy được, **không phụ thuộc thư viện ngoài** (chỉ cần Node ≥ 18), dùng để
*chứng minh* các con số trong [`../docs/02-mo-hinh-kinh-te.md`](../docs/02-mo-hinh-kinh-te.md).

```bash
node reference/src/simulate.mjs
```

## Các module

| File | Vai trò |
|------|---------|
| `src/pricing.mjs`    | "Bộ não" định giá: từ vol → xác suất từng ô (lưới hình nón) → giá Yes hiển thị. |
| `src/parimutuel.mjs` | Thanh toán theo pool (khuyến nghị v1): rake cố định, nhà cái không chịu variance. |
| `src/lmsr.mjs`       | Thanh toán fixed-odds bằng AMM LMSR (lựa chọn v2): giá phản ứng theo dòng tiền. |
| `src/simulate.mjs`   | 4 mô phỏng kiểm chứng (Monte Carlo). |

## Kết quả mô phỏng (tóm tắt)

1. **Lưới hình nón** in ra giống ảnh tham khảo: tâm cao (MID 86¢ ở +2s → 47¢ ở +10s),
   đuôi thấp, loe rộng theo thời gian.
2. **Fixed-odds**: house edge đo được (không làm tròn) = **5.77% ≈ lý thuyết 5.66%**
   `= margin/(1+margin)` với margin 6%. ✓
3. **Parimutuel**: nhà cái thu **đúng 5.000% mọi ván, variance = 0**. ~1.6% số ván
   không ai trúng → ~1.5% pool dồn vào jackpot.
4. **Latency arbitrage**: chỉ cần kẻ tấn công biết giá đã nhích **nửa ô**, P(thắng)
   của lệnh 10¢ nhảy từ 9% lên ~50% → nhà cái **lỗ ~400%/lệnh**. → Bắt buộc khóa
   cược trước mốc chốt, hoặc dùng parimutuel.

> Đây là prototype để xác minh kinh tế & làm tài liệu, **không phải** code production.
