// One source for job titles, duties and accountability.
const r = (title, summary, duties, accountable, reportsTo) => ({ title, summary, duties, accountable, reportsTo });
export const ROLES = {
  SUPER_ADMIN: r("Owner", "Runs the business", ["Create and disable staff accounts", "Review money, jobs and complaints", "Set direction and approve big decisions"], "Overall results, safety and legal compliance", "—"),
  ADMIN: r("Manager", "Oversees daily operations", ["Check reports every day", "Decide refunds and payment plans", "Resolve complaints"], "Customer satisfaction and daily performance", "Owner"),
  OPERATOR: r("Dispatcher", "Receives and assigns jobs", ["Answer new requests, urgent first", "Assign an on-duty plumber", "Call customers and follow up delays"], "No request left unanswered; jobs on time", "Manager"),
  PLUMBER: r("Plumber", "Does the work on site", ["Set On duty before the shift", "Update each job step", "Get customer approval before extra work", "Hand collected cash to the cashier"], "Safe, quality work and accurate job status", "Dispatcher"),
  CASHIER: r("Cashier", "Handles payments", ["Record cash received", "Check unpaid balances", "Reconcile cash against reports daily"], "Every peso recorded and matched", "Manager"),
  STOCK_CLERK: r("Stock Keeper", "Looks after parts and tools", ["Record stock coming in and going out", "Reorder low items", "Count stock weekly"], "Parts available and counts correct", "Manager"),
};
