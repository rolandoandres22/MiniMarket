import { getDatabaseState } from '../config/database.js';

export function getHealth(req, res) {
  res.status(200).json({
    status: 'ok',
    uptime: Number(process.uptime().toFixed(3)),
    timestamp: new Date().toISOString(),
    dbState: getDatabaseState()
  });
}
