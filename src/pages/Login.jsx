import React, { useState, useEffect, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Lock, Send, ShieldCheck, Eye, EyeOff, CheckCircle2, AlertTriangle, Loader2, X } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import logo from '../assets/logo.png';

const Login = () => {
  const navigate = useNavigate();
  const { login } = useContext(AuthContext);

  const [formData, setFormData] = useState({ username: '', password: '' });
  const [error, setError] = useState('');
  const [loginSuccess, setLoginSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const [imageError, setImageError] = useState(false);

  // Telegram OTP Owner Password Recovery states
  const [showReset, setShowReset] = useState(false);
  const [resetStep, setResetStep] = useState(1);
  const [resetData, setResetData] = useState({ otp: '', newPassword: '', confirmPassword: '' });
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(0);
  const [resetError, setResetError] = useState('');
  const [resetLoading, setResetLoading] = useState(false);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = setTimeout(() => setResetCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resetCooldown]);

  const handleLoginChange = (e) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleResetChange = (e) => {
    const { name, value } = e.target;
    setResetData(prev => ({
      ...prev,
      [name]: name === 'otp' ? value.replace(/\D/g, '') : value,
    }));
  };

  const closeReset = () => {
    setShowReset(false);
    setResetStep(1);
    setResetError('');
    setResetData({ otp: '', newPassword: '', confirmPassword: '' });
    setShowNewPass(false);
    setShowConfirmPass(false);
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoginSuccess('');
    if (!formData.username || !formData.password) {
      setError('Username and password are required.');
      return;
    }
    setLoading(true);
    const result = await window.electronAPI.auth.login({
      username: formData.username,
      password: formData.password,
    });
    setLoading(false);
    if (result.error) {
      setError(result.error);
    } else {
      login(result.user);
      navigate('/dashboard');
    }
  };

  const handleSendRecoveryOtp = async (e) => {
    if (e) e.preventDefault();
    setResetError('');
    setResetLoading(true);
    try {
      const result = await window.electronAPI.auth.requestPasswordResetOtp();
      if (result?.success) {
        setResetStep(2);
        setResetCooldown(result.cooldownSeconds || 60);
      } else {
        if (result?.cooldownRemaining) {
          setResetCooldown(result.cooldownRemaining);
        }
        setResetError(result?.error || 'Failed to send Telegram recovery code.');
      }
    } catch (err) {
      setResetError(err?.message || 'Failed to send Telegram recovery code.');
    } finally {
      setResetLoading(false);
    }
  };

  const handleResetSubmit = async (e) => {
    e.preventDefault();
    setResetError('');

    if (resetData.otp.trim().length !== 6) {
      setResetError('Please enter the 6-digit recovery code sent to your Telegram.');
      return;
    }
    if (!resetData.newPassword || resetData.newPassword.length < 6) {
      setResetError('New password must be at least 6 characters.');
      return;
    }
    if (resetData.newPassword !== resetData.confirmPassword) {
      setResetError('Passwords do not match.');
      return;
    }

    setResetLoading(true);
    try {
      const result = await window.electronAPI.auth.confirmPasswordReset({
        otp: resetData.otp.trim(),
        newPassword: resetData.newPassword,
        confirmPassword: resetData.confirmPassword,
      });

      if (!result?.success) {
        if (result?.lockedOut) {
          setResetData(prev => ({ ...prev, otp: '' }));
        }
        setResetError(result?.error || 'Failed to reset password.');
        return;
      }

      if (result.username) {
        setFormData({ username: result.username, password: '' });
      }
      closeReset();
      setError('');
      setLoginSuccess('Owner password reset successfully via Telegram. Please sign in with your new password.');
    } catch (err) {
      setResetError(err?.message || 'Failed to reset password.');
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#111111] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#161717] border border-[#2a2c2c] rounded-2xl shadow-2xl p-8 space-y-6">
        {/* Logo & Title */}
        <div className="text-center">
          {!imageError ? (
            <img
              src={logo}
              alt="Alpha Gym Logo"
              onError={() => setImageError(true)}
              className="w-20 h-20 mx-auto mb-4 object-contain"
            />
          ) : (
            <div className="w-20 h-20 mx-auto mb-4 rounded-2xl bg-[#CCFF00]/10 border border-[#CCFF00]/30 flex items-center justify-center font-black text-2xl text-[#CCFF00]">
              AG
            </div>
          )}
          <h1 className="text-2xl font-black font-display text-white uppercase tracking-wider">Alpha Gym</h1>
          <p className="text-slate-400 mt-1 text-xs font-bold uppercase tracking-widest">Management System</p>
        </div>

        {error && (
          <div className="bg-[#EF4444]/10 border border-[#EF4444]/40 text-[#EF4444] p-3 rounded-xl text-xs font-bold uppercase tracking-wider text-center">
            {error}
          </div>
        )}

        {loginSuccess && (
          <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 p-3 rounded-xl text-xs font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>{loginSuccess}</span>
          </div>
        )}

        <form onSubmit={handleLoginSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-slate-400 text-[10px] font-bold uppercase tracking-widest">Username</label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <User className="h-4 w-4 text-slate-500" />
              </div>
              <input
                type="text"
                name="username"
                value={formData.username}
                onChange={handleLoginChange}
                className="w-full pl-10 pr-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white text-sm outline-none focus:border-[#CCFF00] transition-colors"
                placeholder="username"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between items-center">
              <label className="text-slate-400 text-[10px] font-bold uppercase tracking-widest">Password</label>
              <button
                type="button"
                onClick={() => { setShowReset(true); setResetStep(1); setResetError(''); }}
                className="text-[10px] font-bold uppercase tracking-widest text-[#CCFF00] hover:text-[#b8e600] transition-colors cursor-pointer"
              >
                Forgot Owner Password?
              </button>
            </div>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Lock className="h-4 w-4 text-slate-500" />
              </div>
              <input
                type="password"
                name="password"
                value={formData.password}
                onChange={handleLoginChange}
                className="w-full pl-10 pr-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white text-sm outline-none focus:border-[#CCFF00] transition-colors"
                placeholder="••••••••"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-[#CCFF00] hover:bg-[#b8e600] active:scale-95 text-black font-black uppercase tracking-wider rounded-xl transition-all disabled:opacity-50 mt-2 cursor-pointer"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>

      {/* Owner Password Recovery via Telegram OTP */}
      {showReset && (
        <div className="fixed inset-0 bg-[#111111]/90 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-[#1d1f1f] border border-[#2a2c2c] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-[#2a2c2c] bg-[#161717] flex justify-between items-center">
              <h2 className="text-base font-black font-display text-white uppercase tracking-wider flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#CCFF00]" />
                {resetStep === 1 ? 'Owner Password Recovery' : 'Reset Owner Password'}
              </h2>
              <button
                type="button"
                onClick={closeReset}
                className="p-1.5 text-slate-400 hover:text-white hover:bg-[#202222] rounded-xl transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {resetError && (
                <div className="bg-[#EF4444]/10 border border-[#EF4444]/40 text-[#EF4444] p-3 rounded-xl text-xs font-medium flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{resetError}</span>
                </div>
              )}

              {resetStep === 1 ? (
                <div className="space-y-4">
                  <p className="text-slate-300 text-xs leading-relaxed">
                    A 6-digit recovery code will be sent directly to the gym owner's linked Telegram account (<span className="text-[#CCFF00] font-semibold">@AlphaSupportingBot</span>). Internet access is required.
                  </p>

                  <div className="flex justify-end gap-3 pt-2 border-t border-[#2a2c2c]">
                    <button
                      type="button"
                      onClick={closeReset}
                      className="px-4 py-2.5 bg-[#202222] hover:bg-[#2a2c2c] border border-[#2a2c2c] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSendRecoveryOtp}
                      disabled={resetLoading || resetCooldown > 0}
                      className="flex items-center gap-2 px-5 py-2.5 bg-[#CCFF00] hover:bg-[#b8e600] disabled:opacity-50 text-black rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer"
                    >
                      {resetLoading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Sending...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-3.5 h-3.5" />
                          <span>{resetCooldown > 0 ? `Wait (${resetCooldown}s)` : 'Send Recovery Code'}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleResetSubmit} noValidate className="space-y-4">
                  <div className="p-3 rounded-xl bg-[#CCFF00]/10 border border-[#CCFF00]/20 text-xs text-[#CCFF00]">
                    Recovery code sent to the owner's linked Telegram. Valid for 5 minutes.
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-slate-400 text-[10px] font-bold uppercase tracking-widest">6-Digit OTP Code</label>
                      <button
                        type="button"
                        onClick={handleSendRecoveryOtp}
                        disabled={resetLoading || resetCooldown > 0}
                        className="text-[10px] font-bold uppercase tracking-widest text-[#CCFF00] hover:underline disabled:opacity-50"
                      >
                        {resetCooldown > 0 ? `Resend (${resetCooldown}s)` : 'Resend Code'}
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      name="otp"
                      value={resetData.otp}
                      onChange={handleResetChange}
                      placeholder="000000"
                      className="w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white text-center text-lg font-mono tracking-[0.35em] outline-none focus:border-[#CCFF00] transition-colors"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-slate-400 text-[10px] font-bold uppercase tracking-widest">New Password</label>
                    <div className="relative">
                      <input
                        type={showNewPass ? 'text' : 'password'}
                        name="newPassword"
                        value={resetData.newPassword}
                        onChange={handleResetChange}
                        placeholder="Min. 6 characters"
                        className="w-full px-4 py-2.5 pr-10 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white text-sm outline-none focus:border-[#CCFF00] transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPass(p => !p)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        {showNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-slate-400 text-[10px] font-bold uppercase tracking-widest">Confirm New Password</label>
                    <div className="relative">
                      <input
                        type={showConfirmPass ? 'text' : 'password'}
                        name="confirmPassword"
                        value={resetData.confirmPassword}
                        onChange={handleResetChange}
                        placeholder="Re-enter new password"
                        className="w-full px-4 py-2.5 pr-10 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white text-sm outline-none focus:border-[#CCFF00] transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPass(p => !p)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        {showConfirmPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex justify-end gap-3 pt-2 border-t border-[#2a2c2c]">
                    <button
                      type="button"
                      onClick={() => { setResetStep(1); setResetError(''); }}
                      className="px-4 py-2.5 bg-[#202222] hover:bg-[#2a2c2c] border border-[#2a2c2c] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={resetLoading}
                      className="flex items-center gap-2 px-5 py-2.5 bg-[#CCFF00] hover:bg-[#b8e600] disabled:opacity-50 text-black rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer"
                    >
                      {resetLoading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Resetting...</span>
                        </>
                      ) : (
                        <span>Reset Password</span>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Login;
