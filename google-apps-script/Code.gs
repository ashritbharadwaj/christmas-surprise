/**
 * Christmas Surprise — Google Apps Script Receiver (Location-Gated Upsert)
 *
 * Stores consented participant submissions in a PRIVATE Google Sheet.
 * Supports upserting by submissionId so retries update the same row instead
 * of creating duplicate rows.
 *
 * Setup / Redeployment Notes:
 * 1. Keep your Google Sheet sharing set to "Restricted" (only you can access it).
 * 2. Configure SPREADSHEET_ID in Project Settings -> Script Properties
 *    (or replace CONFIG.SPREADSHEET_ID below). Do NOT put it in frontend code.
 * 3. If upgrading from the earlier 12-column sheet, archive or rename the old
 *    "Submissions" tab so this script writes a fresh 14-column header row.
 * 4. After updating Code.gs, create a NEW Web App version in Apps Script
 *    (Deploy -> Manage deployments -> Edit -> New version -> Deploy).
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

const ALLOWED_LOCATION_STATUSES = Object.freeze([
  "success",
  "permission_denied",
  "position_unavailable",
  "timeout",
  "unknown_error"
]);

const HEADER_ROW = Object.freeze([
  "Submission ID",
  "Server Received Timestamp",
  "Visitor Name",
  "Location Status",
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

// 1-indexed column positions matching HEADER_ROW:
// 1. Submission ID (text)
// 2. Server Received Timestamp (text)
// 3. Visitor Name (text)
// 4. Location Status (text)
// 5. Latitude (number or blank)
// 6. Longitude (number or blank)
// 7. Location Accuracy (number or blank)
// 8. Client Location Timestamp (text)
// 9. User Agent (text)
// 10. Platform (text)
// 11. Language (text)
// 12. Screen Resolution (text)
// 13. Timezone (text)
// 14. Device Category (text)
const ROW_NUMBER_FORMATS = Object.freeze([
  "@",
  "@",
  "@",
  "@",
  "General",
  "General",
  "General",
  "@",
  "@",
  "@",
  "@",
  "@",
  "@",
  "@"
]);

const OLD_HEADER_ROW_12 = Object.freeze([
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

const SUBMISSION_ID_COL = 1;
const LOCATION_STATUS_COL = 4;

const ALLOWED_TOP_KEYS = Object.freeze([
  "submissionId",
  "visitorName",
  "locationStatus",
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

const SUBMISSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{15,63}$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const SCREEN_RES_PATTERN = /^\d{1,5}x\d{1,5}$/;
const ISO_DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|([+-])(\d{2}):(\d{2}))$/;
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
 * Handles participant submissions sent via HTTP POST.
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

    const result = upsertSubmissionRow_(spreadsheetId, validation.data);
    if (!result.ok) {
      logSafeError_(result.code);
      return buildJsonResponse_({ ok: false, code: result.code });
    }
    return buildJsonResponse_({ ok: true, code: result.code });
  } catch (err) {
    // Log only the generic error type/name — never names, coordinates, IDs, or payloads.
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

function isBlankOrNull_(value) {
  return value === null || value === undefined || value === "";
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
  if (value === null || value === "") {
    return allowNull ? { ok: true, value: "" } : { ok: false };
  }

  if (typeof value !== "string") {
    return { ok: false };
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > CONFIG.MAX_TIMESTAMP_LENGTH) {
    return { ok: false };
  }

  const match = ISO_DATE_PATTERN.exec(trimmed);
  if (!match) {
    return { ok: false };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false };
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return { ok: false };
  }

  // Validate timezone offset bounds independently when present.
  if (match[7] !== "Z") {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (offsetHour > 23 || offsetMinute > 59) {
      return { ok: false };
    }
  }

  // Reject impossible calendar dates (e.g. 2026-02-31, 2026-02-29) regardless of timezone offset.
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() + 1 !== month ||
    calendarCheck.getUTCDate() !== day
  ) {
    return { ok: false };
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) {
    return { ok: false };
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

  const submissionId =
    typeof payload.submissionId === "string" ? payload.submissionId.trim() : "";
  if (!SUBMISSION_ID_PATTERN.test(submissionId)) {
    return { ok: false, code: "invalid_submission_id" };
  }

  const visitorName = validateTextField_(payload.visitorName, CONFIG.MAX_NAME_LENGTH);
  if (!visitorName) {
    return { ok: false, code: "invalid_visitor_name" };
  }

  const locationStatus =
    typeof payload.locationStatus === "string" ? payload.locationStatus.trim() : "";
  if (ALLOWED_LOCATION_STATUSES.indexOf(locationStatus) === -1) {
    return { ok: false, code: "invalid_location_status" };
  }

  let latitude = "";
  let longitude = "";
  let accuracy = "";
  let clientLocationTimestamp = "";

  if (locationStatus === "success") {
    if (!isPlainObject_(payload.location) || !hasOnlyAllowedKeys_(payload.location, ALLOWED_LOCATION_KEYS)) {
      return { ok: false, code: "invalid_location" };
    }

    if (!isFiniteNumberInRange_(payload.location.latitude, -90, 90)) {
      return { ok: false, code: "invalid_latitude" };
    }
    if (!isFiniteNumberInRange_(payload.location.longitude, -180, 180)) {
      return { ok: false, code: "invalid_longitude" };
    }
    if (!isFiniteNumberInRange_(payload.location.accuracy, 0, CONFIG.MAX_ACCURACY_METERS)) {
      return { ok: false, code: "invalid_accuracy" };
    }

    const locationTimestamp = validateIsoTimestamp_(payload.location.timestamp, true);
    if (!locationTimestamp.ok) {
      return { ok: false, code: "invalid_location_timestamp" };
    }

    latitude = payload.location.latitude;
    longitude = payload.location.longitude;
    accuracy = payload.location.accuracy;
    clientLocationTimestamp = sanitizeForSheet_(locationTimestamp.value);
  } else if (payload.location !== null && payload.location !== undefined) {
    if (!isPlainObject_(payload.location) || !hasOnlyAllowedKeys_(payload.location, ALLOWED_LOCATION_KEYS)) {
      return { ok: false, code: "invalid_location" };
    }

    if (
      !isBlankOrNull_(payload.location.latitude) ||
      !isBlankOrNull_(payload.location.longitude) ||
      !isBlankOrNull_(payload.location.accuracy) ||
      !isBlankOrNull_(payload.location.timestamp)
    ) {
      return { ok: false, code: "unexpected_location_data" };
    }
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
      submissionId: sanitizeForSheet_(submissionId),
      visitorName: sanitizeForSheet_(visitorName),
      locationStatus: sanitizeForSheet_(locationStatus),
      latitude: latitude,
      longitude: longitude,
      accuracy: accuracy,
      clientLocationTimestamp: clientLocationTimestamp,
      userAgent: sanitizeForSheet_(userAgent),
      platform: sanitizeForSheet_(platform),
      language: sanitizeForSheet_(language),
      screenResolution: sanitizeForSheet_(screenResolution),
      timezone: sanitizeForSheet_(timezone),
      deviceCategory: sanitizeForSheet_(deviceCategory)
    }
  };
}

function findExistingRowBySubmissionId_(sheet, submissionId) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return -1;
  }

  const idValues = sheet.getRange(2, SUBMISSION_ID_COL, lastRow - 1, 1).getValues();
  for (let i = 0; i < idValues.length; i += 1) {
    if (String(idValues[i][0] || "").trim() === submissionId) {
      return i + 2;
    }
  }

  return -1;
}

function trimTrailingEmptyCells_(row) {
  let end = row.length;
  while (end > 0 && String(row[end - 1] === undefined || row[end - 1] === null ? "" : row[end - 1]).trim() === "") {
    end -= 1;
  }
  return row.slice(0, end);
}

function headersMatch_(actualRow, expectedRow) {
  const normalized = trimTrailingEmptyCells_(actualRow);
  if (normalized.length !== expectedRow.length) {
    return false;
  }

  for (let i = 0; i < expectedRow.length; i += 1) {
    if (String(normalized[i] === undefined || normalized[i] === null ? "" : normalized[i]).trim() !== expectedRow[i]) {
      return false;
    }
  }

  return true;
}

function validateSheetSchema_(sheet) {
  const lastCol =
    typeof sheet.getLastColumn === "function"
      ? Math.max(HEADER_ROW.length, sheet.getLastColumn())
      : HEADER_ROW.length;
  const headerValues = sheet.getRange(1, 1, 1, lastCol).getValues()[0] || [];

  if (headersMatch_(headerValues, HEADER_ROW)) {
    return { ok: true };
  }

  if (headersMatch_(headerValues, OLD_HEADER_ROW_12)) {
    return { ok: false, code: "schema_mismatch_legacy_12_col" };
  }

  return { ok: false, code: "schema_mismatch" };
}

function upsertSubmissionRow_(spreadsheetId, data) {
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
    } else {
      const schemaCheck = validateSheetSchema_(sheet);
      if (!schemaCheck.ok) {
        return schemaCheck;
      }
    }

    const existingRow = findExistingRowBySubmissionId_(sheet, data.submissionId);
    if (existingRow !== -1) {
      // Never downgrade an already-recorded successful location row with a late failure.
      const existingStatus = String(
        sheet.getRange(existingRow, LOCATION_STATUS_COL, 1, 1).getValues()[0][0] || ""
      ).trim();
      if (existingStatus === "success" && data.locationStatus !== "success") {
        return { ok: true, code: "preserved_success" };
      }
    }

    const receivedAt = new Date().toISOString();
    const row = [
      data.submissionId,
      receivedAt,
      data.visitorName,
      data.locationStatus,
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

    const targetRow = existingRow !== -1 ? existingRow : sheet.getLastRow() + 1;
    const range = sheet.getRange(targetRow, 1, 1, row.length);
    range.setNumberFormats([ROW_NUMBER_FORMATS]);
    range.setValues([row]);

    return { ok: true, code: existingRow !== -1 ? "updated" : "stored" };
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}
