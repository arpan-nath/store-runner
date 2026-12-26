"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getStaff } from "@/lib/api";
import type { StaffMember } from "@/types/api";

/** Équipe du magasin de la session. `members` à `null` tant que rien n'a été chargé. */
export function useStaffList(): {
  members: StaffMember[] | null;
  failed: boolean;
  refresh: () => Promise<void>;
} {
  const [members, setMembers] = useState<StaffMember[] | null>(null);
  const [failed, setFailed] = useState(false);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const { items } = await getStaff();
      if (id !== requestId.current) return;
      setMembers(items);
      setFailed(false);
    } catch {
      if (id === requestId.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      requestId.current += 1;
    };
  }, [refresh]);

  return { members, failed, refresh };
}
