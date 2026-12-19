CREATE TEMP VIEW priced_readings AS
SELECT r.meter_id, date_trunc('month', r.interval_start)::DATE AS month_start,
       r.watt_hours, e.band,
       r.watt_hours::HUGEINT * e.flat_micro_per_wh AS flat_energy_micro,
       r.watt_hours::HUGEINT * e.tou_micro_per_wh AS tou_energy_micro
FROM readings r
CROSS JOIN report_window w
JOIN energy_rates e
  ON e.weekday = isodow(r.interval_start) AND e.utc_hour = hour(r.interval_start)
WHERE r.interval_start >= w.start_month AND r.interval_start < w.end_month;

CREATE TEMP VIEW monthly_comparison AS
WITH required AS (
    SELECT meter_id, month_start::DATE AS month_start,
           date_diff('minute', month_start, month_start + INTERVAL '1 month') // 15 AS expected_intervals
    FROM meters CROSS JOIN report_window
    CROSS JOIN LATERAL range(start_month, end_month, INTERVAL '1 month') AS months(month_start)
), measured AS (
    SELECT meter_id, month_start, count(*) AS observed_intervals,
           sum(watt_hours) AS observed_wh,
           max(watt_hours)::BIGINT * 4 AS peak_watts,
           sum(flat_energy_micro) AS flat_energy_micro,
           sum(tou_energy_micro) AS tou_energy_micro
    FROM priced_readings
    GROUP BY meter_id, month_start
), coverage AS (
    SELECT r.*, coalesce(m.observed_intervals, 0) AS observed_intervals,
           r.expected_intervals - coalesce(m.observed_intervals, 0) AS missing_intervals,
           coalesce(m.observed_wh, 0) AS observed_wh,
           m.peak_watts,
           m.flat_energy_micro, m.tou_energy_micro,
           m.peak_watts * d.flat_micro_per_watt AS flat_demand_micro,
           m.peak_watts * d.tou_micro_per_watt AS tou_demand_micro
    FROM required r
    LEFT JOIN measured m USING (meter_id, month_start)
    CROSS JOIN demand_rates d
), comparison AS (
    SELECT *,
           flat_energy_micro + flat_demand_micro AS flat_total_micro,
           tou_energy_micro + tou_demand_micro AS tou_total_micro
    FROM coverage
)
SELECT meter_id, month_start, expected_intervals, observed_intervals, missing_intervals,
       observed_wh::DECIMAL(24, 0) * 0.001 AS observed_kwh,
       peak_watts::DECIMAL(24, 0) * 0.001 AS observed_peak_kw,
       CASE WHEN missing_intervals = 0 THEN 'complete' ELSE 'incomplete' END AS coverage,
       CASE WHEN missing_intervals = 0 THEN flat_energy_micro::DECIMAL(24, 0) * 0.000001 END AS flat_energy_eur,
       CASE WHEN missing_intervals = 0 THEN tou_energy_micro::DECIMAL(24, 0) * 0.000001 END AS tou_energy_eur,
       CASE WHEN missing_intervals = 0 THEN flat_demand_micro::DECIMAL(24, 0) * 0.000001 END AS flat_demand_eur,
       CASE WHEN missing_intervals = 0 THEN tou_demand_micro::DECIMAL(24, 0) * 0.000001 END AS tou_demand_eur,
       CASE WHEN missing_intervals = 0 THEN flat_total_micro::DECIMAL(24, 0) * 0.000001 END AS flat_total_eur,
       CASE WHEN missing_intervals = 0 THEN tou_total_micro::DECIMAL(24, 0) * 0.000001 END AS tou_total_eur,
       CASE WHEN missing_intervals = 0
            THEN (tou_total_micro - flat_total_micro)::DECIMAL(24, 0) * 0.000001 END AS tou_minus_flat_eur,
       CASE WHEN missing_intervals > 0 THEN NULL
            WHEN tou_total_micro = flat_total_micro THEN 'tie'
            WHEN tou_total_micro < flat_total_micro THEN 'tou'
            ELSE 'flat' END AS lower_cost_tariff
FROM comparison;

CREATE TEMP VIEW band_usage AS
SELECT meter_id, month_start, band, count(*) AS observed_intervals,
       sum(watt_hours)::DECIMAL(24, 0) * 0.001 AS observed_kwh
FROM priced_readings
GROUP BY meter_id, month_start, band;
