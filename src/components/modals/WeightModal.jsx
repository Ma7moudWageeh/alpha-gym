import React, { useState } from 'react';
import { X, Scale, AlertCircle } from 'lucide-react';
import { getTodayStr } from '../../utils/dateFormat';
import DateInput from '../DateInput';

export const WeightModal = ({ client, onClose, onSaved }) => {
  const [weight, setWeight] = useState(
    client?.weight_kg !== undefined && client?.weight_kg !== null && Number(client.weight_kg) > 0
      ? String(client.weight_kg)
      : ''
  );
  const [recordedAt, setRecordedAt] = useState(getTodayStr());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    setError('');

    const parsedWeight = parseFloat(weight);
    if (!Number.isFinite(parsedWeight) || parsedWeight <= 0) {
      setError('Please enter a valid positive weight in kg (e.g. 82.5).');
      return;
    }

    if (!recordedAt || !/^\d{4}-\d{2}-\d{2}$/.test(String(recordedAt))) {
      setError('Please enter a valid date (DD/MM/YYYY).');
      return;
    }

    setSaving(true);
    try {
      const res = await window.electronAPI.bodyProgress.add({
        client_id: client?.id,
        weight_kg: parsedWeight,
        recorded_at: recordedAt,
        notes: notes.trim() || null,
      });

      if (res?.error) {
        setError(res.error);
        return;
      }

      if (typeof onSaved === 'function') {
        await onSaved();
      } else if (typeof onClose === 'function') {
        onClose();
      }
    } catch (err) {
      setError(err?.message || 'Failed to record weight.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-[#111111]/80 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div className="bg-[#1d1f1f] border border-[#2a2c2c] rounded-2xl shadow-2xl w-full max-w-md flex flex-col">
        <div className="px-6 py-4 border-b border-[#2a2c2c] flex justify-between items-center">
          <h3 className="text-lg font-black font-display uppercase tracking-wider text-white flex items-center gap-2">
            <Scale className="w-5 h-5 text-[#CCFF00]" />
            Log Weight &amp; Progress
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-[#202222] rounded-xl transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="p-6 space-y-4">
          {error && (
            <div className="flex items-center gap-2 bg-red-500/10 border border-red-500/30 text-red-400 p-3 rounded-xl text-sm">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-slate-300 text-[10px] font-bold uppercase tracking-widest">Date *</label>
            <DateInput
              value={recordedAt}
              onChange={(iso) => setRecordedAt(iso)}
              className="w-full px-3 py-2 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white outline-none focus:border-[#CCFF00] transition-colors font-mono text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-slate-300 text-[10px] font-bold uppercase tracking-widest">Weight (kg) *</label>
            <input
              type="number"
              step="0.1"
              min="0.1"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              placeholder="e.g. 82.5"
              className="w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white outline-none focus:border-[#CCFF00] transition-colors text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-slate-300 text-[10px] font-bold uppercase tracking-widest">Notes (optional)</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Body fat %, morning weigh-in, etc."
              className="w-full px-4 py-2.5 bg-[#242626] border border-[#2a2c2c] rounded-xl text-white outline-none focus:border-[#CCFF00] transition-colors text-sm resize-none"
            />
          </div>

          <div className="pt-2 border-t border-[#2a2c2c] flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 bg-[#202222] hover:bg-slate-700 text-white rounded-xl text-[10px] font-bold uppercase tracking-widest transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-5 py-2.5 bg-[#CCFF00] text-black font-black uppercase tracking-wider hover:bg-[#b8e600] disabled:opacity-60 rounded-xl text-sm transition-colors cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save Entry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default WeightModal;
