# Christmas Surprise

A lightweight, GitHub Pages-compatible festive web app built with pure HTML, CSS, and Vanilla JavaScript. It collects a visitor's name for a personalised Christmas greeting, uses the browser's native Geolocation API prompt with transparent upfront disclosure, and includes an optional Google Apps Script + Google Sheets receiver for Stage B1.

## Project Structure

- [index.html](index.html) — Semantic markup for the name entry, location/storage disclosure, and personalised greeting views (plus inline SVG favicon).
- [styles.css](styles.css) — Festive evergreen/gold theme, twinkling fairy lights, snowfall animation, mobile-first layout, and `prefers-reduced-motion` support.
- [config.js](config.js) — Public runtime configuration (Apps Script Web App HTTPS URL, timeouts, max name length, sender sign-off). No secrets or spreadsheet IDs.
- [app.js](app.js) — Vanilla JavaScript application logic, runtime config normalization, safe DOM rendering (`textContent`), native Geolocation flow, duplicate-submission guards, and `no-cors` simple `POST` submission.
- [google-apps-script/Code.gs](google-apps-script/Code.gs) — Google Apps Script receiver (`doPost(e)`) with strict payload validation, formula-injection neutralization, concurrency locking, and refused `doGet()`.
- [google-apps-script/test_code_gs.mjs](google-apps-script/test_code_gs.mjs) — Offline Node.js unit tests for `Code.gs` using mocked Apps Script services (no deployment or network calls).

## Application Flow

1. **Welcome & Name Entry**
   - Displays `"Before revealing your Christmas surprise, what's your name?"`
   - Trims leading/trailing whitespace, rejects empty values, enforces a configurable maximum length (default `60`), and preserves special characters safely.
   - Prevents duplicate submissions by locking state and disabling the form on first valid submit.
2. **Transparent Disclosure & Native Prompt**
   - Explains clearly what is requested, what fields are collected (name, basic browser details, location status, and location fields if access succeeds), that records are sent via HTTPS to the friend's configured endpoint and stored in a private Google Sheet, and that location fields are left blank if permission is denied or acquisition fails.
   - Immediately calls `navigator.geolocation.watchPosition()` inside the submit handler so the browser shows its native permission prompt (no custom checkbox, no bypasses). It collects valid updates for up to 20 seconds, keeps the reading with the lowest `coords.accuracy`, stops early when accuracy is 100 m or better, and always calls `clearWatch()` on completion, error, or page exit.
3. **Location-Gated Outcome Handling & Retries**
   - A unique in-memory `submissionId` (UUID v4 via `crypto.randomUUID()` when available) is generated once per visitor session so retries **update the same Google Sheets row** instead of creating duplicates.
   - **Valid location obtained (`success`):** Sends one simple HTTPS `POST` (`Content-Type: text/plain;charset=UTF-8`, `mode: "no-cors"`) with `submissionId`, `locationStatus: "success"`, valid unrounded coordinates/accuracy/timestamp, and device info, then unlocks the personalised greeting.
   - **Permission denied (`permission_denied`):** Keeps the greeting hidden, sends a record with `locationStatus: "permission_denied"` and blank location fields (same `submissionId`), shows site-settings instructions and a **Retry** button.
   - **Position unavailable / timeout (`position_unavailable` / `timeout`):** Keeps the greeting hidden, sends a record with the failure status and blank location fields (same `submissionId`), shows helpful Android and iOS Location Services guidance (phrased as a possibility, not a definitive diagnosis), and provides a **Retry** button.
   - **Endpoint Empty:** Sends **zero** network requests (and logs locally only if `debugMockMode: true`).
   - **Endpoint Unreachable / Error:** Handled gracefully without exposing sensitive details; greeting still unlocks after valid location acquisition.
4. **Personalised Christmas Greeting**
   - Unlocked **only** after a valid location reading is obtained and the submission attempt is initiated, populated via `textContent` (never `innerHTML`). Outcome messages are logged via `console.log`.

## Frontend Configuration

Edit [config.js](config.js) before a future manual deployment:

```js
window.CHRISTMAS_SURPRISE_CONFIG = Object.freeze({
  receivingEndpoint: "", // Set to your Apps Script Web App HTTPS /exec URL
  allowHttpLocalhost: false, // Keep false in production
  debugMockMode: false, // Set true to inspect payload in DevTools when endpoint is empty
  geolocationTimeoutMs: 20000,
  requestTimeoutMs: 8000,
  maxNameLength: 60,
  senderSignOff: "Your Friend 🎅"
});
```

- Leave `receivingEndpoint` empty (`""`) until your receiver is ready. No network requests are sent when empty.
- Never place Google Spreadsheet IDs, API keys, bearer tokens, passwords, or private credentials in `config.js` — all static assets on GitHub Pages are public.
- Remote endpoints must use `https://`. Plain `http://` is rejected unless `allowHttpLocalhost` is `true` and the hostname is `localhost`, `127.0.0.1`, or `[::1]`.
- Invalid or out-of-range config values are automatically normalized to safe defaults at startup in [app.js](app.js).

### Geolocation Timeout & Accuracy Tradeoff

`watchPosition()` uses `enableHighAccuracy: true`, `timeout: 20000` (20 seconds), and `maximumAge: 0`, keeping the reading with the smallest `coords.accuracy` and stopping early once accuracy reaches `100` metres or better. Requesting high accuracy prioritizes GPS/precise positioning over fast cached Wi-Fi/cell estimates, which can take longer on mobile cold starts or indoors and uses slightly more battery. A 20-second acquisition window balances giving real mobile devices time to refine accuracy without leaving visitors waiting indefinitely. A valid location reading is required to unlock the personalised greeting.

## JSON Payload Schema

Constructed with a session-unique `submissionId` so retries update the same row in Google Sheets:

```json
{
  "submissionId": "11111111-2222-4333-8444-555555555555",
  "visitorName": "Rahul",
  "locationStatus": "success",
  "location": {
    "latitude": 12.9716,
    "longitude": 77.5946,
    "accuracy": 20,
    "timestamp": "2026-12-23T06:36:21.000Z"
  },
  "device": {
    "userAgent": "...",
    "platform": "...",
    "language": "en-IN",
    "screenResolution": "1920x1080",
    "timezone": "Asia/Kolkata",
    "deviceCategory": "desktop"
  },
  "timestamp": "2026-12-23T06:36:21.123Z"
}
```

When location acquisition fails, `locationStatus` is one of `"permission_denied"`, `"position_unavailable"`, `"timeout"`, or `"unknown_error"`, and all four fields inside `location` are `null` (stored as blank cells in Google Sheets).

> These values are illustrative. If a browser supplies an invalid/non-finite fix timestamp on a successful reading, `location.timestamp` is sent as `null`.

## Stage B1: Google Sheets Setup

1. Create a new Google Sheet in your Google Drive (for example, `Christmas Surprise Submissions`).
2. Keep sharing strictly set to **Restricted** (only your account — **never** set to "Anyone with the link").
3. Copy the Spreadsheet ID from the sheet URL:
   `https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`
4. The script writes to a tab named `Submissions` (auto-created with a bold header row on the first valid submission) with these 14 columns:
   1. Submission ID
   2. Server Received Timestamp
   3. Visitor Name
   4. Location Status
   5. Latitude
   6. Longitude
   7. Location Accuracy (m)
   8. Client Location Timestamp
   9. User Agent
   10. Platform
   11. Language
   12. Screen Resolution
   13. Timezone
   14. Device Category

   > **Upgrading from the earlier 12-column sheet:** Archive or rename the old `Submissions` tab before redeploying so the new `Submissions` tab starts with the 14-column header row.

   Retries carrying the same `Submission ID` update the existing row instead of appending a duplicate. Once a row reaches `locationStatus = "success"`, a late failure for the same `Submission ID` is ignored (`preserved_success`).

## Stage B1: Google Apps Script Setup

1. Open [script.google.com](https://script.google.com/) and create a new Apps Script project (or open **Extensions → Apps Script** from your private Google Sheet).
2. Replace the default editor code with the full contents of [google-apps-script/Code.gs](google-apps-script/Code.gs).
3. Configure your Spreadsheet ID in **one** of these ways:
   - **Recommended:** Open **Project Settings → Script Properties**, add property `SPREADSHEET_ID` with your Spreadsheet ID.
   - **Alternative:** Replace `"REPLACE_WITH_YOUR_SPREADSHEET_ID"` in `CONFIG.SPREADSHEET_ID` inside `Code.gs`.
4. Confirm you did **not** copy the Spreadsheet ID into `config.js` or any frontend file.

### Later Manual Deployment (Do Not Deploy Until Ready)

1. In Apps Script, click **Deploy → New deployment**.
2. Choose **Web app** as the deployment type.
3. Set:
   - **Execute as:** `Me` (your Google account, so only the script writes to your private Sheet)
   - **Who has access:** `Anyone` (required so unauthenticated visitors on GitHub Pages can POST without Google sign-in)
4. Click **Deploy**, authorize the requested Spreadsheet scope, and copy the resulting Web App URL:
   `https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec`
5. Paste that URL into `receivingEndpoint` in [config.js](config.js) (keeping `allowHttpLocalhost: false`).
6. Test with a synthetic/non-personal entry and verify a new row appears in the `Submissions` tab (and check **Executions** in Apps Script if it does not).
7. When ready to publish GitHub Pages: push this folder to your GitHub repo and enable **Settings → Pages → Deploy from a branch** (`main` / `/ (root)`).

## Known Limitations of `no-cors` Submission & Delivery Confirmation

Google Apps Script Web Apps do not allow custom CORS headers on preflight `OPTIONS` requests, so the frontend sends a **simple request**:

- `method: "POST"`
- `Content-Type: text/plain;charset=UTF-8` (CORS-safelisted header; avoids `OPTIONS` preflight)
- `mode: "no-cors"`
- `credentials: "omit"`

Tradeoffs to understand:
- **Opaque response:** In `no-cors` mode, the browser returns an opaque response (`response.type === "opaque"`, `status === 0`, `ok === false`). Frontend JavaScript **cannot** read the HTTP status code or JSON body (`{ ok: true/false, code }`).
- **Submission attempt vs. confirmed storage:** When `fetch()` resolves with an opaque response, it only confirms the browser attempted to transmit the request — **not** that Apps Script accepted, validated, or saved the row. The frontend logs this limitation via `console.log` (it does not display the old neutral storage notice in the greeting UI).
- **Monitoring:** Check the `Submissions` tab and Apps Script **Executions** log during testing to confirm rows are actually saved and inspect safe rejection codes (e.g. `malformed_json`, `invalid_latitude`, `config_error`).

## Privacy, Access Control & Abuse Considerations

- **Why the Sheet must stay private:** With `Execute as: Me` and `Who has access: Anyone`, the Apps Script acts as a write-only gatekeeper. `doGet()` is intentionally refused (`method_not_allowed`), and the Sheet itself stays **Restricted** so visitors can never list, read, or export other participants' data.
- **Frontend scope:** Browser permission only authorizes the disclosed location and basic browser metadata collected after the visitor sees the notice. No cookies, IP lookup APIs, analytics, canvas/WebGL fingerprinting, or third-party trackers are used.
- **Public endpoint abuse risk:** Because a GitHub Pages site is static and the Web App URL must be accessible to `Anyone`, anyone who extracts the URL from `config.js` can send automated `POST` requests directly to it.
- **Practical abuse-prevention limits in Apps Script:** `Code.gs` validates schema, ranges, content types, body size (`4096` chars), allowed keys, and formula-injection prefixes (`CWE-1236`), and uses `LockService` to prevent concurrent row overwrites. However, Apps Script cannot reliably enforce IP-based rate limiting, origin authentication (headers can be spoofed outside browsers), or CAPTCHAs on a public `no-cors` endpoint. Only share the link with intended friends, rotate/disable the deployment after the holiday experiment, and check for unexpected rows.
- **Data retention & deletion:** Decide a short retention period (for example, deleting the `Submissions` rows or trashing the Sheet after Christmas / once you finish reviewing responses), disable the Apps Script deployment (**Deploy → Manage deployments → Archive**), and inform participants if you choose to retain any data longer.

## Public IP Address Notes

The frontend intentionally does **not** query third-party IP lookup APIs. When communicating with a custom server directly, the server observes the connecting IP from the TCP/HTTP socket (behind reverse proxies/CDNs via trusted `Forwarded` / `X-Forwarded-For` / `CF-Connecting-IP` headers, and obscured by VPNs/CGNAT). Google Apps Script `doPost(e)` does **not** expose the caller's IP address to script code, and no IP address is collected or stored by `Code.gs`.

## Browser APIs & Networking Concepts Used

- **Geolocation API (`navigator.geolocation.watchPosition` / `clearWatch`)** — Collects successive readings via the browser's native permission prompt for up to 20 seconds, selects the lowest-accuracy-radius valid fix (stopping early at `<= 100 m`), and always clears the watcher (requires HTTPS or `http://localhost`).
- **Fetch API + `AbortController` + `no-cors`** — Asynchronous `text/plain` simple `POST` with request timeout, `credentials: "omit"`, and explicit opaque-response handling.
- **Safe DOM APIs (`textContent`, `createDocumentFragment`, `createElement`)** — Prevents XSS/HTML injection when rendering visitor names containing special characters or markup.
- **Browser Metadata APIs** — `navigator.userAgent`, `navigator.userAgentData?.platform` / `navigator.platform`, `navigator.language`, `window.screen`, and `Intl.DateTimeFormat().resolvedOptions().timeZone` (strictly limited to the disclosed scope).
- **Zero External Third-Party Assets** — System font stack, inline decorative SVG, and inline data-URI SVG favicon mean no unexpected requests to CDNs, font hosts, analytics providers, or `/favicon.ico`.

## Testing Instructions (Offline, Zero Real Submissions)

1. **Apps Script backend validation tests:**
   ```bash
   node google-apps-script/test_code_gs.mjs
   ```
   Verifies valid payloads, 14-column row structure (matching `Code.gs`: Submission ID, Server Received Timestamp, Visitor Name, Location Status, Latitude, Longitude, Location Accuracy (m), Client Location Timestamp, User Agent, Platform, Language, Screen Resolution, Timezone, Device Category), `submissionId` upsert, schema mismatch protection, plain-text formatting, formula-injection neutralization, rejected invalid names/coordinates/categories/extra fields/malformed JSON/impossible dates, refused `doGet()`, placeholder ID handling, and PII-free error logs.
2. **Local frontend preview:**
   Serve this directory locally (e.g., `npx serve .` or Python's `http.server`) and open `http://localhost:<port>` with `receivingEndpoint: ""` and `debugMockMode: true` to inspect the payload safely in DevTools Console without sending any network request.
3. **Manual browser checks:**
   - Empty / whitespace-only / >60-char name rejected with zero prompts and zero requests.
   - Special characters (`<script>alert(1)</script> & "O'Brien" 🎄`) rendered literally and safely.
   - Permission granted with empty endpoint — zero network requests, local mock payload logged (if `debugMockMode: true`).
   - Permission denied / timeout / unavailable — greeting remains locked, a failure submission with blank location fields is attempted (when an endpoint is configured), and the Retry panel is shown with troubleshooting steps.
   - Mobile and desktop viewports — card, disclosure text, lights, and snowfall stay responsive.
