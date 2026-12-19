# Energy Tariff Benchmark

Compare a flat electricity tariff with a time-of-use tariff using 15-minute meter readings. This AI-assisted portfolio project uses SQL and DuckDB to calculate monthly energy charges, demand charges and coverage. A site manager can see how much of the cost difference comes from when electricity is consumed and how much comes from the month's highest measured load.

## Example results

The deterministic demo covers three fictitious meters in April and May 2025. It produced six meter-months, five with complete data. The May retail readings omit three intervals. That row retains observed usage and peak demand while leaving bill estimates blank.

| Meter in April 2025 | Flat estimate | Time-of-use estimate | Lower modeled cost |
| --- | ---: | ---: | --- |
| Day shift | €2,445.38 | €2,351.74 | Time of use by €93.64 |
| Night shift | €2,610.86 | €1,757.92 | Time of use by €852.94 |
| Retail | €2,176.96 | €2,413.45 | Flat by €236.49 |

The night-shift meter recorded most of its usage at lower-priced hours. The retail meter's weekday evening load made the higher-cost tariff band more consequential. These examples use synthetic readings and illustrative rate assumptions.

[Monthly comparison](docs/example-monthly-comparison.csv) · [Usage by rate band](docs/example-band-usage.csv)

## Installation and usage

Use Node.js 22 or 24 and npm. The application runs comparisons locally in an in-memory DuckDB database.

```bash
npm ci
npm test
npm run demo
```

Replay the demo files or supply compatible data using the same command. Dates are the first day of the month in UTC. The start is inclusive and the end is exclusive. The selected window must cover 1 to 12 months.

```bash
npm start -- run \
  --input artifacts/demo/inputs \
  --from 2025-04-01 \
  --to 2025-06-01 \
  --output artifacts/replay
```

The demo writes input CSVs under `artifacts/demo/inputs/`. Both commands write `monthly_comparison.csv` and `band_usage.csv` under the requested directory's `report/` subdirectory.

## Inputs and data quality

| CSV | Header | Definition |
| --- | --- | --- |
| `meters.csv` | `meter_id` | One row per expected meter, including meters that may have no readings. IDs are case-sensitive, up to 64 characters, and start with a letter or digit. The remaining characters may also include underscores or hyphens. |
| `readings.csv` | `meter_id,interval_start,watt_hours` | One reading per meter and 15-minute interval, with energy expressed in whole Wh from 0 to 1,000,000,000. Timestamps use `YYYY-MM-DD HH:MM:SS` in UTC and begin at minute 00, 15, 30 or 45. |

Duplicate readings, malformed values and unregistered meters fail input validation. Readings outside the selected window are excluded from calculations. The expected count uses every quarter-hour of each calendar month and includes all registered meters. The output distinguishes real zero readings from absent intervals.

## Tariff methodology

| Charge | Flat | Time of use |
| --- | ---: | ---: |
| Energy | €0.21/kWh | Peak €0.30/kWh, standard €0.18/kWh, off-peak €0.11/kWh |
| Monthly demand | €5.00/kW | €7.50/kW |

Time-of-use peak hours are weekdays from 16:00 to 21:00 UTC. Other weekday hours from 07:00 to 22:00 UTC use the standard rate. All remaining hours, including weekends, use off-peak pricing. Each time window excludes its end.

Monthly demand is the largest observed interval energy in kWh divided by 0.25 hours. The calculation includes all hours under both tariffs. SQL accumulates integer micro-euros, then formats exact decimal EUR values for export. The comparison column is time-of-use cost minus flat cost. A negative value means the time-of-use estimate is lower.

## Architecture and testing

[Schema constraints](sql/schema.sql) protect the input grain. [Rate definitions](sql/tariffs.sql) assign each hour to a band. [Analysis queries](sql/analysis.sql) build calendar coverage, compute charges and produce usage summaries. [Synthetic data](sql/demo.sql) follows deterministic shift patterns. A small [Node.js runner](src/benchmark.mjs) imports and exports CSVs around the SQL.

The test suite checks rate boundaries, leap-year coverage, peak demand, exact charges, incomplete coverage, invalid input and demo replay. [GitHub Actions](.github/workflows/tests.yml) runs the tests and demo on Node.js 22 and 24.

## Limitations

The project compares energy and demand charges under illustrative UTC schedules. Commercial tariff evaluations can require local time and holiday calendars, fixed fees, taxes, demand ratchets and meter aggregation rules. An incomplete month's observed peak can understate its actual peak.
