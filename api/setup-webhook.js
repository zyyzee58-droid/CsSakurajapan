module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).send("Method Not Allowed");

  const { SUPPORT_BOT_TOKEN, SUPPORT_WEBHOOK_SECRET, SETUP_SECRET, APP_URL } = process.env;
  if (!SETUP_SECRET || req.query.secret !== SETUP_SECRET) return res.status(403).send("Forbidden");
  if (!SUPPORT_BOT_TOKEN || !APP_URL) return res.status(500).send("Missing SUPPORT_BOT_TOKEN or APP_URL");

  // Remove a trailing slash without a regular expression.
  const baseUrl = APP_URL.endsWith("/") ? APP_URL.slice(0, -1) : APP_URL;
  const body = {
    url: baseUrl + "/api/webhook",
    allowed_updates: ["message", "callback_query"]
  };
  if (SUPPORT_WEBHOOK_SECRET) body.secret_token = SUPPORT_WEBHOOK_SECRET;

  const response = await fetch(`https://api.telegram.org/bot${SUPPORT_BOT_TOKEN}/setWebhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  return res.status(data.ok ? 200 : 502).json(data);
};
