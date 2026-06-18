// parimutuel.mjs — Cơ chế thanh toán theo POOL (khuyến nghị cho v1)
//
// Ý tưởng: mỗi CỘT thời gian là 1 vòng. Người chơi Tap để đặt cược vào các ô
// (chỉ có Yes). Toàn bộ tiền cược của cả cột gộp vào 1 pool. Khi viên bi đi qua,
// nó nằm đúng 1 ô (các ô phủ kín không gian giá) -> đó là ô THẮNG.
// Người cược ô thắng chia nhau pool (sau khi trừ rake), tỉ lệ theo số tiền cược.
//
// Vì sao chọn cho v1:
//  - Nhà cái KHÔNG có rủi ro variance: luôn ăn đúng `rake`, bất kể kết quả.
//  - KHÔNG cần vốn LP làm đối ứng.
//  - Kháng "latency arbitrage" tốt: người chơi cược lẫn nhau, không cược với
//    nhà cái; người nhanh tay chỉ lấy phần của người chậm, không rút tiền nhà cái.
//  - Hợp hoàn hảo với luật "chỉ Yes, các ô phủ kín, đúng 1 ô thắng".

/**
 * Thanh toán 1 cột parimutuel.
 * @param {number[]} stakes        tiền cược theo từng ô (index = hàng)
 * @param {number}   winningCell   index ô thắng (ô viên bi đi qua)
 * @param {number}   rake          phí nhà cái, vd 0.05 = 5%
 * @returns {{poolGross:number, takeout:number, distributable:number,
 *            winStake:number, payoutPerUnit:number, rollover:number}}
 */
export function settleParimutuel(stakes, winningCell, rake) {
  const poolGross = stakes.reduce((a, b) => a + b, 0);
  const takeout = poolGross * rake;
  const distributable = poolGross - takeout;
  const winStake = stakes[winningCell] ?? 0;

  if (winStake <= 0) {
    // Không ai trúng -> phần distributable không có người nhận.
    // Lựa chọn thiết kế: dồn sang jackpot/rollover vòng sau (xem doc kinh tế).
    return { poolGross, takeout, distributable, winStake: 0, payoutPerUnit: 0, rollover: distributable };
  }
  const payoutPerUnit = distributable / winStake; // mỗi 1$ cược ô thắng nhận về
  return { poolGross, takeout, distributable, winStake, payoutPerUnit, rollover: 0 };
}

/**
 * Tỉ lệ kèo (odds) suy ra từ pool hiện tại — dùng để hiển thị realtime nếu muốn
 * payout phản ánh dòng tiền thật thay vì model. Odds nổi theo lượng đặt.
 * @returns {{impliedProb:number[], decimalOdds:number[]}}
 */
export function poolImpliedOdds(stakes, rake) {
  const pool = stakes.reduce((a, b) => a + b, 0) || 1;
  const impliedProb = stakes.map((s) => s / pool); // xác suất kèo (gross)
  const decimalOdds = stakes.map((s) => (s > 0 ? (pool * (1 - rake)) / s : Infinity));
  return { impliedProb, decimalOdds };
}

/**
 * "Mồi" thanh khoản: nhà cái tự bơm 1 ít vào mỗi ô theo xác suất model để pool
 * không rỗng và odds ban đầu bám fair value. Tránh trường hợp 1 người cược ô lạ
 * rồi ăn cả pool quá lớn / hoặc cột không ai cược.
 * @param {number[]} fairProbs xác suất model từng ô
 * @param {number}   seed      tổng tiền mồi
 */
export function seedStakes(fairProbs, seed) {
  return fairProbs.map((p) => p * seed);
}
