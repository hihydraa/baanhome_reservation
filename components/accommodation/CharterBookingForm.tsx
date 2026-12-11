"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  InitialDepositInput,
  DEFAULT_INITIAL_DEPOSIT,
  type InitialDepositValue,
} from "@/components/payment/InitialDepositInput";
import { CustomerNameInput, type CustomerOption } from "@/components/customers/CustomerNameInput";
import { CustomerDetailsSection, customerDetailsPayload, detailsFromCustomer, EMPTY_CUSTOMER_DETAILS } from "@/components/customers/CustomerDetailsSection";
import { useToast } from "@/components/ui/toast-provider";
import { SOURCE_LABELS, ACCOMMODATION_STATUS_LABELS } from "@/lib/labels";
import { toDateOnlyString } from "@/lib/dates";
import { cn } from "@/lib/utils";

type ChargeScope = "RESORT" | "POOL_VILLA" | "ALL";
type SelectMode = "ZONE" | "CUSTOM";
type ResourceOption = { id: string; name: string; zone: string; price: number | null };

const SCOPE_OPTIONS: { value: ChargeScope; label: string }[] = [
  { value: "RESORT", label: "เหมารีสอร์ต" },
  { value: "POOL_VILLA", label: "เหมาพูลวิลล่า" },
  { value: "ALL", label: "เหมาทั้งหมด" },
];

const ZONE_LABELS: Record<string, string> = { RESORT: "รีสอร์ต", POOL_VILLA: "พูลวิลล่า" };

export function CharterBookingForm({
  resources,
  customers,
  initialCheckIn,
  onSaved,
  onCancel,
}: {
  resources: ResourceOption[];
  customers: CustomerOption[];
  initialCheckIn?: string;
  onSaved?: () => void;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const today = toDateOnlyString(new Date());

  const [selectMode, setSelectMode] = useState<SelectMode>("ZONE");
  const [scope, setScope] = useState<ChargeScope>("RESORT");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [details, setDetails] = useState(EMPTY_CUSTOMER_DETAILS);
  const [source, setSource] = useState("WALK_IN");
  const [checkIn, setCheckIn] = useState(initialCheckIn ?? today);
  const [checkOut, setCheckOut] = useState(initialCheckIn ?? today);
  const [guestCount, setGuestCount] = useState(1);
  const [status, setStatus] = useState("RESERVED");
  const [notes, setNotes] = useState("");
  const [initialDeposit, setInitialDeposit] = useState<InitialDepositValue>(DEFAULT_INITIAL_DEPOSIT);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resourcesByZone = useMemo(() => {
    const m = new Map<string, ResourceOption[]>();
    for (const r of resources) {
      if (!m.has(r.zone)) m.set(r.zone, []);
      m.get(r.zone)!.push(r);
    }
    return m;
  }, [resources]);

  function toggleRoom(id: string) {
    setSelectedIds((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleZoneAll(zone: string) {
    const ids = (resourcesByZone.get(zone) ?? []).map((r) => r.id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedIds.has(id));
    setSelectedIds((s) => {
      const next = new Set(s);
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (selectMode === "CUSTOM" && selectedIds.size === 0) {
      setError("กรุณาเลือกห้องอย่างน้อย 1 ห้อง");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/accommodation-bookings/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(selectMode === "CUSTOM" ? { resourceIds: Array.from(selectedIds) } : { scope }),
          customerName,
          phone,
          customerDetails: customerDetailsPayload(details),
          source,
          checkIn,
          checkOut,
          guestCount,
          status,
          notes,
          initialPayment: initialDeposit,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "เกิดข้อผิดพลาด กรุณาลองใหม่");
        return;
      }

      const body = await res.json();
      showToast(`บันทึกสำเร็จ ${body.count} ห้อง`);
      router.refresh();
      onSaved?.();
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label>รูปแบบการเลือกห้อง</Label>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setSelectMode("ZONE")}
            className={cn(
              "rounded-md border px-3 py-2 text-sm font-medium transition-colors",
              selectMode === "ZONE"
                ? "border-gold-500 bg-gold-500 text-forest-900"
                : "border-cream-200 text-ink-600 hover:bg-cream-100"
            )}
          >
            เหมาเป็นโซน
          </button>
          <button
            type="button"
            onClick={() => setSelectMode("CUSTOM")}
            className={cn(
              "rounded-md border px-3 py-2 text-sm font-medium transition-colors",
              selectMode === "CUSTOM"
                ? "border-gold-500 bg-gold-500 text-forest-900"
                : "border-cream-200 text-ink-600 hover:bg-cream-100"
            )}
          >
            เลือกหลายห้องเอง
          </button>
        </div>
      </div>

      {selectMode === "ZONE" ? (
        <div className="flex flex-col gap-1.5">
          <Label>เลือกโซนที่ต้องการเหมา</Label>
          <div className="grid grid-cols-3 gap-2">
            {SCOPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setScope(opt.value)}
                className={cn(
                  "rounded-md border px-3 py-2 text-sm font-medium transition-colors",
                  scope === opt.value
                    ? "border-gold-500 bg-gold-500 text-forest-900"
                    : "border-cream-200 text-ink-600 hover:bg-cream-100"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <Label>เลือกห้อง (ครอบคลุมทั้งรีสอร์ตและพูลวิลล่า)</Label>
            <span className="text-xs font-medium text-forest-700">เลือกแล้ว {selectedIds.size} ห้อง</span>
          </div>
          <div className="flex flex-col gap-3 rounded-md border border-cream-200 bg-white p-3 max-h-64 overflow-y-auto">
            {[...resourcesByZone.keys()].map((zone) => {
              const rooms = resourcesByZone.get(zone) ?? [];
              const allSelected = rooms.length > 0 && rooms.every((r) => selectedIds.has(r.id));
              return (
                <div key={zone} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase text-ink-400">{ZONE_LABELS[zone] ?? zone}</span>
                    <button
                      type="button"
                      onClick={() => toggleZoneAll(zone)}
                      className="text-xs font-medium text-forest-700 hover:underline"
                    >
                      {allSelected ? "ล้างทั้งโซน" : "เลือกทั้งโซน"}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    {rooms.map((r) => (
                      <label
                        key={r.id}
                        className={cn(
                          "flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm transition-colors",
                          selectedIds.has(r.id)
                            ? "border-gold-500 bg-gold-50 text-forest-900"
                            : "border-cream-200 text-ink-600 hover:bg-cream-100"
                        )}
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={selectedIds.has(r.id)}
                          onChange={() => toggleRoom(r.id)}
                        />
                        {r.name}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <Label>ชื่อลูกค้า</Label>
          <CustomerNameInput
            required
            value={customerName}
            onChange={setCustomerName}
            onSelectCustomer={(c) => {
              setCustomerName(c.name);
              if (c.phone) setPhone(c.phone);
              setDetails(detailsFromCustomer(c));
            }}
            customers={customers}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>เบอร์โทรศัพท์</Label>
          <Input required value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <CustomerDetailsSection value={details} onChange={setDetails} />

        <div className="flex flex-col gap-1.5">
          <Label>ช่องทางการจอง</Label>
          <Select value={source} onChange={(e) => setSource(e.target.value)}>
            {Object.entries(SOURCE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>จำนวนผู้เข้าพักรวม</Label>
          <Input
            type="number"
            min={1}
            value={guestCount}
            onChange={(e) => setGuestCount(Number(e.target.value))}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label>วันที่เช็คอิน</Label>
          <Input type="date" required value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>วันที่เช็คเอาท์</Label>
          <Input type="date" required value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
        </div>

        <div className="col-span-2 flex flex-col gap-1.5">
          <Label>สถานะ</Label>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            {Object.entries(ACCOMMODATION_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </div>

        <div className="col-span-2 flex flex-col gap-1.5">
          <Label>หมายเหตุ</Label>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      <p className="text-xs text-ink-400">
        ยอดชำระด้านล่างจะถูกบันทึกไว้ที่ห้องแรกของกลุ่มเท่านั้น ห้องอื่นในกลุ่มเดียวกันจะไม่มียอดซ้ำ
      </p>
      <InitialDepositInput value={initialDeposit} onChange={setInitialDeposit} />

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            ยกเลิก
          </Button>
        )}
        <Button type="submit" variant="gold" disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {selectMode === "CUSTOM" ? "บันทึกการจองหลายห้อง" : "บันทึกการเหมา"}
        </Button>
      </div>
    </form>
  );
}
