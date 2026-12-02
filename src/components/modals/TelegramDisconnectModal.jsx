import React, { useState, useEffect } from 'react';
import { X, Unlink, Send, ShieldAlert, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';

export default function TelegramDisconnectModal({ isOpen, chatId, userRole, onClose, onDisconnected }) {
  const [step, setStep] = useState(1);
  const [otp, setOtp] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setStep(1);
      setOtp('');
      setError('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  if (!isOpen) return null;

  const handleRequestOtp = async () => {
    setError('');
    setSending(true);
    try {
      const res = await window.electronAPI.backup.requestTelegramDisconnectOtp({
        requestingRole: userRole,
      });
      if (res?.success) {
        setStep(2);
        setOtp('');
        setCooldown(res.cooldownSeconds || 60);
      } else {
        if (res?.cooldownRemaining) setCooldown(res.cooldownRemaining);
        setError(res?.error || 'Failed to send disconnect verification code.');
      }
    } catch (err) {
      setError(err?.message || 'Failed to send disconnect verification code.');
    } finally {
      setSending(false);
    }
  };

  const handleConfirm = async (e) => {
    e.preventDefault();
    setError('');
    if (otp.trim().length !== 6) {
      setError('Please enter the 6-digit verification code.');
      return;
    }

    setConfirming(true);
    try {
      const res = await window.electronAPI.backup.confirmTelegramDisconnect({
        otp: otp.trim(),
        requestingRole: userRole,
      });
      if (res?.success) {
        onDisconnected?.();
      } else {
        if (res?.lockedOut) setOtp('');
        setError(res?.error || 'Invalid or expired verification code.');
      }
    } catch (err) {
      setError(err?.message || 'Failed to disconnect Telegram.');
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-[#111111]/85 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div className="bg-[#1d1f1f] border border-[#2a2c2c] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-[#2a2c2c] bg-[#161717] flex justify-between items-center">
          <h3 className="text-base font-black font-display uppercase tracking-wider text-white flex items-center gap-2">
            <Unlink className="w-4 h-4 text-red-400" />
            Disconnect Telegram Account
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-[#202222] rounded-xl transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/30 text-red-400 p-3 rounded-xl text-xs font-medium">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 1 ? (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200/90 leading-relaxed flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                <div>
                  For your security, disconnecting Telegram (<span className="font-mono text-white">{chatId}</span>) requires confirming a 6-digit OTP sent to the currently linked owner Telegram chat.
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-[#2a2c2c]">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 bg-[#202222] hover:bg-[#2a2c2c] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRequestOtp}
                  disabled={sending}
                  className="flex items-center gap-2 px-5 py-2.5 bg-[#CCFF00] hover:bg-[#b8e600] disabled:opacity-50 text-black font-black uppercase tracking-wider text-xs rounded-xl transition-colors cursor-pointer"
                >
                  {sending ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sending...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Send Disconnect Code</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleConfirm} noValidate className="space-y-4">
              <p className="text-xs text-slate-300 leading-relaxed">
                Enter the 6-digit confirmation code sent to Telegram chat <span className="font-mono text-white">{chatId}</span>.
              </p>

              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="w-full px-4 py-3 bg-[#242626] border border-[#2a2c2c] focus:border-[#CCFF00] rounded-xl text-white text-center text-xl font-mono tracking-[0.4em] outline-none"
              />

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#2a2c2c]">
                <button
                  type="button"
                  onClick={handleRequestOtp}
                  disabled={sending || cooldown > 0}
                  className="px-3.5 py-2.5 bg-[#202222] hover:bg-[#2a2c2c] disabled:opacity-50 border border-[#2a2c2c] text-slate-200 rounded-xl text-xs font-bold uppercase tracking-wider transition-colors"
                >
                  {cooldown > 0 ? `Resend (${cooldown}s)` : 'Resend Code'}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 bg-[#202222] hover:bg-[#2a2c2c] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={confirming || otp.trim().length !== 6}
                    className="flex items-center gap-1.5 px-4 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white font-bold uppercase tracking-wider text-xs rounded-xl transition-colors cursor-pointer"
                  >
                    {confirming ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Disconnecting...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Confirm Disconnect</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
