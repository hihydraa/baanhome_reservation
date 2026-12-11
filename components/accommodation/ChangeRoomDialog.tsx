"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast-provider";

type ResourceOption = { id: string; name: string; zone: string; price: number | null };

const ZONE_LABELS: Record<string, string> = { RESORT: "รีสอร์ต", POOL_VILLA: "พูลวิลล่า" };

const baht = (n: number) => n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * "เปลี่ยนห้อง (อัพเกรด/ลด)" — lets staff move a booking to a different room instead of
 * cancelling and rebooking, so payments and history stay on the one booking. Shows the price
 * difference live before confirming; the ledger on this page then shows the extra to collect
 * or refund once the page refreshes.
 */
export function ChangeRoomDialog({
  bookingId,
  currentResourceId,
  currentResourceName,
  currentRoomPrice,
  nights,
  resources,
}: {
  bookingId: string;
  currentResourceId: string;
  currentResourceName: string;
  currentRoomPrice: number;
  nights: number;
  resources: ResourceOption[];
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [resourceId, setResourceId] = useState("");
  const [roomPrice, setRoomPrice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const candidates = resources.filter((r) => r.id !== currentResourceId);
  const resourcesByZone = useMemo(() => {
    const m = new Map<string, ResourceOption[]>();
    for (const r of candidates) {
      if (!m.has(r.zone)) m.set(r.zone, []);
      m.get(r.zone)!.push(r);
    }
    return m;
  }, [candidates]);

  const selected = resources.find((r) => r.id === resourceId) ?? null;
  const newPrice = roomPrice === "" ? 0 : Number(roomPrice);
  const diffTotal = selected ? (newPrice - currentRoomPrice) * nights : 0;

  function openDialog() {
    setResourceId("");
    setRoomPrice("");
    setError(null);
    setOpen(true);
  }

  function handleResourceChange(id: string) {
    setResourceId(id);
    const r = resources.find((x) => x.id === id);
    setRoomPrice(r?.price != null ? String(r.price) : "0");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/accommodation-bookings/${bookingId}/room`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourceId, roomPrice: roomPrice === "" ? null : Number(roomPrice) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? `เปลี่ยนห้องไม่สำเร็จ (${res.status})`);
        return;
      }
      setOpen(false);
      showToast(`เปลี่ยนห้องเป็น "${selected?.name}" แล้ว`);
      router.refresh();
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={openDialog}>
        <ArrowLeftRight className="h-4 w-4" />
        เปลี่ยนห้อง (อัพเกรด/ลด)
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>เปลี่ยนห้อง (อัพเกรด/ลด)</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <p className="text-sm text-ink-600">
              ห้องเดิม: <span className="font-medium text-ink-900">{currentResourceName}</span> (
              {baht(currentRoomPrice)} บาท/คืน)
            </p>

            <div className="flex flex-col gap-1.5">
              <Label>ห้องใหม่</Label>
              <Select required value={resourceId} onChange={(e) => handleResourceChange(e.target.value)}>
                <option value="">เลือกห้องใหม่</option>
                {[...resourcesByZone.keys()].map((zone) => (
                  <optgroup key={zone} label={ZONE_LABELS[zone] ?? zone}>
                    {(resourcesByZone.get(zone) ?? []).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>ราคาห้องใหม่ (บาท/คืน)</Label>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={roomPrice}
                onChange={(e) => setRoomPrice(e.target.value)}
              />
            </div>

            {selected && (
              <div
                className={`rounded-md px-3 py-2.5 text-sm ${
                  diffTotal > 0
                    ? "bg-amber-50 text-amber-800"
                    : diffTotal < 0
                      ? "bg-blue-50 text-blue-800"
                      : "bg-cream-100 text-ink-600"
                }`}
              >
                {nights} คืน × ({baht(newPrice)} − {baht(currentRoomPrice)} บาท)
                {diffTotal > 0 && <p className="font-semibold">ต้องเก็บเงินเพิ่ม {baht(diffTotal)} บาท</p>}
                {diffTotal < 0 && <p className="font-semibold">ต้องคืนเงินให้ลูกค้า {baht(-diffTotal)} บาท</p>}
                {diffTotal === 0 && <p className="font-semibold">ไม่มีส่วนต่าง</p>}
              </div>
            )}

            {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

            <DialogFooter>
              <Button type="submit" variant="gold" disabled={saving || !resourceId}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                ยืนยันเปลี่ยนห้อง
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
