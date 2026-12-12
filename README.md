# Prompto Go

An AI-powered prompt engineering web app with authentication, saved prompts, guided project builder, AI chat and hackathon idea hub.

## Requirements
- Node.js 20 or newer
- Google Gemini API key (for live AI generation)

## Run locally in VS Code
1. Extract this folder.
2. Open the folder in VS Code.
3. Open Terminal in VS Code and run:

   ```bash
   npm install
   ```

4. Copy `.env.example` to a new file named `.env`.
5. Add a long random `SESSION_SECRET` and your Gemini API key to `.env`.
6. Start the app:

   ```bash
   npm start
   ```

7. Open `http://localhost:3000` in Chrome.

## Get an AI key
Create a Gemini API key in Google AI Studio: https://aistudio.google.com/app/apikey
Keep it private in `.env`. Never paste it into `public/app.js`, HTML, screenshots or a public Git repository.

## Deploy
This is a Node.js server app, not a static-only site. Deploy it to a Node-capable host such as Google Cloud Run, Render or another Node hosting service. Set `GEMINI_API_KEY`, `SESSION_SECRET`, `GEMINI_MODEL` and `NODE_ENV=production` as server environment variables. Attach persistent storage for the `data/` directory because SQLite stores accounts, sessions and saved prompts there. For a multi-instance production deployment, replace SQLite sessions/database with a managed persistent database and shared session store.

Chrome is a web browser, not a website hosting service. Google Cloud Run is one Google option for hosting this backend.

## Features included
- Email/password registration and login; passwords hashed with bcrypt.
- Session-based authentication with SQLite session persistence.
- AI prompt generation by category, purpose, detail, style and output language.
- AI chat assistant.
- Guided Build New Things wizard.
- Hackathon starter idea hub.
- Save, copy, list and delete personal prompts.
- Responsive interface for desktop and mobile.

## Important limitations
- Prompt generation and chat use a real Gemini API call; a valid API key and internet connection are required.
- The app generates prompts, not the actual image/video/audio output. Actual media generation requires connecting a separate generation provider and account.
- The starter hackathon ideas are curated examples, not live hackathon listings.
- Review generated output before using it. AI cannot guarantee the same result on every third-party platform.
- Before public launch, configure HTTPS, a strong secret, backups, privacy policy, terms, account deletion, email verification, CSRF protection and production-grade database/session storage. Have the deployment reviewed and tested.
