import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Msg, useAction, useLoad } from '../ui.jsx';

export function Users() {
  const [rows, reload] = useLoad('/users');
  const [f, setF] = useState({ name: '', username: '', password: '', role: 'staff' });
  const [st, run] = useAction();
  const add = async (e) => {
    e.preventDefault();
    if (await run(() => api('/users', { method: 'POST', body: f }), 'User created')) { setF({ name: '', username: '', password: '', role: 'staff' }); reload(); }
  };
  const patch = (id, body, msg) => run(() => api(`/users/${id}`, { method: 'PATCH', body }), msg).then(reload);
  const resetPw = (u) => {
    const pw = prompt(`New password for ${u.username} (8+ characters)`);
    if (pw) patch(u.id, { password: pw }, 'Password changed');
  };
  return (
    <>
      <form className="card" onSubmit={add}>
        <h2>Users</h2>
        <div className="row">
          <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
          <label>Username<input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required /></label>
          <label>Password<input type="password" minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></label>
          <label>Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="staff">Staff</option><option value="owner">Owner</option><option value="admin">Admin</option></select></label>
          <button disabled={st.busy}>Add user</button>
        </div>
        <p className="muted">Staff: daily work + today's numbers. Owner: + reports, bank section, edit/delete. Admin: + users, settings, grades.</p>
        <Msg {...st} />
      </form>
      <div className="card">
        <table>
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows?.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td><td>{u.username}</td><td>{u.role}</td><td>{u.active ? 'active' : 'disabled'}</td>
                <td className="row">
                  <button className="link" onClick={() => patch(u.id, { active: !u.active }, 'Updated')}>{u.active ? 'disable' : 'enable'}</button>
                  <button className="link" onClick={() => resetPw(u)}>reset password</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Settings() {
  const [s] = useLoad('/settings');
  const [items, reloadItems] = useLoad('/items');
  const [f, setF] = useState({});
  const [g, setG] = useState({ item_id: '', name: '', unit: 'kg' });
  const [st, run] = useAction();
  useEffect(() => { if (s) setF(s); }, [s]);
  const KEYS = [['shop_name', 'Shop name'], ['shop_address', 'Address'], ['shop_phone', 'Phone'], ['opening_cash', 'Opening cash ₹'], ['opening_bank', 'Opening bank ₹']];
  const save = () => run(() => api('/settings', { method: 'PUT', body: f }), 'Settings saved');
  const addGrade = async (e) => {
    e.preventDefault();
    if (await run(() => api('/grades', { method: 'POST', body: g }), 'Grade added')) { setG({ ...g, name: '' }); reloadItems(); }
  };
  const toggle = (gr) => run(() => api(`/grades/${gr.id}`, { method: 'PATCH', body: { active: !gr.active } })).then(reloadItems);
  return (
    <>
      <div className="card">
        <h2>Settings</h2>
        <div className="row">
          {KEYS.map(([k, l]) => <label key={k}>{l}<input value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
          <button onClick={save} disabled={st.busy}>Save</button>
        </div>
        <p className="muted">Opening cash/bank = balance on the day you start using this app.</p>
      </div>
      <form className="card" onSubmit={addGrade}>
        <h3>Items & grades</h3>
        <div className="row" style={{ marginBottom: 12 }}>
          <label>Item<select value={g.item_id} onChange={(e) => setG({ ...g, item_id: e.target.value })} required>
            <option value="">—</option>{items?.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select></label>
          <label>Grade name<input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} required /></label>
          <label>Unit<input value={g.unit} onChange={(e) => setG({ ...g, unit: e.target.value })} style={{ width: 70 }} /></label>
          <button disabled={st.busy}>Add grade</button>
        </div>
        {items?.map((i) => (
          <p key={i.id}><b>{i.name}:</b>{' '}
            {i.grades.map((gr) => (
              <button type="button" key={gr.id} className="link" style={{ marginRight: 10, opacity: gr.active ? 1 : 0.4 }}
                title={gr.active ? 'click to hide' : 'click to show'} onClick={() => toggle(gr)}>{gr.name} ({gr.unit})</button>
            ))}
          </p>
        ))}
        <Msg {...st} />
      </form>
    </>
  );
}
