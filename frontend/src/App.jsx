import { Routes, Route } from "react-router-dom";
import LandingPage from "./pages/LandingPage";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import VerifyEmail from "./pages/VerifyEmail";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import TermsOfService from "./pages/TermsOfService";
import ServiceLanding from "./pages/ServiceLanding";
import AreaLanding from "./pages/AreaLanding";
import JobCards from "./components/JobCards";
import DashboardShell from "./components/DashboardShell";

import NewBooking from "./pages/customer/NewBooking";
import MyBookings from "./pages/customer/MyBookings";
import Support from "./pages/customer/Support";

import PendingBookings from "./pages/operator/PendingBookings";
import ActiveJobs from "./pages/operator/ActiveJobs";

import MyJobs from "./pages/plumber/MyJobs";
import MyEarnings from "./pages/plumber/MyEarnings";

import AdminOverview from "./pages/admin/AdminOverview";
import SuperAdminOverview from "./pages/superadmin/SuperAdminOverview";
import InventoryManager from "./pages/superadmin/InventoryManager";
import StaffManager from "./pages/superadmin/StaffManager";
import AuditLogs from "./pages/superadmin/AuditLogs";
import FinanceReports from "./pages/shared/FinanceReports";
import DisputeQueue from "./pages/shared/DisputeQueue";
import Refunds from "./pages/shared/Refunds";
import AccountSettings from "./pages/shared/AccountSettings";
import InstallmentPlans from "./pages/shared/InstallmentPlans";
import { ApproveWork, VerifyReceipt } from "./pages/PublicWorkPages";
import WorkSafety from "./pages/superadmin/WorkSafety";

export default function App() {
  return (
    <Routes>
      {/* Public marketing */}
      <Route path="/" element={<LandingPage />} />
      <Route path="/services/:slug" element={<ServiceLanding />} />
      <Route path="/areas/:slug" element={<AreaLanding />} />
      <Route path="/privacy" element={<PrivacyPolicy />} />
      <Route path="/terms" element={<TermsOfService />} />
      <Route path="/approve-work/:token" element={<ApproveWork />} />
      <Route path="/verify/:token" element={<VerifyReceipt />} />

      {/* Auth */}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verify-email" element={<VerifyEmail />} />

      {/* Customer */}
      <Route path="/customer" element={<DashboardShell allowedRoles={["CUSTOMER"]} />}>
        <Route index element={<NewBooking />} />
        <Route path="bookings" element={<MyBookings />} />
        <Route path="support" element={<Support />} />
        <Route path="settings" element={<AccountSettings />} />
      </Route>

      {/* Operator */}
      <Route path="/operator" element={<DashboardShell allowedRoles={["OPERATOR", "SUPER_ADMIN"]} />}>
        <Route index element={<PendingBookings />} />
        <Route path="active" element={<ActiveJobs />} />
        <Route path="complaints" element={<DisputeQueue />} />
        <Route path="settings" element={<AccountSettings />} />
      </Route>

      {/* Plumber */}
      <Route path="/plumber" element={<DashboardShell allowedRoles={["PLUMBER"]} />}>
        <Route index element={<MyJobs />} />
        <Route path="earnings" element={<MyEarnings />} />
        <Route path="settings" element={<AccountSettings />} />
      </Route>

      <Route path="/cashier" element={<DashboardShell allowedRoles={["CASHIER"]} />}>
        <Route index element={<JobCards mode="cash" />} />
        <Route path="finance" element={<FinanceReports />} />
        <Route path="settings" element={<AccountSettings />} />
      </Route>
      <Route path="/stock" element={<DashboardShell allowedRoles={["STOCK_CLERK"]} />}>
        <Route index element={<InventoryManager />} />
        <Route path="settings" element={<AccountSettings />} />
      </Route>

      {/* Admin */}
      <Route path="/admin" element={<DashboardShell allowedRoles={["ADMIN"]} />}>
        <Route index element={<AdminOverview />} />
        <Route path="finance" element={<FinanceReports />} />
        <Route path="refunds" element={<Refunds />} />
        <Route path="complaints" element={<DisputeQueue />} />
        <Route path="payment-plans" element={<InstallmentPlans />} />
        <Route path="settings" element={<AccountSettings />} />
      </Route>

      {/* Super Admin */}
      <Route path="/super-admin" element={<DashboardShell allowedRoles={["SUPER_ADMIN"]} />}>
        <Route index element={<SuperAdminOverview />} />
        <Route path="requests" element={<PendingBookings />} />
        <Route path="jobs" element={<ActiveJobs />} />
        <Route path="finance" element={<FinanceReports />} />
        <Route path="refunds" element={<Refunds />} />
        <Route path="complaints" element={<DisputeQueue />} />
        <Route path="payment-plans" element={<InstallmentPlans />} />
        <Route path="inventory" element={<InventoryManager />} />
        <Route path="staff" element={<StaffManager />} />
        <Route path="audit-logs" element={<AuditLogs />} />
        <Route path="work-safety" element={<WorkSafety />} />
        <Route path="settings" element={<AccountSettings />} />
      </Route>

      <Route path="*" element={<LandingPage />} />
    </Routes>
  );
}
