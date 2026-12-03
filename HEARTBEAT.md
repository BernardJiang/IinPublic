# HEARTBEAT.md

# Keep this file empty (or with only comments) to skip heartbeat API calls.

# Add tasks below when you want the agent to check something periodically.
Check if it is between 08:00 and 09:00. If so, and the daily tests haven't run yet, execute the 'run-tests' skill in the IinPublic directory and report the results to me via Telegram.

NIGHTLY RED: test:all failing since 2026-10-30 — 11th consecutive red night (11-09): 37 E2E fails (light 26, mass 5, stage5 2, heavy-staged 2, phone-path 2) + 2 jest fails (recurring gun-radisk-large-node); GunBridge "Device core bridge closed" churn persists but sharply reduced (light WebRTC timeouts 54.7k → 1.4k vs 11-08)
