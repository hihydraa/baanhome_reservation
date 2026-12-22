import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { formatShortThaiDate, formatThaiDate, formatTime, todayDateOnly } from "@/lib/dates";
import { stayLine } from "@/lib/quotation-log";
import { projectText } from "@/lib/quotation-project";
import { QuotationDocument } from "@/components/quotation/QuotationDocument";
import { QuotationLogList } from "@/components/banquet/QuotationLogList";
import { extractVat, quotationTotals } from "@/lib/payment-calc";
import { banquetRoomLabel } from "@/lib/banquet-room";

export default async function QuotationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ rooms?: string; project?: string; vat?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const showRoomPrices = query.rooms !== "hide";
  const showVat = query.vat !== "hide";

  const session = await auth();

  const booking = await prisma.banquetBooking.findUnique({
    where: { id },
    include: {
      resource: true,
      addons: { include: { service: true } },
      linkedAccommodations: { include: { resource: true }, orderBy: { checkIn: "asc" } },
    },
  });
  if (!booking) notFound();

  // Best-effort: the customer directory isn't a hard FK, so this is a name lookup —
  // shows the buyer's own tax ID on the quotation when there's a matching record.
  const customer = await prisma.customer.findFirst({ where: { name: booking.customerName.trim() } });

  // Every price is VAT-inclusive: the room and add-ons add up to the gross total, the discount comes off
  // that, and VAT is extracted from the net (not added on top).
  const stays = booking.linkedAccommodations.flatMap((b) => {
    const line = stayLine(b);
    return line ? [{ id: b.id, description: line.name, quantity: line.quantity, unitPrice: line.price }] : [];
  });

  // Without the room price the quotation covers only the add-ons (no room, no linked stays); a percentage discount applies to that.
  const quotedStays = showRoomPrices ? stays : [];
  const { roomTotal, subtotal, discountAmount, expectedTotal: netTotal } = quotationTotals(
    booking,
    showRoomPrices ? booking.resource : { hourlyPrice: null, dailyPrice: null },
    booking.addons,
    quotedStays.map((st) => ({ nights: st.quantity, price: st.unitPrice })),
    { type: booking.discountType, value: booking.discountValue }
  );
  const { exVat, vat } = extractVat(netTotal);
  const discountValue = Number(booking.discountValue);

  const lineItems = [
    ...(roomTotal > 0
      ? [{ id: "room", description: `ค่าห้องจัดเลี้ยง ${banquetRoomLabel(booking)}`, quantity: 1, unitPrice: roomTotal, amount: roomTotal }]
      : []),
    ...quotedStays.map((st) => ({ ...st, amount: st.quantity * st.unitPrice })),
    ...booking.addons.map((a) => ({
      id: a.id,
      description: a.service?.name || a.description || "-",
      quantity: a.quantity,
      unitPrice: Number(a.price),
      amount: a.quantity * Number(a.price),
    })),
  ];

  const revisionCount = await prisma.quotationLog.count({ where: { bookingId: booking.id } });

  const issueDate = formatThaiDate(todayDateOnly());

  const quotationNumber = `QT${formatShortThaiDate(booking.eventDate).replace(/-/g, "")}-${booking.id.slice(-5).toUpperCase()}`;
  const projectLine = `${formatShortThaiDate(booking.eventDate)} ${formatTime(booking.startTime)} ห้อง ${banquetRoomLabel(booking)} ${booking.headcount} ท่าน`;

  const project = projectText(query.project, projectLine, booking.notes);

  return (
    <QuotationDocument
      backHref={`/banquet/${booking.id}`}
      quotationNumber={quotationNumber}
      revisionCount={revisionCount}
      customerName={booking.customerName}
      phone={booking.phone}
      taxId={customer?.taxId}
      address={customer?.address}
      projectLine={project.text}
      projectSource={project.source}
      hasNotes={!!booking.notes?.trim()}
      lineItems={lineItems}
      showRoomPrices={showRoomPrices}
      showVat={showVat}
      emptyHint='ยังไม่มีรายการ — เลือกห้องที่ระบุราคา หรือเพิ่ม "บริการเพิ่มเติม" ในหน้ารายละเอียดการจอง'
      subtotal={subtotal}
      discountAmount={discountAmount}
      discountType={booking.discountType}
      discountValue={discountValue}
      discountNote={booking.discountNote}
      exVat={exVat}
      vat={vat}
      netTotal={netTotal}
      preparedBy={session?.user.name ?? ""}
      issueDate={issueDate}
      log={<QuotationLogList bookingId={booking.id} />}
    />
  );
}
