import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import os from "os";
import { chromium } from "playwright";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";

const app = express();
app.use(cors());

const PORT = process.env.PORT || 8000;

function cleanStaleTempDirs() {
  try {
    const tmpDir = os.tmpdir();
    for (const entry of fs.readdirSync(tmpDir)) {
      if (entry.startsWith("aura_pw_")) {
        fs.rmSync(path.join(tmpDir, entry), { recursive: true, force: true });
      }
    }
  } catch {}
}
cleanStaleTempDirs();

async function browsePageClean(targetUrl) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "aura_pw_"));
  let context = null;

  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--no-first-run",
        "--no-zygote",
        "--single-process",
        "--disk-cache-size=1"
      ]
    });

    const page = context.pages()[0] || (await context.newPage());
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
    const title = await page.title();
    const bodyText = await page.evaluate(() => document.body?.innerText || "");

    const cleanText = `Title: ${title}\n\n${bodyText.replace(/\n{3,}/g, "\n\n").trim()}`;
    return cleanText.slice(0, 15000);
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

const transports = new Map();

function createMcpServer() {
  const server = new Server(
    { name: "aura-browser-mcp", version: "1.0.0" },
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
                   
