"use client";

import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast-provider";
import { useScrollSafeRefresh } from "@/lib/use-scroll-safe-refresh";

/** ADMIN/STAFF-only — removes a mistaken or duplicate cleaning-log entry. */
export function DeleteCleaningButton({ id }: { id: string }) {
  const { showToast } = useToast();
  const refresh = useScrollSafeRefresh();
  const [deleting, setDeleting] = useState(false);

  async function handleDelete() {
    if (!confirm("ยืนยันลบบันทึกการทำความสะอาดนี้?")) return;
    setDeleting(true);
    const res = await fetch(`/api/housekeeping/records/${id}`, { method: "DELETE" });
    setDeleting(false);
    if (res.ok) {
      showToast("ลบบันทึกแล้ว");
      refresh();
    } else {
      const body = await res.json().catch(() => ({}));
      showToast(body.error ?? `ลบไม่สำเร็จ (${res.status})`);
    }
  }

  return (
    <Button type="button" variant="ghost" size="sm" className="print:hidden" onClick={handleDelete} disabled={deleting}>
      {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 text-red-600" />}
      ลบ
    </Button>
  );
}
