const { ipcMain } = require('electron');
const bcrypt = require('bcryptjs');
const db = require('../db');
const securityOtp = require('../utils/securityOtp');
const {
  getLinkedTelegramState,
  sendTelegramSecurityMessage,
  formatSecurityTimestamp,
} = require('../utils/telegramSecurity');

const { PURPOSES } = securityOtp;

const SALT_ROUNDS = 12;

function getUserPinHash(user) {
  return user.security_pin || user.master_pin || null;
}

ipcMain.handle('auth:checkOwnerExists', async () => {
  try {
    const row = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'owner'").get();
    return { exists: row.count > 0 };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('auth:setupOwner', async (event, { fullName, username, password, masterPin }) => {
  try {
    const row = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'owner'").get();
    if (row.count > 0) {
      return { error: 'Owner already exists.' };
    }

    const passwordHash = bcrypt.hashSync(password, SALT_ROUNDS);
    const pinHash = bcrypt.hashSync(masterPin, SALT_ROUNDS);

    const insert = db.prepare(`
      INSERT INTO users (full_name, username, password, role, master_pin, security_pin)
      VALUES (?, ?, ?, 'owner', ?, ?)
    `);

    insert.run(fullName, username, passwordHash, pinHash, pinHash);
    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('auth:login', async (event, { username, password }) => {
  try {
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!user) {
      return { error: 'Invalid username or password.' };
    }

    const isValid = bcrypt.compareSync(password, user.password);
    if (!isValid) {
      return { error: 'Invalid username or password.' };
    }

    const rawRole = (user.role || '').toLowerCase();
    const isPrimaryOwner = Number(user.id) === 1;
    const normalizedRole = (isPrimaryOwner && (rawRole === 'owner' || rawRole === 'admin')) ? 'owner' : 'reception';

    return {
      success: true,
      user: {
        id: user.id,
        fullName: user.full_name,
        username: user.username,
        role: normalizedRole
      }
    };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('auth:verifyPin', async (event, { pin }) => {
  try {
    const owner = db.prepare("SELECT * FROM users WHERE role = 'owner' LIMIT 1").get();
    if (!owner) {
      return { error: 'Owner not found.' };
    }

    const pinHash = getUserPinHash(owner);
    if (!pinHash) {
      return { error: 'Security PIN not configured.' };
    }

    const isValid = bcrypt.compareSync(pin, pinHash);
    if (!isValid) {
      return { error: 'Invalid PIN.' };
    }

    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('auth:verifyCredentialsPin', async (event, { username, pin }) => {
  try {
    if (!username || !pin) {
      return { error: 'Username and Security PIN are required.' };
    }

    const user = db.prepare('SELECT id, username, security_pin, master_pin FROM users WHERE username = ?').get(username);
    if (!user) {
      return { error: 'Invalid username or Security PIN.' };
    }

    const pinHash = getUserPinHash(user);
    if (!pinHash) {
      return { error: 'Security PIN not configured for this account.' };
    }

    const isValid = bcrypt.compareSync(pin, pinHash);
    if (!isValid) {
      return { error: 'Invalid username or Security PIN.' };
    }

    return { success: true, userId: user.id, username: user.username };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('auth:resetPassword', async (event, { username, newPassword, pin }) => {
  try {
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!user) {
      return { error: 'User not found.' };
    }

    const pinHash = getUserPinHash(user);
    if (!pinHash) {
      return { error: 'Security PIN not configured for this account.' };
    }

    const isValidPin = bcrypt.compareSync(pin, pinHash);
    if (!isValidPin) {
      return { error: 'Invalid PIN.' };
    }

    const passwordHash = bcrypt.hashSync(newPassword, SALT_ROUNDS);
    db.prepare('UPDATE users SET password = ? WHERE username = ?').run(passwordHash, username);

    const rawRole = (user.role || '').toLowerCase();
    const isPrimaryOwner = Number(user.id) === 1;
    const normalizedRole = (isPrimaryOwner && (rawRole === 'owner' || rawRole === 'admin')) ? 'owner' : 'reception';

    return {
      success: true,
      user: {
        id: user.id,
        fullName: user.full_name,
        username: user.username,
        role: normalizedRole
      }
    };
  } catch (err) {
    return { error: err.message };
  }
});

// Staff Management
ipcMain.handle('auth:getUsers', async () => {
  try {
    const users = db.prepare(
      'SELECT id, full_name, username, role, created_at FROM users ORDER BY role DESC, id ASC'
    ).all().map(u => ({
      ...u,
      role: ((u.role || '').toLowerCase() === 'owner' && Number(u.id) === 1) ? 'owner' : 'reception'
    }));
    return { success: true, users };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('auth:createAdmin', async (event, { fullName, username, password, requestingRole }) => {
  try {
    if (requestingRole !== 'owner') {
      return { error: 'Unauthorized: Only owners can create staff accounts.' };
    }

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      return { error: `Username "${username}" is already taken.` };
    }

    const passwordHash = bcrypt.hashSync(password, SALT_ROUNDS);
    const info = db.prepare(
      "INSERT INTO users (full_name, username, password, role) VALUES (?, ?, ?, 'reception')"
    ).run(fullName, username, passwordHash);

    return { success: true, id: info.lastInsertRowid };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('auth:deleteUser', async (event, { id, requestingRole }) => {
  try {
    if (requestingRole !== 'owner') {
      return { error: 'Unauthorized.' };
    }
    const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id);
    if (!user) return { error: 'User not found.' };
    if (Number(id) === 1 || (user.role === 'owner' && Number(user.id) === 1)) {
      return { error: 'Cannot delete the owner account.' };
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// TELEGRAM OTP-PROTECTED OWNER PASSWORD MANAGEMENT
// ══════════════════════════════════════════════════════════════════════════════

function getPrimaryOwner() {
  return db.prepare("SELECT * FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1").get();
}

ipcMain.handle('auth:requestChangePasswordOtp', async (event, payload = {}) => {
  try {
    const { currentPassword, newPassword, confirmPassword, requestingRole } = payload || {};
    if (String(requestingRole || '').toLowerCase() !== 'owner') {
      return { success: false, error: 'Unauthorized: Only the gym owner can change the owner password.' };
    }

    const tg = getLinkedTelegramState(db);
    if (!tg.linked) {
      return {
        success: false,
        code: 'TELEGRAM_NOT_LINKED',
        error: 'Please link Telegram Backup first in Settings to enable 2FA password protection.',
      };
    }

    const owner = getPrimaryOwner();
    if (!owner) {
      return { success: false, error: 'Owner account not found.' };
    }

    if (!currentPassword) {
      return { success: false, error: 'Current password is required.' };
    }
    if (!newPassword || String(newPassword).length < 6) {
      return { success: false, error: 'New password must be at least 6 characters.' };
    }
    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      return { success: false, error: 'New password and confirmation do not match.' };
    }
    if (newPassword === currentPassword) {
      return { success: false, error: 'New password must be different from your current password.' };
    }

    const isValidCurrent = bcrypt.compareSync(String(currentPassword), owner.password);
    if (!isValidCurrent) {
      const failInfo = securityOtp.recordFailedPasswordAttempt('CHANGE_PASSWORD_AUTH');
      if (failInfo.shouldAlert) {
        sendTelegramSecurityMessage(
          tg.chatId,
          `⚠️ Alpha Gym Security Alert\n${failInfo.count} consecutive failed current-password attempts were detected while trying to change the Owner password (${formatSecurityTimestamp()}).`
        ).catch(() => {});
      }
      return { success: false, error: 'Current password is incorrect.' };
    }

    securityOtp.resetFailedPasswordAttempt('CHANGE_PASSWORD_AUTH');

    const cd = securityOtp.checkCooldown(PURPOSES.CHANGE_PASSWORD);
    if (!cd.allowed) {
      return { success: false, cooldownRemaining: cd.cooldownRemaining, error: cd.error };
    }

    const { code, cooldownSeconds } = securityOtp.issueCode(PURPOSES.CHANGE_PASSWORD);
    const msg = [
      '🔐 Alpha Gym Security',
      `Code to CHANGE Owner Password: ${code}`,
      'Valid for 5 minutes.',
      'If you did not request this, someone may know your password.',
    ].join('\n');

    const sendRes = await sendTelegramSecurityMessage(tg.chatId, msg);
    if (!sendRes.ok) {
      securityOtp.revoke(PURPOSES.CHANGE_PASSWORD);
      return { success: false, offline: !!sendRes.offline, error: sendRes.error };
    }

    return { success: true, cooldownSeconds };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('auth:confirmChangePassword', async (event, payload = {}) => {
  try {
    const { otp, currentPassword, newPassword, confirmPassword, requestingRole } = payload || {};
    if (String(requestingRole || '').toLowerCase() !== 'owner') {
      return { success: false, error: 'Unauthorized: Only the gym owner can change the owner password.' };
    }

    const tg = getLinkedTelegramState(db);
    if (!tg.linked) {
      return {
        success: false,
        code: 'TELEGRAM_NOT_LINKED',
        error: 'Please link Telegram Backup first in Settings to enable 2FA password protection.',
      };
    }

    const owner = getPrimaryOwner();
    if (!owner) {
      return { success: false, error: 'Owner account not found.' };
    }

    if (!currentPassword) {
      return { success: false, error: 'Current password is required.' };
    }
    if (!newPassword || String(newPassword).length < 6) {
      return { success: false, error: 'New password must be at least 6 characters.' };
    }
    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      return { success: false, error: 'New password and confirmation do not match.' };
    }
    if (newPassword === currentPassword) {
      return { success: false, error: 'New password must be different from your current password.' };
    }

    const isValidCurrent = bcrypt.compareSync(String(currentPassword), owner.password);
    if (!isValidCurrent) {
      return { success: false, error: 'Current password is incorrect.' };
    }

    const ver = securityOtp.verify(PURPOSES.CHANGE_PASSWORD, otp);
    if (!ver.valid) {
      if (ver.lockedOut) {
        sendTelegramSecurityMessage(
          tg.chatId,
          `🚨 Alpha Gym Security Alert\n5 wrong OTP attempts detected while trying to CHANGE the Owner password (${formatSecurityTimestamp()}). The code has been invalidated.`
        ).catch(() => {});
      }
      return { success: false, lockedOut: !!ver.lockedOut, error: ver.error };
    }

    const passwordHash = bcrypt.hashSync(String(newPassword), SALT_ROUNDS);
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(passwordHash, owner.id);

    sendTelegramSecurityMessage(
      tg.chatId,
      `✅ Alpha Gym Security: Owner password was successfully changed (${formatSecurityTimestamp()}).`
    ).catch(() => {});

    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('auth:requestPasswordResetOtp', async () => {
  try {
    const tg = getLinkedTelegramState(db);
    if (!tg.linked) {
      return {
        success: false,
        code: 'TELEGRAM_NOT_LINKED',
        error: 'Telegram recovery is not set up. Please link Telegram Backup in Settings while logged in as Owner.',
      };
    }

    const owner = getPrimaryOwner();
    if (!owner) {
      return { success: false, error: 'Owner account not found.' };
    }

    const cd = securityOtp.checkCooldown(PURPOSES.RESET_PASSWORD);
    if (!cd.allowed) {
      return { success: false, cooldownRemaining: cd.cooldownRemaining, error: cd.error };
    }

    const { code, cooldownSeconds } = securityOtp.issueCode(PURPOSES.RESET_PASSWORD);
    const msg = [
      '🔑 Alpha Gym Recovery',
      `Code to RESET Owner Password: ${code}`,
      'Valid for 5 minutes.',
      'If you did not request this, ignore this message.',
    ].join('\n');

    const sendRes = await sendTelegramSecurityMessage(tg.chatId, msg);
    if (!sendRes.ok) {
      securityOtp.revoke(PURPOSES.RESET_PASSWORD);
      return { success: false, offline: !!sendRes.offline, error: sendRes.error };
    }

    return { success: true, cooldownSeconds };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('auth:confirmPasswordReset', async (event, payload = {}) => {
  try {
    const { otp, newPassword, confirmPassword } = payload || {};
    const tg = getLinkedTelegramState(db);
    if (!tg.linked) {
      return {
        success: false,
        code: 'TELEGRAM_NOT_LINKED',
        error: 'Telegram recovery is not set up.',
      };
    }

    const owner = getPrimaryOwner();
    if (!owner) {
      return { success: false, error: 'Owner account not found.' };
    }

    if (!newPassword || String(newPassword).length < 6) {
      return { success: false, error: 'New password must be at least 6 characters.' };
    }
    if (newPassword !== confirmPassword) {
      return { success: false, error: 'New password and confirmation do not match.' };
    }

    const ver = securityOtp.verify(PURPOSES.RESET_PASSWORD, otp);
    if (!ver.valid) {
      if (ver.lockedOut) {
        sendTelegramSecurityMessage(
          tg.chatId,
          `🚨 Alpha Gym Security Alert\n5 wrong recovery OTP attempts detected while trying to RESET the Owner password (${formatSecurityTimestamp()}). The code has been invalidated.`
        ).catch(() => {});
      }
      return { success: false, lockedOut: !!ver.lockedOut, error: ver.error };
    }

    const passwordHash = bcrypt.hashSync(String(newPassword), SALT_ROUNDS);
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(passwordHash, owner.id);

    sendTelegramSecurityMessage(
      tg.chatId,
      `✅ Alpha Gym Security: Owner password was reset via Telegram recovery (${formatSecurityTimestamp()}).`
    ).catch(() => {});

    return { success: true, username: owner.username };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
