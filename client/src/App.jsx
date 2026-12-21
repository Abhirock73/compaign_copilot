import { useCallback, useEffect, useState } from 'react';
import { api, session } from './api.js';
import Login from './components/Login.jsx';
import Chat from './components/Chat.jsx';
import Campaigns from './components/Campaigns.jsx';
import ToolLogs from './components/ToolLogs.jsx';

export default function App() {
  const [auth, setAuth] = useState(session.get());
  const [tab, setTab] = useState('campaigns');
  const [campaigns, setCampaigns] = useState([]);
  const [error, setError] = useState('');

  const logout = useCallback(() => { session.clear(); setAuth(null); setCampaigns([]); }, []);

  const refresh = useCallback(async () => {
    try {
      setCampaigns(await api('/campaigns'));
    } catch (err) {
      if (err.status === 401) logout();
    }
  }, [logout]);

  // Load once, then poll so Queued -> Sending -> Sent updates show up by themselves.
  useEffect(() => {
    if (!auth) return;
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [auth, refresh]);

  // Approve / Retry are HUMAN actions: they call the REST endpoints, not the chat/LLM.
  async function act(id, action) {
    setError('');
    try {
      await api(`/campaigns/${id}/${action}`, { method: 'POST' });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!auth) return <Login onLogin={(s) => { session.set(s); setAuth(s); }} />;

  return (
    <div className="app">
      <header>
        <h1>Campaign Copilot</h1>
        <div className="who">
          <span className="badge brand">{auth.brand.name}</span>
          <span>{auth.admin.name}</span>
          <button className="link" onClick={logout}>Log out</button>
        </div>
      </header>
      {error && <div className="error banner" onClick={() => setError('')}>{error}</div>}
      <main>
        <Chat campaigns={campaigns} onAct={act} onChanged={refresh} />
        <section className="panel">
          <nav className="tabs">
            <button className={tab === 'campaigns' ? 'active' : ''} onClick={() => setTab('campaigns')}>Campaigns</button>
            <button className={tab === 'logs' ? 'active' : ''} onClick={() => setTab('logs')}>Tool call audit</button>
          </nav>
          {tab === 'campaigns' ? <Campaigns campaigns={campaigns} onAct={act} /> : <ToolLogs />}
        </section>
      </main>
    </div>
  );
}
