# Studio North monthly dashboard

## Open from the submitted commit

Check out the submitted Git commit and open this folder's `index.html` in a modern browser. The dashboard runs offline with the included snapshots. It needs no web server, Node.js, Python installation, credentials, or CDN.

For a local HTTP preview, run `python3 -m http.server 3000` in this folder and open <http://localhost:3000/>.

Use the arrows, month menu, or slider to select a month-end from January 2024 through December 2025. The retention triangle scrolls horizontally and vertically. In Cohort economics, select a joining cohort and click a segment to view its cumulative contribution path. The decision panel identifies the first eligible snapshot under the rule described there.

## Rebuild the snapshots

The original data and report forecast tables are supplied by the public [Customer Economics Lab](https://github.com/longxiutian/customer-economics-lab/tree/e57bbbec463a40942c7ad6dae4d04f18b0e16ad8). The checked-in browser assets include the generated aggregates. The commands below retrieve the pinned raw records and reference tables for an independent rebuild.

```sh
git clone https://github.com/longxiutian/customer-economics-lab.git ../studio-north-source
git -C ../studio-north-source checkout e57bbbec463a40942c7ad6dae4d04f18b0e16ad8
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python build_data.py ../studio-north-source
```

The builder uses the lab's MIT-licensed SQL in `01_views.sql` with cutoff-filtered input views. See `LICENSE` for the upstream notice. The synthetic sources used are transactions, people, subscription periods, acquisition attribution, campaign spend, and channel holdouts. No person-level records are bundled with the dashboard.

## Cutoffs, metrics, and verification

- Every snapshot gets a fresh set of dated SQL input views. The cutoff is midnight at the start of the next month, exclusive. The source dates include acquisition attribution and attributes availability, transaction date, spend date, renewal due date, and holdout close. The retention denominator is the original cohort.
- Historical CAC uses operating spend and attributed acquisitions. Credited CAC uses all buyers in the treated arm. Incremental CAC uses additional buyers estimated against the control arm. Holdout costs are separate from historical cohort spending.
- Observed LTV contribution is the recorded contribution within the first 12 payments, discounted at 1% per month from period one. Projected contribution uses pooled payment-to-payment retention and contribution per retained member, by channel and stated need, calculated independently inside each cutoff. Unsupported late ages reuse the oldest estimable transition. A snapshot with no observed renewals shows actuals only. Forecast payback still uses undiscounted cumulative contribution, and an empty payback marks no crossing on the displayed path. The planning crossing transfers the operating cohort's contribution path to incremental buyers.
- The March 2024 test materializes only cutoff-eligible input records and executes the query again in a separate database. It verifies exact snapshot agreement, three visible cohorts, 195 March acquisitions, and zero completed holdouts.
- The final observed comparison checks every retention-triangle count against the published exhibit table, the executive six-payment retention figures (52.2% and 61.6%), and the January cash and payback comparisons (−$7.70 at payment six with payback P7, and +$31.52 with payback P5).
- The December 31 view uses the November enrollment wave, closed December 2. The report uses the December wave, closed January 1, 2026. The report reconciliation includes that boundary close and the upstream saved July cohort forecasts. It matches the rounded report LTV and iCAC values and Search / build skill payback at P6. The released forecast table produces a $133.35 surplus, two cents below the PDF's $133.37. Those fitted numbers are only used in the final reconciliation.

The decision rule is an explicit dashboard convention for dating the report's recommendation. Search / build skill must lead all point margins with a positive surplus, its upper 95% iCAC bound must be below benchmark LTV, and its point-cost recovery must fall within 12 payments. The confidence interval here measures cost uncertainty. The contribution-path transfer remains a planning assumption.

On these data, **December 2025** is the first supporting month. The November wave, available December 2, gives Search / build skill a projected $110 point margin and P7 recovery. Its $243 upper iCAC bound is below the $274 cutoff-specific contribution benchmark. In November the October wave was current and the rule did not pass.
