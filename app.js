(() => {
  "use strict";

  const DEFAULT_CONFIG = Object.freeze({
    receivingEndpoint: "",
    allowHttpLocalhost: false,
    debugMockMode: false,
    geolocationTimeoutMs: 20000,
    requestTimeoutMs: 8000,
    maxNameLength: 60,
    senderSignOff: "Your Friend 🎅"
  });

  function normalizePositiveInt(value, fallback, min, max) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return fallback;
    }

    const rounded = Math.trunc(value);
    if (rounded < min || rounded > max) {
      return fallback;
    }

    return rounded;
  }

  function normalizeConfig(rawConfig) {
    const raw =
      rawConfig && typeof rawConfig === "object" && !Array.isArray(rawConfig)
        ? rawConfig
        : {};

    const receivingEndpoint =
      typeof raw.receivingEndpoint === "string"
        ? raw.receivingEndpoint.trim()
        : DEFAULT_CONFIG.receivingEndpoint;

    const senderSignOff =
      typeof raw.senderSignOff === "string" && raw.senderSignOff.trim()
        ? raw.senderSignOff.trim().slice(0, 60)
        : DEFAULT_CONFIG.senderSignOff;

    return Object.freeze({
      receivingEndpoint,
      allowHttpLocalhost: raw.allowHttpLocalhost === true,
      debugMockMode: raw.debugMockMode === true,
      geolocationTimeoutMs: normalizePositiveInt(
        raw.geolocationTimeoutMs,
        DEFAULT_CONFIG.geolocationTimeoutMs,
        1000,
        120000
      ),
      requestTimeoutMs: normalizePositiveInt(
        raw.requestTimeoutMs,
        DEFAULT_CONFIG.requestTimeoutMs,
        1000,
        60000
      ),
      maxNameLength: normalizePositiveInt(
        raw.maxNameLength,
        DEFAULT_CONFIG.maxNameLength,
        1,
        200
      ),
      senderSignOff
    });
  }

  const config = normalizeConfig(window.CHRISTMAS_SURPRISE_CONFIG);

  const MESSAGES = Object.freeze({
    emptyName: "Please enter your name before continuing.",
    tooLongName: `Please keep your name to ${config.maxNameLength} characters or fewer.`,
    waitingPermission: "Waiting for browser permission…",
    gettingLocation: "Getting your location…",
    sending: "Recording your submission…",
    permissionDenied:
      "Your browser or device is preventing access to your location. Please check both browser permissions and your device's location settings, then try again.",
    permissionUnavailableTitle: "Location access is currently unavailable",
    positionUnavailableTitle: "Location is temporarily unavailable",
    positionUnavailableMessage:
      "We couldn't determine your location right now. This can happen indoors, with weak signal, or if device Location Services are turned off.",
    timeoutTitle: "Location request timed out",
    timeoutMessage:
      "We couldn't obtain a location reading before the request timed out. Signal may be weak or your device may still be finding your location—please try again.",
    unknownLocationTitle: "We Couldn't Get Your Location",
    unknownLocationMessage:
      "We weren't able to obtain a valid location reading right now. Please check your location settings and try again.",
    timeout:
      "The location request timed out before a reading was received. Please check your signal or location settings and try again.",
    unavailable:
      "Location information wasn't available on this device or browser. This can happen due to weak signal or disabled location settings.",
    sent: "Thank you for participating! Your location and basic browser info were accepted by the receiving endpoint.",
    submittedUnconfirmed:
      "Your submission was attempted, but storage in Google Sheets cannot be confirmed from this browser due to cross-origin privacy limits (no-cors). Enjoy your Christmas greeting above!",
    notConfigured:
      "Location received locally. No receiving endpoint is configured yet, so nothing was transmitted.",
    endpointFailed:
      "We encountered a network or request error, so your response could not be submitted—but your Christmas greeting is right here!"
  });

  const TARGET_ACCURACY_METERS = 100;
  const MAX_ACCURACY_METERS = 1000000;

  const state = {
    submissionId: "",
    visitorName: "",
    hasStartedFlow: false,
    greetingUnlocked: false,
    attemptSeq: 0,
    acquisitionInFlight: false,
    locationWatchId: null,
    locationAcquisitionTimerId: null,
    locationAcquisitionFinished: false,
    bestPosition: null,
    submissionInFlight: false,
    successSubmissionAttempted: false,
    submittedAttemptIds: new Set()
  };

  const elements = {
    snowLayer: document.getElementById("snow-layer"),
    nameView: document.getElementById("name-view"),
    locationView: document.getElementById("location-view"),
    greetingView: document.getElementById("greeting-view"),
    nameForm: document.getElementById("name-form"),
    nameInput: document.getElementById("visitor-name"),
    nameHint: document.getElementById("name-hint"),
    charCount: document.getElementById("char-count"),
    nameError: document.getElementById("name-error"),
    continueBtn: document.getElementById("continue-btn"),
    locationBadge: document.getElementById("location-badge"),
    locationHeading: document.getElementById("location-heading"),
    locationDisclosure: document.getElementById("location-disclosure"),
    locationDisclosureDetails: document.getElementById("location-disclosure-details"),
    locationStatusRow: document.getElementById("location-status-row"),
    locationStatus: document.getElementById("location-status"),
    locationRetryPanel: document.getElementById("location-retry-panel"),
    locationRetryMessage: document.getElementById("location-retry-message"),
    locationRetrySteps: document.getElementById("location-retry-steps"),
    retryBtn: document.getElementById("retry-btn"),
    greetingHeading: document.getElementById("greeting-heading"),
    senderSignOff: document.getElementById("sender-signoff"),
    outcomeNotice: document.getElementById("outcome-notice")
  };

  /**
   * Generates decorative falling snowflakes via safe DOM APIs.
   * Respects prefers-reduced-motion.
   */
  function initSnowfall() {
    if (!elements.snowLayer) {
      return;
    }

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      return;
    }

    const count = window.innerWidth < 480 ? 22 : 36;
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < count; i += 1) {
      const flake = document.createElement("span");
      const size = (Math.random() * 4 + 2.5).toFixed(2);
      const left = (Math.random() * 100).toFixed(2);
      const duration = (Math.random() * 9 + 7).toFixed(2);
      const delay = (Math.random() * -16).toFixed(2);
      const drift = `${(Math.random() * 40 - 20).toFixed(1)}px`;
      const opacity = (Math.random() * 0.55 + 0.35).toFixed(2);

      flake.className = "snowflake";
      flake.style.width = `${size}px`;
      flake.style.height = `${size}px`;
      flake.style.left = `${left}%`;
      flake.style.opacity = opacity;
      flake.style.animationDuration = `${duration}s`;
      flake.style.animationDelay = `${delay}s`;
      flake.style.setProperty("--drift", drift);
      fragment.appendChild(flake);
    }

    elements.snowLayer.appendChild(fragment);
  }

  function showView(activeView) {
    elements.nameView.hidden = activeView !== "name";
    elements.locationView.hidden = activeView !== "location";
    elements.greetingView.hidden = activeView !== "greeting";
  }

  function updateCharCount() {
    const length = elements.nameInput.value.length;
    elements.charCount.textContent = `${length} / ${config.maxNameLength}`;
  }

  function setNameError(message) {
    if (!message) {
      elements.nameError.textContent = "";
      elements.nameError.hidden = true;
      elements.nameInput.setAttribute("aria-invalid", "false");
      return;
    }

    elements.nameError.textContent = message;
    elements.nameError.hidden = false;
    elements.nameInput.setAttribute("aria-invalid", "true");
  }

  function validateVisitorName(rawValue) {
    const trimmed = typeof rawValue === "string" ? rawValue.trim() : "";

    if (!trimmed) {
      return { valid: false, error: MESSAGES.emptyName, value: "" };
    }

    if (trimmed.length > config.maxNameLength) {
      return { valid: false, error: MESSAGES.tooLongName, value: "" };
    }

    return { valid: true, error: "", value: trimmed };
  }

  function getBrowserPlatform() {
    if (
      navigator.userAgentData &&
      typeof navigator.userAgentData.platform === "string" &&
      navigator.userAgentData.platform.trim()
    ) {
      return navigator.userAgentData.platform;
    }

    return navigator.platform || "Unknown";
  }

  function getTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "Unknown";
    } catch {
      return "Unknown";
    }
  }

  function detectDeviceCategory(userAgent, screenWidth) {
    const ua = (userAgent || "").toLowerCase();

    if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/.test(ua)) {
      return "tablet";
    }

    if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/.test(ua)) {
      return "mobile";
    }

    if (typeof screenWidth === "number" && screenWidth > 0 && screenWidth <= 600) {
      return "mobile";
    }

    if (typeof screenWidth === "number" && screenWidth > 600 && screenWidth <= 1024) {
      if (navigator.maxTouchPoints && navigator.maxTouchPoints > 1) {
        return "tablet";
      }
    }

    return "desktop";
  }

  /**
   * Collects strictly the disclosed browser/device information.
   */
  function collectDeviceInfo() {
    const userAgent = navigator.userAgent || "Unknown";
    const screenWidth = window.screen ? window.screen.width : 0;
    const screenHeight = window.screen ? window.screen.height : 0;

    return {
      userAgent,
      platform: getBrowserPlatform(),
      language: navigator.language || "Unknown",
      screenResolution: `${screenWidth}x${screenHeight}`,
      timezone: getTimeZone(),
      deviceCategory: detectDeviceCategory(userAgent, screenWidth)
    };
  }

  /**
   * Formats a millisecond epoch timestamp safely to ISO-8601.
   * Returns null if missing, non-finite, or outside the valid Date range.
   */
  function formatIsoTimestamp(epochMs) {
    if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) {
      return null;
    }

    const date = new Date(epochMs);
    const time = date.getTime();
    if (!Number.isFinite(time)) {
      return null;
    }

    try {
      return date.toISOString();
    } catch {
      return null;
    }
  }

  /**
   * Generates a unique submissionId once per visitor session (in memory only).
   * Matches backend pattern /^[A-Za-z0-9][A-Za-z0-9_-]{15,63}$/.
   */
  function generateSubmissionId() {
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return crypto.randomUUID();
    }

    if (
      typeof crypto !== "undefined" &&
      typeof crypto.getRandomValues === "function"
    ) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    // Fallback for legacy environments without Web Crypto.
    const partA = Date.now().toString(36);
    const partB = Math.random().toString(36).slice(2, 14);
    const partC = Math.random().toString(36).slice(2, 14);
    return `sub_${partA}_${partB}_${partC}`.slice(0, 64);
  }

  /**
   * Builds the structured JSON payload for both successful and failed location attempts.
   * Failed attempts always send blank (null) location fields — never fabricated coordinates.
   */
  function buildPayload(visitorName, locationStatus, position) {
    const isSuccess = locationStatus === "success" && position && position.coords;

    return {
      submissionId: state.submissionId,
      visitorName,
      locationStatus,
      location: isSuccess
        ? {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
            timestamp: formatIsoTimestamp(position.timestamp)
          }
        : {
            latitude: null,
            longitude: null,
            accuracy: null,
            timestamp: null
          },
      device: collectDeviceInfo(),
      timestamp: formatIsoTimestamp(Date.now())
    };
  }

  function isLocalhostHost(hostname) {
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  }

  function isDevelopmentDiagnosticsEnabled() {
    if (config.debugMockMode) {
      return true;
    }

    try {
      const hostname = window.location && typeof window.location.hostname === "string"
        ? window.location.hostname
        : "";
      return isLocalhostHost(hostname);
    } catch {
      return false;
    }
  }

  /**
   * Logs non-sensitive endpoint diagnostics only in development environments
   * (localhost or debugMockMode). Never exposes internals to the visitor UI.
   */
  function logDevDiagnostic(reason, details) {
    if (!isDevelopmentDiagnosticsEnabled()) {
      return;
    }

    if (typeof console === "undefined" || typeof console.warn !== "function") {
      return;
    }

    if (details && typeof details === "object") {
      console.warn(`[Christmas Surprise] Endpoint diagnostic: ${reason}`, details);
      return;
    }

    console.warn(`[Christmas Surprise] Endpoint diagnostic: ${reason}`);
  }

  function isAllowedEndpoint(rawEndpoint) {
    if (typeof rawEndpoint !== "string" || !rawEndpoint.trim()) {
      return false;
    }

    try {
      const parsed = new URL(rawEndpoint.trim());
      if (parsed.protocol === "https:") {
        return true;
      }

      if (
        config.allowHttpLocalhost &&
        parsed.protocol === "http:" &&
        isLocalhostHost(parsed.hostname)
      ) {
        return true;
      }

      return false;
    } catch {
      return false;
    }
  }

  async function submitConsentedRecord(payload, attemptId) {
    if (
      state.successSubmissionAttempted ||
      state.submissionInFlight ||
      state.submittedAttemptIds.has(attemptId)
    ) {
      return { status: "duplicate_skipped" };
    }

    state.submittedAttemptIds.add(attemptId);
    if (payload.locationStatus === "success") {
      state.successSubmissionAttempted = true;
    }

    const endpoint =
      typeof config.receivingEndpoint === "string"
        ? config.receivingEndpoint.trim()
        : "";

    if (!endpoint) {
      if (config.debugMockMode) {
        console.info("[Christmas Surprise] Mock mode payload (not sent):", payload);
      }
      return { status: "not_configured" };
    }

    if (!isAllowedEndpoint(endpoint)) {
      logDevDiagnostic("invalid_endpoint", {
        reason: "Receiving endpoint must be a valid HTTPS URL (or HTTP localhost when explicitly enabled)."
      });
      return { status: "endpoint_failed" };
    }

    state.submissionInFlight = true;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), config.requestTimeoutMs)
      : null;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=UTF-8"
        },
        body: JSON.stringify(payload),
        mode: "no-cors",
        credentials: "omit",
        signal: controller ? controller.signal : undefined
      });

      // In no-cors mode, cross-origin responses are opaque (status 0, ok false).
      // Fetch resolving only means the browser attempted the POST — NOT that the
      // backend validated or stored the record.
      if (response && response.type === "opaque") {
        logDevDiagnostic("opaque_response_unconfirmed", {
          note: "Request dispatched in no-cors mode. Verify validation and storage in Google Sheets or Apps Script Executions."
        });
        return { status: "submitted_unconfirmed" };
      }

      if (!response || !response.ok) {
        logDevDiagnostic("http_error", {
          httpStatus: response && typeof response.status === "number" ? response.status : null
        });
        return {
          status: "endpoint_failed",
          httpStatus: response && typeof response.status === "number" ? response.status : null
        };
      }

      return { status: "sent", httpStatus: response.status };
    } catch (error) {
      const errorName = error && typeof error.name === "string" ? error.name : "Error";
      const reason = errorName === "AbortError" ? "request_timeout" : "network_or_cors_error";
      logDevDiagnostic(reason, { errorName });
      return { status: "endpoint_failed" };
    } finally {
      state.submissionInFlight = false;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    }
  }

  function logOutcome(message) {
    if (message && typeof console !== "undefined" && typeof console.log === "function") {
      console.log(`[Christmas Surprise] ${message}`);
    }
  }

  function renderGreeting(noticeMessage) {
    // Always populate dynamic text safely via textContent (never innerHTML).
    state.greetingUnlocked = true;
    elements.greetingHeading.textContent = `Merry Christmas, ${state.visitorName}! 🎄❤️`;
    elements.senderSignOff.textContent = config.senderSignOff;

    logOutcome(noticeMessage);

    if (elements.outcomeNotice) {
      elements.outcomeNotice.classList.remove("is-success");
      elements.outcomeNotice.textContent = "";
      elements.outcomeNotice.hidden = true;
    }

    showView("greeting");
    elements.greetingView.querySelector("video").play().catch(() => {});
  }

  function setRetrySteps(items) {
    if (!elements.locationRetrySteps) {
      return;
    }

    // Clear existing nodes safely without innerHTML.
    while (elements.locationRetrySteps.firstChild) {
      elements.locationRetrySteps.removeChild(elements.locationRetrySteps.firstChild);
    }

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const para = document.createElement("p");
      if (item.label) {
        const heading = document.createElement("strong");
        heading.textContent = item.label;
        para.appendChild(heading);
      }
      if (item.text) {
        para.appendChild(document.createTextNode(item.text));
      }
      elements.locationRetrySteps.appendChild(para);

      if (Array.isArray(item.bullets) && item.bullets.length > 0) {
        const list = document.createElement("ul");
        list.className = "retry-list";
        for (let j = 0; j < item.bullets.length; j += 1) {
          const li = document.createElement("li");
          li.textContent = item.bullets[j];
          list.appendChild(li);
        }
        elements.locationRetrySteps.appendChild(list);
      }
    }
  }

  function showLocationRetryUI(locationStatus) {
    if (elements.locationStatusRow) {
      elements.locationStatusRow.hidden = true;
    }
    if (elements.locationDisclosure) {
      elements.locationDisclosure.hidden = true;
    }
    if (elements.locationDisclosureDetails) {
      elements.locationDisclosureDetails.hidden = true;
    }

    if (locationStatus === "permission_denied") {
      // GeolocationPositionError code 1 is ambiguous: it may reflect either an
      // explicit browser site denial or an OS-level location restriction (e.g.
      // Windows Location Services turned off even when Chrome permission is Allow).
      if (elements.locationBadge) {
        elements.locationBadge.textContent = "📍 Access Needed";
      }
      if (elements.locationHeading) {
        elements.locationHeading.textContent = MESSAGES.permissionUnavailableTitle;
      }
      if (elements.locationRetryMessage) {
        elements.locationRetryMessage.textContent = MESSAGES.permissionDenied;
      }
      setRetrySteps([
        {
          label: "Check browser permission",
          bullets: [
            "Open Chrome site settings.",
            "Set Location to Allow."
          ]
        },
        {
          label: "Check location settings",
          bullets: [
            "Open Settings → Location.",
            "Turn on Location services.",
            "Ensure location access for apps is enabled if available."
          ]
        },
        {
          text: "Tap Retry after checking the settings."
        }
      ]);
    } else if (locationStatus === "position_unavailable") {
      if (elements.locationBadge) {
        elements.locationBadge.textContent = "📍 Location Unavailable";
      }
      if (elements.locationHeading) {
        elements.locationHeading.textContent = MESSAGES.positionUnavailableTitle;
      }
      if (elements.locationRetryMessage) {
        elements.locationRetryMessage.textContent = MESSAGES.positionUnavailableMessage;
      }
      setRetrySteps([
        {
          label: "On Android",
          text: "Settings → Location → Turn on"
        },
        {
          label: "On iPhone / iPad (iOS)",
          text: "Settings → Privacy & Security → Location Services → Turn on, and allow your browser to use location While Using the App."
        },
        {
          label: "On Windows",
          text: "Settings → Privacy & security → Location → Turn on Location services."
        }
      ]);
    } else if (locationStatus === "timeout") {
      if (elements.locationBadge) {
        elements.locationBadge.textContent = "⏱️ Timed Out";
      }
      if (elements.locationHeading) {
        elements.locationHeading.textContent = MESSAGES.timeoutTitle;
      }
      if (elements.locationRetryMessage) {
        elements.locationRetryMessage.textContent = MESSAGES.timeoutMessage;
      }
      setRetrySteps([
        {
          label: "What you can try",
          text: "Move closer to a window or open area if indoors, check that Location Services are enabled, and tap Retry below."
        }
      ]);
    } else {
      if (elements.locationBadge) {
        elements.locationBadge.textContent = "📍 Try Again";
      }
      if (elements.locationHeading) {
        elements.locationHeading.textContent = MESSAGES.unknownLocationTitle;
      }
      if (elements.locationRetryMessage) {
        elements.locationRetryMessage.textContent = MESSAGES.unknownLocationMessage;
      }
      setRetrySteps([
        {
          label: "What you can try",
          text: "Ensure Location Services and browser location permission are turned on, then tap Retry below."
        }
      ]);
    }

    if (elements.locationRetryPanel) {
      elements.locationRetryPanel.hidden = false;
    }
    if (elements.retryBtn) {
      elements.retryBtn.disabled = false;
    }
    showView("location");
  }

  function mapErrorToLocationStatus(error) {
    if (error && error.code === 1) {
      return "permission_denied";
    }

    if (error && error.code === 2) {
      return "position_unavailable";
    }

    if (error && error.code === 3) {
      return "timeout";
    }

    return "unknown_error";
  }

  async function handleLocationSuccess(position, attemptId) {
    if (attemptId !== state.attemptSeq || state.greetingUnlocked) {
      return;
    }

    elements.locationStatus.textContent = MESSAGES.sending;
    const payload = buildPayload(state.visitorName, "success", position);
    const result = await submitConsentedRecord(payload, attemptId);

    if (result.status === "sent") {
      renderGreeting(MESSAGES.sent);
    } else if (result.status === "submitted_unconfirmed") {
      renderGreeting(MESSAGES.submittedUnconfirmed);
    } else if (result.status === "not_configured") {
      renderGreeting(MESSAGES.notConfigured);
    } else {
      renderGreeting(MESSAGES.endpointFailed);
    }
  }

  async function handleLocationError(error, attemptId) {
    if (attemptId !== state.attemptSeq || state.greetingUnlocked) {
      return;
    }

    const locationStatus = mapErrorToLocationStatus(error);
    if (locationStatus === "permission_denied") {
      logOutcome(MESSAGES.permissionDenied);
    } else if (locationStatus === "timeout") {
      logOutcome(MESSAGES.timeout);
    } else {
      logOutcome(MESSAGES.unavailable);
    }

    // Record visitor info with blank location fields and failure status (same submissionId).
    if (elements.locationStatus) {
      elements.locationStatus.textContent = MESSAGES.sending;
    }
    const payload = buildPayload(state.visitorName, locationStatus, null);
    if (elements.retryBtn) {
      elements.retryBtn.disabled = true;
    }
    await submitConsentedRecord(payload, attemptId);

    // Never unlock the greeting before a valid location is obtained.
    if (attemptId !== state.attemptSeq || state.greetingUnlocked) {
      return;
    }
    showLocationRetryUI(locationStatus);
  }

  function isValidGeolocationPosition(position) {
    if (!position || !position.coords || typeof position.coords !== "object") {
      return false;
    }

    const { latitude, longitude, accuracy } = position.coords;

    if (typeof latitude !== "number" || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      return false;
    }

    if (typeof longitude !== "number" || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return false;
    }

    if (
      typeof accuracy !== "number" ||
      !Number.isFinite(accuracy) ||
      accuracy < 0 ||
      accuracy > MAX_ACCURACY_METERS
    ) {
      return false;
    }

    return true;
  }

  function clearLocationWatch() {
    if (state.locationAcquisitionTimerId !== null) {
      window.clearTimeout(state.locationAcquisitionTimerId);
      state.locationAcquisitionTimerId = null;
    }

    if (state.locationWatchId !== null) {
      const watchId = state.locationWatchId;
      state.locationWatchId = null;
      if (navigator.geolocation && typeof navigator.geolocation.clearWatch === "function") {
        navigator.geolocation.clearWatch(watchId);
      }
    }
  }

  function finishLocationSuccess(position, attemptId) {
    if (
      attemptId !== state.attemptSeq ||
      state.locationAcquisitionFinished ||
      state.greetingUnlocked
    ) {
      return;
    }

    state.locationAcquisitionFinished = true;
    state.acquisitionInFlight = false;
    clearLocationWatch();
    handleLocationSuccess(position, attemptId);
  }

  function finishLocationError(error, attemptId) {
    if (
      attemptId !== state.attemptSeq ||
      state.locationAcquisitionFinished ||
      state.greetingUnlocked
    ) {
      return;
    }

    state.locationAcquisitionFinished = true;
    state.acquisitionInFlight = false;
    clearLocationWatch();
    handleLocationError(error, attemptId);
  }

  function handlePositionUpdate(position, attemptId) {
    if (
      attemptId !== state.attemptSeq ||
      state.locationAcquisitionFinished ||
      state.greetingUnlocked
    ) {
      return;
    }

    if (!isValidGeolocationPosition(position)) {
      return;
    }

    if (
      !state.bestPosition ||
      position.coords.accuracy < state.bestPosition.coords.accuracy
    ) {
      state.bestPosition = position;
    }

    if (state.bestPosition.coords.accuracy <= TARGET_ACCURACY_METERS) {
      finishLocationSuccess(state.bestPosition, attemptId);
      return;
    }

    if (elements.locationStatus) {
      elements.locationStatus.textContent = MESSAGES.gettingLocation;
    }
  }

  function handleWatchError(error, attemptId) {
    if (
      attemptId !== state.attemptSeq ||
      state.locationAcquisitionFinished ||
      state.greetingUnlocked
    ) {
      return;
    }

    // Permission denied must never submit coordinates even if a prior reading existed.
    if (error && error.code === 1) {
      finishLocationError(error, attemptId);
      return;
    }

    // If a valid reading arrived before a later unavailable/timeout error, use it.
    if (state.bestPosition) {
      finishLocationSuccess(state.bestPosition, attemptId);
      return;
    }

    finishLocationError(error, attemptId);
  }

  function startLocationFlow() {
    if (state.acquisitionInFlight || state.greetingUnlocked || state.locationWatchId !== null) {
      return;
    }

    clearLocationWatch();
    state.attemptSeq += 1;
    const attemptId = state.attemptSeq;
    state.acquisitionInFlight = true;
    state.locationAcquisitionFinished = false;
    state.bestPosition = null;

    if (elements.locationBadge) {
      elements.locationBadge.textContent = "✨ Preparing Your Surprise";
    }
    if (elements.locationHeading) {
      elements.locationHeading.textContent = "Almost There!";
    }
    if (elements.locationDisclosure) {
      elements.locationDisclosure.hidden = false;
    }
    if (elements.locationDisclosureDetails) {
      elements.locationDisclosureDetails.hidden = false;
    }
    if (elements.locationRetryPanel) {
      elements.locationRetryPanel.hidden = true;
    }
    if (elements.retryBtn) {
      elements.retryBtn.disabled = true;
    }
    if (elements.locationStatusRow) {
      elements.locationStatusRow.hidden = false;
    }

    elements.locationStatus.textContent = MESSAGES.waitingPermission;
    showView("location");

    if (!navigator.geolocation || typeof navigator.geolocation.watchPosition !== "function") {
      finishLocationError({ code: 2 }, attemptId);
      return;
    }

    // Enforce the acquisition window even if the browser stops sending updates
    // after delivering an initial coarse fix.
    state.locationAcquisitionTimerId = window.setTimeout(() => {
      if (attemptId !== state.attemptSeq || state.locationAcquisitionFinished) {
        return;
      }

      if (state.bestPosition) {
        finishLocationSuccess(state.bestPosition, attemptId);
        return;
      }

      finishLocationError({ code: 3 }, attemptId);
    }, config.geolocationTimeoutMs);

    try {
      const watchId = navigator.geolocation.watchPosition(
        (pos) => handlePositionUpdate(pos, attemptId),
        (err) => handleWatchError(err, attemptId),
        {
          enableHighAccuracy: true,
          timeout: config.geolocationTimeoutMs,
          maximumAge: 0
        }
      );

      // Handle browsers/mocks that invoke callbacks synchronously before returning watchId.
      if (attemptId !== state.attemptSeq || state.locationAcquisitionFinished) {
        if (
          typeof watchId === "number" &&
          typeof navigator.geolocation.clearWatch === "function"
        ) {
          navigator.geolocation.clearWatch(watchId);
        }
        return;
      }

      state.locationWatchId = typeof watchId === "number" ? watchId : null;
    } catch {
      finishLocationError({ code: 2 }, attemptId);
    }
  }

  function handleRetryClick() {
    if (state.acquisitionInFlight || state.submissionInFlight || state.greetingUnlocked) {
      return;
    }

    startLocationFlow();
  }

  function handleNameSubmit(event) {
    event.preventDefault();

    if (state.hasStartedFlow) {
      return;
    }

    const validation = validateVisitorName(elements.nameInput.value);
    if (!validation.valid) {
      setNameError(validation.error);
      elements.nameInput.focus();
      return;
    }

    setNameError("");
    state.submissionId = generateSubmissionId();
    state.visitorName = validation.value;
    state.hasStartedFlow = true;
    elements.nameInput.blur();
    elements.continueBtn.disabled = true;
    elements.nameInput.disabled = true;

    startLocationFlow();
  }

  function init() {
    elements.nameInput.maxLength = config.maxNameLength;
    if (elements.nameHint) {
      elements.nameHint.textContent = `Up to ${config.maxNameLength} characters`;
    }
    updateCharCount();
    initSnowfall();

    elements.nameInput.addEventListener("input", () => {
      updateCharCount();
      if (!elements.nameError.hidden) {
        setNameError("");
      }
    });

    elements.nameForm.addEventListener("submit", handleNameSubmit);
    if (elements.retryBtn) {
      elements.retryBtn.addEventListener("click", handleRetryClick);
    }
    if (typeof window.addEventListener === "function") {
      window.addEventListener("pagehide", clearLocationWatch);
    }
    showView("name");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
