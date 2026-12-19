-- Rates are expressed in micro-euros per watt-hour or watt.
CREATE TEMP VIEW energy_rates AS
WITH slots AS (
    SELECT weekday, utc_hour,
           CASE
               WHEN weekday <= 5 AND utc_hour >= 16 AND utc_hour < 21 THEN 'peak'
               WHEN weekday <= 5 AND utc_hour >= 7 AND utc_hour < 22 THEN 'standard'
               ELSE 'off_peak'
           END AS band
    FROM range(1, 8) AS days(weekday)
    CROSS JOIN range(0, 24) AS hours(utc_hour)
)
SELECT weekday, utc_hour, band, 210 AS flat_micro_per_wh,
       CASE band WHEN 'peak' THEN 300
                 WHEN 'standard' THEN 180
                 ELSE 110 END AS tou_micro_per_wh
FROM slots;

CREATE TEMP VIEW demand_rates AS
SELECT 5000 AS flat_micro_per_watt, 7500 AS tou_micro_per_watt;
