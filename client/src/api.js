const token = () => localStorage.getItem('token');

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token() ? { Authorization: `Bearer ${token()}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && path !== '/auth/login') {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    location.href = '/login';
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

export async function download(path, filename) {
  const res = await fetch('/api' + path, { headers: { Authorization: `Bearer ${token()}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed');
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

export const currentUser = () => JSON.parse(localStorage.getItem('user') || 'null');
export const isAdmin = () => currentUser()?.role === 'admin';
// owner and admin: reports, bank payouts, edits/deletes
export const isOwner = () => ['owner', 'admin'].includes(currentUser()?.role);
// balance sign: positive = we owe them, negative = they owe us
export const balanceText = (b) => {
  const n = Number(b || 0);
  if (Math.abs(n) < 0.005) return 'Settled';
  const amt = '₹' + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n > 0 ? `We owe ${amt}` : `They owe ${amt}`;
};
export const today = () => new Date().toLocaleDateString('en-CA');
export const money = (n) =>
  '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const qty = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
