import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireWriteAccess, zodErrorResponse, errorResponse } from "@/lib/api-helpers";
import { accommodationBulkBookingInputSchema } from "@/lib/validators";
import { parseDateOnly, nowBangkok } from "@/lib/dates";
import { findAccommodationConflict } from "@/lib/booking-conflicts";
import { withReceiptRetry } from "@/lib/receipt";
import { logCreatedEntries } from "@/lib/payment-entry-log";
import { statusLogRows } from "@/lib/booking-status-log";
import { upsertCustomerFromBooking } from "@/lib/customers";

const CHARTER_SCOPE_LABELS: Record<string, string> = {
  RESORT: "เหมารีสอร์ต",
  POOL_VILLA: "เหมาพูลวิลล่า",
  ALL: "เหมาทั้งหมด",
};

/** Books several accommodation resources at once for one customer — either every room in a
 *  chosen zone ("เหมา") or an explicit list of rooms picked by staff ("เลือกหลายห้องเอง"). */
export async function POST(req: NextRequest) {
  const { session, response } = await requireWriteAccess();
  if (response) return response;

  const body = await req.json();
  const parsed = accommodationBulkBookingInputSchema.safeParse(body);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  const data = parsed.data;

  const checkIn = parseDateOnly(data.checkIn);
  const checkOut = parseDateOnly(data.checkOut);

  const resources = data.resourceIds
    ? await prisma.resource.findMany({
        where: { id: { in: data.resourceIds }, type: "ACCOMMODATION" },
        orderBy: [{ zone: "asc" }, { sortOrder: "asc" }],
      })
    : await prisma.resource.findMany({
        where: {
          type: "ACCOMMODATION",
          ...(data.scope === "ALL" ? {} : { zone: data.scope }),
        },
        orderBy: [{ zone: "asc" }, { sortOrder: "asc" }],
      });

  if (data.resourceIds && resources.length !== data.resourceIds.length) {
    return errorResponse("ไม่พบห้องบางห้องที่เลือก กรุณาลองใหม่", 400);
  }

  if (resources.length === 0) {
    return errorResponse("ไม่พบห้องพักในกลุ่มที่เลือก", 400);
  }

  const conflictingNames: string[] = [];
  for (const r of resources) {
    const conflict = await findAccommodationConflict({ resourceId: r.id, checkIn, checkOut });
    if (conflict) conflictingNames.push(r.name);
  }

  if (conflictingNames.length > 0) {
    return errorResponse(
      `ไม่สามารถเหมาได้ เนื่องจากห้องต่อไปนี้มีการจองซ้อนอยู่แล้ว: ${conflictingNames.join(", ")}`,
      409
    );
  }

  const scopeLabel = data.scope ? CHARTER_SCOPE_LABELS[data.scope] ?? data.scope : "เลือกหลายห้อง";
  const anchorRoomName = resources[0].name;

  const hasInitialDeposit = !!data.initialPayment && data.initialPayment.amount > 0;
  const paidAt = nowBangkok();
  const charterGroupId = crypto.randomUUID();

  // Ids are chosen up front so the status history rows commit in the same transaction as the bookings.
  const bookingIds = resources.map(() => crypto.randomUUID());
  const results = await withReceiptRetry(prisma, paidAt, hasInitialDeposit, (receiptNumber) =>
    prisma.$transaction([
      ...resources.map((r, index) =>
        prisma.accommodationBooking.create({
          data: {
            id: bookingIds[index],
            resourceId: r.id,
            customerName: data.customerName,
            phone: data.phone,
            source: data.source,
            checkIn,
            checkOut,
            guestCount: data.guestCount,
            // Same default as the single-booking form: each room's standard nightly rate, except Agoda
            // bookings, whose price is negotiated per booking and left for staff to enter.
            roomPrice: data.source === "AGODA" ? null : r.price,
            status: data.status,
            notes:
              index === 0
                ? data.notes || null
                : [data.notes, `(${scopeLabel} — ดูยอดชำระที่ห้อง ${anchorRoomName})`].filter(Boolean).join(" "),
            charterGroupId,
            createdById: session!.user.id,
            payment: {
              create: {
                entries:
                  index === 0 && hasInitialDeposit
                    ? {
                        create: {
                          amount: data.initialPayment!.amount,
                          method: data.initialPayment!.method,
                          paidAt,
                          receivedById: session!.user.id,
                          notes: data.initialPayment!.notes || "มัดจำแรกเข้า",
                          receiptNumber: receiptNumber!,
                        },
                      }
                    : undefined,
              },
            },
          },
        })
      ),
      prisma.bookingStatusLog.createMany({
        data: statusLogRows({ bookingIds, fromStatus: null, toStatus: data.status, user: session!.user }),
      }),
    ])
  );
  const bookings = results.slice(0, resources.length) as Awaited<ReturnType<typeof prisma.accommodationBooking.create>>[];

  if (hasInitialDeposit) {
    const entries = await prisma.paymentEntry.findMany({
      where: { payment: { accommodationBookingId: { in: bookings.map((b) => b.id) } } },
    });
    await logCreatedEntries(prisma, entries, session!.user);
  }

  await upsertCustomerFromBooking({ name: data.customerName, phone: data.phone, ...data.customerDetails });

  return NextResponse.json({ count: bookings.length, bookings }, { status: 201 });
}
