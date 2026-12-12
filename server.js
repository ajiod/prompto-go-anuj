require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const sqlite3 = require("sqlite3").verbose();
const path = require("path");
const fs = require("fs");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new sqlite3.Database(path.join(dataDir, "prompto-go.sqlite"));

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS prompts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
    title TEXT NOT NULL, category TEXT NOT NULL, prompt TEXT NOT NULL,
    language TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);
});

const run = (sql, params=[]) => new Promise((resolve,reject) =>
  db.run(sql, params, function(err){ if(err) reject(err); else resolve({id:this.lastID, changes:this.changes}); }));
const get = (sql, params=[]) => new Promise((resolve,reject) =>
  db.get(sql, params, (err,row)=>err?reject(err):resolve(row)));
const all = (sql, params=[]) => new Promise((resolve,reject) =>
  db.all(sql, params, (err,rows)=>err?reject(err):resolve(rows)));

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: dataDir }),
  secret: process.env.SESSION_SECRET || "development-only-change-me",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7*24*60*60*1000 }
}));

const authLimiter = rateLimit({ windowMs: 15*60*1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });
const aiLimiter = rateLimit({ windowMs: 60*1000, limit: 12, standardHeaders: "draft-7", legacyHeaders: false });
const requireAuth = (req,res,next) => req.session.user ? next() : res.status(401).json({error:"Please log in first."});

app.post("/api/register", authLimiter, async (req,res) => {
  try {
    const {name,email,password} = req.body || {};
    if(!name || name.trim().length < 2) return res.status(400).json({error:"Enter your name (at least 2 characters)."});
    if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({error:"Enter a valid email address."});
    if(!password || password.length < 8) return res.status(400).json({error:"Password must be at least 8 characters."});
    const hash = await bcrypt.hash(password, 12);
    const result = await run("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)",[name.trim(),email.toLowerCase(),hash]);
    req.session.user = {id:result.id,name:name.trim(),email:email.toLowerCase()};
    res.json({user:req.session.user});
  } catch(e) {
    if(String(e.message).includes("UNIQUE")) return res.status(409).json({error:"This email is already registered."});
    console.error(e); res.status(500).json({error:"Could not create account."});
  }
});
app.post("/api/login", authLimiter, async (req,res) => {
  try {
    const {email,password} = req.body || {};
    const user = await get("SELECT * FROM users WHERE email=?",[String(email||"").toLowerCase()]);
    if(!user || !(await bcrypt.compare(password||"",user.password_hash))) return res.status(401).json({error:"Incorrect email or password."});
    req.session.user = {id:user.id,name:user.name,email:user.email};
    res.json({user:req.session.user});
  } catch(e){ console.error(e); res.status(500).json({error:"Login failed."}); }
});
app.post("/api/logout", requireAuth, (req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/me", requireAuth, (req,res)=>res.json({user:req.session.user}));

async function askGemini(system, userText) {
  const key = process.env.GEMINI_API_KEY;
  if(!key) throw new Error("AI is not configured yet. Add GEMINI_API_KEY to your .env file and restart the server.");
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const response = await fetch(url, {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ systemInstruction:{parts:[{text:system}]}, contents:[{role:"user",parts:[{text:userText}]}], generationConfig:{temperature:0.7, maxOutputTokens:3000} })
  });
  const data = await response.json();
  if(!response.ok) {
    const msg = data?.error?.message || "AI provider request failed.";
    throw new Error(msg);
  }
  return data?.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("\n").trim() || "No text response received.";
}

app.post("/api/ai", requireAuth, aiLimiter, async (req,res) => {
  try {
    const {mode="prompt", category="General", language="English", purpose="", details="", tone="Detailed", messages=[]} = req.body || {};
    const lang = language === "Hindi" ? "Hindi" : "English";
    const system = mode === "chat"
      ? `You are Prompto Go's helpful AI assistant. Reply in ${lang}. Be accurate, practical and friendly. Ask a concise follow-up if essential information is missing. Do not claim you generated an image/video/file; you only provide guidance and text unless a connected generation service exists.`
      : `You are an expert prompt engineer inside Prompto Go. Create a high-quality, ready-to-paste prompt in ${lang}. Use the user's intended platform and context when supplied. Make it specific, structured, actionable and self-contained. Include role, objective, context, constraints, output format, quality criteria and useful negative constraints where relevant. Do not promise guaranteed results. If a critical detail is missing, make a sensible clearly-labelled assumption instead of blocking. Output the final prompt first, then a short "How to use" note.`;
    let input;
    if(mode === "chat") {
      input = (messages||[]).slice(-12).map(m=>`${m.role==="assistant"?"Assistant":"User"}: ${String(m.text||"").slice(0,4000)}`).join("\n\n");
      if(!input) input = String(details||"Hello");
    } else {
      input = `Prompt category: ${category}\nPurpose/use case: ${purpose}\nDesired tone/detail: ${tone}\nExtra requirements: ${details}\nOutput language: ${lang}\nCreate the best usable prompt based on this information.`;
    }
    const answer = await askGemini(system,input);
    res.json({answer});
  } catch(e) {
    console.error("AI error:",e.message);
    res.status(502).json({error:e.message || "AI service unavailable."});
  }
});
app.post("/api/prompts", requireAuth, async (req,res) => {
  try {
    const {title,category,prompt,language="English"} = req.body || {};
    if(!prompt || !String(prompt).trim()) return res.status(400).json({error:"Prompt is empty."});
    const r = await run("INSERT INTO prompts(user_id,title,category,prompt,language) VALUES(?,?,?,?,?)",
      [req.session.user.id,String(title||"My prompt").slice(0,100),String(category||"General").slice(0,50),String(prompt).slice(0,20000),language==="Hindi"?"Hindi":"English"]);
    res.json({id:r.id});
  } catch(e){ console.error(e); res.status(500).json({error:"Could not save prompt."}); }
});
app.get("/api/prompts", requireAuth, async (req,res) => {
  try { res.json({prompts:await all("SELECT id,title,category,prompt,language,created_at FROM prompts WHERE user_id=? ORDER BY id DESC LIMIT 100",[req.session.user.id])}); }
  catch(e){ res.status(500).json({error:"Could not load prompts."}); }
});
app.delete("/api/prompts/:id", requireAuth, async (req,res) => {
  try { await run("DELETE FROM prompts WHERE id=? AND user_id=?",[Number(req.params.id),req.session.user.id]); res.json({ok:true}); }
  catch(e){ res.status(500).json({error:"Could not delete prompt."}); }
});

app.get("/api/hackathons", requireAuth, (req,res)=>res.json({ideas:[
  {title:"Smart Campus Energy Monitor",level:"Beginner–Intermediate",stack:"ESP32/ESP8266, sensors, dashboard",problem:"Campus energy usage is hard to track room by room.",solution:"Build a sensor-based dashboard that shows usage patterns and alerts for unusual consumption."},
  {title:"Accessible Study Buddy",level:"Intermediate",stack:"Web app, speech-to-text, text-to-speech",problem:"Students have different learning and accessibility needs.",solution:"Create a study workspace that turns notes into simplified explanations, quizzes and audio summaries."},
  {title:"Local Waste Sorting Guide",level:"Beginner",stack:"Mobile-first web app, image classification API",problem:"People are often unsure how to dispose of everyday waste.",solution:"Build a local-language guide with category lookup, disposal instructions and collection reminders."},
  {title:"Medicine Reminder and Inventory",level:"Intermediate",stack:"ESP8266, RTC, LCD, buzzer, web dashboard",problem:"People can miss scheduled reminders or run out of supplies.",solution:"Create a reminder prototype with schedules, acknowledgement and low-stock tracking. Include privacy and safety checks."},
  {title:"Community Water Quality Log",level:"Intermediate",stack:"IoT sensors, database, maps",problem:"Communities may lack an easy way to record water-quality observations.",solution:"Create a logging dashboard for readings, trends and verified public guidance; label sensor readings as indicative."},
  {title:"Queue Time Predictor",level:"Intermediate",stack:"Python, forecasting, web dashboard",problem:"Visitors cannot estimate waiting time at busy service counters.",solution:"Build a privacy-conscious queue tracker using anonymous counts and transparent estimates."}
]}));

app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`Prompto Go running at http://localhost:${PORT}`));
