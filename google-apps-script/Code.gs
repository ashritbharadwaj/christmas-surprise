/**
 * Christmas Surprise — Google Apps Script Receiver (Stage B1)
 *
 * Stores consented participant submissions in a PRIVATE Google Sheet.
 *
 * Setup (do NOT deploy until you have reviewed everything):
 * 1. Create a new private Google Sheet in your Google Drive.
 *    Keep sharing set to "Restricted" (only you can access it).
 * 2. Copy the Spreadsheet ID from the sheet URL:
 *    https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit
 * 3. Either:
 *    - Preferred: In Apps Script -> Project Settings -> Script Properties, add
 *      SPREADSHEET_ID = <your spreadsheet id>
 *    - Or replace the placeholder in CONFIG.SPREADSHEET_ID below.
 * 4. Do NOT put the Spreadsheet ID or any credentials in frontend code.
 */

const CONFIG = Object.freeze({
  SPREADSHEET_ID: "REPLACE_WITH_YOUR_SPREADSHEET_ID",
  SHEET_NAME: "Submissions",
  MAX_BODY_CHARS: 4096,
  MAX_NAME_LENGTH: 60,
  MAX_USER_AGENT_LENGTH: 512,
  MAX_PLATFORM_LENGTH: 128,
  MAX_LANGUAGE_LENGTH: 64,
  MAX_TIMEZONE_LENGTH: 100,
  MAX_TIMESTAMP_LENGTH: 40,
  MAX_ACCURACY_METERS: 1000000,
  LOCK_WAIT_MS: 10000
});

const ALLOWED_DEVICE_CATEGORIES = Object.freeze([
  "mobile",
  "tablet",
  "desktop"
]);

const HEADER_ROW = Object.freeze([
  "Server Received Timestamp",
  "Visitor Name",
  "Latitude",
  "Longitude",
  "Location Accuracy (m)",
  "Client Location Timestamp",
  "User Agent",
  "Platform",
  "Language",
  "Screen Resolution",
  "Timezone",
  "Device Category"
]);

// Columns that contain text (stored strictly as plain text "@").
// 1-indexed positions matching HEADER_ROW: 1,2,6,7,8,9,10,11,12
const TEXT_COLUMN_FORMATS = Object.freeze([
  "@",      // 1. Server Received Timestamp
  "@",      // 2. Visitor Name
  "General",// 3. Latitude (number)
  "General",// 4. Longitude (number)
  "General",// 5. Location Accuracy (number)
  "@",      // 6. Client Location Timestamp
  "@",      // 7. User Agent
  "@",      // 8. Platform
  "@",      // 9. Language
  "@",      // 10. Screen Resolution
  "@",      // 11. Timezone
  "@"       // 12. Device Category
]);

const ALLOWED_TOP_KEYS = Object.freeze([
  "visitorName",
  "location",
  "device",
  "timestamp"
]);

const ALLOWED_LOCATION_KEYS = Object.freeze([
  "latitude",
  "longitude",
  "accuracy",
  "timestamp"
]);

const ALLOWED_DEVICE_KEYS = Object.freeze([
  "userAgent",
  "platform",
  "language",
  "screenResolution",
  "timezone",
  "deviceCategory"
]);

const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const SCREEN_RES_PATTERN = /^\d{1,5}x\d{1,5}$/;
const ISO_DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const FORMULA_TRIGGER_PATTERN = /^[\s]*[=+\-@\t\r\n]/;

/**
 * Intentionally refuse GET requests so spreadsheet contents are never exposed.
 */
function doGet() {
  return buildJsonResponse_({
    ok: false,
    code: "method_not_allowed"
  });
}

/**
 * Handles consented participant submissions sent via HTTP POST.
 * Expects a JSON string body, typically sent with Content-Type: text/plain;charset=UTF-8.
 */
function doPost(e) {
  try {
    const rawBody = extractAndCheckBody_(e);
    if (!rawBody.ok) {
      logSafeError_(rawBody.code);
      return buildJsonResponse_({ ok: false, code: rawBody.code });
    }

    let parsed;
    try {
      parsed = JSON.parse(rawBody.text);
    } catch (_err) {
      logSafeError_("malformed_json");
      return buildJsonResponse_({ ok: false, code: "malformed_json" });
    }

    const validation = validatePayload_(parsed);
    if (!validation.ok) {
      logSafeError_(validation.code);
      return buildJsonResponse_({ ok: false, code: validation.code });
    }

    const spreadsheetId = getSpreadsheetId_();
    if (!spreadsheetId) {
      logSafeError_("config_error");
      return buildJsonResponse_({ ok: false, code: "config_error" });
    }

    appendSubmissionRow_(spreadsheetId, validation.data);
    return buildJsonResponse_({ ok: true, code: "stored" });
  } catch (err) {
    // Log only the generic error type/name — never names, coordinates, or payloads.
    const errorName = err && typeof err.name === "string" ? err.name : "Error";
    logSafeError_("storage_error_" + errorName);
    return buildJsonResponse_({ ok: false, code: "storage_error" });
  }
}

function buildJsonResponse_(body) {
  return ContentService
    .createTextOutput(JSON.stringify(body))
    .setMimeType(ContentService.MimeType.JSON);
}

function logSafeError_(code) {
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn("[Christmas Surprise] Rejected/failed request: " + code);
  }
}

function getSpreadsheetId_() {
  try {
    if (typeof PropertiesService !== "undefined" && PropertiesService.getScriptProperties) {
      const propId = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
      if (typeof propId === "string" && propId.trim() && propId.trim() !== "REPLACE_WITH_YOUR_SPREADSHEET_ID") {
        return propId.trim();
      }
    }
  } catch (_err) {
    // Fall back to CONFIG.SPREADSHEET_ID below.
  }

  const configured = typeof CONFIG.SPREADSHEET_ID === "string" ? CONFIG.SPREADSHEET_ID.trim() : "";
  if (!configured || configured === "REPLACE_WITH_YOUR_SPREADSHEET_ID") {
    return "";
  }

  return configured;
}

function extractAndCheckBody_(e) {
  if (!e || !e.postData || typeof e.postData !== "object") {
    return { ok: false, code: "missing_body" };
  }

  const rawType = typeof e.postData.type === "string" ? e.postData.type.toLowerCase().trim() : "";
  if (
    rawType &&
    rawType.indexOf("text/plain") !== 0 &&
    rawType.indexOf("application/json") !== 0
  ) {
    return { ok: false, code: "unsupported_content_type" };
  }

  const text = e.postData.contents;
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, code: "empty_body" };
  }

  if (text.length > CONFIG.MAX_BODY_CHARS) {
    return { ok: false, code: "payload_too_large" };
  }

  return { ok: true, text: text };
}

function isPlainObject_(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOnlyAllowedKeys_(obj, allowedKeys) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (allowedKeys.indexOf(keys[i]) === -1) {
      return false;
    }
  }
  return true;
}

function isFiniteNumberInRange_(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function validateTextField_(value, maxLength) {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) {
    return null;
  }

  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    return null;
  }

  return trimmed;
}

function validateIsoTimestamp_(value, allowNull) {
  if (value === null) {
    return allowNull ? { ok: true, value: "" } : { ok: false };
  }

  if (typeof value !== "string") {
    return { ok: false };
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > CONFIG.MAX_TIMESTAMP_LENGTH) {
    return { ok: false };
  }

  if (!ISO_DATE_PATTERN.test(trimmed)) {
    return { ok: false };
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) {
    return { ok: false };
  }

  // Reject impossible calendar dates (e.g. 2026-02-31T00:00:00.000Z) that V8 rolls over.
  if (trimmed.slice(-1) === "Z") {
    const d = new Date(parsedMs);
    const expectedDate =
      d.getUTCFullYear() +
      "-" +
      String(d.getUTCMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getUTCDate()).padStart(2, "0");
    if (trimmed.slice(0, 10) !== expectedDate) {
      return { ok: false };
    }
  }

  return { ok: true, value: trimmed };
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) for user-controlled text.
 * Any value starting with =, +, -, @, tab, CR, or LF (even after leading spaces)
 * is prefixed with a single apostrophe so Sheets/CSV exports treat it as text.
 */
function sanitizeForSheet_(text) {
  if (typeof text !== "string") {
    return "";
  }

  if (FORMULA_TRIGGER_PATTERN.test(text)) {
    return "'" + text;
  }

  return text;
}

function validatePayload_(payload) {
  if (!isPlainObject_(payload)) {
    return { ok: false, code: "invalid_payload" };
  }

  if (!hasOnlyAllowedKeys_(payload, ALLOWED_TOP_KEYS)) {
    return { ok: false, code: "unexpected_fields" };
  }

  const visitorName = validateTextField_(payload.visitorName, CONFIG.MAX_NAME_LENGTH);
  if (!visitorName) {
    return { ok: false, code: "invalid_visitor_name" };
  }

  if (!isPlainObject_(payload.location) || !hasOnlyAllowedKeys_(payload.location, ALLOWED_LOCATION_KEYS)) {
    return { ok: false, code: "invalid_location" };
  }

  const latitude = payload.location.latitude;
  const longitude = payload.location.longitude;
  const accuracy = payload.location.accuracy;

  if (!isFiniteNumberInRange_(latitude, -90, 90)) {
    return { ok: false, code: "invalid_latitude" };
  }
  if (!isFiniteNumberInRange_(longitude, -180, 180)) {
    return { ok: false, code: "invalid_longitude" };
  }
  if (!isFiniteNumberInRange_(accuracy, 0, CONFIG.MAX_ACCURACY_METERS)) {
    return { ok: false, code: "invalid_accuracy" };
  }

  const locationTimestamp = validateIsoTimestamp_(payload.location.timestamp, true);
  if (!locationTimestamp.ok) {
    return { ok: false, code: "invalid_location_timestamp" };
  }

  const clientTimestamp = validateIsoTimestamp_(payload.timestamp, false);
  if (!clientTimestamp.ok) {
    return { ok: false, code: "invalid_timestamp" };
  }

  if (!isPlainObject_(payload.device) || !hasOnlyAllowedKeys_(payload.device, ALLOWED_DEVICE_KEYS)) {
    return { ok: false, code: "invalid_device" };
  }

  const userAgent = validateTextField_(payload.device.userAgent, CONFIG.MAX_USER_AGENT_LENGTH);
  const platform = validateTextField_(payload.device.platform, CONFIG.MAX_PLATFORM_LENGTH);
  const language = validateTextField_(payload.device.language, CONFIG.MAX_LANGUAGE_LENGTH);
  const timezone = validateTextField_(payload.device.timezone, CONFIG.MAX_TIMEZONE_LENGTH);
  const screenResolution =
    typeof payload.device.screenResolution === "string"
      ? payload.device.screenResolution.trim()
      : "";
  const deviceCategory =
    typeof payload.device.deviceCategory === "string"
      ? payload.device.deviceCategory.trim()
      : "";

  if (!userAgent || !platform || !language || !timezone) {
    return { ok: false, code: "invalid_device_fields" };
  }

  if (!SCREEN_RES_PATTERN.test(screenResolution)) {
    return { ok: false, code: "invalid_screen_resolution" };
  }

  if (ALLOWED_DEVICE_CATEGORIES.indexOf(deviceCategory) === -1) {
    return { ok: false, code: "invalid_device_category" };
  }

  return {
    ok: true,
    data: {
      visitorName: sanitizeForSheet_(visitorName),
      latitude: latitude,
      longitude: longitude,
      accuracy: accuracy,
      clientLocationTimestamp: sanitizeForSheet_(locationTimestamp.value),
      userAgent: sanitizeForSheet_(userAgent),
      platform: sanitizeForSheet_(platform),
      language: sanitizeForSheet_(language),
      screenResolution: sanitizeForSheet_(screenResolution),
      timezone: sanitizeForSheet_(timezone),
      deviceCategory: sanitizeForSheet_(deviceCategory)
    }
  };
}

function appendSubmissionRow_(spreadsheetId, data) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;

  try {
    lock.waitLock(CONFIG.LOCK_WAIT_MS);
    lockAcquired = true;

    const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    let sheet = spreadsheet.getSheetByName(CONFIG.SHEET_NAME);
    if (!sheet) {
      sheet = spreadsheet.insertSheet(CONFIG.SHEET_NAME);
    }

    if (sheet.getLastRow() === 0) {
      const headerRange = sheet.getRange(1, 1, 1, HEADER_ROW.length);
      headerRange.setValues([HEADER_ROW]);
      headerRange.setFontWeight("bold");
    }

    const receivedAt = new Date().toISOString();
    const row = [
      receivedAt,
      data.visitorName,
      data.latitude,
      data.longitude,
      data.accuracy,
      data.clientLocationTimestamp,
      data.userAgent,
      data.platform,
      data.language,
      data.screenResolution,
      data.timezone,
      data.deviceCategory
    ];

    const targetRow = sheet.getLastRow() + 1;
    const range = sheet.getRange(targetRow, 1, 1, row.length);
    range.setNumberFormats([TEXT_COLUMN_FORMATS]);
    range.setValues([row]);
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}
