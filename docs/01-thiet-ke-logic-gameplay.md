# 01 — Thiết kế logic gameplay

> Biến giao diện prediction-market trong ảnh tham khảo thành một **GameFi một chạm**
> kiểu "viên bi" chạy realtime. Tài liệu này lo phần *luật chơi & vòng lặp*; phần
> *kinh tế & định giá* nằm ở [`02-mo-hinh-kinh-te.md`](./02-mo-hinh-kinh-te.md).

---

## 1. Ý tưởng cốt lõi (rút gọn từ yêu cầu)

| Trong ảnh tham khảo (prediction market) | Trong GameFi này |
|---|---|
| Mua Yes/No qua nhiều bước | **1 chạm = mua Yes** một ô |
| Orderbook 2 chiều (Yes + No) | **Chỉ có Yes** (không có No) |
| Lưới giá nằm ngang | **Quay dọc** (portrait), thêm **viên bi** |
| "Giá sẽ ở đâu sau 10s" | "**Viên bi (giá) sẽ đi xuyên qua ô nào** sau 10s" |
| Giá Yes = tiền | Giá Yes = **xác suất bi đi qua ô** (đúng logic prediction) |

**Một câu:** người chơi *chạm* vào ô mình tin viên bi (giá token) sẽ đi xuyên qua tại
một mốc thời gian tương lai. Bi đi qua ô nào → ai chạm ô đó **thắng**. Cả viên bi
lẫn giá các ô (orderbook) đều **cập nhật realtime**.

---

## 2. "Quay dọc": bố cục màn hình

Ảnh gốc nằm ngang (thời gian → phải, giá ↑↓). Đưa về **portrait cho mobile** và đặt
**viên bi** làm nhân vật chính. Có 2 phương án; **logic kinh tế của cả hai giống hệt nhau**,
chỉ khác cảm giác chơi.

### 2A. Bố cục khuyến nghị — "Price Ball" (bi chạy ngang, giá = trục dọc)

Trung thành nhất với ảnh gốc + chữ "bi di chuyển trên xuống" (bi nhảy theo giá ↑↓).

```
┌──────────────────────────────────────┐
│ ◈ ETH/USD   $1,754.86          ⏱ 0:08 │  header: giá realtime + đồng hồ tới mốc chốt
├───────────┬──────────────────────────┤
│      NOW  │   +2s   +4s   +6s   +8s  +10s   ← các CỘT thời gian tương lai
│           │                                  
│  UP+2  ▓  │    ·     ·     ·    2¢   4¢      ┐
│  UP+1  ▓  │   10¢   18¢   22¢  24¢  25¢      │
│ ━━━━●━━━━━┿━━━━━━━━━━━━━━━━━━━━━━━━━━━━━     │ 5 HÀNG ô giá
│  DN+1  ▓  │   10¢   18¢   22¢  24¢  25¢      │ (viên bi ● nằm ở đường NOW,
│  DN+2  ▓  │    ·     ·     ·    2¢   4¢      ┘  độ cao = giá hiện tại)
│           │                                  
├───────────┴──────────────────────────┤
│  Ví: $14.26        chạm 1 ô để mua Yes │
└──────────────────────────────────────┘
```

- **Viên bi ●** đứng ở đường `NOW`, độ cao = giá ETH hiện tại → nhảy lên/xuống realtime.
- Các **cột thời gian** (+2s, +4s, …) trôi dần sang trái về phía `NOW`.
- Khi một cột chạm `NOW`, nó **chốt**: ô nào trùng độ cao viên bi = ô thắng.
- **Chạm 1 ô tương lai** = mua Yes ô đó.

### 2B. Bố cục thay thế — "Falling Ball" (Plinko: thời gian = trục dọc)

Đúng nghĩa xoay 90°, arcade hơn: bi **rơi từ trên xuống** (thời gian), **lệch trái/phải
theo giá**, 5 **làn** dọc là 5 ô giá. Chạm ô phía dưới (tương lai) để đặt.

```
        DN2  DN1  MID  UP1  UP2     ← 5 làn (price bucket)
  +2s    ·    10¢  86¢  10¢   ·     ← sắp chốt (gần bi nhất)
              ●                      ← viên bi đang rơi, lệch = giá
  +4s    ·    18¢  69¢  18¢   ·
  +6s    4¢   22¢  59¢  22¢   4¢
  +8s    ▼ thời gian chảy xuống ▼
```

> **Khuyến nghị:** ra mắt với **2A** (gần ảnh gốc, dễ hiểu "kèo giá"); để **2B** làm
> chế độ "Arcade" sau. Toàn bộ phần còn lại của tài liệu dùng quy ước **2A**.

---

## 3. Khái niệm cốt lõi

- **Viên bi (the Ball):** điểm giá realtime của tài sản (ETH/USD…). Vị trí = giá. Đây
  là *sự thật khách quan* lấy từ oracle giá; game **không** điều khiển được nó.
- **Ô giá (Cell):** giao của (một **hàng** = khoảng giá / price bucket) và (một **cột**
  = mốc thời gian tương lai). Mỗi ô là một hợp đồng Yes: *"bi sẽ nằm trong khoảng giá
  này tại mốc thời gian này"*.
- **5 hàng (rows):** 5 khoảng giá phủ kín không gian, căn giữa quanh giá hiện tại:
  `UP+2, UP+1, MID, DN+1, DN+2`. Hàng trên/dưới cùng là *mở* (≥ / ≤) nên **đúng 1 hàng
  luôn chứa giá** ⇒ mỗi cột luôn có **đúng 1 ô thắng**. (Có thể đổi sang 4/6 hàng nếu
  muốn đường giá nằm giữa 2 ô UP/DN như ảnh — kinh tế không đổi.)
- **Cột thời gian (columns):** ví dụ `+2s, +4s, +6s, +8s, +10s`. Cột càng xa, lưới
  càng **loe rộng** (bi có thể đi xa hơn) ⇒ hình **nón** như ảnh.
- **Giá Yes (¢):** xác suất bi đi qua ô (0–100¢). Tính từ mô hình prediction (xem doc 02).
- **Chạm = mua Yes:** một thao tác. Không có No, không có bán khống.

---

## 4. Luật chơi

1. Người chơi chọn **mức cược** (stake) mặc định (vd $1) — chỉnh bằng slider/preset.
2. **Chạm vào 1 ô** ⇒ mua Yes ô đó với mức cược hiện tại. Có thể chạm **nhiều ô**
   (kể cả nhiều ô trong cùng cột, hoặc rải nhiều cột).
3. Mỗi cột có **cutoff** (vd khóa trước mốc chốt 300–500ms — xem doc 02, mục latency).
   Sau cutoff không nhận thêm cược cho cột đó.
4. Khi cột tới `NOW`: đọc giá oracle, xác định **ô thắng** = ô chứa giá.
5. **Trả thưởng** ai đã chạm ô thắng (theo cơ chế thanh toán ở doc 02).
6. Cột cũ biến mất, một cột xa mới (vd `+10s`) xuất hiện ⇒ lưới **cuộn liên tục**.

**Điều kiện thắng (đáp đúng yêu cầu):** *bi đi xuyên qua ô nào thì ô đó thắng.* Vì các
cột ở mốc rời rạc, "đi xuyên qua" = tại đúng mốc t của cột, đường đi của bi cắt qua ô
nào (snapshot). (Biến thể "chạm bất cứ lúc nào trong cửa sổ" = dùng xác suất *touch*
theo reflection principle — xem doc 02, mục biến thể.)

---

## 5. Vòng đời theo "tick" (rolling rounds)

Game không có ván rời rạc; nó là chuỗi mốc chốt cuốn chiếu. Mỗi `TICK_MS` (vd 2000ms):

```
mỗi 2 giây:
  1. cột gần nhất (+2s) đến hạn -> CHỐT:
       winRow = phân loại(giá_oracle_hiện_tại) vào 5 hàng
       thanh toán mọi cược trên các ô của cột đó (xem doc 02)
       phát sự kiện "settled" (animation bi xuyên ô thắng)
  2. dịch toàn bộ cột sang trái 1 nấc (+4s -> +2s, ...)
  3. sinh cột xa mới (+10s) với giá/đồng hồ khởi tạo
  4. mở nhận cược cho các cột chưa qua cutoff
```

> Có thể chạy **nhiều "làn ván" xen kẽ** (staggered) để lúc nào cũng có cột sắp chốt,
> giữ nhịp dồn dập. Tham số `TICK_MS`, số cột, độ rộng hàng → xem doc 02.

---

## 6. Vòng lặp realtime

Hai nhịp tách biệt:

**A. Nhịp giá (price feed) — nhanh (10–30 Hz):**
```
khi có tick giá mới từ oracle/feed:
  spot <- giá mới
  cập nhật vị trí viên bi (interpolate cho mượt)
  recompute lưới hình nón:  cone = coneGrid(spot, σ, ticks, width, nRows)
  cập nhật giá ¢ hiển thị mọi ô  (giá Yes "thở" theo bi — đúng yêu cầu realtime)
```

**B. Nhịp tick (settlement) — mỗi TICK_MS:** như mục 5.

`σ` (độ biến động) được ước lượng lăn từ các tick gần nhất (`realizedVolPerSec`) để
lưới phản ánh đúng "độ rung" hiện tại của thị trường.

```
[oracle feed] --giá--> [Pricing Brain] --xác suất--> [Orderbook 5xN] --render-->
                            ^                                              |
                            └──────── σ (realized vol) ────────────────────┘
[TICK timer] --hết giờ--> [Settlement] --kết quả--> [trả thưởng + animation bi]
```

---

## 7. UX một chạm

- **Mặc định thông minh:** stake nhớ lần trước; 1 chạm là xong (không popup xác nhận
  cho cược nhỏ; có "undo" 1s).
- **Phản hồi tức thì:** ô vừa chạm sáng lên, hiện ngay *payout dự kiến* (vd "10¢ → x10").
- **Haptic + animation:** bi xuyên ô thắng phát hiệu ứng; thua thì ô mờ đi.
- **Combo/streak:** thắng liên tiếp → nhân thưởng điểm (không nhân tiền — xem tokenomics).
- **An toàn:** preset stake, hạn mức/phiên, nhãn rõ ô rủi ro cao (payout lớn = xác suất thấp).

---

## 8. Trạng thái & tình huống biên

| Tình huống | Xử lý |
|---|---|
| Không ai cược ô thắng | Pool dồn **jackpot/rollover** (parimutuel) — xem doc 02 |
| Feed giá gián đoạn | **Tạm dừng** nhận cược; nếu mất oracle khi chốt → hoàn cược cột đó |
| Giá nhảy gap mạnh | Lưới tự loe (σ tăng); cutoff bảo vệ; có thể "circuit breaker" tạm ngưng |
| Người chơi chạm sau cutoff | Từ chối nhẹ nhàng, gợi ý cột kế |
| Ô xác suất ~0 (`·`) | Để mờ, **không cho cược** (tránh payout vô lý & lỗi làm tròn) |
| Tie/giá đúng biên ô | Quy ước biên `(low, high]` cố định, công bố trước (đã code trong `bucketEdges`) |

---

## 9. Tham số mặc định (đề xuất khởi điểm)

| Tham số | Giá trị | Ghi chú |
|---|---|---|
| `TICK_MS` | 2000 ms | nhịp chốt mỗi cột |
| Số cột | 5 (`+2,+4,+6,+8,+10s`) | tầm nhìn 10s như yêu cầu |
| Số hàng `nRows` | 5 | "kiểu 5 hàng" |
| Bề rộng hàng `width` | ≈ `spot × 0.0006` (~6 bps) | tinh chỉnh để tâm ~85¢ gần, ~47¢ xa |
| Cutoff | 300–500 ms trước chốt | chống latency arb |
| Stake mặc định | $1 | preset $1/$5/$20 |

> Các tham số kinh tế (margin, rake, vốn LP, jackpot…) ở [`02-mo-hinh-kinh-te.md`](./02-mo-hinh-kinh-te.md).
