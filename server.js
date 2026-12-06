import express from "express";
import fs from "fs";
import path from "path";
import os from "os";
import chromium from "@sparticuz/chromium";
import { chromium as playwrightChromium } from "playwright-core";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";

const app = express();

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.sendStatus(200);
  next();
});

const PORT = process.env.PORT || 8000;

// /tmp se saare temporary browser/playwright/cache folders saaf karein (/tmp/chromium binary ko chhodkar)
function purgeTempCaches() {
  try {
    const tmpDir = os.tmpdir();
    for (const entry of fs.readdirSync(tmpDir)) {
      if (
        entry.startsWith("aura_pw_") ||
        entry.startsWith("playwright") ||
        entry.startsWith("chromium-") ||
        entry.startsWith(".org.chromium.") ||
        entry === "Crashpad" ||
        entry === "core-dumps"
      ) {
        fs.rmSync(path.join(tmpDir, entry), { recursive: true, force: true });
      }
    }
  } catch {}
}

// Startup par purana kachra saaf karein
purgeTempCaches();

async function browsePageClean(targetUrl) {
  let browser = null;
  let context = null;

  try {
    const execPath = await chromium.executablePath();
    const safeArgs = [
      ...chromium.args.filter(arg => !arg.startsWith("--user-data-dir")),
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-crash-reporter",
      "--disable-breakpad",
      "--no-first-run",
      "--disk-cache-size=1",
      "--media-cache-size=1",
      "--aggressive-cache-discard"
    ];

    // Ephemeral incognito browser launch (disk par persistent profile folder nahi banega)
    browser = await playwrightChromium.launch({
      executablePath: execPath,
      headless: true,
      args: safeArgs
    });

    context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      userAgent:
        "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36"
    });

    const page = await context.newPage();

    // Heavy images/fonts/media block karein taaki RAM aur disk cache bilkul na bhare
    await page.route("**/*", route => {
      const type = route.request().resourceType();
      if (type === "image" || type === "media" || type === "font") {
        return route.abort();
      }
      return route.continue();
    });

    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
    await page.waitForTimeout(800); // JS-rendered sites ke liye chhota wait

    const title = await page.title();
    const bodyText = await page.evaluate(() => document.body?.innerText || "");

    const cleanText = `Title: ${title}\n\n${bodyText.replace(/\n{3,}/g, "\n\n").trim()}`;
    return cleanText.slice(0, 15000);
  } finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    // Har call ke baad bache hue /tmp/playwright* aur /tmp/chromium-* turant wipe karein
    purgeTempCaches();
  }
}

const transports = new Map();

function createMcpServer() {
  const server = new Server(
    { name: "chomu-browser-mcp", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "browse_page",
        description: "Open a webpage in headless Chromium and extract clean text content.",
        inputSchema: {
          type: "object",
          properties: {
            url: { type: "string", description: "Full http/https URL to visit" }
          },
          required: ["url"]
        }
      }
    ]
  }));

  server.setRequestHandler(CallToolRequestSchema, async request => {
    if (request.params.name !== "browse_page") {
      throw new Error(`Unknown tool: ${request.params.name}`);
    }
    const url = String(request.params.arguments?.url || "").trim();
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return {
        content: [{ type: "text", text: "Invalid URL. Must start with http:// or https://" }],
        isError: true
      };
    }

    try {
      const text = await browsePageClean(url);
      return {
        content: [{ type: "text", text }]
      };
    } catch (err) {
      return {
        content: [{ type: "text", text: `Browser Error: ${err.message}` }],
        isError: true
      };
    }
  });

  return server;
}

app.get("/sse", async (req, res) => {
  const transport = new SSEServerTransport("/messages", res);
  transports.set(transport.sessionId, transport);

  res.on("close", () => {
    transports.delete(transport.sessionId);
  });

  const server = createMcpServer();
  await server.connect(transport);
});

app.post("/messages", async (req, res) => {
  const sessionId = req.query.sessionId;
  const transport = transports.get(sessionId);
  if (!transport) {
    return res.status(404).send("Session not found");
  }
  await transport.handlePostMessage(req, res);
});

app.get("/", (req, res) => {
  res.json({ status: "online", service: "AURA Browser MCP Server" });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`AURA Browser MCP Server listening on port ${PORT}`);
});
    
