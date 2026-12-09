ALTER TABLE "Idea" ADD COLUMN "labels" VARCHAR(80)[] NOT NULL DEFAULT ARRAY[]::VARCHAR(80)[];

UPDATE "Idea" SET "labels" = ARRAY["label"] WHERE "label" <> '';

ALTER TABLE "Idea" DROP COLUMN "label";
