import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireWriteAccess, zodErrorResponse, errorResponse } from "@/lib/api-helpers";
import { changeRoomInputSchema } from "@/lib/validators";
import { findAccommodationConflict } from "@/lib/booking-conflicts";
import { accommodationExpectedTotal } from "@/lib/payment-calc";
import { diffAccommodationQuotation, logQuotationChange, type AccommodationQuotationSnapshot } from "@/lib/quotation-log";

type Params = { params: Promise<{ id: string }> };

/**
 * "เปลี่ยนห้อง (อัพเกรด/ลด)" — swaps an existing booking onto a different room for the same
 * dates, instead of cancelling and rebooking, so payment history stays on the one booking.
 * Everything else (customer, dates, guest count, discount, addons) is untouched; the price
 * difference flows straight into the booking's existing payment ledger ("ค้างชำระ"/"ชำระเกิน").
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const { session, response } = await requireWriteAccess();
  if (response) return response;

  const { id } = await params;
  const existing = await prisma.accommodationBooking.findUnique({
    where: { id },
    include: { resource: true, addons: { include: { service: true } } },
  });
  if (!existing) return errorResponse("ไม่พบการจอง", 404);
  if (existing.status === "CANCELLED") return errorResponse("การจองนี้ถูกยกเลิกแล้ว ไม่สามารถเปลี่ยนห้องได้", 400);

  const body = await req.json();
  const parsed = changeRoomInputSchema.safeParse(body);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  const data = parsed.data;

  if (data.resourceId === existing.resourceId) {
    return errorResponse("กรุณาเลือกห้องใหม่ที่ไม่ใช่ห้องเดิม", 400);
  }

  const newResource = await prisma.resource.findUnique({ where: { id: data.resourceId } });
  if (!newResource || newResource.type !== "ACCOMMODATION") {
    return errorResponse("ไม่พบห้องที่เลือก", 404);
  }

  const conflict = await findAccommodationConflict({
    resourceId: data.resourceId,
    checkIn: existing.checkIn,
    checkOut: existing.checkOut,
    excludeBookingId: id,
  });
  if (conflict) {
    return errorResponse(
      `ห้องนี้มีการจองซ้อนกับ "${conflict.customerName}" (${conflict.checkIn
        .toISOString()
        .slice(0, 10)} - ${conflict.checkOut.toISOString().slice(0, 10)})`,
      409
    );
  }

  const newRoomPrice = data.roomPrice ?? (newResource.price != null ? Number(newResource.price) : null);

  const booking = await prisma.accommodationBooking.update({
    where: { id },
    data: { resourceId: data.resourceId, roomPrice: newRoomPrice },
    include: {
      resource: true,
      addons: true,
      payment: { include: { entries: { include: { receivedBy: true }, orderBy: { paidAt: "asc" } } } },
    },
  });

  const { customerName, phone, checkIn, checkOut, guestCount } = existing;
  const addons = existing.addons.map((a) => ({ name: a.service?.name || a.description || "-", quantity: a.quantity, price: Number(a.price) }));
  const discount = { type: existing.discountType, value: Number(existing.discountValue), note: existing.discountNote ?? "" };
  function buildSnapshot(resourceName: string, roomPrice: number): AccommodationQuotationSnapshot {
    const total = accommodationExpectedTotal(
      { checkIn, checkOut, roomPrice, discountType: discount.type, discountValue: discount.value },
      addons
    ).expectedTotal;
    return {
      customerName,
      phone,
      resourceName,
      checkIn,
      checkOut,
      guestCount,
      roomPrice,
      addons,
      discount,
      total,
    };
  }

  await logQuotationChange({
    accommodationBookingId: id,
    userId: session!.user.id,
    userName: session!.user.name ?? session!.user.username,
    changes: [
      "เปลี่ยนห้อง (อัพเกรด/ลด)",
      ...diffAccommodationQuotation(
        buildSnapshot(existing.resource.name, Number(existing.roomPrice ?? 0)),
        buildSnapshot(newResource.name, Number(newRoomPrice ?? 0))
      ),
    ],
  });

  return NextResponse.json(booking);
}
