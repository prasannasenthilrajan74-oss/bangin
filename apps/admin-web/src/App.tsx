import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminLayout } from './components/AdminLayout';
import { LoadingState } from './components/DataState';
import { AdminRouteGuard } from './components/RouteGuard';
import { AuthProvider } from './context/AuthContext';
import { LoginPage } from './features/auth/LoginPage';

const DashboardPage = lazy(() =>
  import('./features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const SalesPage = lazy(() =>
  import('./features/sales/SalesPage').then((m) => ({ default: m.SalesPage })),
);
const OrdersPage = lazy(() =>
  import('./features/orders/OrdersPage').then((m) => ({ default: m.OrdersPage })),
);
const ProductsPage = lazy(() =>
  import('./features/products/ProductsPage').then((m) => ({ default: m.ProductsPage })),
);
const CategoriesPage = lazy(() =>
  import('./features/categories/CategoriesPage').then((m) => ({ default: m.CategoriesPage })),
);
const PricingPage = lazy(() =>
  import('./features/pricing/PricingPage').then((m) => ({ default: m.PricingPage })),
);
const GstReportsPage = lazy(() =>
  import('./features/gst/GstReportsPage').then((m) => ({ default: m.GstReportsPage })),
);
const AuditsPage = lazy(() =>
  import('./features/audits/AuditsPage').then((m) => ({ default: m.AuditsPage })),
);
const EmployeesPage = lazy(() =>
  import('./features/employees/EmployeesPage').then((m) => ({ default: m.EmployeesPage })),
);
const InventoryPage = lazy(() =>
  import('./features/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })),
);
const ExpensesPage = lazy(() =>
  import('./features/expenses/ExpensesPage').then((m) => ({ default: m.ExpensesPage })),
);
const CustomersPage = lazy(() =>
  import('./features/customers/CustomersPage').then((m) => ({ default: m.CustomersPage })),
);
const DevicesPage = lazy(() =>
  import('./features/devices/DevicesPage').then((m) => ({ default: m.DevicesPage })),
);
const SyncPage = lazy(() =>
  import('./features/sync/SyncPage').then((m) => ({ default: m.SyncPage })),
);
const SettingsPage = lazy(() =>
  import('./features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

function RouteSuspense({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<LoadingState label="Loading module..." />}>{children}</Suspense>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<AdminRouteGuard />}>
        <Route element={<AdminLayout />}>
          <Route
            path="/"
            element={
              <RouteSuspense>
                <DashboardPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/sales"
            element={
              <RouteSuspense>
                <SalesPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/orders"
            element={
              <RouteSuspense>
                <OrdersPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/products"
            element={
              <RouteSuspense>
                <ProductsPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/categories"
            element={
              <RouteSuspense>
                <CategoriesPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/pricing"
            element={
              <RouteSuspense>
                <PricingPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/gst"
            element={
              <RouteSuspense>
                <GstReportsPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/audits"
            element={
              <RouteSuspense>
                <AuditsPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/employees"
            element={
              <RouteSuspense>
                <EmployeesPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/inventory"
            element={
              <RouteSuspense>
                <InventoryPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/expenses"
            element={
              <RouteSuspense>
                <ExpensesPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/customers"
            element={
              <RouteSuspense>
                <CustomersPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/devices"
            element={
              <RouteSuspense>
                <DevicesPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/sync"
            element={
              <RouteSuspense>
                <SyncPage />
              </RouteSuspense>
            }
          />
          <Route
            path="/settings"
            element={
              <RouteSuspense>
                <SettingsPage />
              </RouteSuspense>
            }
          />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
