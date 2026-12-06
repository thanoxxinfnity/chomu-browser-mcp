import express from "express";
import chromium from "@sparticuz/chromium";
import { chromium as playwright } from "playwright-core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";
import fs from "fs";
import path from "path";

const app = express();
const PORT = process.env.PORT || 8000;

// /tmp ki jagah /app/.chromium mein extract karein taaki ENOSPC na aaye
const CACHE_DIR = path.join(process.cwd(), ".chromium");
if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
process.env.TMPDIR = CACHE_DIR;

let cachedExecPath = null;
async function getBrowserPath() {
  if (!cachedExecPath) {
    cachedExecPath = await chromium.executablePath();
  }
  return cachedExecPath;
}

const server = new McpServer({
  name: "Chomu-Browser-MCP",
  version: "1.0.0"
});

server.tool(
  "browse_page",
  { url: z.string().url().describe("Website URL to open in headless browser") },
  async ({ url }) => {
    let browser = null;
    const tempProfile = path.join(CACHE_DIR, `profile_${Date.now()}`);
    try {
      const execPath = await getBrowserPath();
      browser = await playwright.launch({
        args: [
          ...chromium.args,
          "--disable-dev-shm-usage",
          "--no-sandbox",
          "--single-process",
          `--user-data-dir=${tempProfile}`
        ],
        executablePath: execPath,
        headless: true
      });
      const page = await browser.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
      await page.waitForTimeout(1500);
      const title = await page.title();
      const text = await page.evaluate(() => document.body.innerText);
      await browser.close();
      fs.rmSync(tempProfile, { recursive: true, force: true });

      return {
        content: [{ type: "text", text: `Title: ${title}\nURL: ${url}\n\n${text.slice(0, 8000)}` }]
      };
    } catch (err) {
      if (browser) await browser.close().catch(() => {});
      fs.rmSync(tempProfile, { recursive: true, force: true });
      return { content: [{ type: "text", text: `Browser Error: ${err.message}` }], isError: true };
    }
  }
);

const transports = {};
app.get("/sse", async (req, res) => {
  const transport = new SSEServerTransport("/messages", res);
  transports[transport.sessionId] = transport;
  res.on("close", () => delete transports[transport.sessionId]);
  await server.connect(transport);
});

app.post("/messages", async (req, res) => {
  const sessionId = req.query.sessionId;
  const transport = transports[sessionId];
  if (transport) {
    await transport.handlePostMessage(req, res);
  } else {
    res.status(400).send("Invalid session");
  }
});

app.get("/", (req, res) => {
  res.json({ status: "online", service: "Chomu Browser MCP", endpoint: "/sse" });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Chomu Browser MCP running on port ${PORT}`);
});
