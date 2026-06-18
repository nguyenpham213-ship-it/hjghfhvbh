// lmsr.mjs — Cơ chế FIXED-ODDS bằng AMM (Logarithmic Market Scoring Rule)
//
// Của Robin Hanson. Mỗi cột là 1 thị trường n-outcome (n = số ô). Mua "Yes" ô i
// = mua share outcome i. Giá luôn cộng lại = 100%, thanh khoản vô hạn, và LỖ
// TỐI ĐA của nhà cái bị chặn ở b·ln(n).
//
// Dùng khi muốn "giá niêm yết" phản ứng theo cả model LẪN dòng tiền (ai mua nhiều
// ô nào thì ô đó tăng giá). Đánh đổi: nhà cái cần vốn b·ln(n) và chịu rủi ro bị
// "bắn tỉa" bởi người chơi nhanh tay (xem rủi ro latency arb trong doc kinh tế).
//
// Hàm chi phí:  C(q) = b · ln( Σ_i exp(q_i / b) )
// Giá ô i:      p_i  = exp(q_i/b) / Σ_j exp(q_j/b)   (softmax)
// Chi phí mua `shares` ô i = C(q sau) - C(q trước).

/** Hàm chi phí LMSR (ổn định số học: trừ max trước khi exp). */
export function cost(q, b) {
  const m = Math.max(...q);
  let s = 0;
  for (const qi of q) s += Math.exp((qi - m) / b);
  return m + b * Math.log(s);
}

/** Vector giá (xác suất) hiện tại của các ô = softmax(q/b). Tổng = 1. */
export function prices(q, b) {
  const m = Math.max(...q);
  const ex = q.map((qi) => Math.exp((qi - m) / b));
  const s = ex.reduce((a, c) => a + c, 0);
  return ex.map((e) => e / s);
}

/** Chi phí để mua `shares` share của ô `i` (mỗi share thắng trả 1 đơn vị). */
export function costToBuy(q, b, i, shares) {
  const q2 = q.slice();
  q2[i] += shares;
  return cost(q2, b) - cost(q, b);
}

/** Lỗ tối đa nhà cái phải dự phòng cho 1 thị trường n ô. */
export function maxLoss(b, n) {
  return b * Math.log(n);
}

/**
 * Khởi tạo q sao cho giá ban đầu bám xác suất model (fairProbs).
 * Đặt q_i = b · ln(p_i) -> softmax(q/b) = p chuẩn hóa.
 */
export function initInventory(fairProbs, b) {
  const eps = 1e-6;
  return fairProbs.map((p) => b * Math.log(Math.max(p, eps)));
}
