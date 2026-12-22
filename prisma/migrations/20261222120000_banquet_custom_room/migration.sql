-- AlterTable
ALTER TABLE "BanquetBooking" ADD COLUMN     "customRoomName" TEXT;

-- One shared placeholder banquet room for a one-off venue not in the regular room list
-- ("อื่นๆ (ระบุชื่อเอง)") — picking it in the booking form reveals a free-text name field.
-- Skipped if a banquet room with this id (or this name) already exists, so running it twice is harmless.
INSERT INTO "Resource" ("id", "name", "zone", "type", "sortOrder")
SELECT 'banquet-other', 'ห้องจัดเลี้ยงอื่นๆ (ระบุชื่อเอง)', 'BANQUET'::"ResourceZone", 'BANQUET'::"ResourceType", 99
WHERE NOT EXISTS (
  SELECT 1 FROM "Resource" r
  WHERE r."type" = 'BANQUET'::"ResourceType" AND (r."id" = 'banquet-other' OR r."name" = 'ห้องจัดเลี้ยงอื่นๆ (ระบุชื่อเอง)')
);
