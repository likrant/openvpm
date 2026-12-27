"use client";

import { useCallback, useEffect, useState } from "react";

// Only the pointer belongs in browser storage. The server owns the reviewed data.
export function useReviewDraft(key: string, activeId?: string) {
  const [pointer, setPointer] = useState<{ key: string; id: string | null }>();
  const storageLoaded = pointer?.key === key;
  const draftId = storageLoaded ? pointer.id : null;

  useEffect(() => {
    let id = null;
    try {
      id = localStorage.getItem(key);
    } catch {
      // Recovery via the active server draft still works without local storage.
    }
    setPointer({ key, id });
  }, [key]);

  const remember = useCallback(
    (id: string | null) => {
      setPointer({ key, id });
      try {
        if (id) localStorage.setItem(key, id);
        else localStorage.removeItem(key);
      } catch {
        // Keep using the in-memory pointer for this session.
      }
    },
    [key],
  );

  useEffect(() => {
    if (storageLoaded && !draftId && activeId) remember(activeId);
  }, [storageLoaded, draftId, activeId, remember]);

  return { draftId, storageLoaded, remember };
}
