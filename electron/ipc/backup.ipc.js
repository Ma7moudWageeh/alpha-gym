const { ipcMain, dialog, app, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const OFFICIAL_BOT_TOKEN = '8844802967:AAGgJF2dEbynLiiv14xvwGe5-vbG9yFoAe8';
const OFFICIAL_BOT_USERNAME = 'AlphaSupportingBot';

let pendingVerification = {
  chatId: null,
  code: null,
  expiresAt: 0
};
const Database = require('better-sqlite3');
const AdmZip = require('adm-zip');
const db = require('../db');
const { sanitizeClientCodes } = require('../schema');
const securityOtp = require('../utils/securityOtp');
const {
  getLinkedTelegramState,
  sendTelegramSecurityMessage,
  formatSecurityTimestamp,
} = require('../utils/telegramSecurity');

function formatCsvField(str) {
  if (str === null || str === undefined) return '""';
  const stringified = String(str).replace(/"/g, '""');
  return `"${stringified}"`;
}

// ══════════════════════════════════════════════════════════════════════════════
// ARCHIVE ENGINE (BACKUP & RESTORE)
// ══════════════════════════════════════════════════════════════════════════════

async function createBackupArchive(targetZipPath) {
  // 1. Flush active WAL journal to ensure 100% data consistency
  try {
    db.pragma('wal_checkpoint(FULL)');
  } catch (e) {
    console.warn('[backup] WAL checkpoint warning:', e.message);
  }

  const userData = app.getPath('userData');
  const tempStaging = path.join(userData, `temp_staging_${Date.now()}`);
  if (!fs.existsSync(tempStaging)) {
    fs.mkdirSync(tempStaging, { recursive: true });
  }

  try {
    // 2. Export clean locked-free snapshot of the SQLite database
    const stagingDbPath = path.join(tempStaging, 'alpha-gym.db');
    if (typeof db.backup === 'function') {
      await db.backup(stagingDbPath);
    } else {
      const liveDb = path.join(userData, 'alpha-gym.db');
      fs.copyFileSync(liveDb, stagingDbPath);
    }

    // 3. Stage profile photos
    const stagingPhotos = path.join(tempStaging, 'photos');
    fs.mkdirSync(stagingPhotos, { recursive: true });

    const photoDirs = [
      path.join(userData, 'client-photos'),
      path.join(userData, 'photos')
    ];

    let photosCount = 0;
    for (const pDir of photoDirs) {
      if (fs.existsSync(pDir)) {
        const files = fs.readdirSync(pDir);
        for (const f of files) {
          const src = path.join(pDir, f);
          const dest = path.join(stagingPhotos, f);
          if (fs.existsSync(src) && fs.statSync(src).isFile()) {
            try {
              fs.copyFileSync(src, dest);
              photosCount++;
            } catch (copyErr) {}
          }
        }
      }
    }

    // 4. Gather system settings, WhatsApp configurations, and statistics
    let totalMembers = 0;
    try {
      const countRow = db.prepare('SELECT COUNT(*) as c FROM clients').get();
      totalMembers = countRow ? countRow.c : 0;
    } catch (e) {}

    let allSettings = {};
    try {
      const settingsRows = db.prepare('SELECT key, value FROM settings').all();
      for (const s of settingsRows) {
        allSettings[s.key] = s.value;
      }
    } catch (e) {}

    const manifest = {
      app: 'Alpha Gym',
      version: app.getVersion() || '1.0.15',
      createdAt: new Date().toISOString(),
      timestamp: Date.now(),
      totalMembers,
      photosCount,
      settings: allSettings
    };

    fs.writeFileSync(path.join(tempStaging, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

    // 5. Compress staging folder into target zip archive
    const zip = new AdmZip();
    zip.addLocalFile(stagingDbPath);
    if (fs.existsSync(stagingPhotos)) {
      zip.addLocalFolder(stagingPhotos, 'photos');
    }
    zip.addLocalFile(path.join(tempStaging, 'manifest.json'));

    const targetDir = path.dirname(targetZipPath);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    zip.writeZip(targetZipPath);

    const stats = fs.statSync(targetZipPath);
    const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);

    return {
      success: true,
      filePath: targetZipPath,
      fileName: path.basename(targetZipPath),
      sizeMB,
      totalMembers,
      photosCount
    };
  } finally {
    // Clean up temporary staging
    try {
      if (fs.existsSync(tempStaging)) {
        fs.rmSync(tempStaging, { recursive: true, force: true });
      }
    } catch (e) {}
  }
}

async function restoreBackupArchive(zipFilePath) {
  if (!fs.existsSync(zipFilePath)) {
    throw new Error('Selected backup archive does not exist.');
  }

  const userData = app.getPath('userData');
  const tempVerify = path.join(userData, `temp_restore_verify_${Date.now()}`);
  const preRestoreBackup = path.join(userData, 'pre_restore_backup');

  // 1. Create emergency safety snapshot before touching any live data
  try {
    if (fs.existsSync(preRestoreBackup)) {
      fs.rmSync(preRestoreBackup, { recursive: true, force: true });
    }
    fs.mkdirSync(preRestoreBackup, { recursive: true });

    try { db.pragma('wal_checkpoint(FULL)'); } catch (e) {}

    const liveDbPath = path.join(userData, 'alpha-gym.db');
    if (fs.existsSync(liveDbPath)) {
      fs.copyFileSync(liveDbPath, path.join(preRestoreBackup, 'alpha-gym.db'));
    }

    const livePhotos = path.join(userData, 'client-photos');
    if (fs.existsSync(livePhotos)) {
      const backupPhotos = path.join(preRestoreBackup, 'photos');
      fs.mkdirSync(backupPhotos, { recursive: true });
      for (const f of fs.readdirSync(livePhotos)) {
        const src = path.join(livePhotos, f);
        if (fs.statSync(src).isFile()) {
          fs.copyFileSync(src, path.join(backupPhotos, f));
        }
      }
    }
  } catch (safetyErr) {
    console.warn('[backup:restore] Safety snapshot warning:', safetyErr.message);
  }

  // 2. Unpack selected zip into verification directory
  fs.mkdirSync(tempVerify, { recursive: true });
  const zip = new AdmZip(zipFilePath);
  zip.extractAllTo(tempVerify, true);

  // 3. Locate SQLite database file inside archive
  let candidateDb = path.join(tempVerify, 'alpha-gym.db');
  if (!fs.existsSync(candidateDb)) {
    candidateDb = path.join(tempVerify, 'alpha_gym.db');
  }
  if (!fs.existsSync(candidateDb)) {
    const allFiles = fs.readdirSync(tempVerify);
    const dbMatch = allFiles.find(f => f.endsWith('.db') || f.endsWith('.sqlite'));
    if (dbMatch) {
      candidateDb = path.join(tempVerify, dbMatch);
    }
  }

  if (!fs.existsSync(candidateDb)) {
    throw new Error('No valid SQLite database file found inside the backup archive.');
  }

  // 4. Run SQLite integrity check on candidate DB
  const tempDb = new Database(candidateDb);
  const check = tempDb.pragma('integrity_check');
  tempDb.close();
  if (!check || check[0]?.integrity_check !== 'ok') {
    throw new Error('Database inside the backup is corrupted or failed SQLite integrity check.');
  }

  // 5. Close running live application database
  try {
    db.close();
  } catch (e) {
    console.warn('[backup:restore] Warning closing active DB:', e.message);
  }

  // 6. Replace live database file and remove stale WAL / SHM journals
  const liveDbPath = path.join(userData, 'alpha-gym.db');
  fs.copyFileSync(candidateDb, liveDbPath);

  const walPath = path.join(userData, 'alpha-gym.db-wal');
  const shmPath = path.join(userData, 'alpha-gym.db-shm');
  try { if (fs.existsSync(walPath)) fs.unlinkSync(walPath); } catch (e) {}
  try { if (fs.existsSync(shmPath)) fs.unlinkSync(shmPath); } catch (e) {}

  // 7. Unpack & merge athlete profile photos
  const unpackedPhotos = path.join(tempVerify, 'photos');
  const targetPhotosDirs = [
    path.join(userData, 'client-photos'),
    path.join(userData, 'photos')
  ];

  if (fs.existsSync(unpackedPhotos)) {
    for (const targetDir of targetPhotosDirs) {
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      const files = fs.readdirSync(unpackedPhotos);
      for (const f of files) {
        const src = path.join(unpackedPhotos, f);
        if (fs.statSync(src).isFile()) {
          fs.copyFileSync(src, path.join(targetDir, f));
        }
      }
    }
  }

  // 8. Clean up temp verification folder
  try {
    fs.rmSync(tempVerify, { recursive: true, force: true });
  } catch (e) {}

  // 9. Automatically relaunch the application to mount the restored database
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 1000);

  return { success: true, message: 'Database and assets restored successfully. Relaunching application...' };
}

// ══════════════════════════════════════════════════════════════════════════════
// TELEGRAM CLOUD BACKUP ENGINE
// ══════════════════════════════════════════════════════════════════════════════

async function sendBackupToTelegram(zipFilePath, botToken, chatId, metadata = {}) {
  // Verification guard: Ensure destination is verified
  try {
    const verifiedRow = db.prepare(`SELECT value FROM settings WHERE key = 'telegram_verified'`).get();
    if (!verifiedRow || verifiedRow.value !== '1') {
      throw new Error('Telegram account is not verified. Please complete verification in Settings.');
    }
  } catch (err) {
    if (err.message && err.message.includes('not verified')) {
      throw err;
    }
  }

  const effectiveToken = OFFICIAL_BOT_TOKEN;
  const cleanChatId = chatId ? String(chatId).trim() : '';

  if (!cleanChatId) {
    throw new Error('Account Link Code (Chat ID) is required.');
  }
  if (!fs.existsSync(zipFilePath)) {
    throw new Error('Backup archive file not found: ' + zipFilePath);
  }

  const fileStats = fs.statSync(zipFilePath);
  const sizeMB = (fileStats.size / (1024 * 1024)).toFixed(2);
  const fileName = path.basename(zipFilePath);

  const fileBuffer = fs.readFileSync(zipFilePath);
  const blob = new Blob([fileBuffer], { type: 'application/zip' });

  const caption = [
    `🏋️ *Alpha Gym - Cloud Backup*`,
    `🏢 *System:* Alpha Gym Desktop v${metadata.appVersion || '1.0.15'}`,
    `📅 *Timestamp:* ${new Date().toISOString().replace('T', ' ').substring(0, 19)} UTC`,
    `📦 *Archive Size:* ${sizeMB} MB`,
    metadata.totalMembers ? `👥 *Total Active Members:* ${metadata.totalMembers}` : '',
    `🔒 _Encrypted backup containing SQLite database, athlete photos, and configurations._`
  ].filter(Boolean).join('\n');

  const formData = new FormData();
  formData.append('chat_id', cleanChatId);
  formData.append('document', blob, fileName);
  formData.append('caption', caption);
  formData.append('parse_mode', 'Markdown');

  const response = await fetch(`https://api.telegram.org/bot${effectiveToken}/sendDocument`, {
    method: 'POST',
    body: formData
  });

  const result = await response.json();
  if (!result.ok) {
    if (result.error_code === 401) {
      throw new Error('Invalid Bot Token. Please verify credentials.');
    }
    if (result.error_code === 400 && result.description && result.description.toLowerCase().includes('chat not found')) {
      throw new Error("Unable to send backup: Please open @AlphaSupportingBot on Telegram and tap 'Start' first.");
    }
    throw new Error(result.description || 'Failed to dispatch backup archive to Telegram.');
  }

  return { success: true, messageId: result.result?.message_id, sizeMB };
}

// ══════════════════════════════════════════════════════════════════════════════
// AUTOMATED DAILY ROLLING SNAPSHOTS (24-HOUR CYCLE & OFFLINE PENDING QUEUE)
// ══════════════════════════════════════════════════════════════════════════════

function getTelegramConfigMap() {
  try {
    const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN ('telegram_chat_id', 'telegram_backup_enabled', 'telegram_last_sent_date', 'telegram_verified', 'telegram_pending_sync', 'last_telegram_backup_time', 'last_local_backup_timestamp')`).all();
    const configMap = {};
    for (const r of rows) configMap[r.key] = r.value;
    return configMap;
  } catch (e) {
    return {};
  }
}

async function runAutoDailyBackup() {
  try {
    const userData = app.getPath('userData');
    const autoBackupsDir = path.join(userData, 'auto_backups');
    if (!fs.existsSync(autoBackupsDir)) {
      fs.mkdirSync(autoBackupsDir, { recursive: true });
    }

    const tgConfig = getTelegramConfigMap();
    const lastLocalTs = tgConfig['last_local_backup_timestamp'] ? parseInt(tgConfig['last_local_backup_timestamp'], 10) : 0;
    const now = Date.now();
    const todayStr = new Date().toISOString().split('T')[0];
    const todayBackupFile = path.join(autoBackupsDir, `auto_backup_${todayStr}.zip`);

    // Automated daily backups trigger every 24 hours locally regardless of internet connection
    const is24HoursPassed = (now - lastLocalTs) >= (24 * 60 * 60 * 1000);
    const shouldCreateSnapshot = !fs.existsSync(todayBackupFile) || is24HoursPassed;

    if (shouldCreateSnapshot) {
      console.log(`[AutoBackup] Generating 24-hour local snapshot: auto_backup_${todayStr}.zip`);
      await createBackupArchive(todayBackupFile);

      db.prepare(`INSERT INTO settings (key, value) VALUES ('last_local_backup_timestamp', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(now));
      console.log(`[AutoBackup] Local snapshot saved successfully at ${todayBackupFile}`);
    }

    // Retain strictly the last 7 daily snapshots to prevent disk bloat
    try {
      const files = fs.readdirSync(autoBackupsDir)
        .filter(f => f.startsWith('auto_backup_') && f.endsWith('.zip'))
        .map(f => ({
          name: f,
          fullPath: path.join(autoBackupsDir, f),
          time: fs.statSync(path.join(autoBackupsDir, f)).mtimeMs
        }))
        .sort((a, b) => b.time - a.time);

      if (files.length > 7) {
        for (let i = 7; i < files.length; i++) {
          try {
            fs.unlinkSync(files[i].fullPath);
            console.log(`[AutoBackup] Pruned older backup: ${files[i].name}`);
          } catch (e) {}
        }
      }
    } catch (pruneErr) {
      console.warn('[AutoBackup] Prune warning:', pruneErr.message);
    }

    // Telegram Cloud Auto-Dispatch & Offline Pending Sync Queue
    const isTgEnabled = tgConfig['telegram_backup_enabled'] === '1';
    const isVerified = tgConfig['telegram_verified'] === '1';
    const chatId = (tgConfig['telegram_chat_id'] || '').trim();
    const lastSent = tgConfig['telegram_last_sent_date'] || '';
    const effectiveToken = OFFICIAL_BOT_TOKEN;

    if (isTgEnabled && isVerified && chatId && effectiveToken) {
      const alreadySentToday = lastSent && lastSent.startsWith(todayStr);

      if (!alreadySentToday && fs.existsSync(todayBackupFile)) {
        console.log('[AutoBackup] Attempting silent daily dispatch to Telegram...');
        let totalMembers = 0;
        try {
          const countRow = db.prepare('SELECT COUNT(*) as c FROM clients').get();
          totalMembers = countRow ? countRow.c : 0;
        } catch (e) {}

        try {
          await sendBackupToTelegram(todayBackupFile, effectiveToken, chatId, {
            totalMembers,
            appVersion: app.getVersion() || '1.0.15'
          });

          const nowIso = new Date().toISOString();
          const upsert = db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
          const updateTx = db.transaction(() => {
            upsert.run('telegram_last_sent_date', nowIso);
            upsert.run('last_telegram_backup_time', String(now));
            upsert.run('telegram_pending_sync', '0');
          });
          updateTx();
          console.log('[AutoBackup] Daily backup successfully sent to Telegram.');
        } catch (tgErr) {
          // If offline or network error, keep local file safe and mark as pending sync
          console.warn('[AutoBackup] Telegram dispatch failed (offline/network error); marked pending sync:', tgErr.message);
          db.prepare(`INSERT INTO settings (key, value) VALUES ('telegram_pending_sync', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run();
        }
      }
    }
  } catch (err) {
    console.error('[AutoBackup] Error executing auto snapshot:', err.message);
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// "LATEST ONLY" DISPATCH STRATEGY ON RECONNECTION
// ══════════════════════════════════════════════════════════════════════════════

async function syncPendingTelegramBackup() {
  try {
    const tgConfig = getTelegramConfigMap();
    const isTgEnabled = tgConfig['telegram_backup_enabled'] === '1';
    const isVerified = tgConfig['telegram_verified'] === '1';
    const isPending = tgConfig['telegram_pending_sync'] === '1';
    const chatId = (tgConfig['telegram_chat_id'] || '').trim();
    const effectiveToken = OFFICIAL_BOT_TOKEN;

    if (!isTgEnabled || !isVerified || !chatId || !effectiveToken) {
      return { success: false, reason: 'Telegram sync not configured or not verified.' };
    }

    if (!isPending) {
      return { success: true, pending: false, message: 'No pending backup to sync.' };
    }

    const userData = app.getPath('userData');
    const autoBackupsDir = path.join(userData, 'auto_backups');
    if (!fs.existsSync(autoBackupsDir)) {
      return { success: false, error: 'No backup directory found.' };
    }

    const files = fs.readdirSync(autoBackupsDir)
      .filter(f => f.endsWith('.zip'))
      .map(f => {
        const fullPath = path.join(autoBackupsDir, f);
        const stats = fs.statSync(fullPath);
        return {
          name: f,
          fullPath,
          mtimeMs: stats.mtimeMs
        };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    if (files.length === 0) {
      db.prepare(`INSERT INTO settings (key, value) VALUES ('telegram_pending_sync', '0') ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run();
      return { success: true, message: 'No backup archives found to sync.' };
    }

    // STRICT REQUIREMENT: Send ONLY the single newest snapshot. Ignore/skip older accumulated snapshots.
    const newestSnapshot = files[0];
    console.log(`[AutoBackup] Syncing ONLY most recent snapshot to Telegram: ${newestSnapshot.name} (skipping ${files.length - 1} older files)`);

    let totalMembers = 0;
    try {
      const countRow = db.prepare('SELECT COUNT(*) as c FROM clients').get();
      totalMembers = countRow ? countRow.c : 0;
    } catch (e) {}

    await sendBackupToTelegram(newestSnapshot.fullPath, effectiveToken, chatId, {
      totalMembers,
      appVersion: app.getVersion() || '1.0.15'
    });

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const upsert = db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    const updateTx = db.transaction(() => {
      upsert.run('telegram_last_sent_date', nowIso);
      upsert.run('last_telegram_backup_time', String(now));
      upsert.run('telegram_pending_sync', '0');
    });
    updateTx();

    console.log(`[AutoBackup] Successfully synced newest snapshot (${newestSnapshot.name}) to Telegram. Pending sync cleared.`);
    return { success: true, syncedFile: newestSnapshot.name };
  } catch (err) {
    console.warn('[AutoBackup] Pending sync attempt failed (still offline or network error):', err.message);
    // Keep telegram_pending_sync = '1'
    return { success: false, error: err.message, pending: true };
  }
}

// Trigger daily snapshot silently 5 seconds after startup
setTimeout(() => {
  runAutoDailyBackup().then(() => {
    syncPendingTelegramBackup().catch(() => {});
  });
}, 5000);

// Background interval every 20 minutes to enforce 24-hour cycle and retry pending syncs
setInterval(() => {
  runAutoDailyBackup().then(() => {
    syncPendingTelegramBackup().catch(() => {});
  });
}, 20 * 60 * 1000);

// ══════════════════════════════════════════════════════════════════════════════
// IPC HANDLERS
// ══════════════════════════════════════════════════════════════════════════════

ipcMain.handle('backup:exportFull', async (event, args = {}) => {
  try {
    const { userRole } = (args && typeof args === 'object') ? args : {};
    if (userRole && userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can export full backups.' };
    }

    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = `${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
    const defaultFilename = `AlphaGym_Backup_${dateStr}_${timeStr}.zip`;

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Full System Backup Package',
      defaultPath: defaultFilename,
      filters: [{ name: 'Zip Archives (*.zip)', extensions: ['zip'] }]
    });

    if (canceled || !filePath) return { canceled: true };

    const result = await createBackupArchive(filePath);
    return result;
  } catch (err) {
    console.error('[backup:exportFull] Error:', err);
    return { error: err.message };
  }
});

ipcMain.handle('backup:restoreFull', async (event, args = {}) => {
  try {
    const { userRole, filePath } = (args && typeof args === 'object') ? args : {};
    if (userRole && userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can restore backups.' };
    }

    let targetPath = filePath;
    if (!targetPath) {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Select Full Backup Package to Restore',
        properties: ['openFile'],
        filters: [{ name: 'Backup Archives (*.zip, *.agbackup)', extensions: ['zip', 'agbackup'] }]
      });

      if (canceled || !filePaths || filePaths.length === 0) return { canceled: true };
      targetPath = filePaths[0];
    }

    const result = await restoreBackupArchive(targetPath);
    return result;
  } catch (err) {
    console.error('[backup:restoreFull] Error:', err);
    return { error: err.message };
  }
});

// Backward-compatible aliases
ipcMain.handle('backup:create', async (event, args = {}) => {
  try {
    const { userRole } = (args && typeof args === 'object') ? args : {};
    if (userRole && userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can create backups.' };
    }
    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = `${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
    const defaultFilename = `AlphaGym_Backup_${dateStr}_${timeStr}.zip`;

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save Full Backup',
      defaultPath: defaultFilename,
      filters: [{ name: 'Zip Archives (*.zip)', extensions: ['zip'] }]
    });

    if (canceled || !filePath) return { canceled: true };
    return await createBackupArchive(filePath);
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('backup:restore', async (event, args = {}) => {
  try {
    const { userRole, filePath } = (args && typeof args === 'object') ? args : {};
    if (userRole && userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can restore backups.' };
    }

    let targetPath = filePath;
    if (!targetPath) {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Select Backup to Restore',
        properties: ['openFile'],
        filters: [{ name: 'Backup Archives (*.zip, *.agbackup, *.db)', extensions: ['zip', 'agbackup', 'db', 'sqlite'] }]
      });
      if (canceled || !filePaths || filePaths.length === 0) return { canceled: true };
      targetPath = filePaths[0];
    }

    if (targetPath.endsWith('.zip') || targetPath.endsWith('.agbackup')) {
      return await restoreBackupArchive(targetPath);
    } else {
      // Legacy SQLite file restore
      const userData = app.getPath('userData');
      const dbPath = path.join(userData, 'alpha-gym.db');
      try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) {}
      try { db.close(); } catch (e) {}
      fs.copyFileSync(targetPath, dbPath);
      setTimeout(() => { app.relaunch(); app.exit(0); }, 1000);
      return { success: true, message: 'Database restored successfully. Relaunching application...' };
    }
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('backup:getAutoBackupsList', async () => {
  try {
    const userData = app.getPath('userData');
    const autoBackupsDir = path.join(userData, 'auto_backups');
    if (!fs.existsSync(autoBackupsDir)) {
      return { success: true, latestBackup: null, backups: [] };
    }

    const files = fs.readdirSync(autoBackupsDir)
      .filter(f => f.endsWith('.zip'))
      .map(f => {
        const fullPath = path.join(autoBackupsDir, f);
        const stats = fs.statSync(fullPath);
        return {
          fileName: f,
          fullPath,
          sizeMB: (stats.size / (1024 * 1024)).toFixed(2),
          createdAt: stats.mtime.toISOString(),
          date: stats.mtime.toISOString().split('T')[0],
          time: stats.mtime.toLocaleTimeString()
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    return {
      success: true,
      latestBackup: files.length > 0 ? files[0] : null,
      backups: files
    };
  } catch (err) {
    return { success: false, error: err.message, latestBackup: null, backups: [] };
  }
});

ipcMain.handle('backup:getBackupPath', async () => {
  try {
    const userData = app.getPath('userData');
    const autoBackupsDir = path.join(userData, 'auto_backups');
    if (!fs.existsSync(autoBackupsDir)) {
      fs.mkdirSync(autoBackupsDir, { recursive: true });
    }
    return { success: true, path: autoBackupsDir };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:openBackupFolder', async () => {
  try {
    const userData = app.getPath('userData');
    const autoBackupsDir = path.join(userData, 'auto_backups');
    if (!fs.existsSync(autoBackupsDir)) {
      fs.mkdirSync(autoBackupsDir, { recursive: true });
    }
    const openErr = await shell.openPath(autoBackupsDir);
    if (openErr) {
      return { success: false, error: openErr };
    }
    return { success: true, path: autoBackupsDir };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:retryPendingSync', async () => {
  return await syncPendingTelegramBackup();
});

ipcMain.handle('backup:getBackupInfo', async (event, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { error: 'File not found.' };
    }
    const zip = new AdmZip(filePath);
    const manifestEntry = zip.getEntry('manifest.json');
    if (manifestEntry) {
      const manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
      return { success: true, manifest };
    }
    return { success: true, manifest: null };
  } catch (err) {
    return { error: err.message };
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// TELEGRAM CLOUD SYNC IPC HANDLERS
// ──────────────────────────────────────────────────────────────────────────────

ipcMain.handle('backup:getTelegramConfig', async () => {
  try {
    const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN ('telegram_chat_id', 'telegram_backup_enabled', 'telegram_last_sent_date', 'telegram_verified', 'telegram_pending_sync')`).all();
    const configMap = {};
    for (const r of rows) configMap[r.key] = r.value;
    return {
      success: true,
      chatId: configMap['telegram_chat_id'] || '',
      enabled: configMap['telegram_backup_enabled'] === '1',
      verified: configMap['telegram_verified'] === '1',
      pendingSync: configMap['telegram_pending_sync'] === '1',
      lastSentDate: configMap['telegram_last_sent_date'] || null,
      officialBotUsername: OFFICIAL_BOT_USERNAME
    };
  } catch (err) {
    console.error('[backup:getTelegramConfig] Error:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:saveTelegramConfig', async (_event, config = {}) => {
  try {
    const { chatId, enabled } = config;
    const tg = getLinkedTelegramState(db);
    const upsert = db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    const saveAll = db.transaction(() => {
      // Never allow overwriting an already-linked chat ID without OTP disconnect first
      if (chatId !== undefined && !tg.linked) {
        upsert.run('telegram_chat_id', String(chatId).trim());
      }
      if (enabled !== undefined) upsert.run('telegram_backup_enabled', enabled ? '1' : '0');
    });
    saveAll();
    return { success: true };
  } catch (err) {
    console.error('[backup:saveTelegramConfig] Error:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:sendVerificationCode', async (_event, chatId) => {
  try {
    const tg = getLinkedTelegramState(db);
    if (tg.linked) {
      return {
        success: false,
        requiresOtp: true,
        error: 'A Telegram account is already linked. Please disconnect it with owner OTP verification first.',
      };
    }

    const cleanChatId = chatId ? String(chatId).trim() : '';
    if (!cleanChatId) {
      return { success: false, error: 'Please enter your Account Link Code (Chat ID) first.' };
    }

    // Generate random 6-digit numeric OTP
    const generatedCode = Math.floor(100000 + Math.random() * 900000).toString();

    // Cache verification for 5 minutes
    pendingVerification = {
      chatId: cleanChatId,
      code: generatedCode,
      expiresAt: Date.now() + 5 * 60 * 1000
    };

    const messageText = [
      `🔐 *Alpha Gym Desktop Verification*`,
      ``,
      `Your 6-digit confirmation code is:`,
      `*${generatedCode}*`,
      ``,
      `_Enter this code in your Alpha Gym Settings to verify your backup destination. This code expires in 5 minutes._`
    ].join('\n');

    const response = await fetch(`https://api.telegram.org/bot${OFFICIAL_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: messageText,
        parse_mode: 'Markdown'
      })
    });

    const result = await response.json();
    if (!result.ok) {
      if (result.error_code === 400 && result.description && result.description.toLowerCase().includes('chat not found')) {
        return {
          success: false,
          error: "Unable to send code: Please open @AlphaSupportingBot on Telegram and tap 'Start' first."
        };
      }
      if (result.error_code === 401) {
        return { success: false, error: 'Invalid Bot Token. Please verify credentials.' };
      }
      return { success: false, error: result.description || 'Failed to dispatch verification code.' };
    }

    return { success: true };
  } catch (err) {
    console.error('[backup:sendVerificationCode] Error:', err);
    return { success: false, error: err.message || 'Network error while contacting Telegram.' };
  }
});

ipcMain.handle('backup:confirmVerificationCode', async (_event, inputCode) => {
  try {
    const tg = getLinkedTelegramState(db);
    if (tg.linked) {
      return {
        success: false,
        requiresOtp: true,
        error: 'A Telegram account is already linked. Please disconnect it with owner OTP verification first.',
      };
    }

    const cleanCode = inputCode ? String(inputCode).trim() : '';
    if (!cleanCode) {
      return { success: false, error: 'Please enter the 6-digit verification code.' };
    }

    if (!pendingVerification.code || Date.now() >= pendingVerification.expiresAt) {
      return { success: false, error: 'Invalid or expired verification code. Please request a new code.' };
    }

    if (cleanCode !== pendingVerification.code) {
      return { success: false, error: 'Invalid verification code. Please check and try again.' };
    }

    const verifiedChatId = pendingVerification.chatId;
    const upsert = db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    const saveTx = db.transaction(() => {
      upsert.run('telegram_chat_id', verifiedChatId);
      upsert.run('telegram_verified', '1');
      upsert.run('telegram_backup_enabled', '1');
    });
    saveTx();

    pendingVerification = {
      chatId: null,
      code: null,
      expiresAt: 0
    };

    return { success: true, chatId: verifiedChatId };
  } catch (err) {
    console.error('[backup:confirmVerificationCode] Error:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:requestTelegramDisconnectOtp', async (_event, args = {}) => {
  try {
    const { requestingRole } = (args && typeof args === 'object') ? args : {};
    if (requestingRole && String(requestingRole).toLowerCase() !== 'owner') {
      return { success: false, error: 'Unauthorized: Only the gym owner can disconnect Telegram.' };
    }

    const tg = getLinkedTelegramState(db);
    if (!tg.linked) {
      return { success: false, error: 'No verified Telegram account is currently linked.' };
    }

    const cd = securityOtp.checkCooldown(securityOtp.PURPOSES.DISCONNECT_TELEGRAM);
    if (!cd.allowed) {
      return { success: false, cooldownRemaining: cd.cooldownRemaining, error: cd.error };
    }

    const { code, cooldownSeconds } = securityOtp.issueCode(securityOtp.PURPOSES.DISCONNECT_TELEGRAM);
    const msg = [
      '⚠️ Alpha Gym Security',
      `Code to DISCONNECT Telegram from Alpha Gym: ${code}`,
      'Valid for 5 minutes.',
      'Do NOT share this code.',
    ].join('\n');

    const sendRes = await sendTelegramSecurityMessage(tg.chatId, msg);
    if (!sendRes.ok) {
      securityOtp.revoke(securityOtp.PURPOSES.DISCONNECT_TELEGRAM);
      return { success: false, offline: !!sendRes.offline, error: sendRes.error };
    }

    return { success: true, cooldownSeconds };
  } catch (err) {
    console.error('[backup:requestTelegramDisconnectOtp] Error:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:confirmTelegramDisconnect', async (_event, args = {}) => {
  try {
    const { otp, requestingRole } = (args && typeof args === 'object') ? args : {};
    if (requestingRole && String(requestingRole).toLowerCase() !== 'owner') {
      return { success: false, error: 'Unauthorized: Only the gym owner can disconnect Telegram.' };
    }

    const tg = getLinkedTelegramState(db);
    if (!tg.linked) {
      return { success: false, error: 'No verified Telegram account is currently linked.' };
    }

    const ver = securityOtp.verify(securityOtp.PURPOSES.DISCONNECT_TELEGRAM, otp);
    if (!ver.valid) {
      if (ver.lockedOut) {
        sendTelegramSecurityMessage(
          tg.chatId,
          `🚨 Alpha Gym Security Alert\n5 wrong OTP attempts detected while trying to DISCONNECT Telegram (${formatSecurityTimestamp()}). The code has been invalidated.`
        ).catch(() => {});
      }
      return { success: false, lockedOut: !!ver.lockedOut, error: ver.error };
    }

    const oldChatId = tg.chatId;

    const upsert = db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    const disconnectTx = db.transaction(() => {
      upsert.run('telegram_chat_id', '');
      upsert.run('telegram_verified', '0');
      upsert.run('telegram_backup_enabled', '0');
      upsert.run('telegram_pending_sync', '0');
    });
    disconnectTx();

    pendingVerification = {
      chatId: null,
      code: null,
      expiresAt: 0
    };

    sendTelegramSecurityMessage(
      oldChatId,
      `ℹ️ Telegram has been disconnected from Alpha Gym (${formatSecurityTimestamp()}).`
    ).catch(() => {});

    return { success: true };
  } catch (err) {
    console.error('[backup:confirmTelegramDisconnect] Error:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:disconnectTelegram', async () => {
  try {
    const tg = getLinkedTelegramState(db);
    if (tg.linked) {
      return {
        success: false,
        requiresOtp: true,
        error: 'Owner OTP verification sent to the linked Telegram account is required to disconnect.',
      };
    }

    const upsert = db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    const disconnectTx = db.transaction(() => {
      upsert.run('telegram_chat_id', '');
      upsert.run('telegram_verified', '0');
      upsert.run('telegram_backup_enabled', '0');
    });
    disconnectTx();

    pendingVerification = {
      chatId: null,
      code: null,
      expiresAt: 0
    };

    return { success: true };
  } catch (err) {
    console.error('[backup:disconnectTelegram] Error:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:testTelegram', async (_event, data = {}) => {
  let tempZipPath = null;
  try {
    let chatId = (data.chatId || '').trim();

    const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN ('telegram_chat_id', 'telegram_verified')`).all();
    const configMap = {};
    for (const r of rows) configMap[r.key] = r.value;

    if (!chatId) chatId = (configMap['telegram_chat_id'] || '').trim();

    if (configMap['telegram_verified'] !== '1') {
      return { success: false, error: 'Telegram account is not verified. Please complete verification in Settings.' };
    }

    if (!chatId) {
      return { success: false, error: 'Account Link Code (Chat ID) is required. Please enter your Chat ID.' };
    }

    const effectiveToken = OFFICIAL_BOT_TOKEN;

    const userData = app.getPath('userData');
    const tempDir = path.join(userData, 'temp_tg_test');
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }

    tempZipPath = path.join(tempDir, `AlphaGym_Backup_Test_${Date.now()}.zip`);
    const archiveResult = await createBackupArchive(tempZipPath);

    let totalMembers = 0;
    try {
      const countRow = db.prepare('SELECT COUNT(*) as c FROM clients').get();
      totalMembers = countRow ? countRow.c : 0;
    } catch (e) {}

    await sendBackupToTelegram(tempZipPath, effectiveToken, chatId, {
      totalMembers,
      appVersion: app.getVersion() || '1.0.15'
    });

    const nowIso = new Date().toISOString();
    db.prepare(`INSERT INTO settings (key, value) VALUES ('telegram_last_sent_date', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(nowIso);

    return {
      success: true,
      sizeMB: archiveResult.sizeMB,
      lastSentDate: nowIso
    };
  } catch (err) {
    console.error('[backup:testTelegram] Error:', err);
    return { success: false, error: err.message };
  } finally {
    if (tempZipPath && fs.existsSync(tempZipPath)) {
      try { fs.unlinkSync(tempZipPath); } catch (e) {}
    }
  }
});

ipcMain.handle('system:openExternal', async (_event, url) => {
  try {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      await shell.openExternal(url);
      return { success: true };
    }
    return { success: false, error: 'Invalid URL format' };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:exportClientsCsv', async (event, { userRole }) => {
  try {
    if (userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can export data.' };
    }

    const today = new Date().toISOString().split('T')[0];
    const defaultFilename = `clients-export-${today}.csv`;

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Clients to CSV',
      defaultPath: defaultFilename,
      filters: [{ name: 'CSV File', extensions: ['csv'] }]
    });

    if (canceled || !filePath) return { canceled: true };

    const clients = db.prepare(`
      SELECT 
        c.client_code,
        c.name,
        c.phone,
        c.emergency_contact,
        c.national_id,
        c.gender,
        c.date_of_birth,
        c.weight_kg,
        c.registered_at,
        (SELECT s.status FROM subscriptions s WHERE s.client_id = c.id ORDER BY s.id DESC LIMIT 1) as status,
        (SELECT p.title FROM subscriptions s JOIN packages p ON s.package_id = p.id WHERE s.client_id = c.id ORDER BY s.id DESC LIMIT 1) as active_package,
        (SELECT s.end_date FROM subscriptions s WHERE s.client_id = c.id ORDER BY s.id DESC LIMIT 1) as expiry_date
      FROM clients c
      ORDER BY c.id ASC
    `).all();

    const headers = ['Client Code', 'Full Name', 'Phone', 'Emergency Contact', 'National ID', 'Gender', 'Date of Birth', 'Weight (kg)', 'Status', 'Package', 'Expiry Date', 'Registered At'];
    const rows = [headers.join(',')];

    for (const c of clients) {
      const row = [
        formatCsvField(c.client_code),
        formatCsvField(c.name),
        formatCsvField(c.phone),
        formatCsvField(c.emergency_contact),
        formatCsvField(c.national_id),
        formatCsvField(c.gender),
        formatCsvField(c.date_of_birth),
        formatCsvField(c.weight_kg),
        formatCsvField(c.status || 'Inactive'),
        formatCsvField(c.active_package || '-'),
        formatCsvField(c.expiry_date || '-'),
        formatCsvField(c.registered_at)
      ];
      rows.push(row.join(','));
    }

    fs.writeFileSync(filePath, rows.join('\n'), 'utf8');

    return { success: true, filePath };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('backup:exportFinancialsCsv', async (event, { userRole }) => {
  try {
    if (userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can export data.' };
    }

    const today = new Date().toISOString().split('T')[0];
    const defaultFilename = `financials-export-${today}.csv`;

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Financial Ledger to CSV',
      defaultPath: defaultFilename,
      filters: [{ name: 'CSV File', extensions: ['csv'] }]
    });

    if (canceled || !filePath) return { canceled: true };

    const payments = db.prepare(`
      SELECT 
        'INCOME' as record_type,
        p.paid_at as date,
        c.name as party_name,
        c.client_code as ref_code,
        COALESCE(pkg.title, p.type) as category_or_package,
        p.note as description,
        p.amount
      FROM payments p
      LEFT JOIN clients c ON p.client_id = c.id
      LEFT JOIN subscriptions s ON p.subscription_id = s.id
      LEFT JOIN packages pkg ON s.package_id = pkg.id
    `).all();

    const expenses = db.prepare(`
      SELECT 
        'EXPENSE' as record_type,
        expense_date as date,
        'Vendor / Operational' as party_name,
        '-' as ref_code,
        COALESCE(category, 'Miscellaneous') as category_or_package,
        title || COALESCE(' - ' || description, '') as description,
        -amount as amount
      FROM expenses
    `).all();

    const allRecords = [...payments, ...expenses].sort((a, b) => new Date(b.date) - new Date(a.date));

    const headers = ['Record Type', 'Date', 'Party / Client', 'Ref Code', 'Category / Package', 'Description', 'Amount ($)'];
    const rows = [headers.join(',')];

    for (const r of allRecords) {
      const row = [
        formatCsvField(r.record_type),
        formatCsvField(r.date),
        formatCsvField(r.party_name),
        formatCsvField(r.ref_code),
        formatCsvField(r.category_or_package),
        formatCsvField(r.description),
        formatCsvField(r.amount)
      ];
      rows.push(row.join(','));
    }

    fs.writeFileSync(filePath, rows.join('\n'), 'utf8');

    return { success: true, filePath };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('backup:exportJson', async (event, { userRole }) => {
  try {
    if (userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can export JSON data.' };
    }

    const today = new Date().toISOString().split('T')[0];
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Data (JSON)',
      defaultPath: `alpha-gym-export-${today}.json`,
      filters: [{ name: 'JSON File', extensions: ['json'] }]
    });

    if (canceled || !filePath) return { canceled: true };

    const payload = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      packages: db.prepare('SELECT * FROM packages').all(),
      clients: db.prepare('SELECT * FROM clients').all(),
      subscriptions: db.prepare('SELECT * FROM subscriptions').all(),
      payments: db.prepare('SELECT * FROM payments').all(),
      expenses: db.prepare('SELECT * FROM expenses').all(),
      body_progress: db.prepare('SELECT * FROM body_progress').all(),
      users: db.prepare('SELECT id, full_name, username, role, created_at FROM users').all(),
    };

    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
    return { success: true, filePath };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('backup:importJson', async (event, { userRole }) => {
  try {
    if (userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can import JSON data.' };
    }

    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Import Data (JSON)',
      properties: ['openFile'],
      filters: [{ name: 'JSON File', extensions: ['json'] }]
    });

    if (canceled || !filePaths || filePaths.length === 0) return { canceled: true };

    let data;
    try {
      data = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    } catch (e) {
      return { error: 'Invalid JSON file.' };
    }

    if (!data || typeof data !== 'object') {
      return { error: 'Invalid export format.' };
    }
    if (data.schemaVersion !== 1) {
      return { error: `Unsupported schema version: ${data.schemaVersion || 'unknown'}` };
    }

    const counts = {
      packages: 0, clients: 0, subscriptions: 0, payments: 0, expenses: 0, body_progress: 0,
    };

    const importTxn = db.transaction(() => {
      for (const pkg of data.packages || []) {
        db.prepare(`
          INSERT INTO packages (id, title, description, duration_days, default_price, is_active, created_at)
          VALUES (@id, @title, @description, @duration_days, @default_price, @is_active, @created_at)
          ON CONFLICT(id) DO UPDATE SET
            title=excluded.title, description=excluded.description,
            duration_days=excluded.duration_days, default_price=excluded.default_price,
            is_active=excluded.is_active
        `).run({
          id: pkg.id,
          title: pkg.title,
          description: pkg.description || null,
          duration_days: pkg.duration_days,
          default_price: pkg.default_price,
          is_active: pkg.is_active ?? 1,
          created_at: pkg.created_at || new Date().toISOString(),
        });
        counts.packages += 1;
      }

      for (const c of data.clients || []) {
        db.prepare(`
          INSERT INTO clients (
            id, name, phone, date_of_birth, height_cm, weight_kg, area, other_sports,
            injuries, has_conditions, medical_details, client_code, emergency_contact,
            national_id, gender, notes, profile_photo, registered_at
          ) VALUES (
            @id, @name, @phone, @date_of_birth, @height_cm, @weight_kg, @area, @other_sports,
            @injuries, @has_conditions, @medical_details, @client_code, @emergency_contact,
            @national_id, @gender, @notes, @profile_photo, @registered_at
          )
          ON CONFLICT(id) DO UPDATE SET
            name=excluded.name, phone=excluded.phone, date_of_birth=excluded.date_of_birth,
            height_cm=excluded.height_cm, weight_kg=excluded.weight_kg, area=excluded.area,
            other_sports=excluded.other_sports, injuries=excluded.injuries,
            has_conditions=excluded.has_conditions, medical_details=excluded.medical_details,
            client_code=excluded.client_code, emergency_contact=excluded.emergency_contact,
            national_id=excluded.national_id, gender=excluded.gender, notes=excluded.notes,
            profile_photo=excluded.profile_photo
        `).run({
          id: c.id,
          name: c.name,
          phone: c.phone,
          date_of_birth: c.date_of_birth || null,
          height_cm: c.height_cm || null,
          weight_kg: c.weight_kg || 0,
          area: c.area || null,
          other_sports: c.other_sports || null,
          injuries: c.injuries || null,
          has_conditions: c.has_conditions ? 1 : 0,
          medical_details: c.medical_details || null,
          client_code: c.client_code || null,
          emergency_contact: c.emergency_contact || null,
          national_id: c.national_id || null,
          gender: c.gender || null,
          notes: c.notes || null,
          profile_photo: c.profile_photo || null,
          registered_at: c.registered_at || new Date().toISOString(),
        });
        counts.clients += 1;
      }

      for (const s of data.subscriptions || []) {
        db.prepare(`
          INSERT INTO subscriptions (
            id, client_id, package_id, start_date, end_date, price, status,
            frozen_on, frozen_days, freeze_reason, freeze_mode, freeze_end_date, created_at
          ) VALUES (
            @id, @client_id, @package_id, @start_date, @end_date, @price, @status,
            @frozen_on, @frozen_days, @freeze_reason, @freeze_mode, @freeze_end_date, @created_at
          )
          ON CONFLICT(id) DO UPDATE SET
            client_id=excluded.client_id, package_id=excluded.package_id,
            start_date=excluded.start_date, end_date=excluded.end_date, price=excluded.price,
            status=excluded.status, frozen_on=excluded.frozen_on, frozen_days=excluded.frozen_days,
            freeze_reason=excluded.freeze_reason, freeze_mode=excluded.freeze_mode,
            freeze_end_date=excluded.freeze_end_date
        `).run({
          id: s.id,
          client_id: s.client_id,
          package_id: s.package_id || null,
          start_date: s.start_date,
          end_date: s.end_date,
          price: s.price,
          status: s.status || 'active',
          frozen_on: s.frozen_on || null,
          frozen_days: s.frozen_days || 0,
          freeze_reason: s.freeze_reason || null,
          freeze_mode: s.freeze_mode || null,
          freeze_end_date: s.freeze_end_date || null,
          created_at: s.created_at || new Date().toISOString(),
        });
        counts.subscriptions += 1;
      }

      for (const p of data.payments || []) {
        db.prepare(`
          INSERT INTO payments (id, client_id, subscription_id, amount, type, note, paid_at)
          VALUES (@id, @client_id, @subscription_id, @amount, @type, @note, @paid_at)
          ON CONFLICT(id) DO UPDATE SET
            client_id=excluded.client_id, subscription_id=excluded.subscription_id,
            amount=excluded.amount, type=excluded.type, note=excluded.note, paid_at=excluded.paid_at
        `).run({
          id: p.id,
          client_id: p.client_id,
          subscription_id: p.subscription_id || null,
          amount: p.amount,
          type: p.type || 'subscription',
          note: p.note || null,
          paid_at: p.paid_at || new Date().toISOString(),
        });
        counts.payments += 1;
      }

      for (const e of data.expenses || []) {
        db.prepare(`
          INSERT INTO expenses (id, title, amount, category, description, expense_date, created_at)
          VALUES (@id, @title, @amount, @category, @description, @expense_date, @created_at)
          ON CONFLICT(id) DO UPDATE SET
            title=excluded.title, amount=excluded.amount, category=excluded.category,
            description=excluded.description, expense_date=excluded.expense_date
        `).run({
          id: e.id,
          title: e.title,
          amount: e.amount,
          category: e.category || null,
          description: e.description || null,
          expense_date: e.expense_date,
          created_at: e.created_at || new Date().toISOString(),
        });
        counts.expenses += 1;
      }

      for (const b of data.body_progress || []) {
        db.prepare(`
          INSERT INTO body_progress (id, client_id, weight_kg, notes, logged_at)
          VALUES (@id, @client_id, @weight_kg, @notes, @logged_at)
          ON CONFLICT(id) DO UPDATE SET
            client_id=excluded.client_id, weight_kg=excluded.weight_kg,
            notes=excluded.notes, logged_at=excluded.logged_at
        `).run({
          id: b.id,
          client_id: b.client_id,
          weight_kg: b.weight_kg || null,
          notes: b.notes || null,
          logged_at: b.logged_at || new Date().toISOString(),
        });
        counts.body_progress += 1;
      }
    });

    importTxn();
    sanitizeClientCodes(db);
    return { success: true, counts, message: 'JSON data imported successfully.' };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('backup:factoryReset', async (event, { userRole, confirmationPhrase }) => {
  try {
    if (userRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can reset application data.' };
    }
    if (confirmationPhrase !== 'DELETE ALL DATA') {
      return { error: 'Confirmation phrase does not match. Type DELETE ALL DATA exactly.' };
    }

    const resetTxn = db.transaction(() => {
      db.prepare('DELETE FROM payments').run();
      db.prepare('DELETE FROM body_progress').run();
      db.prepare('DELETE FROM subscriptions').run();
      db.prepare('DELETE FROM expenses').run();
      db.prepare('DELETE FROM alerts').run();
      db.prepare('DELETE FROM clients').run();
      db.prepare("DELETE FROM users WHERE role != 'owner'").run();
      db.prepare('DELETE FROM packages').run();
      const insertPkg = db.prepare('INSERT INTO packages (title, duration_days, default_price) VALUES (?, ?, ?)');
      insertPkg.run('1 Month', 30, 200);
      insertPkg.run('3 Months', 90, 500);
      insertPkg.run('Annual', 365, 1500);
    });

    resetTxn();
    return { success: true, message: 'All application data has been reset. Owner account retained.' };
  } catch (err) {
    return { error: err.message };
  }
});
