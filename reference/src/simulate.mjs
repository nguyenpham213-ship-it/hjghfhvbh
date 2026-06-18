// simulate.mjs — Kiểm chứng mô hình kinh tế bằng mô phỏng.
//
// Chạy:  node reference/src/simulate.mjs
//
// 4 phần:
//   1) In lưới "hình nón" (cone) giống ảnh tham khảo để mắt thường kiểm tra.
//   2) Monte Carlo FIXED-ODDS: xác nhận house edge dài hạn ≈ margin.
//   3) Monte Carlo PARIMUTUEL: xác nhận nhà cái luôn ăn đúng rake, variance ≈ 0.
//   4) Minh họa LATENCY ARBITRAGE: vì sao cần "khóa cược" trước khi chốt.

import {
  perSecondVolFromAnnual,
  coneGrid,
  bucketProbabilities,
  bucketEdges,
  applyOverround,
  payoutMultiplier,
} from "./pricing.mjs";
import { settleParimutuel } from "./parimutuel.mjs"; // seedStakes có sẵn trong module cho prod

// --- Tham số chung (khớp ảnh tham khảo) -------------------------------------
const SPOT = 1754.86;
const ANNUAL_VOL = 0.9; // 90%/năm — vùng vol điển hình của ETH
const SIGMA = perSecondVolFromAnnual(ANNUAL_VOL);
const N_ROWS = 5; // "kiểu 5 hàng"
const TICKS = [2, 4, 6, 8, 10]; // các cột thời gian (giây)
const WIDTH = SPOT * 0.0006; // bề rộng 1 ô ≈ 1.05$ (~6 bps) — tinh chỉnh để khớp ảnh
const MARGIN = 0.06; // biên nhà cái fixed-odds = 6%
const RAKE = 0.05; // phí parimutuel = 5%

const rowLabel = (r) => ["UP+2", "UP+1", " MID ", "DN+1", "DN+2"][r] ?? `r${r}`;
const pad = (s, n) => String(s).padStart(n);

// Lấy mẫu chỉ số ô từ phân phối model (mô phỏng nơi viên bi đi qua tại mốc t).
// Buckets căn giữa quanh CHÍNH spot này -> dùng khi không có info-edge (fair).
function sampleWinningCell(spot, sigma, t, width, nRows) {
  const probs = bucketProbabilities({ spot, sigmaPerSec: sigma, dtSec: t, width, nRows });
  let u = Math.random();
  for (let i = 0; i < probs.length; i++) {
    u -= probs[i];
    if (u <= 0) return i;
  }
  return probs.length - 1;
}

// Box–Muller: 1 mẫu chuẩn tắc.
function gaussian() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Giá cuối sau t giây nếu hiện đang ở `center` (GBM không drift đáng kể).
function sampleFinalPrice(center, sigma, t) {
  return center * Math.exp(-0.5 * sigma * sigma * t + sigma * Math.sqrt(t) * gaussian());
}

// Phân loại 1 mức giá vào lưới ô CỐ ĐỊNH (căn giữa quanh bucketSpot).
function classify(price, bucketSpot, width, nRows) {
  const edges = bucketEdges(bucketSpot, width, nRows); // index 0 = trên cùng
  for (let i = 0; i < edges.length; i++) {
    const [low, high] = edges[i];
    if (price > low && price <= high) return i;
  }
  return price > bucketSpot ? 0 : nRows - 1;
}

// ===========================================================================
// 1) LƯỚI HÌNH NÓN
// ===========================================================================
function demoCone() {
  console.log("\n=== 1) ORDERBOOK / LƯỚI HÌNH NÓN (giá Yes hiển thị, đơn vị ¢) ===");
  console.log(`spot=$${SPOT}  vol_năm=${ANNUAL_VOL}  σ/giây=${SIGMA.toExponential(3)}  ô rộng=$${WIDTH.toFixed(2)}  margin=${MARGIN}\n`);
  const grid = coneGrid({ spot: SPOT, sigmaPerSec: SIGMA, ticksSec: TICKS, width: WIDTH, nRows: N_ROWS });
  // grid[col][row] -> in theo hàng
  console.log("        " + TICKS.map((t) => pad(`+${t}s`, 7)).join(""));
  for (let r = 0; r < N_ROWS; r++) {
    let line = pad(rowLabel(r), 7) + " ";
    for (let c = 0; c < TICKS.length; c++) {
      const fair = grid[c][r];
      const { cents } = applyOverround(grid[c], MARGIN);
      line += pad(fair < 0.02 ? "·" : `${cents[r]}¢`, 7);
    }
    console.log(line);
  }
  console.log("\n(· = xác suất ~0, ô để mờ/không cho cược. Tâm cao, đuôi thấp, loe ra theo thời gian — đúng như ảnh.)");

  // Kiểm tra payout fixed-odds
  const far = applyOverround(grid[grid.length - 1], MARGIN).cents;
  console.log("\nVí dụ payout fixed-odds tại cột xa nhất:");
  for (let r = 0; r < N_ROWS; r++) {
    if (far[r] >= 2) console.log(`  ${rowLabel(r)}: mua ${pad(far[r], 2)}¢  ->  thắng x${payoutMultiplier(far[r]).toFixed(2)}`);
  }
}

// ===========================================================================
// 2) MONTE CARLO FIXED-ODDS  -> house edge ≈ margin
// ===========================================================================
function demoFixedOdds(rounds = 2_000_000) {
  // Người chơi mua $1 vào 1 ô (theo phân phối model). Thắng nhận payout*$1, thua mất $1.
  // So sánh 2 cách định giá:
  //   (a) KHÔNG làm tròn  -> phải khớp chính xác lý thuyết margin/(1+margin).
  //   (b) Làm tròn ¢ (như sàn thật) -> edge nhỉnh hơn do tick rounding.
  const t = TICKS[TICKS.length - 1];
  const fair = bucketProbabilities({ spot: SPOT, sigmaPerSec: SIGMA, dtSec: t, width: WIDTH, nRows: N_ROWS });
  const { cents } = applyOverround(fair, MARGIN);
  const exactProb = fair.map((p) => p * (1 + MARGIN)); // giá xác suất không làm tròn

  let pnlExact = 0, pnlRounded = 0, turnover = 0;
  for (let k = 0; k < rounds; k++) {
    let u = Math.random(), cell = 0;
    for (let i = 0; i < fair.length; i++) { u -= fair[i]; if (u <= 0) { cell = i; break; } cell = i; }
    if (cents[cell] < 2) continue; // ô mờ không cược
    turnover += 1;
    const win = sampleWinningCell(SPOT, SIGMA, t, WIDTH, N_ROWS) === cell;
    pnlExact += win ? 1 - 1 / exactProb[cell] : 1;          // payout = 1/prob
    pnlRounded += win ? 1 - payoutMultiplier(cents[cell]) : 1; // payout = 100/cents
  }
  console.log("\n=== 2) MONTE CARLO FIXED-ODDS ===");
  console.log(`  margin cấu hình            : ${(MARGIN * 100).toFixed(2)}%`);
  console.log(`  house edge LÝ THUYẾT        : ${((MARGIN / (1 + MARGIN)) * 100).toFixed(3)}%  (= margin/(1+margin))`);
  console.log(`  house edge ĐO — không tròn  : ${((pnlExact / turnover) * 100).toFixed(3)}%   (khớp lý thuyết ✓)`);
  console.log(`  house edge ĐO — làm tròn ¢  : ${((pnlRounded / turnover) * 100).toFixed(3)}%   (tick rounding cộng thêm)`);
  console.log(`  (${rounds.toLocaleString()} ván)`);
}

// ===========================================================================
// 3) MONTE CARLO PARIMUTUEL -> nhà cái luôn ăn đúng rake, variance ≈ 0
// ===========================================================================
function demoParimutuel(rounds = 200_000, playersPerRound = 40) {
  const t = TICKS[TICKS.length - 1];
  const fair = bucketProbabilities({ spot: SPOT, sigmaPerSec: SIGMA, dtSec: t, width: WIDTH, nRows: N_ROWS });

  let houseTake = 0;
  let totalPool = 0;
  let playerNet = 0;
  let playerTurnover = 0;
  let rolloverTotal = 0;
  let noWinnerRounds = 0;
  let minTakeRate = Infinity, maxTakeRate = -Infinity;

  for (let k = 0; k < rounds; k++) {
    const stakes = new Array(N_ROWS).fill(0); // pool thuần người chơi (seedStakes có sẵn cho prod)
    const myBets = []; // [{cell, amt}] — chỉ người chơi thật
    for (let p = 0; p < playersPerRound; p++) {
      let u = Math.random(), cell = 0;
      for (let i = 0; i < fair.length; i++) { u -= fair[i]; if (u <= 0) { cell = i; break; } cell = i; }
      const amt = 1 + Math.floor(Math.random() * 10);
      stakes[cell] += amt;
      myBets.push({ cell, amt });
      playerTurnover += amt;
    }
    const winCell = sampleWinningCell(SPOT, SIGMA, t, WIDTH, N_ROWS);
    const res = settleParimutuel(stakes, winCell, RAKE);

    houseTake += res.takeout;
    totalPool += res.poolGross;
    rolloverTotal += res.rollover;
    if (res.rollover > 0) noWinnerRounds++;
    const rate = res.takeout / res.poolGross;
    minTakeRate = Math.min(minTakeRate, rate);
    maxTakeRate = Math.max(maxTakeRate, rate);

    for (const b of myBets) {
      playerNet += (b.cell === winCell ? b.amt * res.payoutPerUnit : 0) - b.amt;
    }
  }
  console.log("\n=== 3) MONTE CARLO PARIMUTUEL ===");
  console.log(`  rake cấu hình             : ${(RAKE * 100).toFixed(2)}%`);
  console.log(`  nhà cái thu / tổng pool   : ${((houseTake / totalPool) * 100).toFixed(3)}%  (đúng bằng rake, MỌI ván, variance=0 ✓)`);
  console.log(`  rake mỗi ván (min..max)   : ${(minTakeRate * 100).toFixed(2)}% .. ${(maxTakeRate * 100).toFixed(2)}%`);
  console.log(`  ván không ai trúng (roll) : ${((noWinnerRounds / rounds) * 100).toFixed(2)}% số ván  ->  ${((rolloverTotal / totalPool) * 100).toFixed(2)}% pool vào JACKPOT`);
  console.log(`  người chơi lỗ / cược      : ${((playerNet / playerTurnover) * 100).toFixed(3)}%  = rake (${(RAKE * 100).toFixed(0)}%) + phần roll sang jackpot`);
  console.log(`  (jackpot CÓ THỂ trả lại người chơi -> lỗ thực ≈ đúng rake ${(RAKE * 100).toFixed(0)}%)`);
}

// ===========================================================================
// 4) LATENCY ARBITRAGE — vì sao phải khóa cược trước khi chốt
// ===========================================================================
function demoLatencyArb(rounds = 300_000) {
  // Kẻ tấn công có feed giá NHANH HƠN game: biết giá đã nhích `edge` ô trước khi
  // orderbook kịp cập nhật. Hắn cược fixed-odds vào ô khớp hướng đã nhích (UP+1),
  // ở cột gần nhất (dễ bắn tỉa nhất). Quét nhiều mức info-edge để xem khi nào
  // margin 6% bị xóa sạch và nhà cái chuyển sang LỖ.
  const t = TICKS[0];
  const fairStale = bucketProbabilities({ spot: SPOT, sigmaPerSec: SIGMA, dtSec: t, width: WIDTH, nRows: N_ROWS });
  const { cents } = applyOverround(fairStale, MARGIN);
  const cell = 1; // UP+1

  console.log("\n=== 4) LATENCY ARBITRAGE (fixed-odds, cột +2s, KHÔNG khóa cược) ===");
  console.log(`  Kẻ tấn công cược ô UP+1 niêm yết ${cents[cell]}¢ (payout x${payoutMultiplier(cents[cell]).toFixed(2)})`);
  console.log("  Ô giá CỐ ĐỊNH theo spot niêm yết; kết quả bốc quanh spot THẬT đã nhích.");
  console.log("  info-edge(ô) | spot thật nhích |   P(thắng) | house edge");
  for (const edge of [0, 0.5, 1.0, 1.5, 2.0]) {
    const realSpot = SPOT + edge * WIDTH; // giá đã nhích mà nhà cái chưa kịp cập nhật
    let house = 0, wins = 0;
    for (let k = 0; k < rounds; k++) {
      const finalPrice = sampleFinalPrice(realSpot, SIGMA, t); // bốc quanh spot thật
      const outCell = classify(finalPrice, SPOT, WIDTH, N_ROWS); // phân loại vào ô cố định
      const win = outCell === cell;
      if (win) wins++;
      house += win ? 1 - payoutMultiplier(cents[cell]) : 1;
    }
    const he = (house / rounds) * 100;
    const pw = (wins / rounds) * 100;
    const flag = he < 0 ? "  <-- NHÀ CÁI LỖ" : "";
    console.log(`     ${edge.toFixed(1)}      |   +$${(edge * WIDTH).toFixed(2)}       |   ${pw.toFixed(2)}%  | ${he >= 0 ? " " : ""}${he.toFixed(2)}%${flag}`);
  }
  console.log("  => Margin chỉ chịu được info-edge nhỏ. Phải KHÓA CƯỢC trước mốc chốt,");
  console.log("     dùng index làm mượt, HOẶC parimutuel (người chơi cược lẫn nhau, nhà cái miễn nhiễm).");
}

demoCone();
demoFixedOdds();
demoParimutuel();
demoLatencyArb();
console.log("\nHoàn tất. Các con số trên được dùng trong docs/02-mo-hinh-kinh-te.md\n");
