import { useCallback } from 'react';
import { useSettings } from '../settings/settingsStore';
import { translate, type TKey } from './index';

export function useT() {
  const language = useSettings((state) => state.language);
  return useCallback((key: TKey) => translate(language, key), [language]);
}
