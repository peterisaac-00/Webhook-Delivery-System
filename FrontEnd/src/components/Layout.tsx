import { Link, NavLink, Outlet } from "react-router-dom";
import {
  Activity,
  LayoutDashboard,
  LogOut,
  Send,
  Webhook,
  Zap,
} from "lucide-react";

import { useAuth } from "../auth/AuthContext";
import { apiTargetLabel } from "../lib/api";

const NAV_ITEMS = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/endpoints", label: "Endpoints", icon: Webhook, end: false },
  { to: "/events", label: "Events", icon: Zap, end: false },
  { to: "/deliveries", label: "Deliveries", icon: Send, end: false },
] as const;

export function Layout() {
  const { disconnect } = useAuth();
  const target = apiTargetLabel();

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>

      <aside className="sidebar">
        <div className="brand-row">
          <Link to="/" className="brand" aria-label="Webhook Delivery overview">
            <span className="brand-mark" aria-hidden="true">
              <Activity size={19} strokeWidth={2.2} />
            </span>
            <span className="brand-text">
              <span className="brand-name">Webhook Delivery</span>
              <span className="brand-sub">Console</span>
            </span>
          </Link>
          <button
            type="button"
            className="btn btn-ghost btn-sm mobile-disconnect"
            onClick={disconnect}
          >
            <LogOut size={15} aria-hidden="true" />
            Disconnect
          </button>
        </div>

        <nav className="nav" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `nav-link${isActive ? " active" : ""}`
                }
              >
                <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <div className="conn-card">
            <div className="conn-status">
              <span className="conn-dot" aria-hidden="true" />
              Connected
            </div>
            <div className="conn-target" title={target}>
              {target}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm sidebar-disconnect"
            onClick={disconnect}
          >
            <LogOut size={15} aria-hidden="true" />
            Disconnect key
          </button>
        </div>
      </aside>

      <main id="main-content" className="content" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
