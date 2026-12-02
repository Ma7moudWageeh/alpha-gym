const { ipcMain } = require('electron');
const db = require('../db');

ipcMain.handle('bodyProgress:getByClient', async (event, { client_id }) => {
  try {
    const entries = db.prepare(`
      SELECT * FROM body_progress 
      WHERE client_id = ? 
      ORDER BY DATE(logged_at) DESC, id DESC
    `).all(client_id);
    
    return { success: true, entries };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('bodyProgress:add', async (event, payload = {}) => {
  try {
    const { client_id, weight_kg, notes, recorded_at, logged_at } = payload || {};
    const parsedWeight = parseFloat(weight_kg);
    if (!Number.isFinite(parsedWeight) || parsedWeight <= 0) {
      return { error: 'Please enter a valid positive weight in kg.' };
    }

    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const todayStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    const defaultTs = `${todayStr} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;

    const rawDate = recorded_at || logged_at;
    const loggedAt = rawDate && String(rawDate).trim() ? String(rawDate).trim() : defaultTs;
    const loggedDate = loggedAt.slice(0, 10);

    const result = db.transaction(() => {
      const res = db.prepare(`
        INSERT INTO body_progress (client_id, weight_kg, notes, logged_at)
        VALUES (?, ?, ?, ?)
      `).run(client_id, parsedWeight, notes || null, loggedAt);

      const latest = db.prepare(`
        SELECT id, logged_at FROM body_progress
        WHERE client_id = ?
        ORDER BY DATE(logged_at) DESC, id DESC
        LIMIT 1
      `).get(client_id);

      // Update client's current weight only if logged date is today or this is the newest entry
      if (loggedDate === todayStr || !latest || Number(latest.id) === Number(res.lastInsertRowid)) {
        db.prepare(`
          UPDATE clients SET weight_kg = ? WHERE id = ?
        `).run(parsedWeight, client_id);
      }

      return res.lastInsertRowid;
    })();

    return { success: true, id: result };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('bodyProgress:delete', async (event, { id }) => {
  try {
    db.prepare('DELETE FROM body_progress WHERE id = ?').run(id);
    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
});
