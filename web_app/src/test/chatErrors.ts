// What the browser really gets when a question fails, captured on 25 December 2026 from the ChatBot's
// view (no Groq key) and the gateway's router. Used by the unit tests and the browser tests.

/** The ChatBot crashed (DEBUG on, as today): Django's error page, about 115 kB of it, passed on by the gateway. */
export const CRASH_DEBUG = {
  status: 500,
  contentType: 'text/html; charset=utf-8',
  body: '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta http-equiv="content-type" content="text/html; charset=utf-8">\n  <title>ValueError at /api/chat/sessions/40000000-0000-4000-8000-000000000001/messages/send/</title>\n</head>\n<body></body>\n</html>\n',
};
/** The same with DEBUG off: the whole page. */
export const CRASH = {
  status: 500,
  contentType: 'text/html; charset=utf-8',
  body: '\n<!doctype html>\n<html lang="en">\n<head>\n  <title>Server Error (500)</title>\n</head>\n<body>\n  <h1>Server Error (500)</h1><p></p>\n</body>\n</html>\n',
};
/** The gateway stopped waiting after 60 s; the ChatBot goes on. */
export const GATEWAY_TIMEOUT = {
  status: 500,
  contentType: 'application/json',
  body: `{"error": "Gateway error: HTTPConnectionPool(host='127.0.0.1', port=8004): Read timed out. (read timeout=60)"}`,
};
/** The ChatBot is not there, or its connection dropped before it answered: the gateway says the same for both. */
export const NO_CONNECTION = { status: 503, contentType: 'application/json', body: '{"error": "Cannot connect to service"}' };
