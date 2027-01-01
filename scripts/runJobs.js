#!/usr/bin/env node
/**
 * One-shot runner for the scheduled maintenance jobs.
 *
 * Use this from an external cron when running more than one API instance
 * (set RUN_SCHEDULED_JOBS=false on the app so it doesn't also run them):
 *
 *   0 0,12 * * *  cd /srv/safe-hands && node scripts/runJobs.js >> /var/log/sh-jobs.log 2>&1
 *
 * Exits non-zero if anything threw, so cron can alert on it.
 */
require("dotenv").config();

const { runAllJobs } = require("../src/jobs/scheduler");

(async () => {
  try {
    // No socket.io server in a standalone process, so in-app notifications are
    // written to the database but not pushed live. Users see them on next load.
    const result = await runAllJobs(null);
    console.log("Scheduled jobs complete:", JSON.stringify(result));
    process.exit(0);
  } catch (err) {
    console.error("Scheduled jobs failed:", err);
    process.exit(1);
  }
})();
