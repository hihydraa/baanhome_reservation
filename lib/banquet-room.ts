/**
 * Seeded placeholder Resource (type BANQUET) for a venue that isn't one of the regular banquet
 * rooms — e.g. an outdoor spot or a one-off location. Picking it in the booking form reveals a
 * free-text "ชื่อห้อง/สถานที่ (ระบุเอง)" field, stored on BanquetBooking.customRoomName.
 *
 * Kept as one shared resource (rather than making resourceId nullable) so pricing, the payment
 * ledger, and every existing booking/payment/audit code path keep working unchanged. The
 * tradeoff: findBanquetConflict skips the double-booking check for this resource, since several
 * unrelated "other" venues share it and aren't actually the same physical room.
 */
export const BANQUET_OTHER_RESOURCE_ID = "banquet-other";

/** The room/venue name to display for a banquet booking — the staff-typed name when the
 *  placeholder "other" room was used, otherwise the catalogued room's own name. */
export function banquetRoomLabel(booking: { customRoomName?: string | null; resource: { name: string } }): string {
  return booking.customRoomName || booking.resource.name;
}
