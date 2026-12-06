FROM mcr.microsoft.com/playwright:v1.50.0-noble

WORKDIR /app

# Official Playwright MCP globally install karein
RUN npm install -g @playwright/mcp@latest

# Default port 8000 (agar Altare apna PORT bhejega toh wo automatic use hoga)
ENV PORT=8000
EXPOSE 8000

# Shell form mein CMD taaki Altare ka $PORT automatic pick ho jaye
CMD npx @playwright/mcp@latest --headless --browser chromium --no-sandbox --isolated --port $PORT --host 0.0.0.0
