import { useState } from "react";
import { Navigate, NavLink, Outlet, Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { roleLabel } from "../utils/roleRouting";
import MyDuties from "./MyDuties";

const NAV_ITEMS = {
  CUSTOMER: [
    { to: "/customer", label: "Book a Service", end: true },
    { to: "/customer/bookings", label: "My Bookings" },
    { to: "/customer/support", label: "Support" },
    { to: "/customer/settings", label: "Account Settings" },
  ],
  OPERATOR: [
    { to: "/operator", label: "Pending Bookings", end: true },
    { to: "/operator/active", label: "Active Jobs" },
    { to: "/operator/complaints", label: "Complaints" },
    { to: "/operator/settings", label: "Account Settings" },
  ],
  PLUMBER: [
    { to: "/plumber", label: "My Jobs", end: true },
    { to: "/plumber/earnings", label: "My Earnings" },
    { to: "/plumber/settings", label: "Account Settings" },
  ],
  CASHIER: [
    { to: "/cashier", label: "Collect Cash", end: true },
    { to: "/cashier/finance", label: "Financial Reports" },
    { to: "/cashier/settings", label: "Account Settings" },
  ],
  STOCK_CLERK: [
    { to: "/stock", label: "Hardware & Inventory", end: true },
    { to: "/stock/settings", label: "Account Settings" },
  ],
  ADMIN: [
    { to: "/admin", label: "Overview", end: true },
    { to: "/admin/finance", label: "Financial Reports" },
    { to: "/admin/refunds", label: "Refunds" },
    { to: "/admin/payment-plans", label: "Payment Plans" },
    { to: "/admin/complaints", label: "Complaints" },
    { to: "/admin/settings", label: "Account Settings" },
  ],
  SUPER_ADMIN: [
    { to: "/super-admin", label: "Overview", end: true },
    { to: "/super-admin/requests", label: "New Requests" },
    { to: "/super-admin/jobs", label: "Jobs in Progress" },
    { to: "/super-admin/finance", label: "Financial Reports" },
    { to: "/super-admin/refunds", label: "Refunds" },
    { to: "/super-admin/payment-plans", label: "Payment Plans" },
    { to: "/super-admin/complaints", label: "Complaints" },
    { to: "/super-admin/inventory", label: "Hardware & Inventory" },
    { to: "/super-admin/staff", label: "Manage Staff" },
    { to: "/super-admin/audit-logs", label: "Audit Logs" },
    { to: "/super-admin/work-safety", label: "Work Safety & Payouts" },
    { to: "/super-admin/settings", label: "Account Settings" },
  ],
};

export default function DashboardShell({ allowedRoles }) {
  const { user, logout } = useAuth();
  const [navOpen, setNavOpen] = useState(false);

  if (!user) return <Navigate to="/login" replace />;
  if (!allowedRoles.includes(user.role)) return <Navigate to="/" replace />;

  const items = NAV_ITEMS[user.role] || [];
  const settingsPath = items.find((i) => i.label === "Account Settings")?.to;

  return (
    <div className="dash-shell">
      <aside
        id="dashboard-navigation"
        className={`dash-sidebar ${navOpen ? "open" : ""}`}
        aria-label={`${roleLabel(user.role)} dashboard navigation`}
      >
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true">SH</span>
          <span className="brand-copy">
            <span>Safe Hands</span>
            <small>{roleLabel(user.role)} workspace</small>
          </span>
        </Link>

        <nav className="dash-nav" aria-label="Workspace">
          <p className="dash-nav-label">Workspace</p>
          {items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setNavOpen(false)}>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <button className="sidebar-logout" type="button" onClick={logout}>Log out</button>
      </aside>

      {navOpen && (
        <button
          className="sidebar-scrim"
          type="button"
          aria-label="Close navigation"
          onClick={() => setNavOpen(false)}
        />
      )}

      <main className="dash-main">
        <div className="dash-header">
          <button
            className="nav-toggle"
            type="button"
            onClick={() => setNavOpen((v) => !v)}
            aria-expanded={navOpen}
            aria-controls="dashboard-navigation"
          >
            <span aria-hidden="true">☰</span>
            <span>Menu</span>
          </button>
          <div className="dash-header-copy">
            <span className="dash-eyebrow">{roleLabel(user.role)} workspace</span>
            <h1>Welcome, {user.fullName}</h1>
          </div>
          <span className="pill pill-approved">{roleLabel(user.role)}</span>
        </div>

        {/* Unverified customers can browse and get an estimate, but can't pay a
            deposit — so tell them before they hit that wall, not at checkout. */}
        {user.role === "CUSTOMER" && user.emailVerified === false && settingsPath && (
          <div className="alert alert-warn verification-alert">
            <div>
              <b>Verify your email to complete your booking.</b>
              <p>You can prepare a request now, but must verify your address before paying a deposit and confirming the service. If the email doesn't arrive, open Account Settings to resend it.</p>
            </div>
            <Link to={settingsPath}>Open account settings</Link>
          </div>
        )}

        <MyDuties role={user.role} />
        <Outlet />
      </main>
    </div>
  );
}
