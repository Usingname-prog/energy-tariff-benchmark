INSERT INTO meters VALUES ('day-shift'), ('night-shift'), ('retail');

INSERT INTO readings
WITH calendar AS (
    SELECT interval_start,
           hour(interval_start) AS utc_hour,
           isodow(interval_start) <= 5 AS weekday,
           date_diff('minute', TIMESTAMP '2025-04-01', interval_start) // 15 AS slot
    FROM range(TIMESTAMP '2025-04-01', TIMESTAMP '2025-06-01',
               INTERVAL '15 minutes') AS dates(interval_start)
)
SELECT meter_id, interval_start,
       CASE
           WHEN meter_id = 'day-shift' AND weekday AND utc_hour >= 8 AND utc_hour < 19 THEN 8000
           WHEN meter_id = 'night-shift' AND (utc_hour < 6 OR utc_hour >= 22) THEN 8800
           WHEN meter_id = 'retail' AND weekday AND utc_hour >= 16 AND utc_hour < 21 THEN 10500
           WHEN meter_id = 'retail' AND utc_hour >= 10 AND utc_hour < 16 THEN 2500
           ELSE 1000
       END + (slot * 173 + day(interval_start) * 29) % 801 AS watt_hours
FROM meters CROSS JOIN calendar
WHERE NOT (meter_id = 'retail'
           AND interval_start >= TIMESTAMP '2025-05-08 16:00:00'
           AND interval_start < TIMESTAMP '2025-05-08 16:45:00');
