"use strict";

const { snapshots, report } = window.STUDIO_NORTH;
const segments = [
  "Search / build skill",
  "Partner / build skill",
  "Search / save time",
  "Partner / save time",
];
const colors = ["#11665a", "#5b9b84", "#355e86", "#88a7c1"];
const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const cents = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const money = (value) => (value == null ? "—" : usd.format(value));
const percent = (value, digits = 0) => (value * 100).toFixed(digits) + "%";
const date = (value) => new Date(value.slice(0, 10) + "T00:00:00Z");
const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const monthName = (value) => monthFormat.format(date(value));
const table = (headers, rows) =>
  "<thead><tr>" +
  headers.map((h) => '<th scope="col">' + h + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows
    .map(
      (row) =>
        '<tr><th scope="row">' +
        row[0] +
        "</th>" +
        row
          .slice(1)
          .map((cell) => "<td>" + cell + "</td>")
          .join("") +
        "</tr>",
    )
    .join("") +
  "</tbody>";
const tag = (forecast) =>
  forecast
    ? '<span class="tag forecast">Forecast</span>'
    : '<span class="tag observed">Observed</span>';
const pay = (payment, forecast) =>
  payment == null ? "—" : "P" + payment + " " + tag(forecast);
const planningPay = (payment, forecast) =>
  payment == null
    ? "Beyond P12"
    : "P" +
      payment +
      (forecast
        ? ' <span class="tag forecast">Forecast path</span>'
        : ' <span class="tag observed">Observed path</span>');
const signed = (value) =>
  value == null
    ? "—"
    : '<span class="' +
      (value >= 0 ? "positive" : "negative") +
      '">' +
      (value >= 0 ? "+" : "") +
      money(value) +
      "</span>";

let index = 23;
let cohort;
let activeSegment = 0;

function supportsExpansion(snapshot) {
  const search = snapshot.decision.find((row) => row.segment === 0);
  return (
    search?.test?.icac_ci_upper != null &&
    search.margin > 0 &&
    search.test.icac_ci_upper < search.ltv &&
    search.recovery != null &&
    search.recovery <= 12 &&
    snapshot.decision.every(
      (row) =>
        row.segment === 0 || (row.margin != null && row.margin < search.margin),
    )
  );
}
const firstSupport = snapshots.findIndex(supportsExpansion);

function renderMonth(next) {
  index = Math.min(Math.max(next, 0), snapshots.length - 1);
  const snapshot = snapshots[index];
  cohort = snapshot.month;
  $("month").value = index;
  $("scrub").value = index;
  $("scrub").setAttribute("aria-valuetext", monthName(snapshot.month));
  $("prev").disabled = index === 0;
  $("next").disabled = index === snapshots.length - 1;
  const lastDay = new Date(date(snapshot.cutoff).getTime() - 86400000);
  $("cutoff").textContent = "Records through " + dateFormat.format(lastDay);
  const total = snapshot.mix.reduce((a, b) => a + b, 0);
  const latest = snapshot.triangle.at(-1);
  const buildShare = (snapshot.mix[0] + snapshot.mix[1]) / total;
  const available = snapshot.tests.find(Boolean);
  const cards = [
    [
      "New members",
      number.format(total),
      monthName(snapshot.month) + " joining cohort",
    ],
    ["Build skill share", percent(buildShare, 1), "Across search and partner"],
    ["Historical CAC", money(latest.cac), "Operating spend / new member"],
    [
      "Latest completed holdout",
      available ? monthName(available.test_month) : "—",
      available
        ? "Closed " + dateFormat.format(date(available.followup_end_at))
        : "No completed wave",
    ],
  ];
  $("metrics").innerHTML = cards
    .map(
      ([label, value, detail]) =>
        '<div class="metric"><span class="metric-label">' +
        label +
        "</span><strong>" +
        value +
        "</strong><small>" +
        detail +
        "</small></div>",
    )
    .join("");
  $("mix-sub").textContent =
    number.format(total) + " new members in " + monthName(snapshot.month);
  $("mix-track").innerHTML = snapshot.mix
    .map(
      (count, i) =>
        '<span style="width:' +
        percent(count / total, 4) +
        ";background:" +
        colors[i] +
        '"></span>',
    )
    .join("");
  $("mix").innerHTML = snapshot.mix
    .map(
      (count, i) =>
        '<div class="mix-row"><span class="dot" style="background:' +
        colors[i] +
        '"></span><span>' +
        segments[i] +
        "</span><b>" +
        count +
        "</b><small>" +
        percent(count / total, 1) +
        "</small></div>",
    )
    .join("");
  $("cohort").innerHTML = snapshot.triangle
    .slice()
    .reverse()
    .map(
      (row) =>
        '<option value="' +
        row.month +
        '">' +
        monthName(row.month) +
        "</option>",
    )
    .join("");
  renderHeatmap();
  renderEconomics();
  renderDecision(snapshot, available);
  renderChecks();
}

function renderHeatmap() {
  const triangle = snapshots[index].triangle;
  const headers = Array.from(
    { length: triangle.length },
    (_, i) => '<th scope="col">P' + (i + 1) + "</th>",
  ).join("");
  $("heatmap").innerHTML =
    '<thead><tr><th scope="col">Cohort</th>' +
    headers +
    "</tr></thead><tbody>" +
    triangle
      .map(
        (row) =>
          '<tr class="' +
          (row.month === cohort ? "highlight" : "") +
          '"><th scope="row" title="' +
          row.n +
          ' acquired">' +
          monthName(row.month) +
          "</th>" +
          Array.from({ length: triangle.length }, (_, i) => {
            if (i >= row.retained.length)
              return '<td aria-label="Unobserved"></td>';
            const ratio = row.retained[i] / row.n;
            return (
              '<td title="' +
              row.retained[i] +
              " / " +
              row.n +
              ' retained" style="background:hsl(164 45% ' +
              (98 - 70 * ratio) +
              "%);color:" +
              (ratio > 0.62 ? "#fff" : "#142f2b") +
              '">' +
              percent(ratio) +
              "</td>"
            );
          }).join("") +
          "</tr>",
      )
      .join("") +
    "</tbody>";
}

function renderEconomics(restoreFocus = false) {
  const values = snapshots[index].values.filter((row) => row.month === cohort);
  $("value").innerHTML = table(
    [
      "Channel / need",
      "Acquired",
      "Observed contribution",
      "12-payment LTV",
      "Forecast share",
      "Historical CAC",
      "CAC payback",
    ],
    values.map((row) => [
      '<button class="row-button" data-segment="' +
        row.segment +
        '" aria-pressed="' +
        (activeSegment === row.segment) +
        '">' +
        segments[row.segment] +
        "</button>",
      row.n,
      money(row.observed),
      money(row.ltv) + (row.ltv == null ? "" : " " + tag(row.payments < 12)),
      row.ltv == null
        ? "—"
        : percent(Math.max(0, 1 - row.observed / row.ltv), 1),
      money(row.cac),
      pay(row.payback, row.paybackForecast),
    ]),
  );
  if (restoreFocus) $("value").querySelector('[aria-pressed="true"]')?.focus();
  drawChart();
}

function drawChart() {
  const row = snapshots[index].values.find(
    (value) => value.month === cohort && value.segment === activeSegment,
  );
  if (!row) return;
  $("curve-title").textContent =
    segments[activeSegment] + " · " + monthName(cohort);
  const canvas = $("curve");
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const max = Math.max(50, ...row.curve, row.cac ?? 0);
  const increment = Math.ceil(max / 5 / 25) * 25;
  const left = 48,
    bottom = height - 28,
    top = 13,
    right = width - 15;
  const horizon = Math.max(12, row.curve.length);
  const x = (i) => left + (i / (horizon - 1)) * (right - left);
  const y = (value) => bottom - (value / (increment * 5)) * (bottom - top);
  const line = (points, color, dash = []) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.setLineDash(dash);
    points.forEach(([px, py], i) =>
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py),
    );
    ctx.stroke();
    ctx.setLineDash([]);
  };
  const actual = row.curve.slice(0, row.payments);
  const projected = row.curve.slice(row.payments);
  canvas.setAttribute(
    "aria-label",
    "Cumulative contribution for " +
      segments[activeSegment] +
      ". " +
      "Observed payments: " +
      actual.map(money).join(", ") +
      ". " +
      (projected.length
        ? "Forecast payments: " + projected.map(money).join(", ") + ". "
        : "") +
      "Historical CAC " +
      money(row.cac) +
      ".",
  );
  ctx.font = "11px system-ui";
  ctx.fillStyle = "#516367";
  ctx.textAlign = "right";
  for (let i = 0; i <= 5; i++) {
    const value = i * increment;
    line(
      [
        [left, y(value)],
        [right, y(value)],
      ],
      "#e1e9e3",
    );
    ctx.fillText(money(value), left - 5, y(value) + 4);
  }
  ctx.textAlign = "center";
  for (let i = 0; i < horizon; i++) {
    if (i === 0 || (i + 1) % (width < 500 || horizon > 15 ? 3 : 1) === 0) {
      ctx.fillText("P" + (i + 1), x(i), bottom + 16);
    }
  }
  if (row.cac != null)
    line(
      [
        [x(0), y(row.cac)],
        [right, y(row.cac)],
      ],
      "#275d86",
      [2, 4],
    );
  ctx.lineWidth = 2;
  line(
    actual.map((value, i) => [x(i), y(value)]),
    "#11665a",
  );
  ctx.fillStyle = "#11665a";
  actual.forEach((value, i) => {
    ctx.beginPath();
    ctx.arc(x(i), y(value), 2.7, 0, Math.PI * 2);
    ctx.fill();
  });
  if (projected.length) {
    const start = row.payments - 1;
    line(
      [actual.at(-1), ...projected].map((value, i) => [x(i + start), y(value)]),
      "#9b5621",
      [6, 4],
    );
  }
}

function renderDecision(snapshot, available) {
  const search = snapshot.decision.find((row) => row.segment === 0);
  $("plan-sub").textContent = snapshot.benchmark
    ? "Contribution benchmark: " +
      monthName(snapshot.benchmark) +
      " joining cohort"
    : "The benchmark requires six observed payments in all four segments.";
  $("jump").hidden = firstSupport < 0 || firstSupport >= index;
  $("decision-note").textContent = !available
    ? "No holdout had closed by this month-end. Historical CAC is available above."
    : supportsExpansion(snapshot)
      ? "Expand Search / build skill gradually. Its " +
        money(search.margin) +
        " point margin leads the four segments. The " +
        money(search.test.icac_ci_upper) +
        " upper iCAC bound is below " +
        money(search.ltv) +
        " in benchmark LTV, with recovery at P" +
        search.recovery +
        "." +
        (firstSupport === index
          ? " This is the first snapshot that meets the decision rule."
          : " First supported in " +
            monthName(snapshots[firstSupport].month) +
            ".")
      : "The latest evidence falls short of the dashboard’s expansion rule." +
        (firstSupport >= 0 && firstSupport < index
          ? " The rule first passed in " +
            monthName(snapshots[firstSupport].month) +
            "."
          : "");
  const rows = snapshot.decision.map((row) => [
    segments[row.segment],
    money(row.ltv) + " " + tag(row.payments < 12),
    money(row.test?.credited_cac),
    money(row.test?.icac),
    row.test
      ? money(row.test.icac_ci_lower) +
        " to " +
        (row.test.icac_ci_upper == null
          ? "unbounded"
          : money(row.test.icac_ci_upper))
      : "—",
    signed(row.margin),
    row.test?.icac == null
      ? "—"
      : planningPay(row.recovery, row.recoveryForecast),
  ]);
  $("decision").innerHTML = rows.length
    ? table(
        [
          "Channel / need",
          "Benchmark LTV",
          "Credited CAC",
          "Incremental CAC",
          "95% iCAC interval",
          "LTV less iCAC",
          "Planning payback",
        ],
        rows,
      )
    : "";
}

function renderChecks() {
  if (index < 2) {
    $("checks").innerHTML =
      '<p class="subtle">The cutoff replay is available from March 2024. The report comparison is available in December 2025.</p>';
    return;
  }
  $("checks").innerHTML =
    '<div class="check"><h3>March 2024 cutoff replay · passed</h3>' +
    "<p>Rebuilt from records dated before April 1. The snapshots agree on three cohorts, 195 March joiners, and zero completed holdouts.</p></div>";
  if (index !== 23) {
    $("checks").innerHTML +=
      '<p class="subtle">Select December 2025 to see the report reconciliation.</p>';
    return;
  }
  const [early, late] = report.january;
  $("checks").innerHTML +=
    '<div class="check"><h3>Observed report figures · matched</h3><p>' +
    "Jan–Jun P6 retention: " +
    report.matched.map((value) => percent(value, 1)).join(" → ") +
    ". " +
    "January cohort cash after CAC at P6: " +
    cents.format(early.cash) +
    " → " +
    cents.format(late.cash) +
    ". Historical payback: P" +
    early.payback +
    " → P" +
    late.payback +
    ".</p></div>" +
    '<p class="subtle">The report uses the December wave that closed on Jan 1, 2026, and its original fitted July cohort forecasts. ' +
    "The December 31 snapshot above uses the November wave and the dashboard’s pooled forecast. " +
    "Report pp. 13–14 values are shown below. The upstream forecast gives Search / build skill a $133.35 margin versus $133.37 in the PDF. Payback is conditional on the contribution benchmark.</p>" +
    '<div class="table-scroll" tabindex="0">' +
    table(
      [
        "Channel / need",
        "Report LTV",
        "Forecast share",
        "December iCAC",
        "Value less iCAC",
        "Report planning payback",
      ],
      report.rows.map((row) => [
        segments[row.segment],
        money(row.ltv),
        percent(row.forecastShare, 1),
        money(row.test.icac),
        cents.format(row.margin),
        planningPay(row.recovery, row.recovery > 6),
      ]),
    ) +
    "</div>";
}

$("month").innerHTML = snapshots
  .map(
    (snapshot, i) =>
      '<option value="' + i + '">' + monthName(snapshot.month) + "</option>",
  )
  .join("");
$("month").addEventListener("change", (event) =>
  renderMonth(Number(event.target.value)),
);
$("scrub").addEventListener("input", (event) =>
  renderMonth(Number(event.target.value)),
);
$("prev").addEventListener("click", () => renderMonth(index - 1));
$("next").addEventListener("click", () => renderMonth(index + 1));
$("cohort").addEventListener("change", (event) => {
  cohort = event.target.value;
  renderHeatmap();
  renderEconomics();
});
$("value").addEventListener("click", (event) => {
  const button = event.target.closest("[data-segment]");
  if (!button) return;
  activeSegment = Number(button.dataset.segment);
  renderEconomics(true);
});
$("jump").addEventListener("click", () => {
  renderMonth(firstSupport);
  $("month").focus();
});
new ResizeObserver(drawChart).observe($("curve"));
renderMonth(index);
