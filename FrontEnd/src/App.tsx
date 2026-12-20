import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Send } from "lucide-react";

import { useAuth } from "./auth/AuthContext";
import { Layout } from "./components/Layout";
import { ConnectPage } from "./pages/ConnectPage";
import { EndpointsPage } from "./pages/EndpointsPage";
import { EventsPage } from "./pages/EventsPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OverviewPage } from "./pages/OverviewPage";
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
          <Route index element={<OverviewPage />} />
          <Route path="endpoints" element={<EndpointsPage />} />
          <Route path="events" element={<EventsPage />} />
          <Route path="events/:id" element={<EventsPage />} />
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
