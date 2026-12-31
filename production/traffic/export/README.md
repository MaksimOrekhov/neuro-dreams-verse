# Optional hourly export to PostHog EU

Separate operator installation after the local collector is running. This sends
cumulative hourly totals for all available hours with loads, including up to
30 days of local history. PostHog retention is independent of local retention.
Use the intended project's ingestion token only. No personal API key is needed.
Review the files, run python3 -B test_export.py, then as root from this directory
run bash install.sh with the token on standard input from a protected file.
The unit runs with a dynamic user. systemd supplies read-only snapshots.
Check systemctl status ndv-export.timer and journalctl -u ndv-export.service.
Disable with systemctl disable --now ndv-export.timer and systemctl stop ndv-export.service.
The existing local collector continues independently.

Every five minutes changed hours are sent, with up to 48 per run.
A failed request stops the run and is retried on the next timer tick.
An HTTP acknowledgement does not guarantee eventual storage. Compare the
dashboard periodically with the local report. A missing hour may indicate
no loads or a gap in collection. Use the maximum per UTC hour before summing.
Exclude server_html_hour from general product activity reports.

    SELECT toDate(toTimeZone(bucket, 'Asia/Nicosia')) AS day, sum(loads) AS html_loads
    FROM (
        SELECT toStartOfHour(timestamp) AS bucket, max(toInt64(properties.html_loads)) AS loads
        FROM events WHERE event = 'server_html_hour'
        GROUP BY bucket
    )
    GROUP BY day ORDER BY day DESC
