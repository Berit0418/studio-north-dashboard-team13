"""Build independent month-end snapshots from the pinned Studio North source."""
import argparse
import csv
import json
from collections import defaultdict
from datetime import date
from itertools import accumulate
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent
SOURCES = {
    "transactions": "occurred_at",
    "people": "greatest(record_created_at, attributes_recorded_at)",
    "acquisition_attribution": "credited_at",
    "campaign_spend": "spend_date",
    "subscription_periods": "greatest(period_start, renewal_due_at)",
    "channel_holdouts": "followup_end_at",
}
SEGMENTS = [("search", "build_skill"), ("partner", "build_skill"),
            ("search", "save_time"), ("partner", "save_time")]
MONTHS = [date(2024 + i // 12, i % 12 + 1, 1) for i in range(25)]


def records(db, sql):
    result = db.execute(sql)
    names = [column[0] for column in result.description]
    return [dict(zip(names, row)) for row in result.fetchall()]


def read_sources(db, source):
    for name in SOURCES:
        db.read_csv(str(source / f"{name}.csv"), header=True).create_view(f"raw_{name}")


def snapshot(db, cutoff, boundary_holdout=False):
    db.execute("CREATE OR REPLACE TABLE lab_settings AS SELECT ?::TIMESTAMP AS data_as_of", [cutoff])
    for name, timestamp in SOURCES.items():
        operator = "<=" if name == "channel_holdouts" and boundary_holdout else "<"
        db.execute(f"CREATE OR REPLACE VIEW {name} AS SELECT * FROM raw_{name} "
                   f"WHERE {timestamp} {operator} (SELECT data_as_of FROM lab_settings)")
    db.execute((ROOT / "01_views.sql").read_text())
    return {
        "cohorts": records(db, "SELECT cohort_month, age_month, n_acquired, n_retained, "
                          "cac, balance_per_customer FROM cohort_totals "
                          "JOIN cohort_cash_economics USING (cohort_month, age_month, n_acquired) "
                          "ORDER BY cohort_month, age_month"),
        "segments": records(db, "SELECT cohort_month, age_month, channel, primary_need, "
                           "n_acquired, n_retained, contribution::DOUBLE AS contribution, cac "
                           "FROM cohort_age_summary JOIN cohort_acquisition_costs "
                           "USING (cohort_month, channel, primary_need, n_acquired) "
                           "ORDER BY cohort_month, age_month"),
        "tests": records(db, "SELECT channel, primary_need, test_month, followup_end_at, "
                        "buyers_treatment, buyers_control, credited_cac, icac, "
                        "icac_ci_lower, icac_ci_upper FROM channel_cac_current ORDER BY channel, primary_need"),
    }


def forecast(history, observed):
    """Use pooled same-segment renewal and matched-age contribution per retained customer."""
    if len(observed) >= 12:
        return []
    if not any(len(group) >= 2 for group in history):
        return None
    last = observed[-1]
    retained = last["n_retained"] / last["n_acquired"]
    estimates = []
    for age in range(len(observed), 12):
        # Pool transitions across eligible cohorts; reuse the oldest estimable age at the tail.
        transition_age = min(age, max(len(group) - 1 for group in history))
        pairs = [(group[transition_age - 1], group[transition_age])
                 for group in history if len(group) > transition_age]
        previous = sum(before["n_retained"] for before, _ in pairs)
        current = sum(after["n_retained"] for _, after in pairs)
        retained *= min(1, current / previous) if previous else 0
        unit_contribution = sum(after["contribution"] for _, after in pairs) / current if current else 0
        estimates.append(retained * unit_contribution)
    return estimates


def discounted(receipts):
    return sum(value / 1.01 ** (age + 1) for age, value in enumerate(receipts))


def crossing(receipts, cost):
    if cost is None:
        return None
    return next((age for age, cash in enumerate(accumulate(receipts), 1) if cash >= cost), None)


def group_key(row):
    return row["channel"], row["primary_need"]


def assemble(raw, index):
    month = MONTHS[index]
    history = defaultdict(lambda: defaultdict(list))
    totals = defaultdict(list)
    for row in raw["segments"]:
        history[group_key(row)][row["cohort_month"]].append(row)
    for row in raw["cohorts"]:
        totals[row["cohort_month"]].append(row)
    benchmark = max((cohort for cohort in totals
                     if all(len(history[key].get(cohort, [])) >= 6 for key in SEGMENTS)), default=None)
    tests = {group_key(row): row for row in raw["tests"]}
    mixes, values, decision = [], [], []
    for key in SEGMENTS:
        values_by_month = history[key]
        current = values_by_month[month][0]
        mixes.append(current["n_acquired"])
        for cohort, group in values_by_month.items():
            n, cac = group[0]["n_acquired"], group[0]["cac"]
            actual = [row["contribution"] / n for row in group]
            projected = forecast(list(values_by_month.values()), group)
            receipts = actual + (projected or [])
            observed_ltv = discounted(actual[:12])
            ltv = discounted(receipts[:12]) if projected is not None else None
            test = tests.get(key)
            payment = crossing(receipts, cac)
            value = dict(month=cohort, segment=SEGMENTS.index(key), n=n, cac=cac, observed=observed_ltv,
                         ltv=ltv, payments=len(actual), payback=payment,
                         paybackForecast=payment is not None and payment > len(actual),
                         curve=list(accumulate(receipts)))
            values.append(value)
            if cohort == benchmark:
                icac = test["icac"] if test else None
                recovery = crossing(receipts, icac)
                decision.append(dict(value, test=test, margin=ltv - icac if icac is not None else None,
                                     recovery=recovery,
                                     recoveryForecast=recovery is not None and recovery > len(actual)))
    triangle = [dict(month=cohort, n=rows[0]["n_acquired"], cac=rows[0]["cac"],
                     retained=[row["n_retained"] for row in rows],
                     cash=[row["balance_per_customer"] for row in rows])
                for cohort, rows in totals.items()]
    return dict(month=month, cutoff=MONTHS[index + 1], mix=mixes, triangle=triangle, values=values,
                benchmark=benchmark, decision=decision, tests=[tests.get(key) for key in SEGMENTS])


def reference_report(source, raw, final):
    tables = source / "examples/reference/tables"
    with (tables / "cohort_valuation_by_segment.csv").open() as handle:
        valuation = {group_key(row): row for row in csv.DictReader(handle)
                     if row["cohort_month"] == "2025-07-01"}
    curves = defaultdict(list)
    with (tables / "segment_forecast_curves.csv").open() as handle:
        for row in csv.DictReader(handle):
            if row["cohort_month"] == "2025-07-01":
                key = group_key(row)
                curves[key].append(float(row["cash_after_cac_mean"]) + float(valuation[key]["cac"]))
    tests = {group_key(row): row for row in raw["tests"]}
    rows = []
    for key, value in valuation.items():
        test = tests[key]
        icac = test["icac"]
        ltv = float(value["ltv_before_cac_mean"])
        receipts = [cash - previous for previous, cash in zip([0] + curves[key], curves[key])]
        rows.append(dict(segment=SEGMENTS.index(key), test=test, ltv=ltv, margin=ltv - icac,
                         cac=float(value["cac"]), recovery=crossing(receipts, icac),
                         forecastShare=float(value["forecast_share"])))
    triangle = final["triangle"]
    with (tables / "cohort_totals.csv").open() as handle:
        expected = {(row["cohort_month"], int(row["age_month"])):
                    (int(row["n_acquired"]), int(row["n_retained"])) for row in csv.DictReader(handle)}
    actual = {(row["month"].isoformat(), age): (row["n"], retained)
              for row in triangle for age, retained in enumerate(row["retained"])}
    assert actual == expected, "December retention triangle differs from the reference exhibit"
    matched = []
    for start in (0, 12):
        window = triangle[start:start + 6]
        matched.append(sum(row["retained"][5] for row in window) / sum(row["n"] for row in window))
    return dict(rows=sorted(rows, key=lambda row: row["segment"]), matched=matched,
                january=[dict(cash=triangle[i]["cash"][5], payback=crossing(triangle[i]["cash"][:1] +
                            [b - a for a, b in zip(triangle[i]["cash"], triangle[i]["cash"][1:])], 0))
                         for i in (0, 12)])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path, help="Path to the pinned customer-economics-lab checkout")
    args = parser.parse_args()
    db = duckdb.connect(config={"threads": 4})
    read_sources(db, args.source / "data")
    snapshots = [assemble(snapshot(db, cutoff), index) for index, cutoff in enumerate(MONTHS[1:])]

    # Rerun March with physically materialized cutoff-only inputs in a separate database.
    cutoff = MONTHS[3]
    early = duckdb.connect()
    read_sources(early, args.source / "data")
    early.execute("CREATE TABLE cutoff_check AS SELECT ?::TIMESTAMP AS cutoff", [cutoff])
    for name, timestamp in SOURCES.items():
        early.execute(f"CREATE TABLE filtered AS SELECT * FROM raw_{name} "
                      f"WHERE {timestamp} < (SELECT cutoff FROM cutoff_check)")
        early.execute(f"DROP VIEW raw_{name}")
        early.execute(f"ALTER TABLE filtered RENAME TO raw_{name}")
    assert assemble(snapshot(early, cutoff), 2) == snapshots[2], "March cutoff-only replay differs"
    assert [len(row["retained"]) for row in snapshots[2]["triangle"]] == [3, 2, 1]
    assert sum(snapshots[2]["mix"]) == 195
    assert snapshots[2]["tests"] == [None] * 4
    assert all(len(row["retained"]) == 24 - i for i, row in enumerate(snapshots[-1]["triangle"]))
    report = reference_report(args.source, snapshot(db, MONTHS[-1], True), snapshots[-1])
    assert [round(value * 100, 1) for value in report["matched"]] == [52.2, 61.6]
    assert [round(row["cash"], 2) for row in report["january"]] == [-7.70, 31.52]
    assert [row["payback"] for row in report["january"]] == [7, 5]
    assert [round(row["ltv"]) for row in report["rows"]] == [284, 300, 187, 215]
    assert [round(row["test"]["icac"]) for row in report["rows"]] == [151, 239, 256, 297]
    assert report["rows"][0]["recovery"] == 6 and round(report["rows"][0]["margin"], 2) == 133.35
    assert snapshots[-1]["tests"][0]["test_month"].month == 11

    result = dict(snapshots=snapshots, report=report)
    (ROOT / "data/snapshots.js").write_text("window.STUDIO_NORTH = " +
        json.dumps(result, default=lambda value: value.isoformat(), separators=(",", ":"), allow_nan=False) + ";\n")
    print("March cutoff replay and December report checks passed.")


if __name__ == "__main__":
    main()
