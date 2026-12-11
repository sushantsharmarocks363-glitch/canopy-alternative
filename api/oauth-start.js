// Opens Google's consent screen so a person who can already see the folder can
// authorise read-only access once. Used only if the robot account is not shared in.
export default function handler(req, res) {
  if (!process.env.GOOGLE_CLIENT_ID) return res.status(500).send('Set GOOGLE_CLIENT_ID first');
  const redirect = `https://${req.headers.host}/api/oauth-callback`;
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive.readonly', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' });
  res.redirect(u.toString());
}
