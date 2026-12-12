"use client"

import React, { useState, useMemo, useEffect } from 'react';
import { CustomCountryFilter } from '@/lib/types';
import { CountryFilterChoice, getAvailableCountryChoices } from '@/lib/filters';
import { Check, Globe, Plus, Search, X } from 'lucide-react';

interface CountryFilterModalProps {
  isOpen: boolean;
  category: 'movie' | 'series';
  existingCustomFilters: ReadonlyArray<CustomCountryFilter>;
  onClose: () => void;
  onAddFilter: (newFilter: CustomCountryFilter) => Promise<void>;
}

export function CountryFilterModal({
  isOpen,
  category,
  existingCustomFilters,
  onClose,
  onAddFilter,
}: CountryFilterModalProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedChoice, setSelectedChoice] = useState<CountryFilterChoice | null>(null);
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const availableChoices = useMemo(
    () => getAvailableCountryChoices(category, existingCustomFilters),
    [category, existingCustomFilters]
  );

  const filteredChoices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return availableChoices.slice(0, 24);
    return availableChoices
      .filter(
        (c) =>
          c.countryName.toLowerCase().includes(q) ||
          c.suggestedLabel.toLowerCase().includes(q) ||
          c.code.toLowerCase() === q
      )
      .slice(0, 24);
  }, [availableChoices, searchTerm]);

  useEffect(() => {
    if (!isOpen) return;
    setSearchTerm('');
    setSelectedChoice(null);
    setLabel('');
    setError(null);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSelectCountry = (choice: CountryFilterChoice) => {
    setSelectedChoice(choice);
    setLabel(choice.suggestedLabel);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    if (!selectedChoice) {
      setError('Please select a country from the list.');
      return;
    }

    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setError('Please enter a tab name (e.g. Turkish, Chinese).');
      return;
    }

    const duplicateLabel = existingCustomFilters.some(
      (f) => f.label.trim().toLowerCase() === trimmedLabel.toLowerCase()
    );
    if (duplicateLabel) {
      setError(`"${trimmedLabel}" already exists.`);
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      await onAddFilter({
        id: `custom_${selectedChoice.code.toLowerCase()}`,
        label: trimmedLabel,
        countryCode: selectedChoice.code,
      });
      onClose();
    } catch {
      setError('Could not save category. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-filter-modal-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-[#121316] border border-neutral-200 dark:border-neutral-800 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-9 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700" />
        </div>

        <div className="px-5 py-4 border-b border-neutral-200/70 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Globe className="w-4 h-4 text-indigo-500 shrink-0" />
            <h2
              id="custom-filter-modal-title"
              className="text-sm sm:text-base font-bold text-neutral-900 dark:text-white truncate"
            >
              Add {category === 'movie' ? 'Movie' : 'Series'} Region
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Pick a country to give it its own filter tab. Titles from that country will move out of{' '}
            <span className="font-semibold text-neutral-700 dark:text-neutral-200">International</span>{' '}
            automatically.
          </p>

          <div className="relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search country (e.g. Turkey, China, Japan...)"
              autoFocus
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 focus:border-indigo-500 outline-none text-xs text-neutral-900 dark:text-white placeholder:text-neutral-400"
            />
          </div>

          <div className="max-h-44 overflow-y-auto rounded-xl border border-neutral-200/80 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800/70">
            {filteredChoices.length > 0 ? (
              filteredChoices.map((choice) => {
                const isSelected = selectedChoice?.code === choice.code;
                return (
                  <button
                    key={choice.code}
                    type="button"
                    onClick={() => handleSelectCountry(choice)}
                    className={`w-full px-3 py-2 flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-semibold'
                        : 'hover:bg-neutral-100/70 dark:hover:bg-neutral-800/60 text-neutral-700 dark:text-neutral-200'
                    }`}
                  >
                    <span className="truncate">
                      {choice.countryName}
                      {choice.suggestedLabel !== choice.countryName && (
                        <span className="text-neutral-400 dark:text-neutral-500 font-normal ml-1.5">
                          ({choice.suggestedLabel})
                        </span>
                      )}
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
                  </button>
                );
              })
            ) : (
              <div className="p-4 text-center text-xs text-neutral-400">
                No matching country available
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="custom-filter-label"
              className="block text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400"
            >
              Tab Name
            </label>
            <input
              id="custom-filter-label"
              type="text"
              maxLength={24}
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
                if (error) setError(null);
              }}
              placeholder="e.g. Turkish, Chinese, C-Drama"
              className="w-full px-3 py-2 rounded-xl bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 focus:border-indigo-500 outline-none text-xs text-neutral-900 dark:text-white placeholder:text-neutral-400"
            />
          </div>

          {error && <p className="text-xs text-red-500 font-medium">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || !selectedChoice || !label.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {isSaving ? 'Adding...' : 'Add Category'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
