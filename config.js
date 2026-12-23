/**
 * Christmas Surprise Configuration
 *
 * Configure the receiving HTTPS endpoint before deploying to GitHub Pages.
 * Do NOT commit API keys, bearer tokens, passwords, or private secrets here:
 * everything in this file is publicly visible to visitors in the browser.
 */
window.CHRISTMAS_SURPRISE_CONFIG = Object.freeze({
  /**
   * HTTPS Google Apps Script Web App URL that receives consented visit records
   * via a simple HTTP POST (text/plain JSON, mode: "no-cors").
   * Example: "https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec"
   * Leave empty ("") to disable network transmission until configured.
   * Never place Google Spreadsheet IDs, API keys, or secrets here.
   */
  receivingEndpoint: "https://script.google.com/macros/s/AKfycbyieSC6jheGBgh3e7wB37Qgvx2o8FyD0lpi5pDiOUPrh5K7u2X-xEIuytNjjqjbuGZdIQ/exec",

  /**
   * Local development/testing only.
   * Keep false in production so remote payloads are strictly sent over HTTPS.
   * When true, permits http://localhost, http://127.0.0.1, or http://[::1].
   */
  allowHttpLocalhost: false,

  /**
   * Local testing helper.
   * When true AND receivingEndpoint is empty, logs the payload that would have
   * been sent to the browser console without making any network request.
   */
  debugMockMode: false,

  /**
   * Timeout in milliseconds for the browser Geolocation API request.
   * Set to 20 seconds to give mobile GPS cold starts and indoor fixes time to
   * resolve while keeping enableHighAccuracy enabled (which trades slower fixes
   * and slightly higher battery usage for tighter coordinate accuracy).
   */
  geolocationTimeoutMs: 20000,

  /**
   * Timeout in milliseconds for the HTTPS POST submission.
   */
  requestTimeoutMs: 8000,

  /**
   * Maximum allowed length for the visitor's name (after trimming).
   */
  maxNameLength: 60,

  /**
   * Sign-off line shown at the end of the personalised greeting.
   */
  senderSignOff: "Your Friend 🎅"
});
