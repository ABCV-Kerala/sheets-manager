const config = window.SHEETS_APP_CONFIG || {};
const API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";

const state = {
  token: null,
  tokenClient: null,
  headers: [],
  rows: [],
  nameColIndex: -1,
  filterQuery: "",
  computedColumns: {},
};

const TOKEN_STORAGE_KEY = "sheets_manager_oauth_token_v1";

const ui = {
  signInBtn: document.getElementById("signInBtn"),
  signOutBtn: document.getElementById("signOutBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  nameFilter: document.getElementById("nameFilter"),
  newColumnName: document.getElementById("newColumnName"),
  addColumnBtn: document.getElementById("addColumnBtn"),
  addRecordBtn: document.getElementById("addRecordBtn"),
  status: document.getElementById("status"),
  tableHead: document.querySelector("#sheetTable thead"),
  tableBody: document.querySelector("#sheetTable tbody"),
  addRecordOverlay: document.getElementById("addRecordOverlay"),
  addRecordFields: document.getElementById("addRecordFields"),
  closeAddRecordBtn: document.getElementById("closeAddRecordBtn"),
  saveRecordBtn: document.getElementById("saveRecordBtn"),
  cancelRecordBtn: document.getElementById("cancelRecordBtn"),
};

function validateConfig() {
  const required = ["clientId", "spreadsheetId", "sheetName", "scope"];
  const missing = required.filter((key) => !config[key]);
  if (missing.length > 0 || config.clientId.includes("REPLACE_WITH")) {
    setStatus("Set valid values in config.js before sign in.", true);
    ui.signInBtn.disabled = true;
    return false;
  }
  return true;
}

function setStatus(message, isError = false) {
  ui.status.textContent = message;
  // Keep status colors aligned with the Catppuccin theme (see styles.css).
  ui.status.style.color = isError ? "#f38ba8" : "var(--ctp-text)";
}

function setSignedInUI(isSignedIn) {
  ui.signInBtn.disabled = !validateConfig() || isSignedIn;
  ui.signOutBtn.disabled = !isSignedIn;
  ui.refreshBtn.disabled = !isSignedIn;
  ui.nameFilter.disabled = !isSignedIn;
  ui.newColumnName.disabled = !isSignedIn;
  ui.addColumnBtn.disabled = !isSignedIn;
  ui.addRecordBtn.disabled = !isSignedIn || state.headers.length === 0;
}

function initTokenClient() {
  state.tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: config.clientId,
    scope: config.scope,
    callback: async (response) => {
      if (response.error) {
        setStatus(`OAuth error: ${response.error}`, true);
        return;
      }
      state.token = response.access_token;
      storeAccessToken(response.access_token, response.expires_in);
      setSignedInUI(true);
      setStatus("Signed in. Loading sheet...");
      await loadSheet();
    },
  });
}

function signInEveryTime() {
  if (!state.tokenClient) {
    setStatus("OAuth client not initialized yet.", true);
    return;
  }
  state.tokenClient.requestAccessToken({
    prompt: "consent",
  });
}

function signInSilently() {
  if (!state.tokenClient) return;
  // If you're already signed into Google in this browser, this usually succeeds
  // without showing any consent/login UI.
  state.tokenClient.requestAccessToken({
    prompt: "none",
  });
}

function signOut() {
  if (state.token) {
    google.accounts.oauth2.revoke(state.token);
  }
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  state.token = null;
  state.headers = [];
  state.rows = [];
  state.nameColIndex = -1;
  state.filterQuery = "";
  ui.nameFilter.value = "";
  ui.newColumnName.value = "";
  ui.tableHead.innerHTML = "";
  ui.tableBody.innerHTML = "";
  setSignedInUI(false);
  setStatus("Signed out.");
}

function authHeaders() {
  return {
    Authorization: `Bearer ${state.token}`,
    "Content-Type": "application/json",
  };
}

function storeAccessToken(accessToken, expiresInSeconds) {
  // Access tokens expire; sessionStorage keeps it across hard refresh.
  // If expires_in isn't provided, fall back to ~55 minutes.
  const expiresIn = Number(expiresInSeconds);
  const expiresAt = !Number.isNaN(expiresIn)
    ? Date.now() + expiresIn * 1000
    : Date.now() + 55 * 60 * 1000;
  sessionStorage.setItem(
    TOKEN_STORAGE_KEY,
    JSON.stringify({ accessToken, expiresAt })
  );
}

function getValidStoredToken() {
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const accessToken = parsed.accessToken;
    const expiresAt = Number(parsed.expiresAt);
    if (!accessToken || Number.isNaN(expiresAt)) return null;
    // Buffer so we don't start requests with an about-to-expire token.
    if (Date.now() > expiresAt - 20 * 1000) return null;
    return accessToken;
  } catch {
    return null;
  }
}

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE}/${config.spreadsheetId}${path}`, {
    ...options,
    headers: {
      ...authHeaders(),
      ...(options.headers || {}),
    },
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${response.status} ${response.statusText}: ${text}`);
  }
  if (response.status === 204) {
    return {};
  }
  return response.json();
}

function normalizeHeader(header) {
  return String(header || "").trim();
}

function resolveComputedColumns() {
  // Columns driven by formulas in your sheet.
  // This is matched by header name (case-insensitive).
  const find = (label) =>
    state.headers.findIndex(
      (h) => normalizeValue(h).toLowerCase() === normalizeValue(label).toLowerCase()
    );

  const computed = {
    slNoColIdx: find("SL NO"),
    pendingColIdx: find("PENDING"),
    payable300ColIdx: find("PAYABLE+300"),
    recvdAmtColIdx: find("RECVD AMT"),
    balanceColIdx: find("BALANCE"),
    fineColIdx: find("FINE"),
    jillaAbsentColIdx: find("JILLA ABSENT"),
    totalColIdx: find("TOTAL"),
  };

  const required = [
    computed.slNoColIdx,
    computed.pendingColIdx,
    computed.payable300ColIdx,
    computed.recvdAmtColIdx,
    computed.balanceColIdx,
    computed.fineColIdx,
    computed.jillaAbsentColIdx,
    computed.totalColIdx,
  ];

  const ok = required.every((idx) => idx >= 0);
  return ok ? computed : {};
}

function normalizeValue(value) {
  return String(value == null ? "" : value);
}

function toA1Column(columnIndexZeroBased) {
  let num = columnIndexZeroBased + 1;
  let label = "";
  while (num > 0) {
    const rem = (num - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    num = Math.floor((num - 1) / 26);
  }
  return label;
}

function levenshtein(a, b) {
  const aa = a.toLowerCase();
  const bb = b.toLowerCase();
  const dp = Array.from({ length: aa.length + 1 }, () =>
    new Array(bb.length + 1).fill(0)
  );
  for (let i = 0; i <= aa.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= bb.length; j += 1) dp[0][j] = j;

  for (let i = 1; i <= aa.length; i += 1) {
    for (let j = 1; j <= bb.length; j += 1) {
      const cost = aa[i - 1] === bb[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[aa.length][bb.length];
}

function fuzzyNameMatch(name, query) {
  const n = normalizeValue(name).toLowerCase().trim();
  const q = normalizeValue(query).toLowerCase().trim();
  if (!q) return true;
  if (!n) return false;
  if (n.includes(q)) return true;

  const distance = levenshtein(n, q);
  const similarity = 1 - distance / Math.max(n.length, q.length);
  return similarity >= 0.62;
}

async function loadSheet() {
  if (!state.token) {
    setStatus("Please sign in first.", true);
    return;
  }

  try {
    const range = encodeURIComponent(`${config.sheetName}!1:1000`);
    const data = await apiRequest(`/values/${range}`);
    const values = data.values || [];
    if (values.length === 0) {
      state.headers = [];
      state.rows = [];
      state.nameColIndex = -1;
      renderTable();
      setStatus("Sheet is empty.");
      return;
    }

    state.headers = (values[0] || []).map(normalizeHeader);
    state.nameColIndex = state.headers.findIndex(
      (header) => header.toLowerCase() === "name"
    );
    state.computedColumns = resolveComputedColumns();

    state.rows = values.slice(1).map((row, rowIdx) => {
      const cellValues = Array.from({ length: state.headers.length }, (_, colIdx) =>
        normalizeValue(row[colIdx])
      );
      return {
        rowNumber: rowIdx + 2,
        values: cellValues,
      };
    });

    renderTable();
    // Headers are now known; update button enable/disable state (e.g. Add record).
    setSignedInUI(true);
    setStatus(`Loaded ${state.rows.length} rows from ${config.sheetName}.`);
  } catch (error) {
    setStatus(`Load failed: ${error.message}`, true);
  }
}

function getFilteredRows() {
  if (state.nameColIndex < 0 || !state.filterQuery.trim()) {
    return state.rows;
  }
  return state.rows.filter((row) =>
    fuzzyNameMatch(row.values[state.nameColIndex], state.filterQuery)
  );
}

function renderTable() {
  ui.tableHead.innerHTML = "";
  ui.tableBody.innerHTML = "";

  if (state.headers.length === 0) {
    return;
  }

  const headerRow = document.createElement("tr");
  const rowNoTh = document.createElement("th");
  rowNoTh.textContent = "ROW";
  headerRow.appendChild(rowNoTh);

  state.headers.forEach((header, idx) => {
    const th = document.createElement("th");
    th.textContent = header || `COL_${idx + 1}`;
    headerRow.appendChild(th);
  });
  ui.tableHead.appendChild(headerRow);

  const rowsToRender = getFilteredRows();
  rowsToRender.forEach((row) => {
    const tr = document.createElement("tr");

    const rowNoTd = document.createElement("td");
    rowNoTd.textContent = String(row.rowNumber);
    tr.appendChild(rowNoTd);

    row.values.forEach((value, colIdx) => {
      const td = document.createElement("td");
      const input = document.createElement("input");
      input.className = "cell-input";
      input.type = "text";
      input.value = value;

      const computed = state.computedColumns || {};
      const isComputed =
        colIdx === computed.slNoColIdx ||
        colIdx === computed.payable300ColIdx ||
        colIdx === computed.balanceColIdx ||
        colIdx === computed.totalColIdx;
      if (isComputed) {
        input.disabled = true;
        input.title = "Auto-calculated (formula-driven).";
      }

      input.dataset.rowNumber = String(row.rowNumber);
      input.dataset.colIndex = String(colIdx);
      input.dataset.originalValue = value;

      input.addEventListener("blur", onCellBlur);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          input.blur();
        }
      });

      td.appendChild(input);
      tr.appendChild(td);
    });

    ui.tableBody.appendChild(tr);
  });
}

async function onCellBlur(event) {
  const input = event.target;
  const originalValue = input.dataset.originalValue ?? "";
  const newValue = input.value;

  if (newValue === originalValue) {
    return;
  }

  const rowNumber = Number(input.dataset.rowNumber);
  const colIndex = Number(input.dataset.colIndex);
  const a1Col = toA1Column(colIndex);
  const a1Range = `${config.sheetName}!${a1Col}${rowNumber}`;

  input.disabled = true;
  setStatus(`Saving ${a1Range}...`);

  try {
    await apiRequest(`/values/${encodeURIComponent(a1Range)}?valueInputOption=USER_ENTERED`, {
      method: "PUT",
      body: JSON.stringify({
        range: a1Range,
        majorDimension: "ROWS",
        values: [[newValue]],
      }),
    });

    input.dataset.originalValue = newValue;
    const targetRow = state.rows.find((row) => row.rowNumber === rowNumber);
    if (targetRow) {
      targetRow.values[colIndex] = newValue;
    }
    // Re-render so formula-driven columns show updated values immediately.
    renderTable();
    setStatus(`Saved ${a1Range}.`);
  } catch (error) {
    input.value = originalValue;
    setStatus(`Save failed at ${a1Range}: ${error.message}`, true);
  } finally {
    input.disabled = false;
  }
}

function openAddRecordModal() {
  if (!state.headers || state.headers.length === 0) return;

  ui.addRecordFields.innerHTML = "";

  const computed = state.computedColumns || {};
  const computedSet = new Set([
    computed.slNoColIdx,
    computed.payable300ColIdx,
    computed.balanceColIdx,
    computed.totalColIdx,
  ]);

  state.headers.forEach((header, colIdx) => {
    if (computedSet.has(colIdx)) {
      // These are formula-driven columns; we will populate formulas automatically.
      return;
    }
    const labelText = header || `COL_${colIdx + 1}`;
    const field = document.createElement("div");
    field.className = "field";

    const inputId = `addRecordInput_${colIdx}`;

    const label = document.createElement("label");
    label.setAttribute("for", inputId);
    label.textContent = labelText;

    const input = document.createElement("input");
    input.type = "text";
    input.id = inputId;
    input.dataset.colIndex = String(colIdx);
    input.value = "";

    field.appendChild(label);
    field.appendChild(input);
    ui.addRecordFields.appendChild(field);
  });

  ui.saveRecordBtn.disabled = false;
  ui.addRecordOverlay.hidden = false;
}

function closeAddRecordModal() {
  ui.addRecordOverlay.hidden = true;
  ui.saveRecordBtn.disabled = true;
}

function addRecord() {
  openAddRecordModal();
}

async function saveRecord() {
  const count = state.headers.length;
  if (!count) return;

  const computed = state.computedColumns || {};

  const inputs = Array.from(
    ui.addRecordFields.querySelectorAll('input[data-col-index]')
  );
  const newRow = Array.from({ length: count }, () => "");

  inputs.forEach((input) => {
    const idx = Number(input.dataset.colIndex);
    if (!Number.isNaN(idx) && idx >= 0 && idx < count) {
      newRow[idx] = input.value;
    }
  });

  // Auto-increment SL NO based on the last available numeric value.
  // This assumes SL NO is stored as a number or numeric string.
  if (computed.slNoColIdx >= 0) {
    let maxSl = 0;
    state.rows.forEach((r) => {
      const raw = r.values[computed.slNoColIdx];
      const n = parseInt(normalizeValue(raw), 10);
      if (!Number.isNaN(n)) maxSl = Math.max(maxSl, n);
    });
    newRow[computed.slNoColIdx] = String(maxSl + 1);
  }

  const lastCol = toA1Column(count - 1);
  const appendRange = `${config.sheetName}!A:${lastCol}`;

  ui.saveRecordBtn.disabled = true;
  setStatus("Adding record...");

  try {
    const appendRes = await apiRequest(
      `/values/${encodeURIComponent(
        appendRange
      )}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: "POST",
        body: JSON.stringify({ values: [newRow] }),
      }
    );

    const updatedRange = appendRes?.updates?.updatedRange;
    // updatedRange looks like: Sheet1!A69:L69
    const updatedCellPart = String(updatedRange || "").split("!")[1] || "";
    const leftCell = updatedCellPart.split(":")[0] || "";
    const newRowNumber = parseInt(leftCell.replace(/^[A-Z]+/, ""), 10);

    const computed = state.computedColumns || {};

    // Write formulas into computed columns for the new row.
    // This keeps your sheet behavior consistent (PAYABLE+300, BALANCE, TOTAL update automatically).
    if (newRowNumber && computed.totalColIdx >= 0) {
      const pendingLetter = toA1Column(computed.pendingColIdx);
      const payableLetter = toA1Column(computed.payable300ColIdx);
      const recvdLetter = toA1Column(computed.recvdAmtColIdx);
      const balanceLetter = toA1Column(computed.balanceColIdx);
      const fineLetter = toA1Column(computed.fineColIdx);
      const absentLetter = toA1Column(computed.jillaAbsentColIdx);
      const totalLetter = toA1Column(computed.totalColIdx);

      const data = [
        {
          range: `${config.sheetName}!${payableLetter}${newRowNumber}`,
          majorDimension: "ROWS",
          values: [[`=${pendingLetter}${newRowNumber}+300`]],
        },
        {
          range: `${config.sheetName}!${balanceLetter}${newRowNumber}`,
          majorDimension: "ROWS",
          values: [
            [`=${payableLetter}${newRowNumber}-${recvdLetter}${newRowNumber}`],
          ],
        },
        {
          range: `${config.sheetName}!${totalLetter}${newRowNumber}`,
          majorDimension: "ROWS",
          values: [
            [
              `=${balanceLetter}${newRowNumber}+${fineLetter}${newRowNumber}+${absentLetter}${newRowNumber}`,
            ],
          ],
        },
      ];

      await apiRequest(`/values:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({
          valueInputOption: "USER_ENTERED",
          data,
        }),
      });
    }

    // Clear filter so the newly-added row is visible.
    state.filterQuery = "";
    ui.nameFilter.value = "";

    closeAddRecordModal();
    await loadSheet();
    renderTable();
    setStatus("Record added.");
  } catch (error) {
    setStatus(`Add record failed: ${error.message}`, true);
    ui.saveRecordBtn.disabled = false;
  }
}

async function addColumn() {
  const newHeader = normalizeHeader(ui.newColumnName.value);
  if (!newHeader) {
    setStatus("Enter a column name.", true);
    return;
  }

  if (state.headers.some((header) => header.toLowerCase() === newHeader.toLowerCase())) {
    setStatus("Column already exists.", true);
    return;
  }

  const newColIdx = state.headers.length;
  const newColA1 = toA1Column(newColIdx);
  const headerRange = `${config.sheetName}!${newColA1}1`;

  setStatus(`Adding column ${newHeader}...`);
  ui.addColumnBtn.disabled = true;

  try {
    await apiRequest(`/values/${encodeURIComponent(headerRange)}?valueInputOption=USER_ENTERED`, {
      method: "PUT",
      body: JSON.stringify({
        range: headerRange,
        majorDimension: "ROWS",
        values: [[newHeader]],
      }),
    });
    ui.newColumnName.value = "";
    await loadSheet();
    setStatus(`Column ${newHeader} added.`);
  } catch (error) {
    setStatus(`Add column failed: ${error.message}`, true);
  } finally {
    ui.addColumnBtn.disabled = false;
  }
}

function bindEvents() {
  ui.signInBtn.addEventListener("click", signInEveryTime);
  ui.signOutBtn.addEventListener("click", signOut);
  ui.refreshBtn.addEventListener("click", loadSheet);
  ui.addColumnBtn.addEventListener("click", addColumn);
  ui.addRecordBtn.addEventListener("click", addRecord);
  ui.closeAddRecordBtn.addEventListener("click", closeAddRecordModal);
  ui.cancelRecordBtn.addEventListener("click", closeAddRecordModal);
  ui.saveRecordBtn.addEventListener("click", saveRecord);
  ui.addRecordOverlay.addEventListener("click", (event) => {
    if (event.target === ui.addRecordOverlay) {
      closeAddRecordModal();
    }
  });
  ui.nameFilter.addEventListener("input", () => {
    state.filterQuery = ui.nameFilter.value;
    renderTable();
  });
}

function init() {
  setSignedInUI(false);
  if (!validateConfig()) return;
  bindEvents();

  // Attempt to reuse an access token stored in sessionStorage.
  const stored = getValidStoredToken();
  if (stored) {
    state.token = stored;
    setSignedInUI(true);
    setStatus("Restored session token. Loading sheet...");
    loadSheet();
    return;
  }

  if (window.google && window.google.accounts && window.google.accounts.oauth2) {
    initTokenClient();
    signInSilently();
  } else {
    const checkGoogleLoaded = setInterval(() => {
      if (window.google && window.google.accounts && window.google.accounts.oauth2) {
        clearInterval(checkGoogleLoaded);
        initTokenClient();
        signInSilently();
      }
    }, 150);
  }
}

init();
