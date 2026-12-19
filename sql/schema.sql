CREATE TABLE meters (
    meter_id VARCHAR PRIMARY KEY,
    CHECK (regexp_full_match(meter_id, '[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}'))
);

CREATE TABLE readings (
    meter_id VARCHAR NOT NULL REFERENCES meters (meter_id),
    interval_start TIMESTAMP NOT NULL,
    watt_hours INTEGER NOT NULL CHECK (watt_hours BETWEEN 0 AND 1000000000),
    PRIMARY KEY (meter_id, interval_start),
    CHECK (isfinite(interval_start)
           AND interval_start = date_trunc('minute', interval_start)
           AND minute(interval_start) % 15 = 0)
);
