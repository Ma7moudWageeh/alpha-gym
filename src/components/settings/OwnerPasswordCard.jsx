import React, { useState, useEffect } from 'react';
import { Lock, Eye, EyeOff, Send, ShieldCheck, CheckCircle2, AlertTriangle, Loader2, ArrowLeft } from 'lucide-react';

export default function OwnerPasswordCard({ userRole, onGoToBackupTab }) {
  const [checkingTg, setCheckingTg] = useState(true);
  const [telegramLinked, setTelegramLinked] = useState(false);

  const [step, setStep] = useState(1); // 1 = password form, 2 = OTP verification
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [otp, setOtp] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  useEffect(() => {
    let active = true;
    async function loadTgStatus() {
      setCheckingTg(true);
      try {
        const res = await window.electronAPI?.backup?.getTelegramConfig?.();
        if (active && res?.success) {
          setTelegramLinked(Boolean(res.verified && res.chatId));
        }
      } catch (err) {
        if (active) setTelegramLinked(false);
      } finally {
        if (active) setCheckingTg(false);
      }
    }
    loadTgStatus();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleRequestOtp = async (e) => {
    if (e) e.preventDefault();
    setFeedback({ type: '', text: '' });

    if (!currentPassword) {
      setFeedback({ type: 'error', text: 'Current password is required.' });
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setFeedback({ type: 'error', text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setFeedback({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    if (newPassword === currentPassword) {
      setFeedback({ type: 'error', text: 'New password must differ from current password.' });
      return;
    }

    setSendingOtp(true);
    try {
      const res = await window.electronAPI.auth.requestChangePasswordOtp({
        currentPassword,
        newPassword,
        confirmPassword,
        requestingRole: userRole,
      });

      if (res?.success) {
        setStep(2);
        setOtp('');
        setCooldown(res.cooldownSeconds || 60);
        setFeedback({
          type: 'success',
          text: 'Verification code sent to your linked Telegram chat. Valid for 5 minutes.',
        });
      } else {
        if (res?.code === 'TELEGRAM_NOT_LINKED') {
          setTelegramLinked(false);
        }
        if (res?.cooldownRemaining) {
          setCooldown(res.cooldownRemaining);
        }
        setFeedback({ type: 'error', text: res?.error || 'Failed to send verification code.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to send verification code.' });
    } finally {
      setSendingOtp(false);
    }
  };

  const handleConfirmChange = async (e) => {
    e.preventDefault();
    setFeedback({ type: '', text: '' });

    if (otp.trim().length !== 6) {
      setFeedback({ type: 'error', text: 'Please enter the 6-digit Telegram verification code.' });
      return;
    }

    setConfirming(true);
    try {
      const res = await window.electronAPI.auth.confirmChangePassword({
        otp: otp.trim(),
        currentPassword,
        newPassword,
        confirmPassword,
        requestingRole: userRole,
      });

      if (res?.success) {
        setStep(1);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setOtp('');
        setCooldown(0);
        setFeedback({
          type: 'success',
          text: 'Owner password changed successfully. A confirmation was sent to your Telegram.',
        });
      } else {
        if (res?.lockedOut) {
          setOtp('');
        }
        setFeedback({ type: 'error', text: res?.error || 'Failed to verify code.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update password.' });
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="card p-6 bg-brand-panel border-[#2a2c2c] space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-[#CCFF00]/10 rounded-xl border border-[#CCFF00]/20 text-[#CCFF00]">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-black font-display uppercase tracking-wider text-white">
              Owner Password Security
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Protected by Telegram 2-step verification so unauthorized staff cannot hijack the owner account.
            </p>
          </div>
        </div>
        {telegramLinked && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
            <ShieldCheck className="w-3.5 h-3.5" /> Telegram 2FA Active
          </span>
        )}
      </div>

      {feedback.text && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${
            feedback.type === 'error'
              ? 'bg-red-500/10 border-red-500/30 text-red-400'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {checkingTg ? (
        <div className="py-4 text-xs text-slate-400 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#CCFF00]" />
          <span>Checking Telegram 2FA link status...</span>
        </div>
      ) : !telegramLinked ? (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" /> Telegram Backup Required
            </p>
            <p className="text-xs text-amber-200/80 leading-relaxed">
              Link your Telegram account in the Backup &amp; Export tab first to enable 2FA password protection before changing the Owner password.
            </p>
          </div>
          {typeof onGoToBackupTab === 'function' && (
            <button
              type="button"
              onClick={onGoToBackupTab}
              className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-black font-black uppercase tracking-wider text-xs rounded-xl transition-colors whitespace-nowrap cursor-pointer"
            >
              Link Telegram Backup
            </button>
          )}
        </div>
      ) : step === 1 ? (
        <form onSubmit={handleRequestOtp} noValidate className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="text-slate-300 text-[10px] font-bold uppercase tracking-widest">
                Current Password
              </label>
              <div className="relative">
                <input
                  type={showCurrent ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full px-3.5 py-2.5 pr-10 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white text-sm outline-none focus:border-[#CCFF00] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((p) => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors"
                >
                  {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300 text-[10px] font-bold uppercase tracking-widest">
                New Password
              </label>
              <div className="relative">
                <input
                  type={showNew ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 6 characters"
                  className="w-full px-3.5 py-2.5 pr-10 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white text-sm outline-none focus:border-[#CCFF00] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((p) => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors"
                >
                  {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300 text-[10px] font-bold uppercase tracking-widest">
                Confirm New Password
              </label>
              <div className="relative">
                <input
                  type={showConfirm ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-3.5 py-2.5 pr-10 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white text-sm outline-none focus:border-[#CCFF00] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((p) => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors"
                >
                  {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={sendingOtp}
              className="flex items-center gap-2 px-5 py-2.5 bg-[#CCFF00] hover:bg-[#b8e600] disabled:opacity-50 text-black font-black uppercase tracking-wider text-xs rounded-xl shadow-lg shadow-[#CCFF00]/15 transition-colors cursor-pointer"
            >
              {sendingOtp ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sending Code...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Verification Code to Telegram</span>
                </>
              )}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleConfirmChange} noValidate className="p-4 rounded-xl bg-[#111111] border border-[#CCFF00]/30 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#CCFF00]" /> Enter 6-Digit Security Code
            </span>
            <span className="text-[11px] text-amber-400 font-medium">Expires in 5 minutes</span>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              placeholder="000000"
              className="px-4 py-2.5 bg-[#161717] border border-[#2a2c2c] focus:border-[#CCFF00] rounded-xl text-white text-center text-lg font-mono tracking-[0.35em] outline-none w-full sm:w-44"
            />

            <button
              type="submit"
              disabled={confirming || otp.trim().length !== 6}
              className="flex items-center justify-center gap-2 px-5 py-2.5 bg-[#CCFF00] hover:bg-[#b8e600] disabled:opacity-40 text-black font-black uppercase tracking-wider text-xs rounded-xl transition-colors cursor-pointer"
            >
              {confirming ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Updating...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Confirm &amp; Update Password</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleRequestOtp}
              disabled={sendingOtp || cooldown > 0}
              className="px-4 py-2.5 bg-[#202222] hover:bg-[#2a2c2c] disabled:opacity-50 border border-[#2a2c2c] text-slate-200 rounded-xl text-xs font-bold uppercase tracking-wider transition-colors"
            >
              {cooldown > 0 ? `Resend (${cooldown}s)` : 'Resend Code'}
            </button>

            <button
              type="button"
              onClick={() => {
                setStep(1);
                setOtp('');
                setFeedback({ type: '', text: '' });
              }}
              className="flex items-center justify-center gap-1 px-3 py-2.5 text-xs text-slate-400 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
