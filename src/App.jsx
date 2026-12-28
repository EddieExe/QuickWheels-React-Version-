import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { useEffect, lazy, Suspense } from "react";
import ScrollToTop from "./components/ScrollToTop";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import Home from "./pages/Home";
import Fleet from "./pages/Fleet";
import Booking from "./pages/Booking";
import Addons from "./pages/Addons";
import Payment from "./pages/Payment";
import SignIn from "./pages/SignIn";
import SignUp from "./pages/SignUp";
import About from "./pages/AboutPage";
import AdminRoute from "./components/AdminRoute";
import { CurrencyProvider } from "./context/CurrencyContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import DealerPending from "./pages/DealerPending";
import DealerRoute from "./components/DealerRoute";
import DealerSuspended from "./pages/DealerSuspended";
import { LanguageProvider } from "./context/LanguageContext";
import { startStatusScheduler } from "./services/statusScheduler"; // Import the scheduler
import CustomerNotificationRing from "./components/notifications/CustomerNotificationRing";
import PushPrompt from "./components/notifications/PushPrompt";
import DealerPaymentsBanner from "./components/shared/DealerPaymentsBanner";
import RoadsideStatusBanner from "./components/assistance/RoadsideStatusBanner";
import "./utils/installApp"; // starts listening for the browser's "install this app" event as early as possible

// The big screens (admin, dealer, trip dashboard, profile ...) are downloaded only when someone opens them,
// so the first page load is much lighter.
// The "needs attention" cards for dealers and admins on every page (the dashboards mount their own copy).
const SosAttentionTray = lazy(() => import("./components/sos/SosAttentionTray"));
const Profile = lazy(() => import("./pages/Profile"));
const Admin = lazy(() => import("./pages/Admin"));
const DealerDashboard = lazy(() => import("./pages/DealerDashboard"));
const TripDashboard = lazy(() => import("./pages/TripDashboard"));
const MapTest = lazy(() => import("./pages/MapTest"));
const TermsPage = lazy(() => import("./pages/LegalPages").then((m) => ({ default: m.TermsPage })));
const PrivacyPage = lazy(() => import("./pages/LegalPages").then((m) => ({ default: m.PrivacyPage })));
const CancellationPage = lazy(() => import("./pages/LegalPages").then((m) => ({ default: m.CancellationPage })));

// The server now runs every time-based status move (every 15 minutes). Running the same rules inside each
// customer's browser as well caused duplicate and wrong messages (for example an "SOS alert sent" notice
// when a booking became a no-show), so it is switched off. Set to true only to bring it back for testing.
const RUN_BROWSER_SCHEDULER = false;

function AppContent() {
  const { user, isAdmin, isDealer, dealerData } = useAuth();
  const location = useLocation();

  // Who gets the "needs attention" cards outside their dashboards: an admin, or a dealer with a dealership.
  const onDashboard = location.pathname.startsWith("/admin") || location.pathname.startsWith("/dealer");
  const trayRole = isAdmin ? "admin" : isDealer && dealerData && dealerData.id ? "dealer" : null;

  // Start status scheduler when user is logged in
  useEffect(() => {
    if (!user || !RUN_BROWSER_SCHEDULER) return undefined;
    const cleanup = startStatusScheduler(user.uid);
    return () => cleanup();
  }, [user]);

  return (
    <>
      <ScrollToTop />
      {/* ding-ding for new customer notifications on every page */}
      {user && <CustomerNotificationRing key={user.uid} />}
      {/* browser alerts: opens the right page when an alert is clicked, refreshes the device token, asks politely once */}
      {user && <PushPrompt key={user.uid} />}
      {/* dealers: "Online payments are not set up" when no working Razorpay account is connected */}
      {user && <DealerPaymentsBanner key={user.uid} />}
      {/* customers: a roadside request that needs an answer or is on its way, on every page */}
      {user && <RoadsideStatusBanner key={user.uid} />}
      {/* admins and dealers: unanswered SOS / roadside / extension requests on every page outside the dashboards */}
      {user && trayRole && !onDashboard && (
        <Suspense fallback={null}>
          <SosAttentionTray key={`${user.uid}-${trayRole}`} role={trayRole} dealerId={trayRole === "dealer" ? dealerData.id : null} />
        </Suspense>
      )}
      <Navbar />
      <Suspense fallback={<div style={{ padding: "140px 20px", textAlign: "center", color: "#fff" }}>Loading...</div>}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/about" element={<About />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/fleet" element={<Fleet />} />
        <Route path="/booking" element={<Booking />} />
        <Route path="/addons" element={<Addons />} />
        <Route path="/payment" element={<Payment />} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/trip-dashboard/:bookingId?" element={<TripDashboard />} />
        <Route path="/map-test" element={<MapTest />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/cancellation-policy" element={<CancellationPage />} />
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <Admin />
            </AdminRoute>
          }
        />
        <Route
          path="/dealer"
          element={
            <DealerRoute>
              <DealerDashboard />
            </DealerRoute>
          }
        />
        <Route path="/dealer-pending" element={<DealerPending />} />
        <Route path="/dealer-suspended" element={<DealerSuspended />} />
        <Route path="*" element={<h1>404 - Page Not Found</h1>} />
      </Routes>
      </Suspense>
      {!location.pathname.startsWith("/trip-dashboard") &&
        !location.pathname.startsWith("/admin") &&
        !location.pathname.startsWith("/dealer") && <Footer />}
    </>
  );
}

function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <CurrencyProvider>
            <BrowserRouter>
              <AppContent />
            </BrowserRouter>
          </CurrencyProvider>
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}

export default App;