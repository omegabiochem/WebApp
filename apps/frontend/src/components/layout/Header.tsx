import { Link, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import FormsDropdown from "../forms/FormsDropdown";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import TemplatesDropdown from "../../pages/Templates/TemplatesDropdown";
import ReportDropdown from "../reports/ReportsDropdown";

export default function Header() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();

  const [loginBooksOpen, setLoginBooksOpen] = useState(false);
  const loginBooksRef = useRef<HTMLDivElement | null>(null);
  const loginBooksButtonRef = useRef<HTMLButtonElement | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const isReportRoute =
    pathname.startsWith("/reports/") ||
    pathname.startsWith("/chemistry-reports/");

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const role = user?.role ?? "DEFAULT";

  type MenuItem = { label: string; path: string };

  const menuByRole: Record<string, MenuItem[]> = {
    ADMIN: [
      { label: "Home", path: "/adminDashboard" },
      { label: "Audit and Trail", path: "/audit" },
      { label: "Results", path: "/results" },
      { label: "Billing", path: "/billing" },
      { label: "User Management", path: "/manage-users" },
      { label: "Report Management", path: "/manage-reports" },
      { label: "Login Books", path: "/login-books" },
      { label: "More", path: "/more" },
    ],
    CLIENT: [
      { label: "Home", path: "/clientDashboard" },
      { label: "Audit and Trail", path: "/clientAudit" },
      { label: "Templates", path: "/templatesDropdown" },
      { label: "Forms", path: "/formmenu" },
      { label: "Results", path: "/results" },
      { label: "Support", path: "/support" },
    ],
    SYSTEMADMIN: [
      { label: "Home", path: "/systemAdminDashboard" },
      { label: "Audit and Trail", path: "/audit" },
      { label: "Results", path: "/results" },
      { label: "Billing", path: "/billing" },
      { label: "User Management", path: "/manage-users" },
      { label: "Report Management", path: "/manage-reports" },
      { label: "Support Tickets", path: "/supportTickets" },
      { label: "Login Books", path: "/login-books" },
      { label: "More", path: "/more" },
    ],
    MICRO: [
      { label: "Home", path: "/microDashboard" },
      { label: "Reports", path: "/reports-dropdown" },
      { label: "Results", path: "/results" },
      { label: "Login Books", path: "/login-books" },
      { label: "Support", path: "/support" },
    ],
    CHEMISTRY: [
      { label: "Home", path: "/chemistryDashboard" },
      { label: "Results", path: "/results" },
      { label: "Login Books", path: "/login-books" },
      { label: "Support", path: "/support" },
    ],
    MC: [
      { label: "Home", path: "/mcDashboard" },
      { label: "Reports", path: "/reports-dropdown" },
      { label: "Results", path: "/results" },
      { label: "Login Books", path: "/login-books" },
      { label: "Support", path: "/support" },
    ],
    QA: [
      { label: "Home", path: "/qaDashboard" },
      { label: "Audit and Trail", path: "/audit" },
      { label: "Results", path: "/results" },
      { label: "Login Books", path: "/login-books" },
      { label: "Support", path: "/support" },
    ],
    FRONTDESK: [
      { label: "Home", path: "/frontdeskDashboard" },
      { label: "Results", path: "/results" },
      { label: "Billing", path: "/billing" },
      { label: "Support", path: "/support" },
    ],
    DEFAULT: [{ label: "Home", path: "/home" }],
  };

  const menu = menuByRole[role] ?? menuByRole.DEFAULT;

  // Match the permissions of the existing login book routes.
  const loginBookItems: Array<MenuItem & { roles: string[] }> = [
    {
      label: "Micro Login Book",
      path: "/microLoginBook",
      roles: ["MICRO", "MC", "SYSTEMADMIN", "ADMIN", "QA"],
    },
    {
      label: "APE Login Book",
      path: "/apeLoginBook",
      roles: ["MICRO", "MC", "SYSTEMADMIN", "ADMIN", "QA"],
    },
    {
      label: "Chemistry Login Book",
      path: "/chemistryLoginBook",
      roles: ["CHEMISTRY", "MC", "SYSTEMADMIN", "ADMIN", "QA"],
    },
  ];

  const availableLoginBooks = loginBookItems.filter((item) =>
    item.roles.includes(role),
  );

  const [unreadResults, setUnreadResults] = useState(0);
  const notificationsRef = useRef<HTMLDivElement | null>(null);

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);

  const [, setNowTick] = useState(0);

  useEffect(() => {
    const t = window.setInterval(() => {
      setNowTick(Date.now());
    }, 60_000);

    return () => window.clearInterval(t);
  }, []);

  const FIVE_MIN_MS = 60 * 60 * 1000;

  function isSameLocalDay(value?: string) {
    if (!value) return false;

    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return false;

    const now = new Date();

    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  }

  const visibleNotifications = notifications.filter((n) => {
    // show only today's notifications
    if (!isSameLocalDay(n.createdAt)) return false;

    // unread notifications created today stay visible all day
    if (!n.readAt) return true;

    // read notifications only stay visible for 5 minutes
    const readAt = new Date(n.readAt).getTime();
    if (Number.isNaN(readAt)) return true;

    return Date.now() - readAt < FIVE_MIN_MS;
  });

  useEffect(() => {
    if (!user) return;

    const load = async () => {
      try {
        const r = await api<{ count: number }>("/attachments/unread-count");
        setUnreadResults(r.count ?? 0);
      } catch {
        // ignore
      }
    };

    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [user]);

  useEffect(() => {
    // save current page search
    sessionStorage.setItem(`lastSearch:${pathname}`, search || "");
  }, [pathname, search]);

  const toRemembered = (path: string) => {
    const saved = sessionStorage.getItem(`lastSearch:${path}`) || "";
    return `${path}${saved}`;
  };

  const normalizePath = (p: string) => p.replace(/\/+$/, "") || "/";

  const isActivePath = (path: string) => {
    const current = normalizePath(pathname);
    const target = normalizePath(path);

    return current === target || current.startsWith(`${target}/`);
  };

  const isLoginBookActive = availableLoginBooks.some((item) =>
    isActivePath(item.path),
  );

  const navBase =
    "relative inline-flex items-center px-2.5 py-1.5 text-sm font-medium transition-colors duration-150";

  const navNormal = "text-slate-600 hover:text-slate-950";

  const navActive =
    "cursor-default text-[var(--brand)] font-semibold after:absolute after:left-2 after:right-2 after:-bottom-1 after:h-[2px] after:rounded-full after:bg-[var(--brand)] after:content-['']";
  useEffect(() => {
    setNotificationsOpen(false);
    setLoginBooksOpen(false);
    setMoreOpen(false);
  }, [pathname, search, role]);

  const loadNotifications = useCallback(async () => {
    if (!user) return;

    try {
      const list = await api<any[]>("/notifications");

      console.log("notifications list:", list);

      setNotifications(Array.isArray(list) ? list : []);
    } catch (e) {
      console.warn("failed to load notifications", e);
      setNotifications([]);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    loadNotifications();
  }, [user, loadNotifications]);

  useEffect(() => {
    const onLiveNotification = () => {
      loadNotifications();
    };

    window.addEventListener(
      "omega:notification:new",
      onLiveNotification as EventListener,
    );

    return () => {
      window.removeEventListener(
        "omega:notification:new",
        onLiveNotification as EventListener,
      );
    };
  }, [loadNotifications]);
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        notificationsRef.current &&
        !notificationsRef.current.contains(event.target as Node)
      ) {
        setNotificationsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  useEffect(() => {
    if (!loginBooksOpen) return;

    const handleOutside = (event: PointerEvent) => {
      if (
        loginBooksRef.current &&
        !loginBooksRef.current.contains(event.target as Node)
      ) {
        setLoginBooksOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLoginBooksOpen(false);
        loginBooksButtonRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [loginBooksOpen]);

  const formatNotificationTime = (value?: string) => {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString();
  };

  const handleOpenNotification = async (n: any) => {
    try {
      if (!n.readAt) {
        await api(`/notifications/${n.id}/read`, { method: "PATCH" });
        setNotifications((prev) =>
          prev.map((x) =>
            x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x,
          ),
        );
      }
    } catch {}

    setNotificationsOpen(false);
  };

  const handleReadAllNotifications = async () => {
    try {
      await api("/notifications/read-all", { method: "POST" });
      setNotifications((prev) =>
        prev.map((x) => ({
          ...x,
          readAt: x.readAt ?? new Date().toISOString(),
        })),
      );
    } catch {}
  };

  const visibleUnreadNotifications = visibleNotifications.filter(
    (n) => !n.readAt,
  ).length;

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200 bg-white shadow-sm">
      <div className="mx-auto max-w-6xl p-4 flex items-center justify-between gap-4">
        <Link
          to="/"
          className="flex items-center gap-3 group"
          aria-label="OMEGA BIOCHEM home"
        >
          <img
            src="/logo.svg"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = "/favicon-32x32.png";
            }}
            alt="OMEGA BIOCHEM"
            className="h-9 w-9 select-none"
            draggable={false}
          />
          <span
            className="font-bold text-xl tracking-wide group-hover:opacity-90 transition-opacity"
            style={{ color: "var(--brand)" }}
          >
            OMEGA BIOCHEM LIMS
          </span>
        </Link>

        <nav className="flex items-center gap-4 text-sm">
          {!user ? (
            <>
              {isActivePath("/home") ? (
                <span
                  aria-current="page"
                  className={`${navBase} ${navActive}`}
                  title="Current page"
                >
                  Home
                </span>
              ) : (
                <Link
                  to={toRemembered("/home")}
                  className={`${navBase} ${navNormal}`}
                >
                  Home
                </Link>
              )}

              {isActivePath("/publicsupport") ? (
                <span
                  aria-current="page"
                  className={`${navBase} ${navActive}`}
                  title="Current page"
                >
                  Support
                </span>
              ) : (
                <Link
                  to={toRemembered("/publicsupport")}
                  className={`${navBase} ${navNormal}`}
                >
                  Support
                </Link>
              )}

              {isActivePath("/login") ? (
                <span
                  aria-current="page"
                  className={`${navBase} ${navActive}`}
                  title="Current page"
                >
                  Login
                </span>
              ) : (
                <Link
                  to={toRemembered("/login")}
                  className="px-3 py-1 rounded-md bg-[var(--brand)] text-white hover:opacity-90 transition"
                >
                  Login
                </Link>
              )}
            </>
          ) : isReportRoute ? (
            <>
              {/* ✅ report-specific nav */}
              <button
                type="button"
                onClick={() => {
                  if (window.history.length > 1) navigate(-1);
                  else {
                    const home =
                      role === "CLIENT"
                        ? "/clientDashboard"
                        : role === "CHEMISTRY"
                          ? "/chemistryDashboard"
                          : role === "MC"
                            ? "/mcDashboard"
                            : role === "MICRO"
                              ? "/microDashboard"
                              : role === "QA"
                                ? "/qaDashboard"
                                : role === "FRONTDESK"
                                  ? "/frontdeskDashboard"
                                  : role === "ADMIN"
                                    ? "/adminDashboard"
                                    : role === "SYSTEMADMIN"
                                      ? "/systemAdminDashboard"
                                      : "/home";

                    navigate(toRemembered(home), { replace: true });
                  }
                }}
                className="px-3 py-1 rounded-md border hover:bg-gray-50"
              >
                ← Back
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1 rounded-md bg-gray-900 text-white hover:opacity-90 transition"
              >
                Logout
              </button>
            </>
          ) : (
            <>
              {menu.map((item) =>
                item.label === "Forms" ? (
                  <FormsDropdown key="forms" align="right" />
                ) : item.label === "Reports" ? (
                  <ReportDropdown key="reports" align="right" />
                ) : item.label === "Templates" ? (
                  <TemplatesDropdown key="templates" align="right" />
                ) : item.label === "Login Books" ? (
                  availableLoginBooks.length > 0 ? (
                    <div
                      key="loginbooks"
                      className="relative shrink-0"
                      ref={loginBooksRef}
                    >
                      <button
                        ref={loginBooksButtonRef}
                        type="button"
                        aria-expanded={loginBooksOpen}
                        aria-controls={
                          loginBooksOpen ? "header-login-books" : undefined
                        }
                        onClick={() => {
                          setLoginBooksOpen((v) => !v);
                          setMoreOpen(false);
                          setNotificationsOpen(false);
                        }}
                        className={`${navBase} ${
                          isLoginBookActive ? navActive : navNormal
                        } cursor-pointer whitespace-nowrap gap-1`}
                      >
                        Login Books
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className={`h-4 w-4 transition-transform ${
                            loginBooksOpen ? "rotate-180" : ""
                          }`}
                        >
                          <path
                            fillRule="evenodd"
                            d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </button>

                      {loginBooksOpen && (
                        <div
                          id="header-login-books"
                          className="absolute right-0 z-50 mt-2 w-56 overflow-hidden rounded-md border border-slate-200 bg-white py-1 shadow-lg"
                        >
                          {availableLoginBooks.map((book) => {
                            const active = isActivePath(book.path);

                            return (
                              <Link
                                key={book.path}
                                to={toRemembered(book.path)}
                                aria-current={active ? "page" : undefined}
                                onClick={() => setLoginBooksOpen(false)}
                                className={`block whitespace-nowrap px-4 py-2.5 text-sm transition-colors ${
                                  active
                                    ? "bg-slate-100 font-semibold text-[var(--brand)]"
                                    : "text-slate-700 hover:bg-slate-50 hover:text-slate-950"
                                }`}
                              >
                                {book.label}
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : null
                ) : item.label === "More" ? (
                  <div key="more" className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen((v) => !v);
                        setLoginBooksOpen(false);
                      }}
                      className="hover:underline"
                    >
                      More ▾
                    </button>

                    {moreOpen && (
                      <div className="absolute right-0 mt-2 w-56 rounded-md border bg-white shadow-lg z-50">
                        <div className="px-4 py-2">
                          <TemplatesDropdown align="right" />
                        </div>

                        <div className="px-4 py-2">
                          <FormsDropdown align="right" />
                        </div>

                        {(role === "ADMIN" || role === "SYSTEMADMIN") && (
                          <div className="px-4 py-2">
                            <ReportDropdown align="right" />
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setMoreOpen(false);
                            navigate(toRemembered("/balancer"));
                          }}
                          className="block w-full text-left px-4 py-2 text-sm hover:bg-gray-50"
                        >
                          Balancer
                        </button>
                      </div>
                    )}
                  </div>
                ) : item.label === "Results" ? (
                  isActivePath(item.path) ? (
                    <span
                      key={item.path}
                      aria-current="page"
                      className={`${navBase} ${navActive} relative`}
                      title="Current page"
                    >
                      <span className="relative">
                        {item.label}

                        {unreadResults > 0 && (
                          <sup className="absolute -top-2 -right-3 flex items-center justify-center min-w-[16px] h-[16px] px-1 text-[10px] font-bold rounded-full bg-red-600 text-white shadow">
                            {unreadResults > 99 ? "99+" : unreadResults}
                          </sup>
                        )}
                      </span>
                    </span>
                  ) : (
                    <Link
                      key={item.path}
                      to={toRemembered(item.path)}
                      className={`${navBase} ${navNormal} relative`}
                      onClick={async () => {
                        setUnreadResults(0);

                        try {
                          await api("/attachments/mark-results-read", {
                            method: "POST",
                          });
                        } catch {}

                        try {
                          const r = await api<{ count: number }>(
                            "/attachments/unread-count",
                          );
                          setUnreadResults(r.count ?? 0);
                        } catch {}
                      }}
                    >
                      <span className="relative">
                        {item.label}

                        {unreadResults > 0 && (
                          <sup className="absolute -top-2 -right-3 flex items-center justify-center min-w-[16px] h-[16px] px-1 text-[10px] font-bold rounded-full bg-red-600 text-white shadow">
                            {unreadResults > 99 ? "99+" : unreadResults}
                          </sup>
                        )}
                      </span>
                    </Link>
                  )
                ) : isActivePath(item.path) ? (
                  <span
                    key={item.path}
                    aria-current="page"
                    className={`${navBase} ${navActive}`}
                    title="Current page"
                  >
                    {item.label}
                  </span>
                ) : (
                  <Link
                    key={item.path}
                    to={toRemembered(item.path)}
                    className={`${navBase} ${navNormal}`}
                  >
                    {item.label}
                  </Link>
                ),
              )}

              <div className="relative" ref={notificationsRef}>
                <button
                  type="button"
                  onClick={() => {
                    setNotificationsOpen((v) => !v);
                    setLoginBooksOpen(false);
                    setMoreOpen(false);
                  }}
                  className="relative inline-flex items-center px-2 py-1 hover:underline"
                  aria-label="Notifications"
                >
                  <span className="text-lg">🔔</span>

                  {visibleUnreadNotifications > 0 && (
                    <sup className="absolute -top-1 -right-1 flex items-center justify-center min-w-[16px] h-[16px] px-1 text-[10px] font-bold rounded-full bg-red-600 text-white shadow">
                      {visibleUnreadNotifications > 99
                        ? "99+"
                        : visibleUnreadNotifications}
                    </sup>
                  )}
                </button>

                {notificationsOpen && (
                  <div className="absolute right-0 mt-2 w-96 max-h-[420px] overflow-auto rounded-md border bg-white shadow-lg z-50">
                    <div className="flex items-center justify-between px-4 py-3 border-b bg-gray-50">
                      <div className="font-semibold text-sm">Notifications</div>

                      <button
                        type="button"
                        onClick={handleReadAllNotifications}
                        className="text-xs text-[var(--brand)] hover:underline"
                      >
                        Mark all read
                      </button>
                    </div>

                    {visibleNotifications.length === 0 ? (
                      <div className="px-4 py-6 text-sm text-gray-500">
                        No notifications
                      </div>
                    ) : (
                      <div>
                        {visibleNotifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleOpenNotification(n)}
                            className={`block w-full text-left px-4 py-3 border-b hover:bg-gray-50 ${
                              !n.readAt ? "bg-blue-50" : "bg-white"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="font-medium text-sm text-gray-900">
                                  {n.title}
                                </div>

                                <div className="text-xs text-gray-600 mt-1">
                                  {n.body}
                                </div>

                                {n.formNumber && (
                                  <div className="text-xs text-gray-500 mt-1">
                                    {n.formNumber}
                                  </div>
                                )}
                              </div>

                              {!n.readAt && (
                                <span className="mt-1 h-2.5 w-2.5 rounded-full bg-blue-600 shrink-0" />
                              )}
                            </div>

                            <div className="text-[11px] text-gray-400 mt-2">
                              {formatNotificationTime(n.createdAt)}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1 rounded-md bg-gray-900 text-white hover:opacity-90 transition"
              >
                Logout
              </button>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
