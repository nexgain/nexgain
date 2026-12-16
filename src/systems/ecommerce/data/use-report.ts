// NexGain E-commerce: loads the report data (orders, ads, expenses,
// write-offs) each time a page opens, from a start date to today.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { loadReportData, type RData } from './reports';

export function useReportData(from: string) {
  const [data, setData] = useState<RData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadReportData(from).then((r) => {
        if (!live) return;
        if ('error' in r) setError(r.error);
        else {
          setError(null);
          setData(r);
        }
      });
      return () => {
        live = false;
      };
    }, [from]),
  );
  return { data, error };
}
