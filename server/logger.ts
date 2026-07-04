import fs from 'fs';
import path from 'path';

const LOGS_DIR = path.join(process.cwd(), 'output', 'logs');

// Ensure log directory exists
if (!fs.existsSync(LOGS_DIR)) {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
}

export type LogCategory = 'scraper' | 'database' | 'reddit' | 'scheduler' | 'errors';

// Memory cache for active session logging (to display on the frontend)
const memoryLogs: { timestamp: string; category: LogCategory; message: string }[] = [];

export function logMessage(category: LogCategory, message: string) {
  const timestamp = new Date().toISOString();
  const formattedLine = `[${timestamp}] [${category.toUpperCase()}] ${message}\n`;
  const filePath = path.join(LOGS_DIR, `${category}.log`);

  // Write to log file
  fs.appendFileSync(filePath, formattedLine, 'utf8');

  // If it's an error, also append to errors.log
  if (category === 'errors') {
    fs.appendFileSync(path.join(LOGS_DIR, 'errors.log'), formattedLine, 'utf8');
  }

  // Save to memory cache (limit to 500 items to avoid memory issues)
  memoryLogs.push({ timestamp, category, message });
  if (memoryLogs.length > 500) {
    memoryLogs.shift();
  }

  // Also log to Node console
  console.log(`[${category.toUpperCase()}] ${message}`);
}

export function getMemoryLogs(category?: LogCategory, limit = 100) {
  let filtered = memoryLogs;
  if (category) {
    filtered = memoryLogs.filter((l) => l.category === category);
  }
  return filtered.slice(-limit);
}

export function getFileLogs(category: LogCategory, limit = 100): string[] {
  const filePath = path.join(LOGS_DIR, `${category}.log`);
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
    return lines.slice(-limit);
  } catch (err) {
    console.error(`Failed to read log file ${category}.log:`, err);
    return [];
  }
}

export function clearLogs() {
  memoryLogs.length = 0;
  const categories: LogCategory[] = ['scraper', 'database', 'reddit', 'scheduler', 'errors'];
  for (const cat of categories) {
    const filePath = path.join(LOGS_DIR, `${cat}.log`);
    if (fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, '', 'utf8');
    }
  }
}
