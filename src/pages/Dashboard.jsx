import React, { useState, useEffect, useContext, useCallback, useRef } from 'react';
import { AuthContext } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { Users, Clock, MessageSquare, RefreshCw, X, CreditCard, ChevronRight, Printer, Snowflake, Cake, DollarSign } from 'lucide-react';
import CheckInModal from '../components/CheckInModal';
import { formatDateDDMMYYYY, getClientEffectiveStatus, calculateDaysRemaining, getTodayStr, addDays, isClientBirthdayToday } from '../utils/dateFormat';
import DateInput from '../components/DateInput';

import { WhatsAppSingleButton } from '../components/common/WhatsAppButton';

const DASHBOARD_VIEW_STATE_KEY = 'alpha_dashboard_view_state';

function readDashboardViewState() {
  try {
    const raw = sessionStorage.getItem(DASHBOARD_VIEW_STATE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error('Failed to read dashboard view state from sessionStorage:', e);
  }
  return null;
}

function writeDashboardViewState(state) {
  try {
    sessionStorage.setItem(DASHBOARD_VIEW_STATE_KEY, JSON.stringify(state));
  } catch (e) {
    console.error('Failed to write dashboard view state to sessionStorage:', e);
  }
}

const Dashboard = () => {
  const { user } = useContext(AuthContext);
  const isOwner = user?.role?.toLowerCase() === 'owner';
  const navigate = useNavigate();

  const [metrics, setMetrics] = useState({
    activeMembers: 0,
    frozenMembers: 0,
    todayRevenue: 0,
    monthRevenue: 0,
    expiringSoon: 0
  });
  const [counts, setCounts] = useState({ expiring_soon_count: 0, total_alerts: 0 });
  const [expiringList, setExpiringList] = useState([]);
  const [recentPayments, setRecentPayments] = useState([]);
  const [packages, setPackages] = useState([]);
  const [debtsCount, setDebtsCount] = useState(0);
  const [debtsTotal, setDebtsTotal] = useState(0);
  const [todayBirthdays, setTodayBirthdays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checkInOpen, setCheckInOpen] = useState(false);

  const [renewClient, setRenewClient] = useState(null);
  const [stackAfterCurrent, setStackAfterCurrent] = useState(true);
  const [subFormData, setSubFormData] = useState({
    package_id: '',
    start_date: new Date().toISOString().split('T')[0],
    price: '',
    paid_amount: '',
    note: '',
    current_weight: ''
  });
  const [subError, setSubError] = useState('');

  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    const [metricsRes, countsRes, expiringRes, payRes, pkgRes, clientsRes, bdayRes] = await Promise.all([
      window.electronAPI.reports.getDashboardMetrics(),
      window.electronAPI.alerts.getCounts(),
      window.electronAPI.alerts.getExpiringSoon(),
      isOwner ? window.electronAPI.payments.getAll() : Promise.resolve({ success: true, payments: [] }),
      window.electronAPI.packages.getAll(),
      window.electronAPI.clients?.getAll?.() || { success: false },
      window.electronAPI.clients?.getTodayBirthdays ? window.electronAPI.clients.getTodayBirthdays() : { success: false }
    ]);

    if (metricsRes?.success) {
      if (isOwner) {
        setMetrics(metricsRes.metrics);
      } else {
        setMetrics({
          ...metricsRes.metrics,
          todayRevenue: 0,
          monthRevenue: 0
        });
      }
    }
    if (countsRes?.success) setCounts(countsRes);
    if (expiringRes?.success) setExpiringList(expiringRes.subscriptions);
    if (isOwner && payRes?.success) {
      setRecentPayments(payRes.payments.slice(0, 6));
    } else {
      setRecentPayments([]);
    }
    if (pkgRes?.success) setPackages(pkgRes.packages.filter(p => p.is_active === 1));

    const allClients = Array.isArray(clientsRes) ? clientsRes : (clientsRes?.clients || []);
    const withDebts = allClients.filter(c => Number(c.remaining_debt || 0) > 0);
    setDebtsCount(withDebts.length);
    setDebtsTotal(isOwner ? withDebts.reduce((sum, c) => sum + Number(c.remaining_debt || 0), 0) : 0);

    if (bdayRes?.success && Array.isArray(bdayRes.birthdays)) {
      setTodayBirthdays(bdayRes.birthdays);
    } else {
      const bdays = allClients.filter(c => isClientBirthdayToday(c));
      setTodayBirthdays(bdays);
    }

    setLoading(false);
  }, [isOwner]);

  const scrollRestoredRef = useRef(false);

  const getScrollOffset = () => {
    const windowTop = window.scrollY || window.pageYOffset || 0;
    const docTop = document.documentElement ? document.documentElement.scrollTop : 0;
    const bodyTop = document.body ? document.body.scrollTop : 0;
    const mainEl = document.querySelector('main');
    const mainTop = mainEl ? mainEl.scrollTop : 0;

    let containerTop = 0;
    const scrollContainers = document.querySelectorAll('.overflow-y-auto, [data-scroll-container]');
    scrollContainers.forEach((el) => {
      if (el.scrollHeight > el.clientHeight && !el.closest('.card')) {
        if (el.scrollTop > containerTop) {
          containerTop = el.scrollTop;
        }
      }
    });

    return Math.max(windowTop, docTop, bodyTop, mainTop, containerTop);
  };

  const setScrollOffset = (offset) => {
    if (typeof offset !== 'number' || offset <= 0) return;

    window.scrollTo({ top: offset, behavior: 'instant' });
    if (document.documentElement) {
      document.documentElement.scrollTop = offset;
    }
    if (document.body) {
      document.body.scrollTop = offset;
    }

    const mainEl = document.querySelector('main');
    if (mainEl) {
      mainEl.scrollTop = offset;
    }

    const scrollContainers = document.querySelectorAll('.overflow-y-auto, [data-scroll-container]');
    scrollContainers.forEach((el) => {
      if (el.scrollHeight > el.clientHeight && !el.closest('.card')) {
        el.scrollTop = offset;
      }
    });
  };

  const handleNavigateToClient = (clientId) => {
    const currentOffset = getScrollOffset();
    writeDashboardViewState({
      scrollY: currentOffset,
      shouldRestoreScroll: true
    });
    navigate(`/clients/${clientId}`, { state: { from: '/dashboard' } });
  };

  useEffect(() => {
    fetchDashboardData();

    const onRefresh = () => fetchDashboardData();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') fetchDashboardData();
    };

    window.addEventListener('dashboard-refresh', onRefresh);
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('dashboard-refresh', onRefresh);
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchDashboardData]);

  // Continuously record scroll position so the latest offset is preserved
  useEffect(() => {
    const onScroll = () => {
      const stored = readDashboardViewState();
      if (stored) {
        const offset = getScrollOffset();
        if (offset > 0) {
          stored.scrollY = offset;
          writeDashboardViewState(stored);
        }
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    const mainEl = document.querySelector('main');
    if (mainEl) mainEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (mainEl) mainEl.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Precise scroll restoration after asynchronous dashboard data render
  useEffect(() => {
    if (loading || scrollRestoredRef.current) return;

    const stored = readDashboardViewState();
    if (stored && stored.shouldRestoreScroll && stored.scrollY > 0) {
      scrollRestoredRef.current = true;
      const targetOffset = stored.scrollY;

      const timer = setTimeout(() => {
        requestAnimationFrame(() => {
          setScrollOffset(targetOffset);

          // Verification pass after layout settling
          setTimeout(() => {
            setScrollOffset(targetOffset);
          }, 30);
        });
      }, 50);

      stored.shouldRestoreScroll = false;
      writeDashboardViewState(stored);

      return () => clearTimeout(timer);
    }
  }, [loading]);

  const openRenewModal = (sub) => {
    setRenewClient(sub);
    setSubError('');
    setStackAfterCurrent(true);
    const defaultPkg = packages[0];
    setSubFormData({
      package_id: defaultPkg ? defaultPkg.id.toString() : '',
      start_date: new Date().toISOString().split('T')[0],
      price: defaultPkg ? defaultPkg.default_price.toString() : '',
      paid_amount: defaultPkg ? defaultPkg.default_price.toString() : '',
      note: 'Dashboard Renewal',
      current_weight: ''
    });
  };

  const handlePackageSelect = (pkgId) => {
    const selected = packages.find(p => p.id.toString() === pkgId);
    if (selected) {
      setSubFormData(prev => ({
        ...prev,
        package_id: pkgId,
        price: selected.default_price.toString(),
        paid_amount: selected.default_price.toString()
      }));
    } else {
      setSubFormData(prev => ({ ...prev, package_id: pkgId }));
    }
  };

  const todayStr = getTodayStr();
  const currentEndDate = renewClient?.end_date || renewClient?.subscription_end || renewClient?.latest_end_date;
  const hasActivePlan = Boolean(currentEndDate && currentEndDate >= todayStr);

  const selectedPkg = packages.find(p => p.id.toString() === subFormData.package_id?.toString());
  const planDuration = selectedPkg ? selectedPkg.duration_days : 30;

  const computedStartDate = (() => {
    if (hasActivePlan && stackAfterCurrent) {
      return addDays(currentEndDate, 1);
    }
    return subFormData.start_date || todayStr;
  })();

  const computedEndDate = (() => {
    return addDays(computedStartDate, planDuration - 1);
  })();

  const handleSubSubmit = async (e, shouldPrint = false) => {
    if (e) e.preventDefault();
    setSubError('');

    if (!subFormData.package_id || !subFormData.price) {
      setSubError('Package and price are required.');
      return;
    }

    const trimmedWeight = String(subFormData.current_weight || '').trim();
    let parsedWeight = null;
    if (trimmedWeight !== '') {
      parsedWeight = parseFloat(trimmedWeight);
      if (!Number.isFinite(parsedWeight) || parsedWeight <= 0) {
        setSubError('Please enter a valid positive weight in kg, or leave blank.');
        return;
      }
    }

    const pkgTitle = selectedPkg ? selectedPkg.title : 'Subscription';

    const cleanPrice = Number(parseFloat(subFormData.price || 0).toFixed(2));
    const cleanPaid = Number(parseFloat(subFormData.paid_amount !== '' && subFormData.paid_amount !== undefined ? subFormData.paid_amount : cleanPrice).toFixed(2));
    const planPrice = Math.max(0, cleanPrice);
    const paidAmount = Math.max(0, cleanPaid);
    const remainingAmount = Math.max(0, Number((planPrice - paidAmount).toFixed(2)));

    const chosenStartDate = hasActivePlan && stackAfterCurrent ? computedStartDate : subFormData.start_date;

    const payload = {
      client_id: renewClient.client_id,
      package_id: parseInt(subFormData.package_id, 10),
      start_date: chosenStartDate,
      stack_after_current: stackAfterCurrent,
      price: planPrice,
      paid_amount: paidAmount,
      note: subFormData.note
    };

    const result = await window.electronAPI.subscriptions.renew(payload);

    if (result.error) {
      setSubError(result.error);
    } else {
      if (parsedWeight !== null) {
        await window.electronAPI.bodyProgress.add({
          client_id: payload.client_id,
          weight_kg: parsedWeight,
          recorded_at: getTodayStr(),
          notes: 'Recorded on renewal',
        });
      }

      const clientInfo = renewClient;
      setRenewClient(null);
      await fetchDashboardData();

      if (shouldPrint) {
        window.electronAPI.print.receipt({
          payment_id: result.subscription_id || 'RENEWAL',
          client_name: clientInfo.client_name,
          client_code: clientInfo.client_code,
          client_weight: parsedWeight !== null ? parsedWeight : (clientInfo.weight_kg || ''),
          package_name: pkgTitle,
          amount: paidAmount,
          price: planPrice,
          planPrice: planPrice,
          paid_amount: paidAmount,
          paidAmount: paidAmount,
          remaining_amount: remainingAmount,
          remainingAmount: remainingAmount,
          payment_date: payload.start_date,
          start_date: result.start_date || payload.start_date,
          end_date: result.end_date || '',
        });
      }
    }
  };


  const timeLeftLabel = (daysRemaining) => {
    const days = Number(daysRemaining);
    if (days === 0) return 'TODAY';
    if (days === 1) return '1 DAY';
    return `${days} DAYS`;
  };

  const validExpiringClients = (expiringList || []).filter((sub) => {
    const endDate = sub.end_date || sub.subscription_end || sub.latest_end_date;
    const daysRemaining = calculateDaysRemaining(endDate);
    if (daysRemaining === null || daysRemaining < 0) return false;
    const status = getClientEffectiveStatus(sub);
    return status === 'ACTIVE' && daysRemaining <= 1;
  });

  const visibleCardsCount = (isOwner ? 1 : 0)
    + (metrics.frozenMembers > 0 ? 1 : 0)
    + (debtsCount > 0 ? 1 : 0)
    + (todayBirthdays.length > 0 ? 1 : 0);

  const gridColsClass = visibleCardsCount <= 1
    ? 'grid-cols-1 max-w-md'
    : visibleCardsCount === 2
    ? 'grid-cols-1 sm:grid-cols-2'
    : visibleCardsCount === 3
    ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
    : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-black font-display text-white uppercase tracking-wider">Dashboard</h1>
          <p className="text-slate-400 mt-1 uppercase tracking-widest text-xs font-bold">Welcome back, {user?.fullName || 'Operator'}!</p>
        </div>
        {isOwner && (
          <div
            onClick={() => navigate('/reports')}
            className="flex items-center gap-3 px-4 py-2 bg-[#161717] border border-[#2a2c2c] hover:border-[#CCFF00]/40 cursor-pointer rounded-xl transition-colors"
            title="View Financial Reports"
          >
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Today's Revenue</p>
              <p className="text-base font-black font-mono text-[#CCFF00]">{metrics.todayRevenue.toFixed(2)} EGP</p>
            </div>
            <div className="p-2 bg-[#CCFF00]/10 rounded-lg border border-[#CCFF00]/20">
              <CreditCard className="w-4 h-4 text-[#CCFF00]" />
            </div>
          </div>
        )}
      </div>

      {visibleCardsCount > 0 && (
        <div className={`grid ${gridColsClass} gap-6`}>
          {/* Active Members Card — Visible ONLY to Owner */}
          {isOwner && (
            <div
              onClick={() => navigate('/clients', { state: { initialTab: 'ACTIVE' } })}
              className="card p-6 bg-[#161717] border-t-4 border-[#CCFF00] flex items-center justify-between cursor-pointer hover:border-[#CCFF00] hover:scale-[1.01] transition-all shadow-sm"
            >
              <div>
                <p className="text-sm font-bold uppercase tracking-widest text-slate-400">Active</p>
                <h3 className="text-4xl font-black font-display text-white mt-2">{metrics.activeMembers || 0}</h3>
                <p className="text-xs text-[#CCFF00] mt-1 font-bold tracking-widest uppercase">Currently Subscribed</p>
              </div>
              <div className="p-3 bg-[#CCFF00]/10 rounded-xl border border-[#CCFF00]/20">
                <Users className="w-6 h-6 text-[#CCFF00]" />
              </div>
            </div>
          )}

          {/* Frozen Members Card — ONLY Visible if frozenCount > 0 */}
          {metrics.frozenMembers > 0 && (
            <div
              onClick={() => navigate('/clients', { state: { initialTab: 'FROZEN' } })}
              className="card p-6 bg-[#161717] border-t-4 border-[#06B6D4] flex items-center justify-between cursor-pointer hover:border-[#06B6D4] hover:scale-[1.01] transition-all shadow-sm"
            >
              <div>
                <p className="text-sm font-bold uppercase tracking-widest text-slate-400">Frozen</p>
                <h3 className="text-4xl font-black font-display text-[#06B6D4] mt-2">{metrics.frozenMembers}</h3>
                <p className="text-xs text-[#06B6D4]/80 mt-1 font-bold tracking-widest uppercase">Membership Paused</p>
              </div>
              <div className="p-3 bg-[#06B6D4]/10 rounded-xl border border-[#06B6D4]/20">
                <Snowflake className="w-6 h-6 text-[#06B6D4]" />
              </div>
            </div>
          )}

          {/* Outstanding Balances (Debts) Card — ONLY Visible if debtsCount > 0 */}
          {debtsCount > 0 && (
            <div
              onClick={() => navigate('/clients', { state: { initialTab: 'DEBT' } })}
              className="card p-6 bg-[#161717] border-t-4 border-amber-500 flex items-center justify-between cursor-pointer hover:border-amber-400 hover:scale-[1.01] transition-all shadow-sm"
            >
              <div>
                <p className="text-sm font-bold uppercase tracking-widest text-slate-400">Outstanding Balances</p>
                <h3 className="text-4xl font-black font-display text-amber-400 mt-2">{debtsCount}</h3>
                <p className="text-xs text-amber-400/80 mt-1 font-bold tracking-widest uppercase">
                  {isOwner && debtsTotal > 0 ? `${debtsTotal.toLocaleString()} EGP Total` : 'Unpaid Balances'}
                </p>
              </div>
              <div className="p-3 bg-amber-500/10 rounded-xl border border-amber-500/20">
                <DollarSign className="w-6 h-6 text-amber-400" />
              </div>
            </div>
          )}

          {/* Today's Birthdays Card — ONLY Visible if todayBirthdays > 0 */}
          {todayBirthdays.length > 0 && (
            <div
              onClick={() => navigate('/clients', { state: { initialTab: 'BIRTHDAYS' } })}
              className="card p-6 bg-[#161717] border-t-4 border-yellow-400 flex items-center justify-between cursor-pointer hover:border-yellow-300 hover:scale-[1.01] transition-all shadow-sm"
            >
              <div>
                <p className="text-sm font-bold uppercase tracking-widest text-slate-400">Today's Birthdays</p>
                <h3 className="text-4xl font-black font-display text-yellow-400 mt-2">{todayBirthdays.length}</h3>
                <p className="text-xs text-yellow-400/80 mt-1 font-bold tracking-widest uppercase">Celebrations Today 🎂</p>
              </div>
              <div className="p-3 bg-yellow-400/10 rounded-xl border border-yellow-400/20">
                <Cake className="w-6 h-6 text-yellow-400" />
              </div>
            </div>
          )}
        </div>
      )}

      <div className={`grid grid-cols-1 ${isOwner ? 'lg:grid-cols-3' : ''} gap-6`}>
        <div id="alerts-widget" className={`${isOwner ? 'lg:col-span-2' : 'col-span-full w-full'} card overflow-hidden flex flex-col`}>
          <div className="border-b border-[#2a2c2c] bg-[#161717] px-6 py-4 flex items-center justify-between">
            <div className="flex items-center gap-2 text-orange-500 font-bold tracking-wide text-sm">
              <Clock className="w-4 h-4 text-orange-500" />
              <span>EXPIRING SOON</span>
              <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-orange-500/10 text-orange-500 border border-orange-500/20">
                {validExpiringClients.length}
              </span>
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center text-slate-400 font-bold uppercase tracking-wider text-sm">Loading alerts...</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#202222] text-slate-400 text-xs uppercase tracking-widest font-black border-b border-[#2a2c2c]">
                    <th className="px-5 py-4">Member</th>
                    <th className="px-5 py-4">Package</th>
                    <th className="px-5 py-4">Time Left</th>
                    <th className="px-5 py-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2a2c2c] text-sm">
                  {validExpiringClients.map((sub) => {
                    const endDate = sub.end_date || sub.subscription_end || sub.latest_end_date;
                    const daysLeft = calculateDaysRemaining(endDate) ?? (sub.days_remaining !== undefined ? sub.days_remaining : sub.days_left);
                    return (
                      <tr
                        key={sub.id}
                        onClick={() => handleNavigateToClient(sub.client_id)}
                        className="cursor-pointer hover:bg-white/5 transition-colors"
                      >
                        <td className="px-5 py-4 font-bold text-white">
                          {sub.client_name} <span className="text-slate-500 text-xs font-mono ml-1">({sub.client_code})</span>
                        </td>
                        <td className="px-5 py-4 text-slate-300 font-medium">{sub.package_title}</td>
                        <td className="px-5 py-4">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-orange-500/10 text-orange-500 border border-orange-500/30 shadow-[0_0_8px_rgba(249,115,22,0.2)]">
                            {timeLeftLabel(daysLeft)}
                          </span>
                        </td>
                        <td className="px-5 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-2">
                            <WhatsAppSingleButton
                              client={{ ...sub, name: sub.client_name, phone: sub.client_phone }}
                              context="EXPIRING"
                              disabled={!sub.client_phone}
                              size="md"
                            />
                            <button
                              onClick={(e) => { e.stopPropagation(); openRenewModal(sub); }}
                              className="inline-flex items-center px-4 py-2 bg-[#CCFF00] text-black hover:bg-[#b8e600] active:scale-95 rounded-xl text-xs font-bold uppercase tracking-wider transition-all"
                            >
                              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Renew
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {validExpiringClients.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-6 py-8 text-center text-slate-500 font-bold uppercase tracking-widest text-xs">
                        No memberships expiring soon.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {isOwner && (
          <div className="card overflow-hidden flex flex-col">
            <div className="border-b border-[#2a2c2c] bg-[#161717] px-6 py-4 flex items-center justify-between">
              <h3 className="font-black font-display tracking-wider uppercase text-white text-sm flex items-center">
                <CreditCard className="w-4 h-4 mr-2 text-[#CCFF00]" /> Recent Activity
              </h3>
              <button
                onClick={() => navigate('/reports')}
                className="text-xs font-bold uppercase tracking-wider text-[#CCFF00] hover:underline flex items-center"
              >
                All <ChevronRight className="w-3.5 h-3.5 ml-0.5" />
              </button>
            </div>

            <div className="p-4 flex-1 overflow-y-auto space-y-3 bg-[#111111]">
              {recentPayments.map((p) => (
                <div
                  key={p.id}
                  onClick={() => {
                    if (p.client_id) {
                      handleNavigateToClient(p.client_id);
                    }
                  }}
                  className={`p-4 bg-[#161717] hover:bg-[#202222] rounded-xl border border-[#2a2c2c] flex items-center justify-between text-xs transition-colors ${p.client_id ? 'cursor-pointer hover:border-[#CCFF00]/40' : ''}`}
                >
                  <div>
                    <p className="font-bold text-white text-sm uppercase tracking-wide">{p.client_name || 'Walk-in'}</p>
                    <p className="text-slate-400 mt-1 uppercase font-bold text-[10px] tracking-widest">{p.package_title || p.type}</p>
                    <p className="text-[#06B6D4] font-mono text-[10px] mt-1">{formatDateDDMMYYYY(p.paid_at)}</p>
                  </div>
                  <div className="text-right">
                    <span className="font-black font-display text-[#CCFF00] text-lg">+{p.amount.toFixed(0)}</span>
                  </div>
                </div>
              ))}

              {recentPayments.length === 0 && (
                <div className="p-6 text-center text-slate-500 font-bold uppercase tracking-widest text-xs">
                  No recent transactions.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <CheckInModal isOpen={checkInOpen} onClose={() => setCheckInOpen(false)} />

      {renewClient && (
        <div className="fixed inset-0 bg-[#111111]/80 flex items-center justify-center p-4 z-[70]">
          <div className="bg-[#1d1f1f] border border-[#2a2c2c] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-[#2a2c2c] bg-[#161717] flex justify-between items-center">
              <h3 className="text-lg font-black font-display tracking-wider uppercase text-white">
                Renew Membership
              </h3>
              <button onClick={() => setRenewClient(null)} className="text-slate-400 hover:text-white transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubSubmit} noValidate className="p-6 space-y-5">
              {subError && (
                <div className="bg-[#EF4444]/10 border border-[#EF4444] text-[#EF4444] p-3 rounded-xl text-xs font-bold uppercase tracking-wide">
                  {subError}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-slate-400 text-xs font-bold uppercase tracking-widest">Select Package</label>
                <select
                  value={subFormData.package_id}
                  onChange={(e) => handlePackageSelect(e.target.value)}
                  className="w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white font-medium outline-none focus:border-[#CCFF00] focus:ring-1 focus:ring-[#CCFF00] transition-all"
                >
                  {packages.map(pkg => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.title} ({pkg.duration_days} DAYS) - {pkg.default_price} EGP
                    </option>
                  ))}
                </select>
              </div>

              {hasActivePlan && (
                <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-300 text-xs leading-relaxed">
                  ℹ️ <strong>Early Renewal:</strong> Current subscription active until <strong>{formatDateDDMMYYYY(currentEndDate)}</strong>. New plan will start on <strong>{formatDateDDMMYYYY(computedStartDate)}</strong> and expire on <strong>{formatDateDDMMYYYY(computedEndDate)}</strong> (Total days extended: +{planDuration}).
                </div>
              )}

              {hasActivePlan && (
                <div className="space-y-2 p-3 bg-[#242626] border border-[#2a2c2c] rounded-xl text-xs">
                  <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                    <input
                      type="radio"
                      name="renew_stack"
                      checked={stackAfterCurrent}
                      onChange={() => setStackAfterCurrent(true)}
                      className="text-[#CCFF00] focus:ring-[#CCFF00]"
                    />
                    <span className="font-semibold text-white">Stack after current plan <span className="text-[#CCFF00] text-[10px] font-bold">(Recommended)</span></span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                    <input
                      type="radio"
                      name="renew_stack"
                      checked={!stackAfterCurrent}
                      onChange={() => setStackAfterCurrent(false)}
                      className="text-[#CCFF00] focus:ring-[#CCFF00]"
                    />
                    <span>Start immediately from today</span>
                  </label>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-slate-400 text-xs font-bold uppercase tracking-widest">Start Date</label>
                <DateInput
                  value={hasActivePlan && stackAfterCurrent ? computedStartDate : subFormData.start_date}
                  onChange={(iso) => setSubFormData(prev => ({ ...prev, start_date: iso }))}
                  disabled={hasActivePlan && stackAfterCurrent}
                  className={`w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white font-medium outline-none focus:border-[#CCFF00] focus:ring-1 focus:ring-[#CCFF00] transition-all font-mono ${hasActivePlan && stackAfterCurrent ? 'opacity-80 cursor-not-allowed' : ''}`}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-slate-400 text-xs font-bold uppercase tracking-widest">Price (EGP)</label>
                  <input
                    type="number"
                    value={subFormData.price}
                    onChange={(e) => setSubFormData(prev => ({ ...prev, price: e.target.value }))}
                    className="w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white font-medium outline-none focus:border-[#CCFF00] focus:ring-1 focus:ring-[#CCFF00] transition-all"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-slate-400 text-xs font-bold uppercase tracking-widest">Paid (EGP)</label>
                  <input
                    type="number"
                    value={subFormData.paid_amount}
                    onChange={(e) => setSubFormData(prev => ({ ...prev, paid_amount: e.target.value }))}
                    className="w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white font-medium outline-none focus:border-[#CCFF00] focus:ring-1 focus:ring-[#CCFF00] transition-all"
                  />
                </div>
              </div>

              {/* Visual Pricing Summary Box */}
              <div className="p-3 bg-[#242626] border border-[#2a2c2c] rounded-xl space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>Package Price:</span>
                  <span className="font-mono text-white font-bold">{Number(subFormData.price || 0)} EGP</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Paid Amount:</span>
                  <span className="font-mono text-emerald-400 font-bold">{Number(subFormData.paid_amount !== '' && subFormData.paid_amount !== undefined ? subFormData.paid_amount : subFormData.price || 0)} EGP</span>
                </div>
                <div className="flex justify-between text-slate-400 border-t border-[#2a2c2c] pt-1.5">
                  <span>Remaining Debt:</span>
                  <span className={`font-mono ${Math.max(0, Number(subFormData.price || 0) - Number(subFormData.paid_amount !== '' && subFormData.paid_amount !== undefined ? subFormData.paid_amount : subFormData.price || 0)) > 0 ? 'text-amber-400 font-bold' : 'text-slate-500'}`}>
                    {Math.max(0, Number(subFormData.price || 0) - Number(subFormData.paid_amount !== '' && subFormData.paid_amount !== undefined ? subFormData.paid_amount : subFormData.price || 0))} EGP
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-slate-400 text-xs font-bold uppercase tracking-widest">Current Weight (kg)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={subFormData.current_weight}
                    onChange={(e) => setSubFormData(prev => ({ ...prev, current_weight: e.target.value }))}
                    placeholder={renewClient?.weight_kg > 0 ? `Optional (Current: ${renewClient.weight_kg} kg)` : 'Optional (e.g. 82.5)'}
                    className="w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white font-medium outline-none focus:border-[#CCFF00] focus:ring-1 focus:ring-[#CCFF00] transition-all placeholder-slate-500 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-slate-400 text-xs font-bold uppercase tracking-widest">Note / Ref</label>
                  <input
                    type="text"
                    value={subFormData.note}
                    onChange={(e) => setSubFormData(prev => ({ ...prev, note: e.target.value }))}
                    placeholder="CASH, CARD..."
                    className="w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white font-medium outline-none focus:border-[#CCFF00] focus:ring-1 focus:ring-[#CCFF00] transition-all uppercase placeholder-slate-600 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end space-x-3 pt-6">
                <button
                  type="button"
                  onClick={() => setRenewClient(null)}
                  className="px-4 py-2.5 bg-[#202222] hover:bg-[#2a2c2c] border border-[#2a2c2c] text-white rounded font-bold uppercase tracking-wider text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2.5 bg-[#8B5CF6] hover:bg-[#7c3aed] text-white rounded font-bold uppercase tracking-wider text-xs transition-all active:scale-95"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={(e) => handleSubSubmit(e, true)}
                  className="px-4 py-2.5 bg-[#CCFF00] hover:bg-[#b8e600] text-black rounded font-bold uppercase tracking-wider text-xs transition-all active:scale-95 flex items-center shadow-lg shadow-[#CCFF00]/20"
                >
                  <Printer className="w-4 h-4 mr-2" /> Save & Print
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Dashboard;
