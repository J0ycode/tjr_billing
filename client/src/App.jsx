import { useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, currentUser, isAdmin, isOwner, today } from './api.js';
import { Msg } from './ui.jsx';
import { Dashboard, Prices } from './pages/Daily.jsx';
import { Intake, Billing, StockHeld, Bills, BillPrint } from './pages/Buying.jsx';
import { Sales, SalePrint } from './pages/Selling.jsx';
import { Parties, Ledger } from './pages/Parties.jsx';
import { Payments, BankQueue, Expenses } from './pages/Money.jsx';
import { DayClose, StockCount } from './pages/Close.jsx';
import { Tally } from './pages/Tally.jsx';
import { Users, Settings } from './pages/Admin.jsx';
import { System } from './pages/System.jsx';

function Brand() {
  return (
    <div className="brand">
      <img src="/logo.png" alt="TJ Rubbers" className="brand-logo" width="900" height="221" />
      <small>Rubber · Spices · Coconut</small>
    </div>
  );
}

function Login() {
  const nav = useNavigate();
  const [f, setF] = useState({ username: '', password: '' });
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/auth/login', { method: 'POST', body: f });
      localStorage.setItem('token', r.token);
      localStorage.setItem('user', JSON.stringify(r.user));
      // first job of the day: confirm today's prices (yesterday's are carried until someone saves)
      const prices = await api(`/prices?date=${today()}`);
      nav(prices.some((p) => p.buy_rate == null || p.carried) ? '/prices?first=1' : '/');
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <Brand />
        <p className="login-sub">Sign in to continue</p>
        <input aria-label="Username" placeholder="Username" autoComplete="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoFocus />
        <input aria-label="Password" type="password" placeholder="Password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <button>Sign in</button>
        <Msg error={error} />
      </form>
    </div>
  );
}

const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h4',
  box: 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10',
  tag: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
  file: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13h8M9 17h8',
  cart: 'M3 4h3l2.5 11h11L22 7H7M10 20h.01M18 20h.01',
  users: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M16 3.5a4 4 0 010 7.5M19 15c2 1 3 3 3 6',
  wallet: 'M3 6h15a3 3 0 013 3v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 6l12-3v3M16 13h.01',
  cash: 'M2 6h20v12H2zM12 15a3 3 0 100-6 3 3 0 000 6zM6 9v.01M18 15v.01',
  bank: 'M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 21h18',
  list: 'M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 018 0v4',
  chart: 'M3 3v18h18M7 15l4-4 3 3 6-7',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  pulse: 'M3 12h4l3-8 4 16 3-8h4',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-1-3-2 .5-1.5-1.5.5-2-3-1-1 2h-2l-1-2-3 1 .5 2L6 7.5 4 7 3 10l2 1v2l-2 1 1 3 2-.5 1.5 1.5-.5 2 3 1 1-2h2l1 2 3-1-.5-2 1.5-1.5 2 .5 1-3-2-1z',
};
const Icon = ({ d }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

// [path, label, icon, roleCheck?]
const NAV = [
  ['Daily', [['/', 'Dashboard', 'home'], ['/billing', 'Billing', 'bill'], ['/held', 'Stock Held', 'box'], ['/prices', 'Prices', 'tag']]],
  ['Trade', [['/bills', 'Bills', 'file'], ['/sales', 'Sales', 'cart'], ['/parties', 'Customers & Dealers', 'users']]],
  ['Money', [['/payments', 'Payments', 'wallet'], ['/expenses', 'Expenses & Cash', 'cash'], ['/bank', 'Bank Section', 'bank']]],
  ['Stock & Close', [['/stock-count', 'Stock Count', 'list'], ['/day-close', 'Day Close', 'lock']]],
  ['Owner', [['/reports', 'Reports', 'chart', isOwner]]],
  ['Admin', [['/users', 'Users', 'user', isAdmin], ['/settings', 'Settings', 'gear', isAdmin], ['/system', 'System', 'pulse', isAdmin]]],
];
const EXTRA_TITLES = { '/intake': 'Stock In', '/bills/': 'Bill', '/sales/': 'Sale Bill', '/parties/': 'Ledger' };

function pageTitle(path) {
  for (const [, links] of NAV) for (const [to, label] of links) if (to === path) return label;
  const k = Object.keys(EXTRA_TITLES).find((p) => path.startsWith(p));
  return k ? EXTRA_TITLES[k] : 'TJ Rubbers';
}

const TABS = [['/', 'Home', 'home'], ['/billing', 'Billing', 'bill'], ['/held', 'Held', 'box'], ['/sales', 'Sales', 'cart']];

function Shell({ children }) {
  const user = currentUser();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const logout = () => { localStorage.clear(); nav('/login'); };
  const groups = NAV.map(([h, links]) => [h, links.filter(([, , , ok]) => !ok || ok())]).filter(([, l]) => l.length);
  const date = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <div className={`shell${open ? ' open' : ''}`}>
      <a href="#main" className="skip noprint">Skip to content</a>
      <aside className="side noprint" aria-label="Main navigation">
        <Brand />
        <nav>
          {groups.map(([h, links]) => (
            <div className="nav-group" key={h}>
              <div className="nav-head">{h}</div>
              {links.map(([to, label, icon]) => (
                <NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)}><Icon d={ICONS[icon]} /><span>{label}</span></NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <button type="button" className="scrim noprint" aria-label="Close menu" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)} />
      <div className="frame">
        <header className="topbar noprint">
          <button type="button" className="burger" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}>
            <Icon d="M4 6h16M4 12h16M4 18h16" />
          </button>
          <img src="/logo-mark.png" alt="TJ Rubbers" className="tb-mark" />
          <div className="tb-title"><h1>{pageTitle(loc.pathname)}</h1><span className="muted">{date}</span></div>
          <div className="tb-user">
            <span className="avatar" aria-hidden="true">{(user.name || '?').slice(0, 1).toUpperCase()}</span>
            <span className="tb-name">{user.name}</span>
            <span className={`tag role-${user.role}`}>{user.role}</span>
            <button type="button" className="sec sm" onClick={logout}>Logout</button>
          </div>
        </header>
        <main id="main">{children}</main>
      </div>
      <nav className="tabbar noprint" aria-label="Quick navigation">
        {TABS.map(([to, label, icon]) => (
          <NavLink key={to} to={to} end={to === '/'}><Icon d={ICONS[icon]} /><span>{label}</span></NavLink>
        ))}
        <button type="button" aria-label="More pages" aria-expanded={open} onClick={() => setOpen(true)}><Icon d="M5 12h.01M12 12h.01M19 12h.01" /><span>More</span></button>
      </nav>
    </div>
  );
}

const Guard = ({ ok, children }) => (ok ? children : <Navigate to="/" />);

export default function App() {
  const loc = useLocation();
  if (!currentUser() && loc.pathname !== '/login') return <Navigate to="/login" />;
  if (loc.pathname === '/login') return <Login />;
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/prices" element={<Prices />} />
        <Route path="/intake" element={<Intake />} />
        <Route path="/billing" element={<Billing />} />
        <Route path="/held" element={<StockHeld />} />
        <Route path="/bills" element={<Bills />} />
        <Route path="/bills/:id" element={<BillPrint />} />
        <Route path="/sales" element={<Sales />} />
        <Route path="/sales/:id" element={<SalePrint />} />
        <Route path="/parties" element={<Parties />} />
        <Route path="/parties/:id" element={<Ledger />} />
        <Route path="/payments" element={<Payments />} />
        <Route path="/expenses" element={<Expenses />} />
        <Route path="/stock-count" element={<StockCount />} />
        <Route path="/day-close" element={<DayClose />} />
        <Route path="/bank" element={<BankQueue />} />
        <Route path="/reports" element={<Guard ok={isOwner()}><Tally /></Guard>} />
        <Route path="/users" element={<Guard ok={isAdmin()}><Users /></Guard>} />
        <Route path="/settings" element={<Guard ok={isAdmin()}><Settings /></Guard>} />
        <Route path="/system" element={<Guard ok={isAdmin()}><System /></Guard>} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </Shell>
  );
}
