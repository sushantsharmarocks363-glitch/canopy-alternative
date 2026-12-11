import { sb } from './_lib.js';
// Swaps the one-time code for a refresh token and stores it in the database.
// The token never appears in a URL, a log line or a chat message.
export default async function handler(req, res) {
  const code = new URL(req.url, `https://${req.headers.host}`).searchParams.get('code');
  if (!code) return res.status(400).send('No code');
  const r = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `https://${req.headers.host}/api/oauth-callback`, grant_type: 'authorization_code' }) })).json();
  if (!r.refresh_token) return res.status(400).send('Google did not return a lasting permission. Remove the app at myaccount.google.com/permissions and try again.');
  const w = await sb('app_secrets?on_conflict=key', { method: 'POST', body: JSON.stringify([{ key: 'google_refresh_token', value: r.refresh_token }]) });
  if (!w.ok) return res.status(500).send('Could not save: ' + (await w.text()).slice(0, 200));
  res.setHeader('Content-Type', 'text/html');
  res.send('<body style="font:16px system-ui;padding:40px"><h2>Drive access connected</h2><p>You can close this tab. The terminal will pick up the documents on its next sync.</p></body>');
}
