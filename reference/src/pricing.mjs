// pricing.mjs — "Bộ não" định giá của game (Pricing Brain)
//
// Nhiệm vụ: cho biết XÁC SUẤT viên bi (giá ETH) sẽ nằm trong từng ô (price bucket)
// tại từng mốc thời gian tương lai (+2s, +4s, ...). Đây chính là "giá Yes" hợp lý
// (fair value) hiển thị trên orderbook.
//
// Mô hình: giá tài sản đi theo chuyển động Brown hình học (Geometric Brownian
// Motion). Trong khung vài giây, drift (lãi suất) là không đáng kể, nên log-return
//     X = ln(S_t / S_0) ~ Normal(mean = -0.5*σ²*t,  var = σ²*t)
// với σ là độ biến động theo GIÂY (per-second volatility).
//
// => Xác suất giá nằm trong ô [L, H] tại thời điểm t:
//     P = Φ( d(H) ) - Φ( d(L) ),   d(x) = (ln(x/S_0) - mean) / (σ·√t)
// (Φ là hàm phân phối tích lũy chuẩn tắc.)

// --- Hàm chuẩn tắc -----------------------------------------------------------

// Xấp xỉ erf (Abramowitz & Stegun 7.1.26), sai số < 1.5e-7.
function erf(x) {
  const s = Math.sign(x);
  x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-x * x);
  return s * y;
}

/** Hàm phân phối tích lũy của phân phối chuẩn tắc N(0,1). */
export function normCdf(x) {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

// --- Hiệu chỉnh độ biến động -------------------------------------------------

const SECONDS_PER_YEAR = 365 * 24 * 60 * 60; // 31_536_000

/** Đổi vol năm (vd 0.8 = 80%/năm) sang vol theo giây. */
export function perSecondVolFromAnnual(annual, secondsPerYear = SECONDS_PER_YEAR) {
  return annual / Math.sqrt(secondsPerYear);
}

/**
 * Ước lượng vol theo giây từ log-return của các tick gần nhất (realized vol).
 * Trong hệ thống thật, đây là cách cấp số σ cho bộ não định giá.
 * @param {number[]} prices  các giá tick liên tiếp
 * @param {number}   dtSec   khoảng cách thời gian giữa 2 tick (giây)
 */
export function realizedVolPerSec(prices, dtSec = 1) {
  if (prices.length < 3) return 0;
  const rets = [];
  for (let i = 1; i < prices.length; i++) rets.push(Math.log(prices[i] / prices[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const varr = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(varr / dtSec); // chuẩn hóa về 1 giây
}

// --- Lưới ô giá (price buckets) ---------------------------------------------

/**
 * Tạo biên các ô cho 1 cột (1 mốc thời gian). nRows ô, mỗi ô rộng `width` USD,
 * căn giữa quanh `spot`. Ô trên cùng và dưới cùng mở (±∞) để tổng xác suất = 1.
 * Trả về mảng từ TRÊN xuống DƯỚI (index 0 = giá cao nhất = UP-most).
 */
export function bucketEdges(spot, width, nRows) {
  const edges = [];
  const half = nRows / 2; // số "bước" từ tâm tới mép
  for (let r = 0; r < nRows; r++) {
    // center offset của hàng r tính từ spot, đơn vị width (giảm dần khi r tăng)
    const upperK = half - r; // mép trên của ô r
    const lowerK = half - r - 1; // mép dưới của ô r
    const high = r === 0 ? Infinity : spot + upperK * width;
    const low = r === nRows - 1 ? -Infinity : spot + lowerK * width;
    edges.push([low, high]);
  }
  return edges;
}

/**
 * Xác suất "công bằng" (fair) cho từng ô trong 1 cột tại thời gian dtSec.
 * Tổng = 1.0 (đây là xác suất thật, CHƯA cộng biên lợi nhuận nhà cái).
 */
export function bucketProbabilities({ spot, sigmaPerSec, dtSec, width, nRows }) {
  const t = Math.max(dtSec, 1e-9);
  const sd = sigmaPerSec * Math.sqrt(t); // độ lệch chuẩn của log-return
  const mean = -0.5 * sigmaPerSec * sigmaPerSec * t; // drift Itô (cực nhỏ)
  const d = (x) => (x === Infinity ? Infinity : x <= 0 ? -Infinity : (Math.log(x / spot) - mean) / sd);
  return bucketEdges(spot, width, nRows).map(([low, high]) => {
    const pHigh = high === Infinity ? 1 : normCdf(d(high));
    const pLow = low === -Infinity ? 0 : normCdf(d(low));
    return Math.max(0, pHigh - pLow);
  });
}

/**
 * Lưới hình nón đầy đủ: ma trận xác suất probs[row][col] cho mọi mốc thời gian.
 * Đây là dữ liệu realtime để vẽ orderbook + cập nhật mỗi tick.
 */
export function coneGrid({ spot, sigmaPerSec, ticksSec, width, nRows }) {
  return ticksSec.map((t) =>
    bucketProbabilities({ spot, sigmaPerSec, dtSec: t, width, nRows })
  );
}

// --- Biên lợi nhuận (overround / vig) ---------------------------------------

/**
 * Áp biên lợi nhuận lên xác suất công bằng để ra "giá Yes" hiển thị (chế độ
 * fixed-odds). Phương pháp overround tỉ lệ: nhân đều rồi đẩy tổng lên (1+margin).
 * Giá hiển thị (cents) = displayedProb * 100. Người mua trả giá này, thắng nhận 100¢.
 * Kỳ vọng người chơi = -margin*fairProb  (=> house edge = margin).
 * @returns {{prob:number[], cents:number[], overround:number}}
 */
export function applyOverround(fairProbs, margin) {
  const displayed = fairProbs.map((p) => p * (1 + margin));
  const cents = displayed.map((p) => Math.min(99, Math.round(p * 100)));
  return {
    prob: displayed,
    cents,
    overround: displayed.reduce((a, b) => a + b, 0), // ~ 1 + margin
  };
}

/** Hệ số trả thưởng fixed-odds khi mua 1 ô giá `cents`: thắng x lần tiền cược. */
export function payoutMultiplier(cents) {
  return 100 / cents;
}

// --- Biến thể: xác suất "chạm/đi xuyên" (touch) trong cả cửa sổ -------------

/**
 * Theo nguyên lý phản xạ (reflection principle): xác suất chuyển động Brown
 * không-drift CHẠM mức cách spot một khoảng `barrierFrac` (theo log) ÍT NHẤT
 * một lần trong khoảng [0, t]:
 *     P(touch) = 2·(1 - Φ(|a| / (σ√t)))
 * Dùng cho biến thể luật "đi xuyên qua ô bất cứ lúc nào" (thay vì snapshot
 * đúng tại mốc t). Bộ định giá chính dùng snapshot; hàm này để tham khảo/mở rộng.
 */
export function touchProbability({ sigmaPerSec, dtSec, barrierFrac }) {
  const sd = sigmaPerSec * Math.sqrt(Math.max(dtSec, 1e-9));
  return Math.min(1, 2 * (1 - normCdf(Math.abs(Math.log(1 + barrierFrac)) / sd)));
}
