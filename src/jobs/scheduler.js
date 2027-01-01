const { processOverdueInstallments } = require("../controllers/installmentController");
const { pruneExpiredTokens } = require("../services/sessionService");

/**
 * Lightweight in-process scheduler.
 *
 * This deliberately uses setInterval rather than pulling in a cron library:
 * there are only two recurring jobs, neither needs a precise wall-clock time,
 * and a dependency-free implementation is one less thing to keep patched.
 *
 * If you scale past a single instance, set RUN_SCHEDULED_JOBS=false and drive
 * `scripts/runJobs.js` from an external cron instead — otherwise every instance
 * runs the same sweep and customers get duplicate reminders.
 */

const HOUR = 60 * 60 * 1000;

// Guards against overlap: if a sweep somehow runs long, the next tick skips
// rather than stacking on top of it.
const running = new Set();

async function runJob(name, fn) {
  if (running.has(name)) {
    console.warn(`[jobs] ${name} is still running, skipping this tick`);
    return null;
  }

  running.add(name);
  const started = Date.now();

  try {
    const result = await fn();
    console.log(`[jobs] ${name} finished in ${Date.now() - started}ms`, result || "");
    return result;
  } catch (err) {
    // A failing job must never take the API process down with it.
    console.error(`[jobs] ${name} failed:`, err.message);
    return null;
  } finally {
    running.delete(name);
  }
}

/**
 * Runs every job once. Exported so an external cron can call it directly.
 */
async function runAllJobs(io) {
  const installments = await runJob("installment-sweep", () => processOverdueInstallments(io));
  const tokens = await runJob("token-prune", () => pruneExpiredTokens(30));
  return { installments, tokens };
}

function startScheduledJobs(io) {
  const installmentIntervalHours = Number(process.env.INSTALLMENT_SWEEP_HOURS || 12);

  // Stagger the first run so a burst of redeploys doesn't hammer the database
  // at the same instant, and so startup isn't competing with real traffic.
  setTimeout(() => {
    runJob("installment-sweep", () => processOverdueInstallments(io));
  }, 60 * 1000).unref?.();

  const installmentTimer = setInterval(() => {
    runJob("installment-sweep", () => processOverdueInstallments(io));
  }, installmentIntervalHours * HOUR);

  const pruneTimer = setInterval(() => {
    runJob("token-prune", () => pruneExpiredTokens(30));
  }, 24 * HOUR);

  // Don't hold the event loop open purely for these timers.
  installmentTimer.unref?.();
  pruneTimer.unref?.();

  console.log(
    `[jobs] scheduler started (instalment sweep every ${installmentIntervalHours}h, token prune daily)`
  );

  return () => {
    clearInterval(installmentTimer);
    clearInterval(pruneTimer);
  };
}

module.exports = { startScheduledJobs, runAllJobs, runJob };
