import type { NextConfig } from 'next';
import path from 'path';
import fs from 'fs';

// Load root ../.env or ../blueprint/.env automatically so dextraba-v2 reuses existing credentials
function loadParentEnv(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf-8');
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key] && val) {
      process.env[key] = val;
    }
  }
}

loadParentEnv(path.resolve(process.cwd(), '.env.local'));
loadParentEnv(path.resolve(process.cwd(), '../.env'));
loadParentEnv(path.resolve(process.cwd(), '../blueprint/.env'));

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['whatsapp-web.js', 'puppeteer', 'puppeteer-core', 'qrcode'],
};

export default nextConfig;
