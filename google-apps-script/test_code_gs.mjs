/**
 * Local unit tests for google-apps-script/Code.gs (14-column upsert by submissionId).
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
  usePlaceholderId = false,
  initialSheetExists = false,
  initialRows = []
} = {}) {
  const rows = initialRows.map((r) => [...r]);
  const numberFormatsByRow = new Map();
  const warnings = [];
  let lockAcquired = 0;
  let lockReleased = 0;
  let spreadsheetOpened = 0;
  let sheetsCreated = 0;

  const sheetMock = {
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((max, r) => Math.max(max, (r || []).length), 0),
    getRange: (startRow, startCol, numRows, numCols) => ({
      getValues: () => {
        const result = [];
        for (let r = 0; r < numRows; r += 1) {
          const rowArr = rows[startRow - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c += 1) {
            slice.push(rowArr[startCol - 1 + c] ?? "");
          }
          result.push(slice);
        }
        return result;
      },
      setValues: (values) => {
        for (let r = 0; r < numRows; r += 1) {
          assert.equal(values[r].length, numCols);
          const targetIdx = startRow - 1 + r;
          if (!rows[targetIdx]) {
            rows[targetIdx] = [];
          }
          for (let c = 0; c < numCols; c += 1) {
            rows[targetIdx][startCol - 1 + c] = values[r][c];
          }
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

  let existingSheet = initialSheetExists ? sheetMock : null;
  const spreadsheetMock = {
    getSheetByName: (name) => (name === "Submissions" ? existingSheet : null),
    insertSheet: (name) => {
      assert.equal(name, "Submissions");
      sheetsCreated += 1;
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
      createTextOutput: (text) => ({
        _isTextOutput: true,
        text,
        mimeType: null,
        getContent() { return this.text; },
        getMimeType() { return this.mimeType; },
        setMimeType(type) {
          this.mimeType = type;
          return this;
        }
      })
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
    get sheetsCreated() { return sheetsCreated; },
    invokePost,
    invokeRawPost,
    invokeGet
  };
}

function makePayload(overrides = {}) {
  const base = {
    submissionId: "11111111-2222-4333-8444-555555555555",
    visitorName: "Test Visitor",
    locationStatus: "success",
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

  const hasOwnLocation = Object.prototype.hasOwnProperty.call(overrides, "location");
  return {
    ...base,
    ...overrides,
    location: hasOwnLocation
      ? (overrides.location && typeof overrides.location === "object"
          ? { ...base.location, ...overrides.location }
          : overrides.location)
      : base.location,
    device: { ...base.device, ...(overrides.device || {}) }
  };
}

function makeFailedPayload(status = "permission_denied", overrides = {}) {
  return makePayload({
    locationStatus: status,
    location: {
      latitude: null,
      longitude: null,
      accuracy: null,
      timestamp: null
    },
    ...overrides
  });
}

// 1. Valid success payload accepted -> 14-column header + row 2
{
  const h = createGasHarness();
  const res1 = h.invokePost(makePayload());
  assert.deepEqual(res1, { ok: true, code: "stored" });
  assert.equal(h.rows.length, 2);
  assert.equal(h.rows[0].length, 14);
  assert.equal(h.rows[0][0], "Submission ID");
  assert.equal(h.rows[0][1], "Server Received Timestamp");
  assert.equal(h.rows[0][2], "Visitor Name");
  assert.equal(h.rows[0][3], "Location Status");
  assert.equal(h.rows[0][13], "Device Category");

  assert.equal(h.rows[1][0], "11111111-2222-4333-8444-555555555555");
  assert.equal(h.rows[1][2], "Test Visitor");
  assert.equal(h.rows[1][3], "success");
  assert.equal(h.rows[1][4], 12.9716);
  assert.equal(h.rows[1][5], 77.5946);
  assert.equal(h.rows[1][6], 25);
  assert.equal(h.rows[1][7], "2026-12-23T06:36:21.000Z");
  assert.equal(h.rows[1][13], "desktop");
  assert.equal(h.numberFormatsByRow.get(2)[0], "@");
  assert.equal(h.numberFormatsByRow.get(2)[2], "@");
  assert.equal(h.numberFormatsByRow.get(2)[8], "@");
  assert.equal(h.lockAcquired, 1);
  assert.equal(h.lockReleased, 1);
  console.log("PASS: Valid success payload stored in 14-column sheet with plain-text formats");
}

// 2. Failed attempt -> blank coords; second failed attempt -> same row updated;
//    successful retry -> same row updated with coordinates; late failure -> preserved_success
{
  const h = createGasHarness();
  const sid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

  const r1 = h.invokePost(makeFailedPayload("permission_denied", { submissionId: sid, visitorName: "Priya" }));
  assert.deepEqual(r1, { ok: true, code: "stored" });
  assert.equal(h.rows.length, 2, "Header + 1 row");
  assert.equal(h.rows[1][3], "permission_denied");
  assert.equal(h.rows[1][4], "");
  assert.equal(h.rows[1][5], "");
  assert.equal(h.rows[1][6], "");
  assert.equal(h.rows[1][7], "");

  const r2 = h.invokePost(makeFailedPayload("timeout", { submissionId: sid, visitorName: "Priya" }));
  assert.deepEqual(r2, { ok: true, code: "updated" });
  assert.equal(h.rows.length, 2, "Must update same row, not append");
  assert.equal(h.rows[1][3], "timeout");
  assert.equal(h.rows[1][4], "");

  const r3 = h.invokePost(
    makePayload({
      submissionId: sid,
      visitorName: "Priya",
      locationStatus: "success",
      location: { latitude: 12.97159876, longitude: 77.59456269, accuracy: 32, timestamp: "2026-12-23T06:40:00.000Z" }
    })
  );
  assert.deepEqual(r3, { ok: true, code: "updated" });
  assert.equal(h.rows.length, 2, "Successful retry must update the same row");
  assert.equal(h.rows[1][3], "success");
  assert.equal(h.rows[1][4], 12.97159876);
  assert.equal(h.rows[1][5], 77.59456269);
  assert.equal(h.rows[1][6], 32);
  assert.equal(h.rows[1][7], "2026-12-23T06:40:00.000Z");

  // Out-of-order late failure must not overwrite success
  const r4 = h.invokePost(makeFailedPayload("permission_denied", { submissionId: sid, visitorName: "Priya" }));
  assert.deepEqual(r4, { ok: true, code: "preserved_success" });
  assert.equal(h.rows.length, 2);
  assert.equal(h.rows[1][3], "success");
  assert.equal(h.rows[1][4], 12.97159876);

  // Different submissionId creates a new row (row 3)
  const r5 = h.invokePost(
    makeFailedPayload("position_unavailable", {
      submissionId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      visitorName: "Aarav"
    })
  );
  assert.deepEqual(r5, { ok: true, code: "stored" });
  assert.equal(h.rows.length, 3);
  assert.equal(h.rows[2][2], "Aarav");
  assert.equal(h.rows[2][3], "position_unavailable");
  console.log("PASS: Upsert by submissionId updates same row across retries and protects success");
}

// 3. Invalid submissionId (incl. leading hyphen/underscore), locationStatus, and unexpected coords rejected
{
  const h = createGasHarness();
  // Valid UUID and valid generated sub_... ID accepted
  assert.deepEqual(
    h.invokePost(makePayload({ submissionId: "123e4567-e89b-42d3-a456-426614174000" })),
    { ok: true, code: "stored" }
  );
  assert.deepEqual(
    h.invokePost(makePayload({ submissionId: "sub_mk51abc_1234567890ab_cdefghijkl" })),
    { ok: true, code: "stored" }
  );
  assert.equal(h.rows.length, 3);

  // Leading hyphen, leading underscore, invalid chars, short/long rejected
  for (const badId of [
    "",
    "short",
    "-abc123def456ghi7",
    "_abc123def456ghi7",
    "bad id with spaces!",
    "bad$char!123456789",
    "=SUM(A1:A2)123456",
    "x".repeat(65)
  ]) {
    assert.equal(h.invokePost(makePayload({ submissionId: badId })).code, "invalid_submission_id", `Expected rejection for ${badId}`);
  }
  for (const badStatus of ["", "denied", "ok", "SUCCESS", 123]) {
    assert.equal(h.invokePost(makePayload({ locationStatus: badStatus })).code, "invalid_location_status");
  }
  assert.equal(
    h.invokePost({
      ...makeFailedPayload("permission_denied"),
      location: { latitude: 12.97, longitude: null, accuracy: null, timestamp: null }
    }).code,
    "unexpected_location_data"
  );
  assert.equal(h.rows.length, 3, "Rejected payloads must not append rows");
  console.log("PASS: Valid UUID & sub_... accepted; leading hyphen/underscore/invalid IDs rejected");
}

// 3b. Timezone offset calendar date validation
{
  const h = createGasHarness();
  for (const badTs of [
    "2026-02-31T00:00:00Z",
    "2026-02-31T00:00:00+05:30",
    "2026-13-01T00:00:00+05:30",
    "2026-02-29T12:00:00+05:30",
    "2026-12-25T12:00:00+25:00",
    "2026-12-25T24:00:00Z"
  ]) {
    assert.equal(
      h.invokePost(makePayload({ location: { timestamp: badTs } })).code,
      "invalid_location_timestamp",
      `Expected rejection for ${badTs}`
    );
    assert.equal(
      h.invokePost(makePayload({ timestamp: badTs })).code,
      "invalid_timestamp",
      `Expected rejection for top-level ${badTs}`
    );
  }
  for (const [idx, goodTs] of [
    "2026-12-25T12:00:00+05:30",
    "2024-02-29T23:59:59-08:00"
  ].entries()) {
    assert.deepEqual(
      h.invokePost(
        makePayload({
          submissionId: `tz-valid-id-0000000${idx}`,
          location: { timestamp: goodTs },
          timestamp: goodTs
        })
      ),
      { ok: true, code: "stored" }
    );
  }
  assert.equal(h.rows.length, 3);
  console.log("PASS: Impossible calendar dates rejected across Z and offset timezones; valid offsets accepted");
}

// 3c. Spreadsheet schema protection (missing, empty, valid 14-col, legacy 12-col, incompatible)
{
  // Empty existing Submissions sheet -> initializes 14-column header and stores row
  const hEmpty = createGasHarness({ initialSheetExists: true, initialRows: [] });
  assert.deepEqual(hEmpty.invokePost(makePayload()), { ok: true, code: "stored" });
  assert.equal(hEmpty.sheetsCreated, 0);
  assert.equal(hEmpty.rows.length, 2);
  assert.equal(hEmpty.rows[0].length, 14);

  // Old 12-column schema -> rejected, existing row preserved untouched
  const legacyHeader = [
    "Server Received Timestamp", "Visitor Name", "Latitude", "Longitude",
    "Location Accuracy (m)", "Client Location Timestamp", "User Agent",
    "Platform", "Language", "Screen Resolution", "Timezone", "Device Category"
  ];
  const legacyData = ["2026-12-23T00:00:00.000Z", "Legacy", 12, 77, 10, "", "UA", "Win32", "en-IN", "1920x1080", "Asia/Kolkata", "desktop"];
  const hLegacy = createGasHarness({
    initialSheetExists: true,
    initialRows: [legacyHeader, legacyData]
  });
  assert.deepEqual(hLegacy.invokePost(makePayload()), { ok: false, code: "schema_mismatch_legacy_12_col" });
  assert.equal(hLegacy.rows.length, 2, "Must not write into legacy 12-col sheet");
  assert.deepEqual(hLegacy.rows[0], legacyHeader);
  assert.deepEqual(hLegacy.rows[1], legacyData);

  // Incompatible/unexpected header -> rejected, untouched
  const hWrong = createGasHarness({
    initialSheetExists: true,
    initialRows: [["Col A", "Col B", "Col C"]]
  });
  assert.deepEqual(hWrong.invokePost(makePayload()), { ok: false, code: "schema_mismatch" });
  assert.equal(hWrong.rows.length, 1);

  // Extra unexpected 15th column -> rejected, untouched
  const hExtraCol = createGasHarness({
    initialSheetExists: true,
    initialRows: [[
      "Submission ID", "Server Received Timestamp", "Visitor Name", "Location Status",
      "Latitude", "Longitude", "Location Accuracy (m)", "Client Location Timestamp",
      "User Agent", "Platform", "Language", "Screen Resolution", "Timezone", "Device Category",
      "Unexpected"
    ]]
  });
  assert.deepEqual(hExtraCol.invokePost(makePayload()), { ok: false, code: "schema_mismatch" });
  assert.equal(hExtraCol.rows.length, 1);

  console.log("PASS: Schema protection initializes missing/empty sheets and rejects legacy/incompatible schemas");
}

// 4. Invalid coordinates, names, malformed JSON, content types, oversized body, extra keys
{
  const h = createGasHarness();
  for (const locOverride of [
    { latitude: 91 }, { latitude: -91 }, { latitude: "12.97" },
    { longitude: 181 }, { longitude: -181 },
    { accuracy: -1 }, { accuracy: 2000000 },
    { timestamp: "not-a-date" }, { timestamp: "2026-02-31T00:00:00.000Z" }
  ]) {
    assert.equal(h.invokePost(makePayload({ location: locOverride })).ok, false);
  }
  for (const badName of ["", "   ", "A".repeat(61), "Line1\nLine2", "Null\u0000Byte", 12345]) {
    assert.equal(h.invokePost(makePayload({ visitorName: badName })).code, "invalid_visitor_name");
  }
  assert.equal(h.invokeRawPost(null).code, "missing_body");
  assert.equal(h.invokePost("", "text/plain;charset=UTF-8").code, "empty_body");
  assert.equal(h.invokePost("{bad json", "text/plain;charset=UTF-8").code, "malformed_json");
  assert.equal(h.invokePost("[]", "text/plain;charset=UTF-8").code, "invalid_payload");
  assert.equal(h.invokePost("x".repeat(5000), "text/plain;charset=UTF-8").code, "payload_too_large");
  assert.equal(
    h.invokePost(makePayload(), "multipart/form-data; boundary=abc").code,
    "unsupported_content_type"
  );
  assert.equal(h.invokePost({ ...makePayload(), extra: "nope" }).code, "unexpected_fields");
  for (const cat of ["smartwatch", "DESKTOP", "", "bot"]) {
    assert.equal(h.invokePost(makePayload({ device: { deviceCategory: cat } })).code, "invalid_device_category");
  }
  assert.equal(h.invokePost(makePayload({ device: { screenResolution: "bad" } })).code, "invalid_screen_resolution");
  assert.equal(h.spreadsheetOpened, 0);
  console.log("PASS: Invalid payloads, dates, names, categories, MIME types, and extra keys rejected");
}

// 5. Formula injection neutralization (CWE-1236)
{
  const h = createGasHarness();
  const formulaNames = [
    "=SUM(A1:A2)",
    "+cmd|' /C calc'!A0",
    "-10+20",
    "@HYPERLINK(\"http://evil.example\")",
    "  =1+1"
  ];
  for (let i = 0; i < formulaNames.length; i += 1) {
    const res = h.invokePost(
      makePayload({
        submissionId: `formula-test-id-0000-${String(i).padStart(4, "0")}`,
        visitorName: formulaNames[i]
      })
    );
    assert.deepEqual(res, { ok: true, code: "stored" });
    assert.equal(h.rows[i + 1][2].startsWith("'"), true);
    assert.equal(h.numberFormatsByRow.get(i + 2)[2], "@");
  }
  console.log("PASS: Formula-like visitor names safely neutralized as plain text");
}

// 6. doGet refused, placeholder ID rejected, lock timeout safe, PII-free error logs
{
  const hGet = createGasHarness();
  assert.deepEqual(hGet.invokeGet(), { ok: false, code: "method_not_allowed" });
  assert.equal(hGet.spreadsheetOpened, 0);

  const hPlaceholder = createGasHarness({ usePlaceholderId: true });
  assert.deepEqual(hPlaceholder.invokePost(makePayload()), { ok: false, code: "config_error" });
  assert.equal(hPlaceholder.spreadsheetOpened, 0);

  const hLock = createGasHarness({ throwOnWaitLock: true });
  assert.deepEqual(hLock.invokePost(makePayload()), { ok: false, code: "storage_error" });
  assert.equal(hLock.lockAcquired, 0);
  assert.equal(hLock.lockReleased, 0);

  const hErr = createGasHarness({ throwOnOpen: true });
  assert.deepEqual(
    hErr.invokePost(makePayload({ visitorName: "SensitiveNameCheck" })),
    { ok: false, code: "storage_error" }
  );
  assert.equal(hErr.lockAcquired, 1);
  assert.equal(hErr.lockReleased, 1);
  const combinedLogs = hErr.warnings.join("\n");
  assert.equal(combinedLogs.includes("SensitiveNameCheck"), false);
  assert.equal(combinedLogs.includes("12.9716"), false);
  assert.equal(combinedLogs.includes("11111111-2222-4333-8444-555555555555"), false);
  console.log("PASS: doGet refused, placeholder ID rejected, lock safe, error logs PII-free");
}

console.log("\nALL APPS SCRIPT BACKEND TESTS PASSED.");
