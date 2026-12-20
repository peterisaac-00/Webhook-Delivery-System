import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { LayoutDashboard, Send, Webhook, Zap } from "lucide-react";

import { useAuth } from "./auth/AuthContext";
import { Layout } from "./components/Layout";
import { ConnectPage } from "./pages/ConnectPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";

function RequireAuth() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/connect" replace state={{ from: location }} />;
  }

  return <Outlet />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/connect" element={<ConnectPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<Layout />}>
          <Route
            index
            element={
              <PlaceholderPage
                title="Overview"
                description="What your webhooks are doing right now."
                phase="F2"
                icon={LayoutDashboard}
              />
            }
          />
          <Route
            path="endpoints"
            element={
              <PlaceholderPage
                title="Endpoints"
                description="Destinations that receive matching events as signed HTTPS POST requests."
                phase="F3"
                icon={Webhook}
              />
            }
          />
          <Route
            path="events"
            element={
              <PlaceholderPage
                title="Events"
                description="Every ingested event, kept with the payload that receivers get."
                phase="F4"
                icon={Zap}
              />
            }
          />
          <Route
            path="deliveries"
            element={
              <PlaceholderPage
                title="Deliveries"
                description="Every attempt per event and endpoint."
                phase="F5"
                icon={Send}
              />
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
