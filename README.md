# Sheets Manager (GitHub Pages + Google Sheets OAuth)

Static web app to:
- View your entire sheet in a spreadsheet-like table
- Edit any visible cell and save directly to Google Sheets
- Filter by `NAME` using case-insensitive fuzzy search
- Add new columns from the UI

## Spreadsheet details used
- Spreadsheet ID: `1fJsmfCySIilaGCisYyPhg4uqgcgSkfnmf-r-oYJJUnM`
- Sheet tab: `Sheet1`
- Header row: row `1`

## 1) Google Cloud setup

1. Open Google Cloud Console and create/select a project.
2. Enable **Google Sheets API**.
3. Configure OAuth consent screen.
4. Create OAuth Client ID:
   - Application type: **Web application**
   - Authorized JavaScript origins:
     - `http://localhost:5500` (or your local dev port)
     - `https://<your-github-username>.github.io`
   - Authorized redirect URIs are not required for this token flow.
5. Copy the OAuth client ID.

## 2) Configure app

Edit `config.js`:

- `clientId`: your Google OAuth client ID
- `spreadsheetId`: already set
- `sheetName`: already set to `Sheet1`
- `scope`: keep `https://www.googleapis.com/auth/spreadsheets`

## 3) Local run

Use any local static server.

Example using Python:

```bash
cd "/home/mgn/Sheets Manager"
python -m http.server 5500
```

Then open `http://localhost:5500`.

## 4) GitHub Pages deployment

1. Create a GitHub repository and push these files.
2. In GitHub repo settings:
   - **Pages** -> Build and deployment -> Source: **Deploy from a branch**
   - Branch: `main` (or your default branch), folder: `/ (root)`
3. Wait for deployment, then open:
   - `https://<your-github-username>.github.io/<repo-name>/`
4. Add this deployed URL origin to your OAuth client origins if needed.

## 5) Usage

1. Click **Sign in with Google** each time you open the app.
2. Edit any cell and click elsewhere (or press Enter) to save.
3. Use `Filter by NAME` for case-insensitive fuzzy search.
4. Add a new column by entering header name and clicking **Add**.
5. Click **Refresh** to reload directly from Sheets.

## Notes

- This app is static; no backend is used.
- OAuth token is in-memory for the session and not persisted by the app.
- Ensure the signed-in Google account has edit access to the sheet.
