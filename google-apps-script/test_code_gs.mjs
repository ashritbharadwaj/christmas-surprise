/**
 * Local unit tests for google-apps-script/Code.gs.
 * Runs completely offline using Node.js built-ins and mocked Apps Script globals.
 * No deployment and no real network requests are performed.
 *
 * Run:
 *   node google-apps-script/test_code_gs.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const codeGsPath = path.join(__dirname, "Code.gs");
const codeGsSource = fs.readFileSync(codeGsPath, "utf8");

function createGasHarness({
  spreadsheetId = "1MOCK_SPREADSHEET_ID_FOR_LOCAL_TESTING",
  throwOnOpen = false,
  throwOnWaitLock = false,
  usePlaceholderId = false
} = {}) {
  const rows = [];
  const numberFormatsByRow = new Map();
  const warnings = [];
  let lockAcquired = 0;
  let lockReleased = 0;
  let spreadsheetOpened = 0;

  const sheetMock = {
    getLastRow: () => rows.length,
    getRange: (startRow, _startCol, numRows, numCols) => ({
      setValues: (values) => {
        for (let r = 0; r < numRows; r += 1) {
          assert.equal(values[r].length, numCols);
          rows[startRow - 1 + r] = values[r];
        }
      },
      setFontWeight: () => {},
      setNumberFormats: (formats) => {
        for (let r = 0; r < numRows; r += 1) {
          numberFormatsByRow.set(startRow + r, formats[r]);
        }
      }
    })
  };

  let existingSheet = null;
  const spreadsheetMock = {
    getSheetByName: (name) => (name === "Submissions" ? existingSheet : null),
    insertSheet: (name) => {
      assert.equal(name, "Submissions");
      existingSheet = sheetMock;
      return existingSheet;
    }
  };

  const sandbox = {
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    RegExp,
    console: {
      warn: (...args) => warnings.push(args.join(" ")),
      error: (...args) => warnings.push(args.join(" "))
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => {
          if (key === "SPREADSHEET_ID" && !usePlaceholderId) {
            return spreadsheetId;
          }
          return null;
        }
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {
          if (throwOnWaitLock) {
            throw new Error("Lock timeout");
          }
          lockAcquired += 1;
        },
        releaseLock: () => {
          lockReleased += 1;
        }
      })
    },
    SpreadsheetApp: {
      openById: (id) => {
        spreadsheetOpened += 1;
        if (throwOnOpen) {
          throw new Error("Simulated Sheets failure");
        }
        assert.equal(id, spreadsheetId);
        return spreadsheetMock;
      }
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (text) => {
        const out = {
          _isTextOutput: true,
          text,
          mimeType: null,
          getContent() {
            return this.text;
          },
          getMimeType() {
            return this.mimeType;
          },
          setMimeType(type) {
            this.mimeType = type;
            return this;
          }
        };
        return out;
      }
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(codeGsSource, sandbox);

  function assertValidTextOutput(res) {
    assert.ok(res && typeof res === "object", "Handler must return an object");
    assert.equal(res._isTextOutput, true, "Handler must return ContentService TextOutput");
    assert.equal(typeof res.getContent, "function", "TextOutput must implement getContent()");
    assert.equal(res.getMimeType(), "application/json", "TextOutput MIME type must be JSON");
    return JSON.parse(res.getContent());
  }

  function invokePost(body, contentType = "text/plain;charset=UTF-8") {
    const e = {
      postData: {
        type: contentType,
        contents: typeof body === "string" ? body : JSON.stringify(body)
      }
    };
    return assertValidTextOutput(sandbox.doPost(e));
  }

  function invokeRawPost(e) {
    return assertValidTextOutput(sandbox.doPost(e));
  }

  function invokeGet() {
    return assertValidTextOutput(sandbox.doGet());
  }

  return {
    rows,
    numberFormatsByRow,
    warnings,
    get lockAcquired() { return lockAcquired; },
    get lockReleased() { return lockReleased; },
    get spreadsheetOpened() { return spreadsheetOpened; },
    invokePost,
    invokeRawPost,
    invokeGet
  };
}

function makeValidPayload(overrides = {}) {
  const base = {
    visitorName: "Test Visitor",
    location: {
      latitude: 12.9716,
      longitude: 77.5946,
      accuracy: 25,
      timestamp: "2026-12-23T06:36:21.000Z"
    },
    device: {
      userAgent: "Mozilla/5.0 (Test Browser)",
      platform: "Win32",
      language: "en-IN",
      screenResolution: "1920x1080",
      timezone: "Asia/Kolkata",
      deviceCategory: "desktop"
    },
    timestamp: "2026-12-23T06:36:21.500Z"
  };

  return {
    ...base,
    ...overrides,
    location: { ...base.location, ...(overrides.location || {}) },
    device: { ...base.device, ...(overrides.device || {}) }
  };
}

// 1. Valid payload accepted (text/plain;charset=UTF-8) + header + second row append
{
  const h = createGasHarness();
  const res1 = h.invokePost(makeValidPayload());
  assert.deepEqual(res1, { ok: true, code: "stored" });
  assert.equal(h.rows.length, 2, "Should contain header row + 1 data row");
  assert.equal(h.rows[0].length, 12, "Header must have 12 columns");
  assert.equal(h.rows[0][0], "Server Received Timestamp");
  assert.equal(h.rows[0][1], "Visitor Name");
  assert.equal(h.rows[0][11], "Device Category");
  assert.equal(h.rows[1][1], "Test Visitor");
  assert.equal(h.rows[1][2], 12.9716);
  assert.equal(h.rows[1][3], 77.5946);
  assert.equal(h.rows[1][4], 25);
  assert.equal(h.rows[1][5], "2026-12-23T06:36:21.000Z");
  assert.equal(h.rows[1][11], "desktop");
  assert.equal(h.numberFormatsByRow.get(2)[1], "@", "Visitor name cell must be plain text");
  assert.equal(h.numberFormatsByRow.get(2)[6], "@", "User agent cell must be plain text");
  assert.equal(h.lockAcquired, 1);
  assert.equal(h.lockReleased, 1);

  // Second valid submission with null client location timestamp
  const res2 = h.invokePost(
    makeValidPayload({
      visitorName: "Second Tester",
      location: { timestamp: null },
      device: { deviceCategory: "mobile", screenResolution: "390x844" }
    })
  );
  assert.deepEqual(res2, { ok: true, code: "stored" });
  assert.equal(h.rows.length, 3);
  assert.equal(h.rows[2][1], "Second Tester");
  assert.equal(h.rows[2][5], "");
  assert.equal(h.rows[2][11], "mobile");
  console.log("PASS: Valid payloads accepted, 12 columns stored, plain-text format set, lock released");
}

// 2. Invalid coordinates rejected
{
  const h = createGasHarness();
  const badLocations = [
    { latitude: 91 },
    { latitude: -91 },
    { latitude: "12.97" },
    { longitude: 181 },
    { longitude: -181 },
    { accuracy: -1 },
    { accuracy: 2000000 },
    { timestamp: "not-a-date" }
  ];

  for (const locOverride of badLocations) {
    const res = h.invokePost(makeValidPayload({ location: locOverride }));
    assert.equal(res.ok, false, `Expected rejection for ${JSON.stringify(locOverride)}`);
  }
  assert.equal(h.spreadsheetOpened, 0, "Sheet must never be opened on invalid payload");
  console.log("PASS: Invalid coordinates, accuracy, and location timestamps rejected");
}

// 3. Invalid visitor names rejected
{
  const h = createGasHarness();
  const badNames = ["", "   ", "A".repeat(61), "Line1\nLine2", "Null\u0000Byte", 12345];
  for (const badName of badNames) {
    const res = h.invokePost(makeValidPayload({ visitorName: badName }));
    assert.equal(res.ok, false);
    assert.equal(res.code, "invalid_visitor_name");
  }
  assert.equal(h.spreadsheetOpened, 0);
  console.log("PASS: Invalid visitor names rejected");
}

// 4. Malformed JSON, empty/missing/oversized body, unsupported content type, non-object JSON
{
  const h = createGasHarness();
  assert.equal(h.invokeRawPost(null).code, "missing_body");
  assert.equal(h.invokePost("", "text/plain;charset=UTF-8").code, "empty_body");
  assert.equal(h.invokePost("{not valid json", "text/plain;charset=UTF-8").code, "malformed_json");
  assert.equal(h.invokePost("[]", "text/plain;charset=UTF-8").code, "invalid_payload");
  assert.equal(h.invokePost("null", "text/plain;charset=UTF-8").code, "invalid_payload");
  assert.equal(h.invokePost("x".repeat(5000), "text/plain;charset=UTF-8").code, "payload_too_large");
  assert.equal(
    h.invokePost(makeValidPayload(), "multipart/form-data; boundary=abc").code,
    "unsupported_content_type"
  );
  assert.equal(h.spreadsheetOpened, 0);
  console.log("PASS: Malformed JSON, bad content types, empty/oversized bodies rejected");
}

// 5. Unexpected extra keys & invalid device fields/categories rejected
{
  const h = createGasHarness();
  assert.equal(
    h.invokePost({ ...makeValidPayload(), extra: "nope" }).code,
    "unexpected_fields"
  );
  assert.equal(
    h.invokePost(makeValidPayload({ location: { altitude: 900 } })).code,
    "invalid_location"
  );
  assert.equal(
    h.invokePost(makeValidPayload({ device: { cookies: "bad" } })).code,
    "invalid_device"
  );
  for (const cat of ["smartwatch", "DESKTOP", "", "bot"]) {
    assert.equal(
      h.invokePost(makeValidPayload({ device: { deviceCategory: cat } })).code,
      "invalid_device_category"
    );
  }
  assert.equal(
    h.invokePost(makeValidPayload({ device: { screenResolution: "invalid" } })).code,
    "invalid_screen_resolution"
  );
  assert.equal(h.spreadsheetOpened, 0);
  console.log("PASS: Unexpected fields, invalid device categories, and bad resolutions rejected");
}

// 6. Formula injection neutralization (CWE-1236)
{
  const h = createGasHarness();
  const formulaNames = [
    "=SUM(A1:A2)",
    "+cmd|' /C calc'!A0",
    "-10+20",
    "@HYPERLINK(\"http://evil.example\")",
    "  =1+1"
  ];
  for (const name of formulaNames) {
    const res = h.invokePost(makeValidPayload({ visitorName: name }));
    assert.deepEqual(res, { ok: true, code: "stored" });
  }
  for (let i = 0; i < formulaNames.length; i += 1) {
    const stored = h.rows[i + 1][1];
    assert.equal(stored.startsWith("'"), true, `Expected leading apostrophe for ${formulaNames[i]}, got ${stored}`);
    assert.equal(h.numberFormatsByRow.get(i + 2)[1], "@");
  }
  // Device field formula neutralization
  h.invokePost(makeValidPayload({ device: { userAgent: "=BADFORMULA()" } }));
  const lastRow = h.rows[h.rows.length - 1];
  assert.equal(lastRow[6], "'=BADFORMULA()");
  console.log("PASS: Formula-like visitor names and device text safely neutralized as text");
}

// 7. doGet refused + placeholder SPREADSHEET_ID rejected + error logs omit sensitive data
{
  const hGet = createGasHarness();
  assert.deepEqual(hGet.invokeGet(), { ok: false, code: "method_not_allowed" });
  assert.equal(hGet.spreadsheetOpened, 0, "doGet must never access spreadsheet");

  const hPlaceholder = createGasHarness({ usePlaceholderId: true });
  assert.deepEqual(hPlaceholder.invokePost(makeValidPayload()), { ok: false, code: "config_error" });
  assert.equal(hPlaceholder.spreadsheetOpened, 0);

  const hErr = createGasHarness({ throwOnOpen: true });
  const res = hErr.invokePost(makeValidPayload({ visitorName: "SensitiveNameCheck" }));
  assert.deepEqual(res, { ok: false, code: "storage_error" });
  assert.equal(hErr.lockAcquired, 1);
  assert.equal(hErr.lockReleased, 1);
  const combinedLogs = hErr.warnings.join("\n");
  assert.equal(combinedLogs.includes("SensitiveNameCheck"), false, "Logs must not include visitorName");
  assert.equal(combinedLogs.includes("12.9716"), false, "Logs must not include coordinates");
  console.log("PASS: doGet refused, placeholder ID rejected, and error logs contain no PII");
}

// 8. Stage B1.1: Impossible calendar date & lock timeout return valid TextOutput without unsafe release
{
  const hDate = createGasHarness();
  const badDateRes = hDate.invokePost(
    makeValidPayload({ location: { timestamp: "2026-02-31T00:00:00.000Z" } })
  );
  assert.deepEqual(badDateRes, { ok: false, code: "invalid_location_timestamp" });
  assert.equal(hDate.rows.length, 0);
  assert.equal(hDate.spreadsheetOpened, 0);

  const hLock = createGasHarness({ throwOnWaitLock: true });
  const lockRes = hLock.invokePost(makeValidPayload());
  assert.deepEqual(lockRes, { ok: false, code: "storage_error" });
  assert.equal(hLock.lockAcquired, 0);
  assert.equal(hLock.lockReleased, 0, "Must not call releaseLock() if waitLock() threw");
  assert.equal(hLock.spreadsheetOpened, 0);
  console.log("PASS: Impossible UTC calendar date rejected & lock timeout returns valid JSON TextOutput");
}

console.log("\nALL APPS SCRIPT BACKEND TESTS PASSED.");
