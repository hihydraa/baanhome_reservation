import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession, requireWriteAccess, zodErrorResponse, errorResponse } from "@/lib/api-helpers";
import { accommodationBookingInputSchema } from "@/lib/validators";
import { parseDateOnly, nowBangkok } from "@/lib/dates";
import { findAccommodationConflict } from "@/lib/booking-conflicts";
import { withReceiptRetry } from "@/lib/receipt";
import { logCreatedEntries } from "@/lib/payment-entry-log";
import { logQuotationChange } from "@/lib/quotation-log";
import { statusLogRows } from "@/lib/booking-status-log";
import { upsertCustomerFromBooking } from "@/lib/customers";

export async function GET(req: NextRequest) {
  const { response } = await requireSession();
  if (response) return response;

  const dateParam = req.nextUrl.searchParams.get("date");

  const where = dateParam
    ? (() => {
        const day = parseDateOnly(dateParam);
        const nextDay = new Date(day);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);
        return { checkIn: { lt: nextDay }, checkOut: { gt: day } };
      })()
    : {};

  const bookings = await prisma.accommodationBooking.findMany({
    where,
    include: { resource: true, addons: true, payment: { include: { entries: true } } },
    orderBy: [{ checkIn: "asc" }],
  });

  return NextResponse.json(bookings);
}

export async function POST(req: NextRequest) {
  const { session, response } = await requireWriteAccess();
  if (response) return response;

  const body = await req.json();
  const parsed = accommodationBookingInputSchema.safeParse(body);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  const data = parsed.data;

  const checkIn = parseDateOnly(data.checkIn);
  const checkOut = parseDateOnly(data.checkOut);

  const conflict = await findAccommodationConflict({ resourceId: data.resourceId, checkIn, checkOut });
  if (conflict) {
    return errorResponse(
      `ห้องนี้มีการจองซ้อนกับ "${conflict.customerName}" (${conflict.checkIn
        .toISOString()
        .slice(0, 10)} - ${conflict.checkOut.toISOString().slice(0, 10)})`,
      409
    );
  }

  const hasInitialDeposit = !!data.initialPayment && data.initialPayment.amount > 0;
  const paidAt = nowBangkok();

  // The id is chosen up front so the status history row commits in the same transaction as the booking.
  const bookingId = crypto.randomUUID();
  const [booking] = await withReceiptRetry(prisma, paidAt, hasInitialDeposit, (receiptNumber) =>
    prisma.$transaction([
      prisma.accommodationBooking.create({
        data: {
          id: bookingId,
          resourceId: data.resourceId,
          customerName: data.customerName,
          phone: data.phone,
          source: data.source,
          checkIn,
          checkOut,
          guestCount: data.guestCount,
          roomPrice: data.roomPrice ?? null,
          status: data.status,
          notes: data.notes,
          discountType: data.discountType,
          discountValue: data.discountValue,
          discountNote: data.discountNote || null,
          createdById: session!.user.id,
          addons: {
            create: data.addons.map((a) => ({
              serviceId: a.serviceId || null,
              description: a.description,
              quantity: a.quantity,
              price: a.price,
            })),
          },
          payment: {
            create: {
              entries: hasInitialDeposit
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
        include: { resource: true, addons: true, payment: { include: { entries: true } } },
      }),
      prisma.bookingStatusLog.createMany({
        data: statusLogRows({ bookingIds: [bookingId], fromStatus: null, toStatus: data.status, user: session!.user }),
      }),
    ])
  );

  await logCreatedEntries(prisma, booking.payment?.entries ?? [], session!.user);

  await logQuotationChange({
    accommodationBookingId: booking.id,
    userId: session!.user.id,
    userName: session!.user.name ?? session!.user.username,
    changes: ["สร้างใบเสนอราคา (จากการจองครั้งแรก)"],
  });

  await upsertCustomerFromBooking({ name: data.customerName, phone: data.phone, ...data.customerDetails });

  return NextResponse.json(booking, { status: 201 });
}
