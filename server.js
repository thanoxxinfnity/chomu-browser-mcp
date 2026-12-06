import express from "express";
import chromium from "@sparticuz/chromium";
import { chromium as playwright } from "playwright-core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";

const app = express();
const PORT = process.env.PORT || 8000;

const server = new McpServer({
  name: "Chomu-Browser-MCP",
  version: "1.0.0"
});

// Tool: Kisi bhi webpage ko real browser mein khol kar text aur links nikalna
server.tool(
  "browse_page",
  { url: z.string().url().describe("Website URL to open in headless browser") },
  async ({ url }) => {
    let browser = null;
    try {
      browser = await playwright.launch({
        args: chromium.args,
        executablePath: await chromium.executablePath(),
        headless: true
      });
      const page = await browser.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
      await page.waitForTimeout(2000);
      const title = await page.title();
      const text = await page.evaluate(() => document.body.innerText);
      await browser.close();
      return {
        content: [{ type: "text", text: `Title: ${title}\nURL: ${url}\n\n${text.slice(0, 8000)}` }]
      };
    } catch (err) {
      if (browser) await browser.close();
      return { content: [{ type: "text", text: `Browser Error: ${err.message}` }], isError: true };
    }
  }
);

let transport;
app.get("/sse", async (req, res) => {
  transport = new SSEServerTransport("/messages", res);
  await server.connect(transport);
});

app.post("/messages", async (req, res) => {
  if (transport) await transport.handlePostMessage(req, res);
});

app.get("/", (req, res) => {
  res.json({ status: "online", service: "Chomu Browser MCP", endpoint: "/sse" });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Chomu Browser MCP running on port ${PORT}`);
});
