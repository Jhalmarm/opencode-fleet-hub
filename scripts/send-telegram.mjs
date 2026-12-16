#!/usr/bin/env node
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

if (!TOKEN || !CHAT_ID) {
  console.error("Faltan TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID en .env");
  process.exit(1);
}

const args = process.argv.slice(2);
let text = "";
let filePath = "";
let caption = "";

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--text" && args[i + 1]) {
    text = args[++i];
  } else if (args[i] === "--file" && args[i + 1]) {
    filePath = args[++i];
  } else if (args[i] === "--caption" && args[i + 1]) {
    caption = args[++i];
  }
}

async function sendMessage(msg) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: CHAT_ID,
      text: msg,
      parse_mode: "Markdown",
    }),
  });
  const json = await res.json();
  if (!json.ok) {
    throw new Error(`Telegram sendMessage error: ${JSON.stringify(json)}`);
  }
  return json;
}

async function sendDocument(file, cap) {
  const absPath = path.resolve(file);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Archivo no encontrado: ${absPath}`);
  }
  const bytes = fs.readFileSync(absPath);
  const form = new FormData();
  form.append("chat_id", CHAT_ID);
  if (cap) form.append("caption", cap);
  form.append("document", new Blob([bytes]), path.basename(absPath));

  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendDocument`, {
    method: "POST",
    body: form,
  });
  const json = await res.json();
  if (!json.ok) {
    throw new Error(`Telegram sendDocument error: ${JSON.stringify(json)}`);
  }
  return json;
}

(async () => {
  if (!text && !filePath) {
    console.log("Usage:");
    console.log('  node scripts/send-telegram.mjs --text "Fleet summary..."');
    console.log('  node scripts/send-telegram.mjs --file README.md --caption "Docs"');
    process.exit(1);
  }
  if (text) {
    await sendMessage(text);
    console.log("Mensaje enviado a Telegram OK");
  }
  if (filePath) {
    await sendDocument(filePath, caption);
    console.log(`Archivo enviado a Telegram OK: ${path.basename(filePath)}`);
  }
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
